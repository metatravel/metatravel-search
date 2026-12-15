"""
Orquestrador: fonte lenta ou com erro não derruba a busca; resultado parcial
não vai para o cache; Duffel só quando pedido.
"""
import asyncio
import sys
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.adapters import registry  # noqa: E402
from app.adapters.base import BaseAdapter, FonteErroHTTP, ResultadoFonte  # noqa: E402
from app.config import settings  # noqa: E402
from app.schemas.busca import BuscaRequest  # noqa: E402
from app.schemas.oferta import Cabine, Oferta, Sentido  # noqa: E402
from app.services import orquestrador  # noqa: E402


def _oferta(programa: str, fonte: str) -> Oferta:
    return Oferta(
        origem="GRU", destino="MIA", data_ida=date.today() + timedelta(days=30), data_volta=None,
        cia_aerea="XX", cabine=Cabine.ECONOMICA, paradas=0, programa=programa, milhas=10000,
        taxas_moeda="BRL", taxas_valor=Decimal("100"), link_reserva=None, fonte=fonte,
    )


class _Boa(BaseAdapter):
    nome = "boa"

    async def buscar(self, req):
        return [_oferta("smiles", self.nome)]


class _Lenta(BaseAdapter):
    nome = "lenta"
    timeout_s = 0.05

    async def buscar(self, req):
        await asyncio.sleep(1)
        return [_oferta("azul", self.nome)]


class _Truncada(BaseAdapter):
    nome = "truncada"

    async def buscar(self, req):
        return ResultadoFonte(ofertas=[_oferta("azul", self.nome)], truncado=True)


class _Quebrada(BaseAdapter):
    nome = "quebrada"

    async def buscar(self, req):
        raise FonteErroHTTP(503)


class _Sessao:
    async def execute(self, *_a, **_k):
        class R:
            def all(self):
                return [("smiles", Decimal("16.00")), ("azul", Decimal("15.00"))]
        return R()


class _CacheFake:
    """Substitui cache_get/cache_set do orquestrador: tudo em memória, isolado por teste."""

    def __init__(self):
        self.dados: dict = {}

    async def get(self, key):
        return self.dados.get(key)

    async def set(self, key, value, ttl=900):
        self.dados[key] = value
        return True


@pytest.fixture
def ambiente(monkeypatch):
    from app.services import cache as cache_mod
    from app.services import valoracao

    monkeypatch.setattr(settings, "upstash_redis_rest_url", "")
    monkeypatch.setattr(settings, "upstash_redis_rest_token", "")
    monkeypatch.setattr(cache_mod, "_client", None)
    monkeypatch.setattr(valoracao, "_mem", {"cotacoes": {}, "ts": 0.0})
    monkeypatch.setattr(registry, "_cache", {})
    monkeypatch.setitem(registry._DISPONIVEIS, "boa", _Boa)
    monkeypatch.setitem(registry._DISPONIVEIS, "lenta", _Lenta)
    monkeypatch.setitem(registry._DISPONIVEIS, "quebrada", _Quebrada)
    monkeypatch.setitem(registry._DISPONIVEIS, "truncada", _Truncada)

    fake = _CacheFake()
    monkeypatch.setattr(orquestrador, "cache_get", fake.get)
    monkeypatch.setattr(orquestrador, "cache_set", fake.set)
    return fake.dados


def _req(**extra) -> BuscaRequest:
    return BuscaRequest(origem="GRU", destino="MIA", data_ida=date.today() + timedelta(days=30), **extra)


def test_fonte_lenta_nao_derruba_a_busca(ambiente, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "boa,lenta")
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert [o.programa for o in r.ofertas] == ["smiles"]
    assert r.fontes_com_falha == ["lenta"]
    assert r.fontes_consultadas == ["boa", "lenta"]
    assert ambiente == {}, "resultado parcial não pode ir para o cache"


def test_fonte_com_erro_http_e_registrada(ambiente, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "quebrada,boa")
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert r.fontes_com_falha == ["quebrada"]
    assert len(r.ofertas) == 1


