"""
Conexões em bilhete separado (POST /api/conexoes): validação, hubs automáticos,
consultas à fonte (agrupamento), combinação, ordenação, cache, cota, prazo e
falha parcial. Sem rede, banco ou Redis reais: reaproveita os fakes do explorar.
"""
import asyncio
import time
from datetime import timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from tests.test_explorar import D0, HOJE, _Fonte, _headers, _of, _Sessao, cache  # noqa: F401 — fixture
from app.adapters.base import FonteErroHTTP, ResultadoFonte
from app.config import settings
from app.data.regioes import REGIOES
from app.schemas.conexoes import ConexoesRequest
from app.services import conexoes as csvc
from app.services import explorar as exp

# Hubs curados dos EUA sem o LAX, na ordem curada (29 aeroportos).
EUA_SEM_LAX = [a.iata for a in REGIOES["eua"].aeroportos if a.iata != "LAX"]


@pytest.fixture
def amb(cache, monkeypatch):
    """Ambiente do explorar mais o cache falso também no serviço de conexões."""
    async def _get(key):
        return cache.get(key)

    async def _set(key, value, ttl=900):
        cache[key] = value
        return True

    monkeypatch.setattr(csvc, "cache_get", _get)
    monkeypatch.setattr(csvc, "cache_set", _set)
    return cache


@pytest.fixture
def client(amb, monkeypatch):
    import index
    from app.api import conexoes as api_mod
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
    base = {"origens": ["GRU"], "destino": "LAX", "data_ida": D0.isoformat(), "cabine": "economica",
            "hubs": ["DFW"]}
    base.update(extra)
    return {k: v for k, v in base.items() if v is not None}


def _req(**extra) -> ConexoesRequest:
    return ConexoesRequest(**_body(**extra))


def _fonte_com(monkeypatch, *ofertas, truncar: bool = False) -> None:
    """A fonte falsa devolve, de cada consulta, só as ofertas da rota e das datas pedidas."""
    def _gerar(c):
        return ResultadoFonte(
            ofertas=[o.model_copy() for o in ofertas
                     if o.origem in c.origens and o.destino in c.destinos and c.data_ida <= o.data_ida <= c.data_fim],
            truncado=truncar,
        )

    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_gerar))


def _post(client, **extra):
    return client.post("/api/conexoes", json=_body(**extra), headers=_headers())


def _dia(n: int):
    return D0 + timedelta(days=n)


# Cotações da sessão falsa: smiles 16, azul 15, tap 40 (R$ por milheiro); taxas em BRL.
# Direto GRU→LAX: 200k smiles + 500 = 3.700; GRU→DFW: 80k smiles + 300 = 1.580;
# DFW→LAX: 20k azul + 100 = 400.
def _direto(dia=D0, **kw):
    return _of("LAX", dia, programa="smiles", milhas=200000, taxas="500", **kw)


def _t1(dia=D0, hub="DFW", **kw):
    kw.setdefault("programa", "smiles")
    kw.setdefault("milhas", 80000)
    kw.setdefault("taxas", "300")
    return _of(hub, dia, **kw)


def _t2(dia=D0, hub="DFW", **kw):
    kw.setdefault("programa", "azul")
    kw.setdefault("milhas", 20000)
    kw.setdefault("taxas", "100")
    return _of("LAX", dia, origem=hub, **kw)


# ── Combinação básica ────────────────────────────────────────────────────────

