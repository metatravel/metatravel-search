"""
Explorar destinos (P2): validação, fatiamento, listas no seats.aero, agregação,
cache, orçamento, cota diária da fonte, rate limit e regiões.
Sem rede, banco ou Redis reais: tudo mockado como nos outros testes.
"""
import asyncio
import logging
import sys
import time
import types
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Optional

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.adapters import registry  # noqa: E402
from app.adapters import seats_aero  # noqa: E402
from app.adapters.base import BaseAdapter, ConsultaFonte, FonteErroHTTP, ResultadoFonte  # noqa: E402
from app.config import settings  # noqa: E402
from app.data.regioes import MAX_AEROPORTOS_POR_REGIAO, REGIOES  # noqa: E402
from app.schemas.explorar import ExplorarRequest  # noqa: E402
from app.schemas.oferta import Cabine, Oferta  # noqa: E402
from app.services import explorar as svc  # noqa: E402

SECRET = "segredo-de-teste-com-tamanho-suficiente-32b"
HOJE = date.today()
D0 = HOJE + timedelta(days=40)


def _headers(role: str = "cotador", sub: Optional[str] = None) -> dict:
    token = jwt.encode(
        {"sub": sub or str(uuid.uuid4()), "aud": "authenticated", "role": "authenticated",
         "app_metadata": {"role": role}, "exp": int(time.time()) + 600},
        SECRET, algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


def _of(destino: str, dia: date, programa: str = "smiles", milhas: int = 10000,
        origem: str = "GRU", taxas: str = "100", custo: Optional[str] = None,
        taxas_informadas: bool = True) -> Oferta:
    o = Oferta(origem=origem, destino=destino, data_ida=dia, cia_aerea="XX", cabine=Cabine.EXECUTIVA,
               programa=programa, milhas=milhas, taxas_moeda="BRL", taxas_valor=Decimal(taxas), fonte="fake",
               taxas_informadas=taxas_informadas)
    if custo is not None:
        o.custo_total_brl = Decimal(custo)
    return o


class _CacheFake:
    def __init__(self):
        self.dados: dict = {}

    async def get(self, key):
        return self.dados.get(key)

    async def set(self, key, value, ttl=900):
        self.dados[key] = value
        return True


class _Sessao:
    """Cotações do milheiro: smiles 16, azul 15, tap 40. Programa fora daqui fica sem valor."""

    async def execute(self, *_a, **_k):
        class R:
            def all(self):
                return [("smiles", Decimal("16.00")), ("azul", Decimal("15.00")), ("tap", Decimal("40.00"))]

            def scalars(self):
                return self
        return R()


class _Fonte(BaseAdapter):
    """Fonte falsa que aceita listas; o comportamento vem de `gerar` (por teste)."""
    nome = "fake"
    aceita_listas = True
    chamadas: list = []
    cota: Optional[int] = None

    @staticmethod
    def gerar(consulta: ConsultaFonte):
        return ResultadoFonte()

    async def buscar(self, req):
        return [_of(req.destino, req.data_ida, origem=req.origem)]

    async def buscar_varios(self, consulta, orcamento_s=None):
        type(self).chamadas.append((consulta, orcamento_s))
        r = type(self).gerar(consulta)
        if asyncio.iscoroutine(r):
            r = await r
        if isinstance(r, Exception):
            raise r
        return r

    async def cota_restante(self):
        return type(self).cota


@pytest.fixture
def cache(monkeypatch):
    """Ambiente isolado: Redis falso compartilhado (explorar + cota do seats.aero), fonte falsa."""
    from app.services import cache as cache_mod
    from app.services import valoracao

    monkeypatch.setattr(settings, "supabase_url", "")
    monkeypatch.setattr(settings, "supabase_jwt_secret", SECRET)
    monkeypatch.setattr(settings, "upstash_redis_rest_url", "")
    monkeypatch.setattr(settings, "upstash_redis_rest_token", "")
    monkeypatch.setattr(settings, "explorar_cota_minima", 100)
    monkeypatch.setattr(cache_mod, "_client", None)
    monkeypatch.setattr(valoracao, "_mem", {"cotacoes": {}, "ts": 0.0})
    monkeypatch.setattr(registry, "_cache", {})
    monkeypatch.setitem(registry._DISPONIVEIS, "fake", _Fonte)
    monkeypatch.setattr(settings, "fontes_disponibilidade", "fake")
    monkeypatch.setattr(_Fonte, "chamadas", [])
    monkeypatch.setattr(_Fonte, "cota", None)
    monkeypatch.setattr(seats_aero, "_cota_mem", {"valor": None, "em": None})

    async def _ptax(moeda):
        return Decimal("5.00")

    monkeypatch.setattr(valoracao, "get_ptax_brl", _ptax)

    fake = _CacheFake()
    monkeypatch.setattr(svc, "cache_get", fake.get)
    monkeypatch.setattr(svc, "cache_set", fake.set)
    monkeypatch.setattr(seats_aero, "cache_get", fake.get)
    monkeypatch.setattr(seats_aero, "cache_set", fake.set)
    return fake.dados


@pytest.fixture
def client(cache, monkeypatch):
    import index
    from app.api import explorar as api_mod
    from app.database import get_session

    logs: list = []

    async def _log(req, user_id, total):
        logs.append((req, total))

    monkeypatch.setattr(api_mod, "_gravar_log", _log)

    async def _fake_session():
        yield _Sessao()

    index.app.dependency_overrides[get_session] = _fake_session
    c = TestClient(index.app)
    c.logs = logs  # type: ignore[attr-defined]
    yield c
    index.app.dependency_overrides.clear()


def _body(**extra) -> dict:
    base = {"origens": ["GRU"], "regiao": "europa", "data_ida": D0.isoformat(),
            "data_fim": (D0 + timedelta(days=10)).isoformat(), "cabine": "executiva"}
    base.update(extra)
    return {k: v for k, v in base.items() if v is not None}


def _req(**extra) -> ExplorarRequest:
    return ExplorarRequest(**_body(**extra))


# ── Validação ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("extra", [
    {"regiao": "marte"},                                           # região desconhecida
    {"regiao": 123},
    {"destinos": ["LIS"]},                                         # regiao E destinos
    {"regiao": None},                                              # nenhum dos dois
    {"regiao": None, "destinos": []},
    {"origens": ["GR1"]},                                          # IATA inválida
    {"origens": ["GRU", 7]},
    {"origens": "GRU"},
    {"regiao": None, "destinos": ["LISB"]},
    {"regiao": None, "destinos": ["ÀBC"]},
    {"origens": []},
    {"origens": ["GRU", "VCP", "CNF", "GIG"]},                     # mais de 3 origens
    {"origens": ["GRU", "gru"]},                                   # duplicada (após normalizar)
    {"regiao": None, "destinos": ["LIS", "LIS"]},
    {"regiao": None, "destinos": [f"A{chr(65 + i // 26)}{chr(65 + i % 26)}" for i in range(31)]},
    {"data_fim": (D0 + timedelta(days=122)).isoformat()},          # intervalo > 121
    {"data_fim": (D0 - timedelta(days=1)).isoformat()},
    {"data_ida": (HOJE - timedelta(days=1)).isoformat()},          # passado
    {"data_fim": None},
    {"regiao": None, "destinos": ["LIS", "GRU"]},                  # origem explícita nos destinos
    {"programas": ["latam-pass"]},                                 # slug só com a-z e _
    {"programas": ["smiles1"]},
    {"programas": ["smiles", "SMILES"]},                           # duplicado (após normalizar)
    {"programas": ["a" * 41]},                                     # slug longo demais
    {"programas": [chr(97 + i // 26) + chr(97 + i % 26) for i in range(41)]},  # mais de 40
    {"programas": [7]},
    {"programas": "smiles"},
])
def test_explorar_validacao_422(client, extra):
    r = client.post("/api/explorar", json=_body(**extra), headers=_headers())
    assert r.status_code == 422, r.text
    assert _Fonte.chamadas == []


def test_explorar_intervalo_de_121_dias_e_aceito(client):
    r = client.post("/api/explorar", json=_body(data_fim=(D0 + timedelta(days=121)).isoformat()), headers=_headers())
    assert r.status_code == 200, r.text


def test_explorar_normaliza_iata_e_regiao():
    req = _req(origens=[" gru "], regiao="EUROPA")
    assert req.origens == ["GRU"] and req.regiao == "europa"


def test_origem_da_regiao_e_removida_em_silencio(client):
    r = client.post("/api/explorar", json=_body(origens=["LIS", "GRU"]), headers=_headers())
    assert r.status_code == 200, r.text
    consultados = r.json()["destinos_consultados"]
    assert "LIS" not in consultados and len(consultados) == len(REGIOES["europa"].aeroportos) - 1
    assert all("LIS" not in c.destinos for c, _ in _Fonte.chamadas)
    assert all(c.origens == ("LIS", "GRU") for c, _ in _Fonte.chamadas)


def test_explorar_exige_cotador(client):
    assert client.post("/api/explorar", json=_body()).status_code == 401
    assert client.post("/api/explorar", json=_body(), headers=_headers(role="cliente")).status_code == 403


def test_busca_continua_com_a_mesma_validacao_de_iata():
    from app.schemas.busca import BuscaRequest
    assert BuscaRequest(origem=" gru", destino="mia", data_ida=D0).origem == "GRU"
    with pytest.raises(ValueError):
        BuscaRequest(origem="GR1", destino="MIA", data_ida=D0)


# ── Fatiamento ───────────────────────────────────────────────────────────────

def test_fatiamento_30_destinos_por_60_dias_gera_4_chamadas(client):
    fim = D0 + timedelta(days=59)  # 60 datas
    r = client.post("/api/explorar", json=_body(origens=["GRU", "VCP"], data_fim=fim.isoformat()), headers=_headers())
    assert r.status_code == 200, r.text
    europa = [a.iata for a in REGIOES["europa"].aeroportos]
    assert len(europa) == 30
    chamadas = sorted(((c.destinos, c.data_ida, c.data_fim) for c, _ in _Fonte.chamadas), key=str)
    esperado = sorted(
        ((tuple(grupo), ini, f) for grupo in (europa[:15], europa[15:])
         for ini, f in ((D0, D0 + timedelta(days=30)), (D0 + timedelta(days=31), fim))),
        key=str,
    )
    assert chamadas == esperado
    assert all(c.origens == ("GRU", "VCP") and c.cabine == Cabine.EXECUTIVA for c, _ in _Fonte.chamadas)
    # orçamento passado ao adapter nunca passa do orçamento total
    assert all(0 < o <= svc.ORCAMENTO_FONTES_S for _, o in _Fonte.chamadas)


def test_fatiar_grupos_equilibrados_e_janelas_cobrem_o_intervalo():
    destinos = [f"A{chr(65 + i // 26)}{chr(65 + i % 26)}" for i in range(20)]
    consultas = svc.fatiar(["GRU"], destinos, D0, D0 + timedelta(days=121), Cabine.ECONOMICA)
    grupos = {c.destinos for c in consultas}
    assert sorted(len(g) for g in grupos) == [10, 10]
    janelas = sorted({(c.data_ida, c.data_fim) for c in consultas})
    assert len(janelas) == 4 and len(consultas) == 8
    assert janelas[0][0] == D0 and janelas[-1][1] == D0 + timedelta(days=121)
    for (_, fim_a), (ini_b, _) in zip(janelas, janelas[1:]):
        assert ini_b == fim_a + timedelta(days=1)
    assert all((f - i).days + 1 <= 31 for i, f in janelas)
    um = svc.fatiar(["GRU"], ["LIS"], D0, D0, Cabine.ECONOMICA)
    assert [(c.destinos, c.data_ida, c.data_fim) for c in um] == [(("LIS",), D0, D0)]


def test_concorrencia_maxima_4(cache, monkeypatch):
    estado = {"agora": 0, "max": 0}

    async def _lenta(consulta):
        estado["agora"] += 1
        estado["max"] = max(estado["max"], estado["agora"])
        await asyncio.sleep(0.05)
        estado["agora"] -= 1
        return ResultadoFonte()

    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_lenta))
    req = _req(data_fim=(D0 + timedelta(days=121)).isoformat())  # 2 grupos × 4 janelas
    asyncio.run(svc.explorar_destinos(req, _Sessao()))
    assert len(_Fonte.chamadas) == 8
    assert estado["max"] == svc.CONCORRENCIA_MAX