def test_resultado_completo_vai_para_o_cache(ambiente, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "boa")
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert r.fontes_com_falha == []
    assert len(ambiente) == 1
    (valor,) = ambiente.values()
    assert valor["fontes_consultadas"] == ["boa"]
    assert valor["ofertas"][0]["programa"] == "smiles"


def test_duffel_desligado_por_padrao(ambiente, monkeypatch):
    chamado = {"n": 0}

    async def _enriquecer(ofertas, adultos=1):
        chamado["n"] += 1
        return ofertas

    monkeypatch.setattr(orquestrador, "enriquecer_com_cash", _enriquecer)
    monkeypatch.setattr(settings, "fontes_disponibilidade", "boa")
    asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert chamado["n"] == 0
    asyncio.run(orquestrador.buscar_passagens(_req(enriquecer_cash=True), _Sessao()))
    assert chamado["n"] == 1


def test_valoracao_sem_cambio_nao_inventa_taxa_zero(ambiente, monkeypatch):
    from app.services import valoracao

    async def _sem_cambio(moeda):
        raise ValueError("sem câmbio")

    monkeypatch.setattr(valoracao, "get_ptax_brl", _sem_cambio)
    valoracao._mem["cotacoes"] = {}
    o = _oferta("smiles", "boa")
    o.taxas_moeda = "USD"
    (res,) = asyncio.run(valoracao.valorar_ofertas(_Sessao(), [o]))
    assert res.cotacao_milheiro_brl == Decimal("16.00")
    assert res.taxas_brl is None
    assert res.custo_total_brl is None


def test_valoracao_ordena_completo_antes_de_parcial_e_sem_valor(ambiente):
    from app.services import valoracao

    valoracao._mem["cotacoes"] = {}
    parcial = _oferta("azul", "boa")          # 15/milheiro, sem taxa informada: mais barato, mas parcial
    parcial.milhas, parcial.taxas_valor, parcial.taxas_informadas = 40000, Decimal("0"), False
    completo = _oferta("smiles", "boa")       # 16/milheiro + taxa
    completo.milhas, completo.taxas_valor = 60000, Decimal("100")
    sem_valor = _oferta("x_sem_cotacao", "boa")
    res = asyncio.run(valoracao.valorar_ofertas(_Sessao(), [sem_valor, parcial, completo]))
    assert [o.programa for o in res] == ["smiles", "azul", "x_sem_cotacao"]
    assert res[1].custo_total_brl < res[0].custo_total_brl  # parcial é menor e mesmo assim vem depois


def test_cache_hit_devolve_sem_consultar_fontes(ambiente, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "boa")
    primeira = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert primeira.cache_hit is False
    monkeypatch.setattr(settings, "fontes_disponibilidade", "quebrada")  # se consultar, falha
    monkeypatch.setattr(registry, "_cache", {})
    segunda = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert segunda.cache_hit is True
    assert [o.programa for o in segunda.ofertas] == ["smiles"]
    assert segunda.fontes_consultadas == ["boa"]


def test_cache_invalido_conta_como_miss(ambiente, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "boa")
    key = orquestrador._cache_key(_req())
    ambiente[key] = [{"formato": "antigo"}]  # lista, não dict
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert r.cache_hit is False and len(r.ofertas) == 1
    ambiente[key] = {"ofertas": [{"lixo": True}]}  # dict com oferta inválida
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert r.cache_hit is False and len(r.ofertas) == 1


def test_sem_fonte_configurada_nao_cacheia(ambiente, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "nao_existe")
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert r.ofertas == [] and r.fontes_consultadas == []
    assert ambiente == {}


def test_todas_as_fontes_falhando_e_informado(ambiente, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "quebrada,lenta")
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert r.ofertas == []
    assert sorted(r.fontes_com_falha) == ["lenta", "quebrada"]
    assert ambiente == {}