def test_combinacao_basica_mais_barata_que_o_direto(client, monkeypatch):
    _fonte_com(monkeypatch, _direto(), _t1(), _t1(programa="tap", milhas=80000), _t2())
    r = _post(client)
    assert r.status_code == 200, r.text
    corpo = r.json()
    assert set(corpo) == {"origens", "destino", "data_ida", "data_fim", "cabine", "dias_conexao", "hubs",
                          "direto_por_data", "melhor_direto", "combinacoes", "fontes_com_falha", "truncado",
                          "antigas_descartadas", "cache_hit", "cota_restante"}
    assert corpo["data_fim"] == D0.isoformat() and corpo["dias_conexao"] == 1  # padrões
    assert corpo["hubs"] == [{"iata": "DFW", "cidade": "Dallas", "pais": "Estados Unidos"}]
    assert corpo["fontes_com_falha"] == [] and corpo["truncado"] is False and corpo["cache_hit"] is False
    assert Decimal(corpo["melhor_direto"]["custo_total_brl"]) == Decimal("3700")
    assert [o["data_ida"] for o in corpo["direto_por_data"]] == [D0.isoformat()]

    (c,) = corpo["combinacoes"]
    assert set(c) == {"hub", "data_ida", "dias_conexao", "trecho1", "trecho2", "custo_total_brl",
                      "taxas_informadas", "direto_mesmo_dia_brl", "economia_brl", "economia_percentual"}
    assert (c["hub"], c["data_ida"], c["dias_conexao"]) == ("DFW", D0.isoformat(), 0)
    assert c["trecho1"]["programa"] == "smiles"  # smiles (1.580) vence tap (3.500) no trecho 1
    assert (c["trecho1"]["origem"], c["trecho1"]["destino"]) == ("GRU", "DFW")
    assert (c["trecho2"]["origem"], c["trecho2"]["destino"]) == ("DFW", "LAX")
    assert Decimal(c["custo_total_brl"]) == Decimal("1980")
    assert Decimal(c["direto_mesmo_dia_brl"]) == Decimal("3700")
    assert Decimal(c["economia_brl"]) == Decimal("1720")
    assert c["economia_percentual"] == 46.5  # 1.720 / 3.700
    assert c["taxas_informadas"] is True
    assert client.logs[0][1] == 4  # type: ignore[attr-defined]  # ofertas consideradas


def test_combinar_economia_negativa_sem_direto_no_dia_e_melhor_origem():
    req = _req(origens=["GRU", "VCP"], data_fim=_dia(1).isoformat(), dias_conexao=0)
    ofertas = [
        _of("LAX", D0, custo="1000"),                        # direto barato no dia D0
        _of("DFW", D0, custo="900"), _of("LAX", D0, origem="DFW", custo="400"),
        _of("DFW", _dia(1), custo="700"),                    # D+1 sem direto no mesmo dia
        _of("DFW", _dia(1), origem="VCP", custo="500"),      # VCP é a melhor origem em D+1
        _of("LAX", _dia(1), origem="DFW", custo="300"),
    ]
    direto_por_data, melhor, combos = csvc.combinar(ofertas, req, ["DFW"])
    assert [o.data_ida for o in direto_por_data] == [D0] and melhor.custo_total_brl == Decimal("1000")
    por_dia = {c.data_ida: c for c in combos}
    caro = por_dia[D0]
    assert caro.custo_total_brl == Decimal("1300") and caro.economia_brl == Decimal("-300")
    assert caro.economia_percentual == -30.0
    sem_direto = por_dia[_dia(1)]
    assert sem_direto.trecho1.origem == "VCP" and sem_direto.custo_total_brl == Decimal("800")
    assert sem_direto.direto_mesmo_dia_brl is None and sem_direto.economia_brl is None
    assert sem_direto.economia_percentual is None
    assert [c.data_ida for c in combos] == [_dia(1), D0]  # menor total primeiro


# ── Dias de conexão ──────────────────────────────────────────────────────────

@pytest.mark.parametrize("dias_conexao,offset_t2,esperado", [
    (0, 0, [0]),
    (0, 1, []),      # 2º trecho no dia seguinte só entra com dias_conexao >= 1
    (1, 1, [1]),
    (1, 2, []),
    (2, 2, [2]),     # pernoite no hub
    (2, 1, [1]),
])
def test_trecho2_dentro_dos_dias_de_conexao(client, monkeypatch, dias_conexao, offset_t2, esperado):
    _fonte_com(monkeypatch, _t1(), _t2(dia=_dia(offset_t2)))
    r = _post(client, dias_conexao=dias_conexao)
    assert r.status_code == 200, r.text
    assert [c["dias_conexao"] for c in r.json()["combinacoes"]] == esperado
    # o trecho 2 é consultado até data_fim + dias_conexao
    trecho2 = [c for c, _ in _Fonte.chamadas if c.origens == ("DFW",)]
    assert [(c.data_ida, c.data_fim) for c in trecho2] == [(D0, _dia(dias_conexao))]