def test_orcamento_estourado_vira_falha_e_preserva_o_resto(cache, monkeypatch):
    monkeypatch.setattr(svc, "ORCAMENTO_FONTES_S", 0.6)
    monkeypatch.setattr(svc, "_FOLGA_CANCELAMENTO_S", 0.1)
    monkeypatch.setattr(svc, "_ORCAMENTO_MIN_CHAMADA_S", 0.1)

    async def _gerar(consulta):
        if consulta.data_ida == D0:  # primeira janela responde; a segunda trava
            return ResultadoFonte(ofertas=[_of(consulta.destinos[0], D0)])
        await asyncio.sleep(30)

    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_gerar))
    req = _req(regiao=None, destinos=["LIS"], data_fim=(D0 + timedelta(days=40)).isoformat())
    inicio = time.monotonic()
    r = asyncio.run(svc.explorar_destinos(req, _Sessao()))
    assert time.monotonic() - inicio < 3
    assert r.fontes_com_falha == ["fake"]
    assert [d.destino for d in r.destinos] == ["LIS"]
    assert cache == {}, "resultado com falha não pode ir para o cache"


# ── seats.aero com listas ────────────────────────────────────────────────────

class _Resp:
    def __init__(self, corpo, status=200, cota: Optional[str] = None):
        self._corpo, self.status_code = corpo, status
        self.headers = httpx.Headers({"X-RateLimit-Remaining": cota} if cota is not None else {})
        self.text = ""

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("erro", request=httpx.Request("GET", "http://x"), response=self)

    def json(self):
        return self._corpo


def _item(ident, origem, destino, dia=D0, source="flyingblue", milhas=50000, taxas=12345):
    route = {"Source": source}
    if origem:
        route["OriginAirport"] = origem
    if destino:
        route["DestinationAirport"] = destino
    return {"ID": ident, "Date": dia.isoformat(), "JAvailable": True, "JMileageCost": milhas,
            "JTotalTaxes": taxas, "TaxesCurrency": "USD", "JDirect": False, "Route": route}