def test_cache_sem_metadados_validos_conta_como_miss(ambiente, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "boa")
    key = orquestrador._cache_key(_req())
    for entrada in (
        {"ofertas": []},                                   # sem fontes_consultadas
        {"ofertas": [], "fontes_consultadas": []},         # vazio
        {"ofertas": [], "fontes_consultadas": "boa"},      # string, não lista
        {"ofertas": [], "fontes_consultadas": [1, None]},  # itens não textuais
    ):
        ambiente[key] = entrada
        r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
        assert r.cache_hit is False and r.fontes_consultadas == ["boa"], entrada


def test_fonte_truncada_e_informada_e_cacheada_com_a_marca(ambiente, monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "boa,truncada")
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert r.fontes_truncadas == ["truncada"] and r.fontes_com_falha == []
    assert len(r.ofertas) == 2
    (valor,) = ambiente.values()
    assert valor["fontes_truncadas"] == ["truncada"]
    r2 = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert r2.cache_hit and r2.fontes_truncadas == ["truncada"]


def test_seats_aero_pagina_com_cursor_e_marca_truncado(monkeypatch):
    import httpx
    from app.adapters import seats_aero as mod

    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    chamadas: list[dict] = []

    monkeypatch.setattr(mod, "_PAGINA", 2)

    def _pagina(n: int, has_more: bool) -> dict:
        # o item id-dup repete em todas as páginas: tem de ser deduplicado;
        # o cursor muda a cada resposta: o adapter tem de manter o primeiro
        return {"data": [{"ID": f"id-{n}-{i}" if i else "id-dup", "Date": "2099-01-15", "YAvailable": True,
                          "YMileageCost": 1000, "YTotalTaxes": 1000, "TaxesCurrency": "USD", "YDirect": True,
                          "Route": {"OriginAirport": "GRU", "DestinationAirport": "MIA", "Source": "united"}}
                         for i in range(2)],
                "hasMore": has_more, "cursor": 1700000000 + n}

    class _Resp:
        def __init__(self, d): self._d = d
        def raise_for_status(self): pass
        def json(self): return self._d

    async def _get(self, url, params=None, headers=None):
        chamadas.append(dict(params))
        return _Resp(_pagina(len(chamadas), has_more=True))

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    r = asyncio.run(mod.SeatsAeroAdapter().buscar(_req()))
    assert isinstance(r, ResultadoFonte) and r.truncado is True
    assert len(chamadas) == mod._PAGINAS_MAX
    assert "cursor" not in chamadas[0]
    assert chamadas[1]["cursor"] == 1700000001 and chamadas[1]["skip"] == 2
    assert chamadas[2]["cursor"] == 1700000001 and chamadas[2]["skip"] == 4
    assert len(r.ofertas) == mod._PAGINAS_MAX + 1  # 1 novo por página + o duplicado uma vez


def test_seats_aero_pagina_curta_com_has_more_continua_e_falha_depois_vira_parcial(monkeypatch):
    import httpx
    from app.adapters import seats_aero as mod

    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    monkeypatch.setattr(mod, "_PAGINA", 10)
    n = {"v": 0}

    async def _get(self, url, params=None, headers=None):
        n["v"] += 1
        if n["v"] == 1:  # página curta (3 < take) mas hasMore=True → continua
            class R:
                def raise_for_status(self): pass
                def json(self):
                    return {"data": [{"ID": f"a{i}", "Date": "2099-01-15", "YAvailable": True, "YMileageCost": 1,
                                      "YTotalTaxes": 0, "TaxesCurrency": "USD", "YDirect": True,
                                      "Route": {"OriginAirport": "GRU", "DestinationAirport": "MIA", "Source": "united"}}
                                     for i in range(3)], "hasMore": True, "cursor": 7}
            return R()
        raise httpx.ReadTimeout("lenta")  # segunda página estoura

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    r = asyncio.run(mod.SeatsAeroAdapter().buscar(_req()))
    assert n["v"] == 2
    assert len(r.ofertas) == 3 and r.truncado is False and r.falha_parcial is True