def test_mesmo_total_fica_antes_com_menos_dias_de_conexao(client, monkeypatch):
    _fonte_com(monkeypatch, _t1(), _t2(dia=_dia(1)), _t2(dia=D0))
    corpo = _post(client, dias_conexao=1).json()
    assert [c["dias_conexao"] for c in corpo["combinacoes"]] == [0, 1]
    assert {Decimal(c["custo_total_brl"]) for c in corpo["combinacoes"]} == {Decimal("1980")}


def test_dias_conexao_2_ordena_pelo_total(client, monkeypatch):
    barato = _t2(dia=_dia(2), milhas=10000)  # pernoite sai mais barato
    _fonte_com(monkeypatch, _t1(), _t2(dia=D0), barato)
    corpo = _post(client, dias_conexao=2).json()
    assert [c["dias_conexao"] for c in corpo["combinacoes"]] == [2, 0]


# ── Hub exato, estimadas, programas ──────────────────────────────────────────

def test_trecho2_saindo_de_outro_aeroporto_nao_combina(client, monkeypatch):
    # GRU→DFW existe, mas o 2º trecho só sai de IAH (outro hub) ou de DAL (fora dos hubs)
    _fonte_com(monkeypatch, _t1(), _t2(hub="IAH"), _t2(hub="DAL"))
    corpo = _post(client, hubs=["DFW", "IAH"]).json()
    assert corpo["combinacoes"] == []


def test_ofertas_estimadas_sao_descartadas(client, monkeypatch):
    t2_estimado = _t2()
    t2_estimado.estimada = True
    direto_estimado = _direto()
    direto_estimado.estimada = True
    _fonte_com(monkeypatch, _t1(), t2_estimado, direto_estimado)
    corpo = _post(client).json()
    assert corpo["combinacoes"] == [] and corpo["direto_por_data"] == [] and corpo["melhor_direto"] is None


def test_filtra_programas_pedidos(client, monkeypatch):
    _fonte_com(monkeypatch, _t1(), _t2(), _t2(programa="tap", milhas=5000))
    corpo = _post(client, programas=["smiles", "tap"]).json()
    (c,) = corpo["combinacoes"]
    assert c["trecho2"]["programa"] == "tap"  # azul fora do filtro
    assert all(cons.fontes == ("smiles", "tap") for cons, _ in _Fonte.chamadas)


def test_programa_desconhecido_e_422(client):
    r = _post(client, programas=["smiles", "inexistente"])
    assert r.status_code == 422 and "inexistente" in r.json()["detail"]
    assert _Fonte.chamadas == []


# ── Total sem valor, faixas e limite ─────────────────────────────────────────

def test_total_none_e_ordenacao_completos_antes(client, monkeypatch):
    _fonte_com(
        monkeypatch,
        _direto(),
        # DFW: 2º trecho de programa sem cotação → sem total
        _t1(hub="DFW", milhas=10000), _t2(hub="DFW", programa="x_sem_cotacao"),
        # IAH: os dois com total completo, o mais caro dos três
        _t1(hub="IAH", milhas=150000), _t2(hub="IAH", milhas=60000),
        # MIA: mais barato, mas o 1º trecho não informa taxa (ex.: Livelo) → valor parcial
        _t1(hub="MIA", programa="azul", milhas=10000, taxas="0", taxas_informadas=False), _t2(hub="MIA"),
    )
    corpo = _post(client, hubs=["DFW", "IAH", "MIA"]).json()
    combos = corpo["combinacoes"]
    assert [c["hub"] for c in combos] == ["IAH", "MIA", "DFW"]
    iah, mia, dfw = combos
    assert Decimal(iah["custo_total_brl"]) == Decimal("3700")  # 150k smiles + 300 = 2.700; 60k azul + 100 = 1.000
    assert iah["taxas_informadas"] is True
    assert mia["taxas_informadas"] is False and Decimal(mia["custo_total_brl"]) == Decimal("550")
    assert dfw["custo_total_brl"] is None and dfw["economia_brl"] is None and dfw["economia_percentual"] is None
    assert Decimal(dfw["direto_mesmo_dia_brl"]) == Decimal("3700")