def test_seats_aero_monta_listas_com_virgula_e_le_rota_do_item(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    chamadas: list[dict] = []

    async def _get(self, url, params=None, headers=None):
        chamadas.append(dict(params))
        return _Resp({"data": [
            _item("a", "VCP", "MAD"),
            _item("b", "GRU", "LIS", source="tap"),
            _item("c", "GRU", None),          # sem destino no Route: não pode virar "LIS,MAD"
            _item("d", None, "LIS"),          # sem origem no Route
            {**_item("e", "GRU", "LIS"), "Route": None},
        ], "hasMore": False}, cota="812")

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    consulta = ConsultaFonte(origens=("GRU", "VCP"), destinos=("LIS", "MAD"), data_ida=D0,
                             data_fim=D0 + timedelta(days=30), cabine=Cabine.EXECUTIVA)
    r = asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(consulta, orcamento_s=10))
    (p,) = chamadas
    assert p["origin_airport"] == "GRU,VCP" and p["destination_airport"] == "LIS,MAD"
    assert p["start_date"] == D0.isoformat() and p["end_date"] == (D0 + timedelta(days=30)).isoformat()
    assert p["cabin"] == "business"
    rotas = sorted((o.origem, o.destino, o.programa) for o in r.ofertas)
    assert rotas == [("GRU", "LIS", "tap"), ("VCP", "MAD", "flying_blue")]
    assert r.cota_restante == 812
    assert r.falha_parcial is True  # itens c, d, e descartados por falta de rota


def _capturar_params(monkeypatch) -> list[dict]:
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    chamadas: list[dict] = []

    async def _get(self, url, params=None, headers=None):
        chamadas.append(dict(params))
        return _Resp({"data": [_item("a", "GRU", "LIS", source="latam")], "hasMore": False}, cota="812")

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    return chamadas


def test_seats_aero_manda_sources_mapeado_e_em_ordem_estavel(cache, monkeypatch):
    chamadas = _capturar_params(monkeypatch)
    base = dict(origens=("GRU",), destinos=("LIS",), data_ida=D0, data_fim=D0, cabine=Cabine.EXECUTIVA)
    fontes = ("smiles", "latam_pass", "flying_blue", "aadvantage", "livelo", "programa_novo")
    asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(ConsultaFonte(**base, fontes=fontes), orcamento_s=10))
    asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(
        ConsultaFonte(**base, fontes=tuple(reversed(fontes))), orcamento_s=10))
    esperado = "american,flyingblue,latam,livelo,programa_novo,smiles"  # sem mapeamento: vai o próprio slug
    assert [c["sources"] for c in chamadas] == [esperado, esperado]
    assert seats_aero.sources_seats_aero(["latam_pass", "latam_pass"]) == "latam"


def test_seats_aero_sem_programas_nao_manda_sources(cache, monkeypatch):
    chamadas = _capturar_params(monkeypatch)
    consulta = ConsultaFonte(origens=("GRU",), destinos=("LIS",), data_ida=D0, data_fim=D0, cabine=Cabine.EXECUTIVA)
    asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(consulta, orcamento_s=10))
    assert "sources" not in chamadas[0]


def test_busca_nunca_manda_sources(cache, monkeypatch):
    from app.schemas.busca import BuscaRequest

    chamadas = _capturar_params(monkeypatch)
    req = BuscaRequest(origem="GRU", destino="LIS", data_ida=D0, cabine="executiva", programas=["smiles", "latam_pass"])
    asyncio.run(seats_aero.SeatsAeroAdapter().buscar(req))
    assert chamadas and all("sources" not in c for c in chamadas)


def test_explorar_passa_os_programas_para_a_fonte(client):
    r = client.post("/api/explorar", json=_body(programas=["smiles", "azul"]), headers=_headers())
    assert r.status_code == 200, r.text
    assert _Fonte.chamadas and all(c.fontes == ("azul", "smiles") for c, _ in _Fonte.chamadas)
    _Fonte.chamadas.clear()
    r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == 200, r.text
    assert _Fonte.chamadas and all(c.fontes == () for c, _ in _Fonte.chamadas)


def test_chave_de_cache_muda_com_os_programas():
    destinos = ["LIS", "MAD"]
    todos = svc._cache_key(_req(), destinos)
    smiles = svc._cache_key(_req(programas=["smiles"]), destinos)
    dois = svc._cache_key(_req(programas=["smiles", "latam_pass"]), destinos)
    dois_invertido = svc._cache_key(_req(programas=["latam_pass", "smiles"]), destinos)
    assert len({todos, smiles, dois}) == 3
    assert dois == dois_invertido


def test_programa_desconhecido_e_422(client):
    r = client.post("/api/explorar", json=_body(programas=["smiles", "inexistente"]), headers=_headers())
    assert r.status_code == 422
    assert "inexistente" in r.json()["detail"] and "smiles" not in r.json()["detail"]
    assert _Fonte.chamadas == []  # nada consultado


def test_programa_conhecido_pela_fonte_nao_consulta_o_banco(client, monkeypatch):
    from app.database import get_session
    import index

    validacoes: list[str] = []  # consultas de slug (WHERE slug IN ...), não as de cotação

    class _SessaoContada(_Sessao):
        async def execute(self, stmt, *a, **k):
            sql = str(stmt)
            if " IN " in sql:
                validacoes.append(sql)
            return await super().execute(stmt, *a, **k)

    async def _sessao():
        yield _SessaoContada()

    index.app.dependency_overrides[get_session] = _sessao
    monkeypatch.setattr(_Fonte, "programas_conhecidos", frozenset({"latam_pass"}))
    r = client.post("/api/explorar", json=_body(programas=["latam_pass"]), headers=_headers())
    assert r.status_code == 200, r.text
    assert validacoes == []  # slug do mapa da fonte: nada de banco
    r = client.post("/api/explorar", json=_body(programas=["latam_pass", "inexistente"]), headers=_headers())
    assert r.status_code == 422
    assert len(validacoes) == 1 and "slug" in validacoes[0]  # só o slug fora do mapa foi ao banco


def test_programa_so_no_banco_e_aceito(client):
    # "tap" não está no mapa da fonte falsa, mas está no banco (sessão falsa)
    r = client.post("/api/explorar", json=_body(programas=["tap"]), headers=_headers())
    assert r.status_code == 200, r.text


def test_seats_aero_conhece_os_slugs_do_mapa():
    assert {"smiles", "latam_pass", "livelo", "flying_blue"} <= seats_aero.SeatsAeroAdapter.programas_conhecidos


def test_seats_aero_rota_unica_mantem_fallback_do_route(monkeypatch):
    item = _item("a", None, None)
    consulta = ConsultaFonte(origens=("GRU",), destinos=("MIA",), data_ida=D0, data_fim=D0, cabine=Cabine.EXECUTIVA)
    (o,) = seats_aero.SeatsAeroAdapter()._parse({"data": [item]}, consulta)
    assert (o.origem, o.destino) == ("GRU", "MIA")