def _pagina_ok(ids, has_more=True, cursor=7):
    class R:
        def raise_for_status(self): pass
        def json(self):
            return {"data": [{"ID": i, "Date": "2099-01-15", "YAvailable": True, "YMileageCost": 1,
                              "YTotalTaxes": 0, "TaxesCurrency": "USD", "YDirect": True,
                              "Route": {"OriginAirport": "GRU", "DestinationAirport": "MIA", "Source": "united"}}
                             for i in ids], "hasMore": has_more, "cursor": cursor}
    return R()


def test_seats_aero_erro_de_rede_em_pagina_seguinte_preserva_parcial(monkeypatch):
    import httpx
    from app.adapters import seats_aero as mod

    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    n = {"v": 0}

    async def _get(self, url, params=None, headers=None):
        n["v"] += 1
        if n["v"] == 1:
            return _pagina_ok(["a1", "a2"])
        raise httpx.ConnectError("conexão caiu")

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    r = asyncio.run(mod.SeatsAeroAdapter().buscar(_req()))
    assert len(r.ofertas) == 2 and r.falha_parcial is True


def test_seats_aero_pagina_lenta_nao_perde_as_anteriores(monkeypatch):
    import httpx
    from app.adapters import seats_aero as mod

    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    monkeypatch.setattr(mod.SeatsAeroAdapter, "timeout_s", 2.5)
    n = {"v": 0}

    async def _get(self, url, params=None, headers=None):
        n["v"] += 1
        if n["v"] == 1:
            return _pagina_ok(["a1"])
        await asyncio.sleep(10)  # mais que o orçamento restante
        return _pagina_ok(["b1"], has_more=False)

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    adapter = mod.SeatsAeroAdapter()
    r = asyncio.run(asyncio.wait_for(adapter.buscar(_req()), timeout=adapter.timeout_s))
    assert len(r.ofertas) == 1 and r.falha_parcial is True


def test_orquestrador_falha_parcial_conta_como_falha_e_nao_cacheia(ambiente, monkeypatch):
    class _Parcial(BaseAdapter):
        nome = "parcial"

        async def buscar(self, req):
            return ResultadoFonte(ofertas=[_oferta("smiles", self.nome)], falha_parcial=True)

    monkeypatch.setitem(registry._DISPONIVEIS, "parcial", _Parcial)
    monkeypatch.setattr(settings, "fontes_disponibilidade", "parcial")
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert len(r.ofertas) == 1 and r.fontes_com_falha == ["parcial"] and r.fontes_truncadas == []
    assert ambiente == {}


def test_seats_aero_has_more_sem_cursor_marca_truncado(monkeypatch):
    import httpx
    from app.adapters import seats_aero as mod

    monkeypatch.setattr(settings, "seats_aero_api_key", "k")

    async def _get(self, url, params=None, headers=None):
        class R:
            def raise_for_status(self): pass
            def json(self): return {"data": [], "hasMore": True}
        return R()

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    r = asyncio.run(mod.SeatsAeroAdapter().buscar(_req()))
    assert r.truncado is True and r.ofertas == []


@pytest.mark.parametrize("corpo", [[], {"data": "x"}, "texto"])
def test_seats_aero_formato_inesperado_em_pagina_seguinte_vira_parcial(monkeypatch, corpo):
    import httpx
    from app.adapters import seats_aero as mod

    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    n = {"v": 0}

    async def _get(self, url, params=None, headers=None):
        n["v"] += 1
        if n["v"] == 1:
            return _pagina_ok(["a1"])

        class R:
            def raise_for_status(self): pass
            def json(self): return corpo
        return R()

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    r = asyncio.run(mod.SeatsAeroAdapter().buscar(_req()))
    assert len(r.ofertas) == 1 and r.falha_parcial is True


def test_seats_aero_formato_inesperado_na_primeira_pagina_propaga(monkeypatch):
    import httpx
    from app.adapters import seats_aero as mod

    monkeypatch.setattr(settings, "seats_aero_api_key", "k")

    async def _get(self, url, params=None, headers=None):
        class R:
            def raise_for_status(self): pass
            def json(self): return []
        return R()

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    with pytest.raises(ValueError):
        asyncio.run(mod.SeatsAeroAdapter().buscar(_req()))