def test_maximo_de_60_combinacoes_ordenadas_pelo_total(client, monkeypatch):
    hubs = EUA_SEM_LAX[:10]
    ofertas = []
    for i, hub in enumerate(hubs):
        for d in range(8):
            if d < 7:
                ofertas.append(_t1(dia=_dia(d), hub=hub, milhas=50000 + 1000 * i + 10 * d))
            ofertas.append(_t2(dia=_dia(d), hub=hub, milhas=20000 + 100 * d))
    _fonte_com(monkeypatch, *ofertas)
    corpo = _post(client, hubs=hubs, data_fim=_dia(6).isoformat(), dias_conexao=1).json()
    combos = corpo["combinacoes"]
    assert len(combos) == csvc.MAX_COMBINACOES == 60  # 10 hubs × 7 datas × 2 = 140 possíveis
    totais = [Decimal(c["custo_total_brl"]) for c in combos]
    assert totais == sorted(totais)
    assert combos[0]["hub"] == hubs[0] and combos[0]["data_ida"] == D0.isoformat()


# ── Hubs automáticos ─────────────────────────────────────────────────────────

def test_hubs_automaticos_para_lax():
    hubs = csvc.hubs_automaticos("LAX", ["GRU"])
    assert hubs == EUA_SEM_LAX and len(hubs) == 29
    com_origem_na_regiao = csvc.hubs_automaticos("LAX", ["GRU", "MIA"])
    assert "MIA" not in com_origem_na_regiao and "LAX" not in com_origem_na_regiao
    assert com_origem_na_regiao == [h for h in EUA_SEM_LAX if h != "MIA"]


def test_hubs_automaticos_no_endpoint_e_chamadas_agrupadas(client, monkeypatch):
    r = _post(client, hubs=[], origens=["GRU", "VCP"], data_fim=_dia(2).isoformat())
    assert r.status_code == 200, r.text
    hubs = r.json()["hubs"]
    assert [h["iata"] for h in hubs] == EUA_SEM_LAX
    assert hubs[0] == {"iata": "MIA", "cidade": "Miami", "pais": "Estados Unidos"}
    # direto (1) + trecho 1 com até 15 hubs (15 + 14) + trecho 2 com até 8 hubs (8 + 8 + 8 + 5)
    chamadas = [c for c, _ in _Fonte.chamadas]
    assert len(chamadas) == 7
    direto = [c for c in chamadas if c.destinos == ("LAX",) and c.origens == ("GRU", "VCP")]
    trecho1 = [c for c in chamadas if c.origens == ("GRU", "VCP") and c.destinos != ("LAX",)]
    trecho2 = [c for c in chamadas if c.origens != ("GRU", "VCP")]
    assert len(direto) == 1
    assert [len(c.destinos) for c in trecho1] == [15, 14]
    assert [len(c.origens) for c in trecho2] == [8, 8, 8, 5]
    assert [h for c in trecho1 for h in c.destinos] == EUA_SEM_LAX
    assert [h for c in trecho2 for h in c.origens] == EUA_SEM_LAX
    assert all(c.destinos == ("LAX",) for c in trecho2)
    assert all((c.data_ida, c.data_fim) == (D0, _dia(2)) for c in direto + trecho1)
    assert all((c.data_ida, c.data_fim) == (D0, _dia(3)) for c in trecho2)  # + dias_conexao (1)


def test_30_hubs_trecho2_em_4_grupos(client, monkeypatch):
    hubs = EUA_SEM_LAX + ["YYZ"]
    assert len(hubs) == 30
    r = _post(client, hubs=hubs, dias_conexao=2)
    assert r.status_code == 200, r.text
    chamadas = [c for c, _ in _Fonte.chamadas]
    trecho1 = [c for c in chamadas if c.origens == ("GRU",) and c.destinos != ("LAX",)]
    trecho2 = [c for c in chamadas if c.origens != ("GRU",)]
    assert len(chamadas) == 1 + 2 + 4
    assert [len(c.destinos) for c in trecho1] == [15, 15]
    assert [len(c.origens) for c in trecho2] == [8, 8, 8, 6]
    assert all(c.data_fim == _dia(2) for c in trecho2)
    assert all(0 < o <= exp.ORCAMENTO_FONTES_S for _, o in _Fonte.chamadas)


def test_destino_sem_regiao_e_422_pedindo_hubs_manuais(client):
    r = _post(client, destino="PDX", hubs=[])
    assert r.status_code == 422
    assert "PDX" in r.json()["detail"] and "manualmente" in r.json()["detail"]
    assert _Fonte.chamadas == []
    # com hubs escolhidos, o mesmo destino funciona
    r = _post(client, destino="PDX", hubs=["SEA"])
    assert r.status_code == 200, r.text
    assert r.json()["hubs"] == [{"iata": "SEA", "cidade": "Seattle", "pais": "Estados Unidos"}]