def test_seats_aero_lista_pagina_com_cursor_e_marca_truncado(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    monkeypatch.setattr(seats_aero, "_PAGINA", 1)
    chamadas: list[dict] = []

    async def _get(self, url, params=None, headers=None):
        chamadas.append(dict(params))
        n = len(chamadas)
        return _Resp({"data": [_item(f"id{n}", "GRU", "LIS")], "hasMore": True, "cursor": 100 + n},
                     cota=str(900 - n))

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    consulta = ConsultaFonte(origens=("GRU", "VCP"), destinos=("LIS", "MAD"), data_ida=D0, data_fim=D0,
                             cabine=Cabine.EXECUTIVA)
    r = asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(consulta))
    assert r.truncado is True and len(r.ofertas) == seats_aero._PAGINAS_MAX
    assert all(c["destination_airport"] == "LIS,MAD" for c in chamadas)
    assert chamadas[2]["cursor"] == 101 and chamadas[2]["skip"] == 2
    assert r.cota_restante == 900 - seats_aero._PAGINAS_MAX  # a menor (mais recente)


def test_explorar_ponta_a_ponta_com_seats_aero(client, cache, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "seats_aero")
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    params: list[dict] = []

    async def _get(self, url, params=None, headers=None, _p=params):
        _p.append(dict(params))
        destino = params["destination_airport"].split(",")[0]
        origem = params["origin_airport"].split(",")[-1]
        dia = date.fromisoformat(params["start_date"])
        return _Resp({"data": [_item(f"{destino}{dia}", origem, destino, dia=dia, source="smiles",
                                     milhas=20000, taxas=10000)], "hasMore": False},
                     cota=str(700 + len(_p)))

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    fim = D0 + timedelta(days=59)
    r = client.post("/api/explorar", json=_body(origens=["GRU", "VCP"], data_fim=fim.isoformat()), headers=_headers())
    assert r.status_code == 200, r.text
    assert len(params) == 4
    assert all(p["origin_airport"] == "GRU,VCP" and len(p["destination_airport"].split(",")) == 15 for p in params)
    corpo = r.json()
    assert corpo["fontes_consultadas"] == ["seats_aero"] and corpo["fontes_com_falha"] == []
    assert corpo["cota_restante"] == 701  # menor X-RateLimit-Remaining visto
    europa = [a.iata for a in REGIOES["europa"].aeroportos]
    assert {d["destino"] for d in corpo["destinos"]} == {europa[0], europa[15]}  # 1º de cada grupo
    lis = next(d for d in corpo["destinos"] if d["destino"] == "LIS")
    assert lis["cidade"] == "Lisboa" and lis["pais"] == "Portugal"
    # 20.000 milhas × R$16/milheiro + US$100 × 5,00 = 320 + 500
    assert Decimal(lis["melhor"]["custo_total_brl"]) == Decimal("820.00")
    assert lis["melhor"]["origem"] == "VCP" and lis["datas_com_disponibilidade"] == 2
    assert [p["data"] for p in lis["por_data"]] == [D0.isoformat(), (D0 + timedelta(days=31)).isoformat()]
    assert cache[seats_aero._COTA_KEY]["valor"] in range(701, 705)


# ── Agregação e ordenação ────────────────────────────────────────────────────

def test_agregacao_e_ordenacao():
    d1, d2, d3 = D0, D0 + timedelta(days=1), D0 + timedelta(days=2)
    ofertas = [
        _of("LIS", d3, custo="800", milhas=60000, programa="tap"),
        _of("LIS", d1, custo="500", milhas=30000, programa="tap"),
        _of("LIS", d1, custo="500", milhas=25000, programa="smiles"),     # empate em R$ → menor milhas
        _of("LIS", d2, custo=None, milhas=1000, programa="x_sem_valor"),  # sem valor
        _of("LIS", d2, custo="900", milhas=90000, programa="smiles"),     # com valor vence no dia
        _of("MAD", d2, custo="300", milhas=40000),
        _of("CDG", d2, custo=None, milhas=40000, programa="x"),
        _of("CDG", d1, custo=None, milhas=20000, programa="y"),
        _of("FCO", d1, custo=None, milhas=10000, programa="x"),
    ]
    resumos = svc.resumir(ofertas)
    assert [r.destino for r in resumos] == ["MAD", "LIS", "FCO", "CDG"]  # AMS (sem oferta) não aparece
    lis = resumos[1]
    assert lis.melhor.milhas == 25000 and lis.melhor.custo_total_brl == Decimal("500")
    assert lis.datas_com_disponibilidade == 3
    assert lis.programas == ["smiles", "tap", "x_sem_valor"]
    assert [p.data for p in lis.por_data] == [d1, d2, d3]
    assert [p.melhor.milhas for p in lis.por_data] == [25000, 90000, 60000]
    cdg = resumos[3]
    assert cdg.melhor is None  # nenhuma oferta com valor em R$
    assert [p.melhor.milhas for p in cdg.por_data] == [20000, 40000]


def _livelo(destino: str, dia: date, custo: str, milhas: int = 60000) -> Oferta:
    """Livelo no seats.aero: taxa zerada e não informada; o custo em R$ é só a passagem."""
    return _of(destino, dia, programa="livelo", milhas=milhas, taxas="0", custo=custo, taxas_informadas=False)


def test_livelo_parcial_mais_barata_nao_vence_completa_na_mesma_data():
    ofertas = [
        _livelo("MCO", D0, custo="900"),
        _of("MCO", D0, custo="1192", milhas=70000, programa="latam_pass"),
    ]
    (mco,) = svc.resumir(ofertas)
    assert mco.por_data[0].melhor.programa == "latam_pass"
    assert mco.melhor.programa == "latam_pass" and mco.melhor.custo_total_brl == Decimal("1192")


def test_parcial_so_e_o_melhor_quando_nao_ha_completo():
    d1, d2 = D0, D0 + timedelta(days=1)
    ofertas = [
        _livelo("MCO", d1, custo="700"),                      # só parcial nesta data → é o melhor dela
        _of("MCO", d2, custo="1500", programa="latam_pass"),  # completo mais caro vence no destino
        _of("MCO", d2, custo=None, milhas=1000, programa="x"),
    ]
    (mco,) = svc.resumir(ofertas)
    assert [p.melhor.programa for p in mco.por_data] == ["livelo", "latam_pass"]
    assert mco.melhor.programa == "latam_pass"


def test_destino_so_com_parcial_fica_entre_completos_e_sem_valor():
    ofertas = [
        _livelo("MCO", D0, custo="500"),                      # parcial mais barato de todos
        _of("MIA", D0, custo="2000", programa="latam_pass"),  # completo caro
        _of("JFK", D0, custo="1200", programa="smiles"),      # completo barato
        _of("ORD", D0, custo=None, milhas=1000, programa="x"),  # sem valor, poucas milhas
        _livelo("LAX", D0, custo="800"),
    ]
    resumos = svc.resumir(ofertas)
    assert [r.destino for r in resumos] == ["JFK", "MIA", "MCO", "LAX", "ORD"]
    mco = resumos[2]
    assert mco.melhor is not None and mco.melhor.taxas_informadas is False