class _Eco(BaseAdapter):
    """Devolve uma oferta com a rota pedida, para ver ida e volta separadas."""
    nome = "eco"

    async def buscar(self, req):
        o = _oferta("smiles", self.nome)
        o.origem, o.destino, o.data_ida = req.origem, req.destino, req.data_ida
        return [o]


def test_ida_e_volta_busca_os_dois_trechos(ambiente, monkeypatch):
    monkeypatch.setitem(registry._DISPONIVEIS, "eco", _Eco)
    monkeypatch.setattr(settings, "fontes_disponibilidade", "eco")
    ida = date.today() + timedelta(days=30)
    r = asyncio.run(orquestrador.buscar_passagens(_req(data_volta=ida + timedelta(days=10)), _Sessao()))
    assert len(r.ofertas) == 2
    por_sentido = {o.sentido: o for o in r.ofertas}
    assert por_sentido[Sentido.IDA].origem == "GRU" and por_sentido[Sentido.IDA].destino == "MIA"
    assert por_sentido[Sentido.VOLTA].origem == "MIA" and por_sentido[Sentido.VOLTA].destino == "GRU"
    assert por_sentido[Sentido.VOLTA].data_ida == ida + timedelta(days=10)
    assert r.fontes_consultadas == ["eco"] and r.fontes_com_falha == []


def test_so_ida_nao_busca_volta(ambiente, monkeypatch):
    monkeypatch.setitem(registry._DISPONIVEIS, "eco", _Eco)
    monkeypatch.setattr(settings, "fontes_disponibilidade", "eco")
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    assert len(r.ofertas) == 1 and r.ofertas[0].sentido == Sentido.IDA


def test_chave_de_cache_distingue_ida_e_volta():
    a = orquestrador._cache_key(_req())
    b = orquestrador._cache_key(_req(data_volta=date.today() + timedelta(days=40)))
    assert a != b


def test_seats_aero_le_ultima_visualizacao_da_fonte():
    from datetime import datetime, timezone
    from app.adapters import seats_aero as mod
    esperado = datetime(2026, 12, 1, 10, 20, 30, tzinfo=timezone.utc)
    assert mod._parse_visto_em({"ComputedLastSeen": "2026-12-01T10:20:30Z"}) == esperado
    assert mod._parse_visto_em({"UpdatedAt": "2026-12-01T07:20:30-03:00"}) == esperado
    assert mod._parse_visto_em({"UpdatedAt": "2026-12-01T10:20:30"}) == esperado  # sem fuso = UTC
    assert mod._parse_visto_em({"UpdatedAt": "2026-12-01T10:20:30Z"}).tzinfo is not None
    assert mod._parse_visto_em({"UpdatedAt": "lixo"}) is None
    assert mod._parse_visto_em({}) is None


def test_atualizado_em_serializa_com_fuso():
    o = _oferta("smiles", "boa")
    assert o.model_dump(mode="json")["atualizado_em"].endswith(("+00:00", "Z"))


def test_seats_aero_marca_quando_a_fonte_nao_informa_a_data_da_vaga():
    from app.adapters.base import ConsultaFonte
    from app.adapters.seats_aero import SeatsAeroAdapter
    from app.schemas.oferta import Cabine

    consulta = ConsultaFonte(origens=("GRU",), destinos=("MIA",), data_ida=date.today() + timedelta(days=30),
                             data_fim=date.today() + timedelta(days=30), cabine=Cabine.ECONOMICA)
    item = {"Route": {"OriginAirport": "GRU", "DestinationAirport": "MIA", "Source": "smiles"},
            "Date": (date.today() + timedelta(days=30)).isoformat(), "YAvailable": True,
            "YMileageCost": "50000", "YTotalTaxes": 30000, "TaxesCurrency": "BRL"}
    adapter = SeatsAeroAdapter.__new__(SeatsAeroAdapter)
    sem_data, com_data = adapter._parse({"data": [item, {**item, "UpdatedAt": "2026-12-01T10:20:30Z"}]}, consulta)
    assert sem_data.visto_conhecido is False
    assert com_data.visto_conhecido is True