def test_hub_fora_das_regioes_usa_airportsdata(client):
    r = _post(client, hubs=["PDX"])
    assert r.status_code == 200, r.text
    assert r.json()["hubs"] == [{"iata": "PDX", "cidade": "Portland", "pais": "US"}]


# ── Validação ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("extra", [
    {"data_fim": (D0 + timedelta(days=7)).isoformat()},           # janela > data_ida + 6
    {"data_fim": (D0 - timedelta(days=1)).isoformat()},
    {"data_ida": (HOJE - timedelta(days=1)).isoformat()},          # passado
    {"hubs": ["LAX"]},                                             # hub igual ao destino
    {"hubs": ["DFW", "GRU"]},                                      # hub igual a uma origem
    {"hubs": ["DFW", "dfw"]},                                      # hub repetido
    {"hubs": EUA_SEM_LAX + ["YYZ", "YUL"]},                        # mais de 30 hubs
    {"hubs": ["QQQ"]},                                             # hub fora do airportsdata
    {"origens": ["GRU", "gru"]},                                   # origem repetida
    {"origens": ["GRU", "VCP", "CNF", "GIG"]},                     # mais de 3 origens
    {"origens": []},
    {"origens": ["QQQ"]},
    {"origens": ["GR1"]},
    {"destino": "GRU"},                                            # destino entre as origens
    {"destino": "XXX"},
    {"destino": "LAXX"},
    {"destino": None},
    {"dias_conexao": 3},
    {"dias_conexao": -1},
    {"dias_conexao": True},
    {"dias_conexao": "1"},
    {"programas": ["latam-pass"]},
    {"programas": ["smiles", "SMILES"]},
    {"cabine": "luxo"},
])
def test_validacao_422(client, extra):
    r = _post(client, **extra)
    assert r.status_code == 422, r.text
    assert _Fonte.chamadas == []


def test_janela_de_7_datas_e_normalizacao_aceitas():
    req = _req(origens=[" gru ", "vcp"], destino="lax", hubs=["dfw"], data_fim=_dia(6).isoformat(),
               dias_conexao=2, programas=[" Smiles "])
    assert req.origens == ["GRU", "VCP"] and req.destino == "LAX" and req.hubs == ["DFW"]
    assert req.data_fim == _dia(6) and req.dias_conexao == 2 and req.programas == ["smiles"]
    assert _req().data_fim == D0 and _req().dias_conexao == 1  # padrões


def test_exige_cotador(client):
    assert client.post("/api/conexoes", json=_body()).status_code == 401
    assert client.post("/api/conexoes", json=_body(), headers=_headers(role="cliente")).status_code == 403


# ── Cota, prazo, fonte ───────────────────────────────────────────────────────

@pytest.mark.parametrize("cota,status", [(99, 429), (0, 429), (100, 200), (None, 200)])
def test_cota_baixa_bloqueia(client, monkeypatch, cota, status):
    monkeypatch.setattr(_Fonte, "cota", cota)
    r = _post(client)
    assert r.status_code == status, r.text
    if status == 429:
        assert r.json()["detail"] == exp.MSG_COTA_BAIXA
        assert int(r.headers["Retry-After"]) > 0
        assert _Fonte.chamadas == []
    else:
        assert r.json()["cota_restante"] == cota


def test_cota_baixa_ainda_serve_cache(client, monkeypatch):
    _fonte_com(monkeypatch, _t1(), _t2())
    assert _post(client).status_code == 200
    n = len(_Fonte.chamadas)
    monkeypatch.setattr(_Fonte, "cota", 1)
    r = _post(client)
    assert r.status_code == 200 and r.json()["cache_hit"] is True and r.json()["cota_restante"] == 1
    assert len(_Fonte.chamadas) == n
    assert _post(client, hubs=["IAH"]).status_code == 429  # pedido sem cache continua bloqueado


def test_sem_fonte_configurada_503(client, amb, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "nao_existe")
    r = _post(client)
    assert r.status_code == 503 and amb == {}