def test_destino_fora_das_regioes_usa_airportsdata():
    (r,) = svc.resumir([_of("PDX", D0, custo="100")])
    assert r.cidade == "Portland" and r.pais == "US"


def test_explorar_filtra_programas_e_rotas_nao_pedidas(client, monkeypatch):
    def _gerar(consulta):
        return ResultadoFonte(ofertas=[
            _of("LIS", consulta.data_ida, programa="smiles"),
            _of("LIS", consulta.data_ida, programa="tap", milhas=5000),
            _of("MAD", consulta.data_ida, programa="azul"),
            _of("NRT", consulta.data_ida, programa="smiles"),               # destino não consultado
            _of("LIS", consulta.data_ida, programa="smiles", origem="CNF"),  # origem não pedida
        ])

    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_gerar))
    r = client.post("/api/explorar", json=_body(regiao=None, destinos=["LIS", "MAD"], programas=["smiles", "azul"]),
                    headers=_headers())
    assert r.status_code == 200, r.text
    destinos = r.json()["destinos"]
    assert [d["destino"] for d in destinos] == ["MAD", "LIS"]  # azul 15/milheiro < smiles 16
    assert all(p == "smiles" for p in destinos[1]["programas"])
    assert all(d["melhor"]["origem"] == "GRU" for d in destinos)
    assert client.logs[0][1] == 2  # type: ignore[attr-defined]


def test_resposta_segue_o_contrato(client, monkeypatch):
    monkeypatch.setattr(_Fonte, "gerar", staticmethod(lambda c: ResultadoFonte(ofertas=[_of("LIS", c.data_ida)])))
    r = client.post("/api/explorar", json=_body(origens=["GRU", "VCP"]), headers=_headers())
    corpo = r.json()
    assert set(corpo) == {"origens", "regiao", "destinos_consultados", "data_ida", "data_fim", "cabine",
                          "cache_hit", "fontes_consultadas", "fontes_com_falha", "fontes_truncadas",
                          "cota_restante", "destinos"}
    assert corpo["origens"] == ["GRU", "VCP"] and corpo["regiao"] == "europa" and corpo["cota_restante"] is None
    (d,) = corpo["destinos"]
    assert set(d) == {"destino", "cidade", "pais", "melhor", "datas_com_disponibilidade", "programas", "por_data"}
    assert set(d["por_data"][0]) == {"data", "melhor"}
    assert d["melhor"]["sentido"] == "ida" and Decimal(d["melhor"]["custo_total_brl"]) == Decimal("260.00")


# ── Cache, falha parcial, truncamento ────────────────────────────────────────

def test_resultado_completo_vai_para_o_cache_e_volta_como_hit(client, cache, monkeypatch):
    monkeypatch.setattr(_Fonte, "gerar", staticmethod(lambda c: ResultadoFonte(ofertas=[_of("LIS", c.data_ida)])))
    body = _body(origens=["VCP", "GRU"])
    primeira = client.post("/api/explorar", json=body, headers=_headers()).json()
    assert primeira["cache_hit"] is False
    (key,) = cache
    assert key.startswith("explorar:v2:")
    n = len(_Fonte.chamadas)
    segunda = client.post("/api/explorar", json=_body(origens=["GRU", "VCP"]), headers=_headers()).json()
    assert segunda["cache_hit"] is True and len(_Fonte.chamadas) == n  # ordem das origens não muda a chave
    assert segunda["destinos"] == primeira["destinos"]
    assert len(client.logs) == 1  # type: ignore[attr-defined]  # cache hit não grava log


def test_cache_invalido_conta_como_miss(client, cache, monkeypatch):
    req = _req()
    key = svc._cache_key(req, req.destinos_efetivos)
    for entrada in ([], {"destinos": "x"}, {"destinos": [], "fontes_consultadas": []},
                    {"destinos": [{"lixo": 1}], "fontes_consultadas": ["fake"]}):
        cache[key] = entrada
        r = client.post("/api/explorar", json=_body(), headers=_headers())
        assert r.status_code == 200 and r.json()["cache_hit"] is False


@pytest.mark.parametrize("falha", [
    ResultadoFonte(ofertas=[], falha_parcial=True),
    FonteErroHTTP(503),
])
def test_falha_parcial_nao_cacheia(client, cache, monkeypatch, falha):
    def _gerar(consulta):
        if consulta.data_ida == D0:
            return ResultadoFonte(ofertas=[_of("LIS", D0)])
        return falha

    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_gerar))
    r = client.post("/api/explorar", json=_body(data_fim=(D0 + timedelta(days=40)).isoformat()), headers=_headers())
    corpo = r.json()
    assert r.status_code == 200 and corpo["fontes_com_falha"] == ["fake"]
    assert [d["destino"] for d in corpo["destinos"]] == ["LIS"]
    assert cache == {}


def test_truncado_propaga_e_cacheia_com_a_marca(client, monkeypatch):
    def _gerar(consulta):
        return ResultadoFonte(ofertas=[_of(consulta.destinos[0], consulta.data_ida)],
                              truncado=consulta.data_ida == D0)

    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_gerar))
    body = _body(data_fim=(D0 + timedelta(days=40)).isoformat())
    r = client.post("/api/explorar", json=body, headers=_headers()).json()
    assert r["fontes_truncadas"] == ["fake"] and r["fontes_com_falha"] == []
    r2 = client.post("/api/explorar", json=body, headers=_headers()).json()
    assert r2["cache_hit"] is True and r2["fontes_truncadas"] == ["fake"]


def test_sem_fonte_configurada_503(client, cache, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "nao_existe")
    r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == 503 and cache == {}


def test_log_grava_origens_e_regiao_ou_destinos(monkeypatch):
    from app.api import explorar as api_mod

    adicionados: list = []

    class _S:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        def add(self, obj):
            adicionados.append(obj)

        async def commit(self):
            pass

    monkeypatch.setattr(api_mod, "AsyncSessionLocal", lambda: _S())
    asyncio.run(api_mod._gravar_log(_req(origens=["GRU", "VCP"]), None, 7))
    asyncio.run(api_mod._gravar_log(_req(regiao=None, destinos=["LIS", "MAD"]), None, 0))
    assert [(x.origem, x.destino, x.total_ofertas) for x in adicionados] == [
        ("GRU,VCP", "europa", 7), ("GRU", "LIS,MAD", 0),
    ]


def test_falha_no_log_nao_derruba_o_explorar_e_avisa(client, monkeypatch, caplog):
    from app.api import explorar as api_mod

    async def _quebra(*a):
        raise RuntimeError("banco fora")

    monkeypatch.setattr(api_mod, "_gravar_log", _quebra)
    with caplog.at_level(logging.WARNING, logger="app.api.explorar"):
        assert client.post("/api/explorar", json=_body(), headers=_headers()).status_code == 200
    assert any("buscas_log falhou" in m and "banco fora" in m for m in caplog.messages)


# ── Cota diária da fonte ─────────────────────────────────────────────────────