def test_valoracao_lenta_responde_504(client, amb, monkeypatch):
    monkeypatch.setattr(exp, "PRAZO_TOTAL_S", 4.5)  # valoração fica com ~0,5 s
    monkeypatch.setattr(exp, "_ORCAMENTO_MIN_CHAMADA_S", 0.1)
    _fonte_com(monkeypatch, _t1(), _t2())

    async def _lenta(session, ofertas):
        await asyncio.sleep(5)
        return ofertas

    monkeypatch.setattr(csvc, "valorar_ofertas", _lenta)
    inicio = time.monotonic()
    r = _post(client)
    assert r.status_code == 504 and r.json()["detail"] == csvc.MSG_PRAZO_VALORACAO
    assert time.monotonic() - inicio < 2.5
    assert amb == {} and client.logs == []  # type: ignore[attr-defined]


# ── Cache, falha parcial, truncamento ────────────────────────────────────────

def test_resultado_completo_vai_para_o_cache_e_volta_como_hit(client, amb, monkeypatch):
    _fonte_com(monkeypatch, _direto(), _t1(), _t2(), _t1(hub="IAH"), _t2(hub="IAH"))
    primeira = _post(client, origens=["VCP", "GRU"], hubs=["IAH", "DFW"]).json()
    assert primeira["cache_hit"] is False and len(primeira["combinacoes"]) == 2
    (key,) = amb
    assert key.startswith("conexoes:v3:")
    n = len(_Fonte.chamadas)
    # ordem das origens e dos hubs não muda a chave
    segunda = _post(client, origens=["GRU", "VCP"], hubs=["DFW", "IAH"]).json()
    assert segunda["cache_hit"] is True and len(_Fonte.chamadas) == n
    assert segunda["combinacoes"] == primeira["combinacoes"]
    assert segunda["melhor_direto"] == primeira["melhor_direto"]
    assert segunda["direto_por_data"] == primeira["direto_por_data"]
    assert [h["iata"] for h in segunda["hubs"]] == ["DFW", "IAH"]  # hubs na ordem do pedido
    assert len(client.logs) == 1  # type: ignore[attr-defined]  # cache hit não grava log
    # dias_conexao diferente é outra chave
    assert _post(client, origens=["GRU", "VCP"], hubs=["DFW", "IAH"], dias_conexao=0).json()["cache_hit"] is False


def test_cache_invalido_conta_como_miss(client, amb):
    req = _req()
    key = csvc._cache_key(req, ["DFW"])
    for entrada in ([], {"direto_por_data": "x"}, {"direto_por_data": [], "combinacoes": [], "fontes_consultadas": []},
                    {"direto_por_data": [], "combinacoes": [{"lixo": 1}], "fontes_consultadas": ["fake"]}):
        amb[key] = entrada
        r = _post(client)
        assert r.status_code == 200 and r.json()["cache_hit"] is False


@pytest.mark.parametrize("falha", [
    ResultadoFonte(ofertas=[], falha_parcial=True),
    FonteErroHTTP(503),
])
def test_falha_parcial_vai_para_fontes_com_falha_e_nao_cacheia(client, amb, monkeypatch, falha):
    ofertas = [_direto(), _t1(), _t2()]

    def _gerar(c):
        if c.origens == ("DFW",):  # trecho 2 falha
            return falha
        return ResultadoFonte(ofertas=[o.model_copy() for o in ofertas
                                       if o.origem in c.origens and o.destino in c.destinos])

    monkeypatch.setattr(_Fonte, "gerar", staticmethod(_gerar))
    r = _post(client)
    corpo = r.json()
    assert r.status_code == 200 and corpo["fontes_com_falha"] == ["fake"]
    assert corpo["combinacoes"] == [] and corpo["melhor_direto"] is not None
    assert not any(k.startswith("conexoes:") for k in amb)


def test_truncado_marca_a_resposta_e_nao_cacheia(client, amb, monkeypatch):
    _fonte_com(monkeypatch, _t1(), _t2(), truncar=True)
    corpo = _post(client).json()
    assert corpo["truncado"] is True and corpo["fontes_com_falha"] == [] and len(corpo["combinacoes"]) == 1
    assert amb == {}
    assert _post(client).json()["cache_hit"] is False


def test_rate_limit_de_conexoes_e_por_usuario_em_balde_proprio():
    from app.middleware import rate_limit

    assert rate_limit._ROTAS_LIMITADAS[("POST", "/api/conexoes")] == "conexoes"
    assert "conexoes" in rate_limit._POR_USUARIO
    assert rate_limit._limite("conexoes", True) == 6


def _ofertas_soltas(n: int) -> list:
    return [_of("LAX", D0, custo=str(100 + i)) for i in range(n)]


def test_combinar_ignora_rotas_e_datas_fora_do_pedido():
    req = _req(dias_conexao=0)
    ofertas = [
        _of("DFW", D0, custo="100"), _of("LAX", D0, origem="DFW", custo="100"),
        _of("DFW", _dia(1), custo="1"),                    # fora da janela de ida
        _of("LAX", _dia(1), origem="DFW", custo="1"),       # fora de data_fim + dias_conexao
        _of("DFW", D0, origem="CNF", custo="1"),            # origem não pedida
        _of("LAX", D0, origem="CNF", custo="1"),            # direto de origem não pedida
        *_ofertas_soltas(3),
    ]
    direto, melhor, (combo,) = csvc.combinar(ofertas, req, ["DFW"])
    assert combo.custo_total_brl == Decimal("200")
    assert [o.custo_total_brl for o in direto] == [Decimal("100")] and melhor.origem == "GRU"


def test_cors_expoe_retry_after_para_a_tela_distinguir_cota_de_limite():
    from fastapi.testclient import TestClient

    import index

    r = TestClient(index.app).get("/api/health", headers={"Origin": "http://localhost:5173"})
    assert "retry-after" in r.headers.get("access-control-expose-headers", "").lower()


# ── Dados antigos da fonte ───────────────────────────────────────────────────

def _envelhecer(o, dias: int):
    from datetime import datetime, timezone
    o.atualizado_em = datetime.now(timezone.utc) - timedelta(days=dias)
    return o


def test_trecho_visto_ha_mais_de_14_dias_fica_fora(client, monkeypatch):
    # Caso real: Azul MCO→LAX visto em jul/2026 aparecia como a melhor combinação em dez/2026.
    _fonte_com(monkeypatch, _direto(), _t1(), _envelhecer(_t2(), 150))
    corpo = _post(client).json()
    assert corpo["combinacoes"] == []
    assert corpo["antigas_descartadas"] == 1
    assert corpo["melhor_direto"] is not None  # o direto recente continua


def test_direto_antigo_nao_serve_de_comparacao(client, monkeypatch):
    _fonte_com(monkeypatch, _envelhecer(_direto(), 30), _t1(), _envelhecer(_t2(), 13))
    corpo = _post(client).json()
    assert corpo["direto_por_data"] == [] and corpo["melhor_direto"] is None
    (c,) = corpo["combinacoes"]  # 13 dias ainda vale
    assert c["direto_mesmo_dia_brl"] is None and c["economia_brl"] is None
    assert corpo["antigas_descartadas"] == 1


def test_separar_antigas_no_limite():
    from datetime import datetime, timezone
    agora = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
    recente, limite, velha = _t1(), _t1(), _t1()
    recente.atualizado_em = agora - timedelta(days=1)
    limite.atualizado_em = agora - timedelta(days=csvc.MAX_IDADE_DIAS)
    velha.atualizado_em = agora - timedelta(days=csvc.MAX_IDADE_DIAS, seconds=1)
    ficam, fora = csvc.separar_antigas([recente, limite, velha], agora)
    assert ficam == [recente, limite] and fora == 1


def test_oferta_sem_data_da_fonte_fica_fora():
    sem_data = _t1()
    sem_data.visto_conhecido = False
    ficam, fora = csvc.separar_antigas([_t1(), sem_data])
    assert len(ficam) == 1 and fora == 1


def test_repetida_sem_data_nao_substitui_a_com_data_conhecida():
    from datetime import datetime, timezone
    com_data = _t1()
    com_data.atualizado_em = datetime.now(timezone.utc) - timedelta(days=2)
    sem_data = _t1()  # mesma oferta; atualizado_em = agora (hora da busca)
    sem_data.visto_conhecido = False
    for ordem in ([com_data, sem_data], [sem_data, com_data]):
        (unica,) = exp.no_periodo_sem_repetidas(list(ordem), D0, D0)
        assert unica is com_data
    ficam, fora = csvc.separar_antigas(exp.no_periodo_sem_repetidas([sem_data, com_data], D0, D0))
    assert ficam == [com_data] and fora == 0