@pytest.mark.parametrize("cota,status", [(99, 429), (0, 429), (100, 200), (None, 200)])
def test_cota_baixa_bloqueia_o_explorar(client, monkeypatch, cota, status):
    monkeypatch.setattr(_Fonte, "cota", cota)
    r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == status, r.text
    if status == 429:
        assert r.json()["detail"] == (
            "Cota diária da fonte quase no fim; a exploração fica bloqueada para preservar "
            "as cotações. Tente após 21h (horário de Brasília)."
        )
        assert int(r.headers["Retry-After"]) > 0
        assert _Fonte.chamadas == []
    else:
        assert r.json()["cota_restante"] == cota


def test_cota_baixa_ainda_serve_resultado_em_cache(client, monkeypatch):
    # Resultado em cache não gasta cota da fonte: não deve ser recusado.
    primeira = client.post("/api/explorar", json=_body(), headers=_headers())
    assert primeira.status_code == 200, primeira.text
    chamadas_antes = len(_Fonte.chamadas)
    monkeypatch.setattr(_Fonte, "cota", 1)
    r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == 200, r.text
    assert r.json()["cache_hit"] is True
    assert r.json()["cota_restante"] == 1
    assert len(_Fonte.chamadas) == chamadas_antes
    # Pedido diferente (sem cache) continua bloqueado.
    outro = client.post("/api/explorar", json=_body(regiao="eua"), headers=_headers())
    assert outro.status_code == 429


def test_cota_baixa_nao_bloqueia_a_busca(client, monkeypatch):
    monkeypatch.setattr(_Fonte, "cota", 1)
    assert client.post("/api/explorar", json=_body(), headers=_headers()).status_code == 429
    r = client.post("/api/busca", json={"origem": "GRU", "destino": "MIA", "data_ida": D0.isoformat()},
                    headers=_headers())
    assert r.status_code == 200, r.text
    assert r.json()["total"] == 1


def test_cota_gravada_pelo_seats_aero_bloqueia_explorar_e_nao_a_busca(client, cache, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "seats_aero")
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")

    async def _get(self, url, params=None, headers=None):
        return _Resp({"data": [_item("a", "GRU", "MIA", source="smiles")], "hasMore": False}, cota="42")

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    busca = {"origem": "GRU", "destino": "MIA", "data_ida": D0.isoformat(), "cabine": "executiva"}
    assert client.post("/api/busca", json=busca, headers=_headers()).status_code == 200
    assert cache[seats_aero._COTA_KEY]["valor"] == 42
    assert client.post("/api/explorar", json=_body(), headers=_headers()).status_code == 429
    assert client.post("/api/busca", json=busca, headers=_headers()).status_code == 200


def test_cota_lida_do_header_e_gravada_com_timestamp(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")

    async def _get(self, url, params=None, headers=None):
        return _Resp({"data": [], "hasMore": False}, cota="812")

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    consulta = ConsultaFonte(origens=("GRU",), destinos=("LIS",), data_ida=D0, data_fim=D0, cabine=Cabine.ECONOMICA)
    r = asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(consulta))
    assert r.cota_restante == 812
    gravado = cache[seats_aero._COTA_KEY]
    assert gravado["valor"] == 812
    assert datetime.fromisoformat(gravado["em"]).tzinfo is not None
    assert asyncio.run(seats_aero.ler_cota_restante()) == 812
    assert asyncio.run(seats_aero.SeatsAeroAdapter().cota_restante()) == 812


def test_cota_lida_mesmo_quando_a_primeira_pagina_falha(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")

    async def _get(self, url, params=None, headers=None):
        return _Resp({"erro": "limite"}, status=429, cota="0")

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    consulta = ConsultaFonte(origens=("GRU",), destinos=("LIS",), data_ida=D0, data_fim=D0, cabine=Cabine.ECONOMICA)
    with pytest.raises(FonteErroHTTP):
        asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(consulta))
    assert cache[seats_aero._COTA_KEY]["valor"] == 0


def test_cota_lida_no_detalhe_de_voos(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")

    async def _get(self, url, params=None, headers=None):
        return _Resp({"data": []}, cota="333")

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    assert asyncio.run(seats_aero.SeatsAeroAdapter().detalhar_voos("GRU", "MIA", D0.isoformat(), "economica", "")) == []
    assert cache[seats_aero._COTA_KEY]["valor"] == 333


def test_falha_do_redis_na_cota_e_ignorada(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")

    async def _quebra(*a, **k):
        raise RuntimeError("redis fora")

    async def _get(self, url, params=None, headers=None):
        return _Resp({"data": [_item("a", "GRU", "LIS")], "hasMore": False}, cota="500")

    monkeypatch.setattr(seats_aero, "cache_set", _quebra)
    monkeypatch.setattr(seats_aero, "cache_get", _quebra)
    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    consulta = ConsultaFonte(origens=("GRU",), destinos=("LIS",), data_ida=D0, data_fim=D0, cabine=Cabine.EXECUTIVA)
    r = asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(consulta))
    assert len(r.ofertas) == 1 and r.cota_restante == 500
    assert asyncio.run(seats_aero.ler_cota_restante()) == 500  # vale a memória da instância


def test_cota_de_antes_do_reset_nao_vale(cache, monkeypatch):
    ontem = datetime.now(timezone.utc) - timedelta(days=1)
    cache[seats_aero._COTA_KEY] = {"valor": 5, "em": ontem.isoformat()}
    assert asyncio.run(seats_aero.ler_cota_restante()) is None
    cache[seats_aero._COTA_KEY] = {"valor": "5", "em": datetime.now(timezone.utc).isoformat()}
    assert asyncio.run(seats_aero.ler_cota_restante()) is None  # formato inválido
    cache[seats_aero._COTA_KEY] = {"valor": 5, "em": datetime.now(timezone.utc).isoformat()}
    assert asyncio.run(seats_aero.ler_cota_restante()) == 5


@pytest.mark.parametrize("bruto,esperado", [("812", 812), (" 7 ", 7), ("-1", None), ("x", None), (None, None)])
def test_cota_do_header(bruto, esperado):
    assert seats_aero._cota_do_header(_Resp({}, cota=bruto)) == esperado
    assert seats_aero._cota_do_header(object()) is None  # resposta sem headers


# ── Rate limit ───────────────────────────────────────────────────────────────

def test_rate_limit_explorar_6_por_minuto_sem_mudar_busca(client, monkeypatch):
    from app.middleware import rate_limit

    contagem = {"v": 7}

    async def _incr(key, ttl):
        return contagem["v"]

    monkeypatch.setattr(rate_limit, "cache_incr", _incr)
    r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == 429 and r.headers["Retry-After"] == "60"
    busca = client.post("/api/busca", json={"origem": "GRU", "destino": "MIA", "data_ida": D0.isoformat()},
                        headers=_headers())
    assert busca.status_code == 200 and busca.headers["X-RateLimit-Limit"] == "30"
    contagem["v"] = 6
    r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == 200 and r.headers["X-RateLimit-Limit"] == "6"
    assert rate_limit._limite("trips", True) == 30 and rate_limit._limite("trips", False) == 10
    assert rate_limit._limite("busca", False) == 10


# ── Regiões ──────────────────────────────────────────────────────────────────

def test_get_regioes_publico(client):
    r = client.get("/api/regioes")
    assert r.status_code == 200
    assert "max-age" in r.headers.get("Cache-Control", "")
    corpo = r.json()
    assert [x["slug"] for x in corpo] == ["europa", "eua", "canada", "mexico_caribe", "america_do_sul",
                                         "oriente_medio", "asia", "africa", "oceania"]
    europa = corpo[0]
    assert europa["nome"] == "Europa"
    assert {"iata": "LIS", "cidade": "Lisboa", "pais": "Portugal"} in europa["aeroportos"]


def test_regioes_curadas_validas():
    from app.data.aeroportos import dados_iata
    base = dados_iata()
    for regiao in REGIOES.values():
        iatas = [a.iata for a in regiao.aeroportos]
        assert 0 < len(iatas) <= MAX_AEROPORTOS_POR_REGIAO, regiao.slug
        assert len(set(iatas)) == len(iatas), regiao.slug
        for a in regiao.aeroportos:
            assert len(a.iata) == 3 and a.iata.isascii() and a.iata.isalpha() and a.iata.isupper(), a
            assert a.iata in base, f"{a.iata} não existe no airportsdata"
            assert a.cidade and a.pais, a
    for iata in ("LIS", "OPO", "MAD", "BCN", "CDG", "ORY", "FCO", "MXP", "LHR", "AMS", "FRA", "MUC",
                 "ZRH", "VIE", "ATH", "IST"):
        assert iata in {a.iata for a in REGIOES["europa"].aeroportos}
    for iata in ("MIA", "MCO", "FLL", "JFK", "EWR", "BOS", "IAD", "ATL", "ORD", "DFW", "IAH", "LAX",
                 "SFO", "LAS", "SEA"):
        assert iata in {a.iata for a in REGIOES["eua"].aeroportos}


# ── Revisão Codex: cancelamento, prazo total, cota mínima do dia, formato ─────

def test_cancelar_o_explorar_cancela_as_chamadas_da_fonte(cache, monkeypatch):
    estado = {"iniciadas": 0, "canceladas": 0, "terminadas": 0}

    async def _gerar(consulta):
        estado["iniciadas"] += 1
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            estado["canceladas"] += 1
            raise
        estado["terminadas"] += 1
        return ResultadoFonte()

    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_gerar))
    req = _req(data_fim=(D0 + timedelta(days=121)).isoformat())  # 8 chamadas, 4 por vez

    async def _rodar():
        tarefa = asyncio.create_task(svc.explorar_destinos(req, _Sessao()))
        await asyncio.sleep(0.1)
        tarefa.cancel()
        with pytest.raises(asyncio.CancelledError):
            await tarefa
        return [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]

    assert asyncio.run(_rodar()) == [], "nenhuma chamada à fonte pode sobrar rodando"
    assert estado == {"iniciadas": 4, "canceladas": 4, "terminadas": 0}
    assert len(_Fonte.chamadas) == 4  # as outras 4 nem começaram


def _rapida(consulta):
    return ResultadoFonte(ofertas=[_of("LIS", consulta.data_ida)])


def test_valoracao_lenta_responde_504(client, cache, monkeypatch):
    monkeypatch.setattr(svc, "PRAZO_TOTAL_S", 4.5)  # valoração fica com ~0,5 s
    monkeypatch.setattr(svc, "_ORCAMENTO_MIN_CHAMADA_S", 0.1)
    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_rapida))

    async def _lenta(session, ofertas):
        await asyncio.sleep(5)
        return ofertas

    monkeypatch.setattr(svc, "valorar_ofertas", _lenta)
    inicio = time.monotonic()
    r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == 504
    assert r.json()["detail"] == svc.MSG_PRAZO_VALORACAO and "tempo limite" in r.json()["detail"]
    assert time.monotonic() - inicio < 2.5
    assert len(_Fonte.chamadas) > 0
    assert cache == {} and client.logs == []  # type: ignore[attr-defined]


def test_cache_set_lento_nao_segura_a_resposta(client, cache, monkeypatch):
    monkeypatch.setattr(svc, "CACHE_TIMEOUT_S", 0.2)
    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_rapida))

    async def _set_lento(key, value, ttl=900):
        await asyncio.sleep(5)

    monkeypatch.setattr(svc, "cache_set", _set_lento)
    inicio = time.monotonic()
    r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == 200 and time.monotonic() - inicio < 2
    assert len(client.logs) == 1  # type: ignore[attr-defined]


def test_log_pulado_sem_tempo_no_prazo(client, cache, monkeypatch, caplog):
    monkeypatch.setattr(svc, "PRAZO_TOTAL_S", 0.9)
    monkeypatch.setattr(svc, "RESERVA_POS_VALORACAO_S", 0.0)
    monkeypatch.setattr(svc, "_ORCAMENTO_MIN_CHAMADA_S", 0.1)
    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_rapida))
    with caplog.at_level(logging.WARNING, logger="app.api.explorar"):
        r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == 200
    assert client.logs == []  # type: ignore[attr-defined]
    assert any("pulado" in m for m in caplog.messages)


def test_log_lento_respeita_o_prazo_e_avisa(client, cache, monkeypatch, caplog):
    from app.api import explorar as api_mod

    monkeypatch.setattr(svc, "PRAZO_TOTAL_S", 2.5)
    monkeypatch.setattr(svc, "RESERVA_POS_VALORACAO_S", 0.0)
    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_rapida))

    async def _log_lento(*a):
        await asyncio.sleep(10)

    monkeypatch.setattr(api_mod, "_gravar_log", _log_lento)
    inicio = time.monotonic()
    with caplog.at_level(logging.WARNING, logger="app.api.explorar"):
        r = client.post("/api/explorar", json=_body(), headers=_headers())
    assert r.status_code == 200
    assert time.monotonic() - inicio < 2.5  # min(5, restante - 1) ≈ 1,5 s
    assert any("buscas_log falhou (TimeoutError)" in m for m in caplog.messages)


def test_cota_maior_no_mesmo_dia_nao_sobrescreve(cache):
    agora = datetime.now(timezone.utc)
    cache[seats_aero._COTA_KEY] = {"valor": 100, "em": agora.isoformat()}
    asyncio.run(seats_aero.registrar_cota_restante(150))  # chamada que começou antes e terminou depois
    assert cache[seats_aero._COTA_KEY]["valor"] == 100
    asyncio.run(seats_aero.registrar_cota_restante(100))
    assert cache[seats_aero._COTA_KEY]["valor"] == 100
    asyncio.run(seats_aero.registrar_cota_restante(80))
    assert cache[seats_aero._COTA_KEY]["valor"] == 80
    assert asyncio.run(seats_aero.ler_cota_restante()) == 80


@pytest.mark.parametrize("anterior", [
    {"valor": 5, "em": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()},  # dia anterior
    {"valor": "5", "em": datetime.now(timezone.utc).isoformat()},                        # inválido
    None,
])
def test_cota_do_dia_anterior_e_substituida(cache, anterior):
    if anterior is not None:
        cache[seats_aero._COTA_KEY] = anterior
    asyncio.run(seats_aero.registrar_cota_restante(800))
    assert cache[seats_aero._COTA_KEY]["valor"] == 800
    assert asyncio.run(seats_aero.ler_cota_restante()) == 800


def test_cota_em_memoria_tambem_guarda_o_minimo_do_dia(cache, monkeypatch):
    async def _quebra(*a, **k):
        raise RuntimeError("redis fora")

    monkeypatch.setattr(seats_aero, "cache_get", _quebra)
    monkeypatch.setattr(seats_aero, "cache_set", _quebra)
    asyncio.run(seats_aero.registrar_cota_restante(90))
    asyncio.run(seats_aero.registrar_cota_restante(120))
    assert asyncio.run(seats_aero.ler_cota_restante()) == 90


def test_rate_limit_explorar_e_por_usuario(client, monkeypatch):
    from app.middleware import rate_limit

    contadores: dict[str, int] = {}

    async def _incr(key, ttl):
        contadores[key] = contadores.get(key, 0) + 1
        return contadores[key]

    monkeypatch.setattr(rate_limit, "cache_incr", _incr)
    monkeypatch.setattr(rate_limit, "time", types.SimpleNamespace(time=lambda: 1_800_000_000.0))  # minuto fixo
    ana, bia, caio = (str(uuid.uuid4()) for _ in range(3))

    def _post(sub, ip):
        return client.post("/api/explorar", json=_body(),
                           headers={**_headers(sub=sub), "x-forwarded-for": ip}).status_code

    # dois usuários no mesmo IP: 6 para cada um
    for _ in range(6):
        assert _post(ana, "10.0.0.1") == 200
        assert _post(bia, "10.0.0.1") == 200
    assert _post(ana, "10.0.0.1") == 429
    assert _post(bia, "10.0.0.1") == 429
    # o mesmo usuário em dois IPs divide os 6
    for i in range(6):
        assert _post(caio, f"10.0.0.{2 + i % 2}") == 200
    assert _post(caio, "10.0.0.3") == 429
    assert _post(caio, "10.0.0.9") == 429
    # busca continua por IP, como antes
    client.post("/api/busca", json={"origem": "GRU", "destino": "MIA", "data_ida": D0.isoformat()},
                headers={**_headers(sub=ana), "x-forwarded-for": "10.0.0.1"})
    minuto = int(1_800_000_000 // 60)
    assert contadores[f"ratelimit:busca:10.0.0.1:{minuto}"] == 1
    assert contadores[f"ratelimit:explorar:u:{ana}:{minuto}"] == 7
    # sem token válido, o explorar cai no IP
    r = client.post("/api/explorar", json=_body(), headers={"x-forwarded-for": "10.0.0.5"})
    assert r.status_code == 401 and contadores[f"ratelimit:explorar:10.0.0.5:{minuto}"] == 1


@pytest.mark.parametrize("corpo", [{"hasMore": False}, {"data": None}, {"data": {"x": 1}}])
def test_seats_aero_sem_lista_data_na_primeira_pagina_falha(client, monkeypatch, corpo):
    from app.services import orquestrador

    monkeypatch.setattr(settings, "fontes_disponibilidade", "seats_aero")
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    gravado: dict = {}

    async def _set(key, value, ttl=900):
        gravado[key] = value

    async def _get_cache(key):
        return None

    monkeypatch.setattr(orquestrador, "cache_set", _set)
    monkeypatch.setattr(orquestrador, "cache_get", _get_cache)

    async def _get(self, url, params=None, headers=None):
        return _Resp(corpo)

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    consulta = ConsultaFonte(origens=("GRU",), destinos=("MIA",), data_ida=D0, data_fim=D0, cabine=Cabine.ECONOMICA)
    with pytest.raises(ValueError):
        asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(consulta))
    # /api/busca: a fonte entra como falha e nada vai para o cache
    r = client.post("/api/busca", json={"origem": "GRU", "destino": "MIA", "data_ida": D0.isoformat()},
                    headers=_headers())
    assert r.status_code == 200 and r.json()["fontes_com_falha"] == ["seats_aero"]
    assert gravado == {}


def test_seats_aero_sem_lista_data_em_pagina_seguinte_vira_parcial(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    n = {"v": 0}

    async def _get(self, url, params=None, headers=None):
        n["v"] += 1
        if n["v"] == 1:
            return _Resp({"data": [_item("a", "GRU", "LIS")], "hasMore": True, "cursor": 7})
        return _Resp({"hasMore": False})

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    consulta = ConsultaFonte(origens=("GRU",), destinos=("LIS",), data_ida=D0, data_fim=D0, cabine=Cabine.EXECUTIVA)
    r = asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(consulta))
    assert n["v"] == 2 and len(r.ofertas) == 1 and r.falha_parcial is True


def test_item_sem_rota_em_modo_lista_marca_falha_parcial(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    itens = [_item("a", "GRU", "LIS")]

    async def _get(self, url, params=None, headers=None):
        return _Resp({"data": itens, "hasMore": False})

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    lista = ConsultaFonte(origens=("GRU",), destinos=("LIS", "MAD"), data_ida=D0, data_fim=D0, cabine=Cabine.EXECUTIVA)
    r = asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(lista))
    assert len(r.ofertas) == 1 and r.falha_parcial is False  # tudo com rota: completo
    itens.append(_item("b", "GRU", None))
    r = asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(lista))
    assert len(r.ofertas) == 1 and r.falha_parcial is True
    # rota única: Route incompleto usa o aeroporto pedido e não é descarte
    unica = ConsultaFonte(origens=("GRU",), destinos=("LIS",), data_ida=D0, data_fim=D0, cabine=Cabine.EXECUTIVA)
    r = asyncio.run(seats_aero.SeatsAeroAdapter().buscar_varios(unica))
    assert len(r.ofertas) == 2 and r.falha_parcial is False


def test_descarta_fora_do_periodo_e_repetidas_entre_janelas(client, cache, monkeypatch):
    fim = D0 + timedelta(days=40)  # 2 janelas

    def _gerar(consulta):
        return ResultadoFonte(ofertas=[
            _of("LIS", D0 + timedelta(days=35)),  # a mesma oferta vem nas duas janelas
            _of("LIS", D0 - timedelta(days=1)),   # antes do período
            _of("LIS", fim + timedelta(days=1)),  # depois do período
        ])

    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_gerar))
    r = client.post("/api/explorar", json=_body(regiao=None, destinos=["LIS"], data_fim=fim.isoformat()),
                    headers=_headers())
    assert r.status_code == 200 and len(_Fonte.chamadas) == 2
    (lis,) = r.json()["destinos"]
    assert [p["data"] for p in lis["por_data"]] == [(D0 + timedelta(days=35)).isoformat()]
    assert client.logs[0][1] == 1  # type: ignore[attr-defined]


def test_repetidas_fica_a_vista_mais_recente():
    antiga, nova = _of("LIS", D0), _of("LIS", D0)
    antiga.atualizado_em = datetime(2026, 1, 1, tzinfo=timezone.utc)
    nova.atualizado_em = datetime(2026, 1, 2, tzinfo=timezone.utc)
    outra = _of("LIS", D0, milhas=9999)  # milhas diferentes: não é repetida
    r = svc.no_periodo_sem_repetidas([antiga, nova, outra], D0, D0)
    assert len(r) == 2 and nova in r and antiga not in r
