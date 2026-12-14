"""
Azul Pelo Mundo: link da busca exata, rota internacional e estimativa da tarifa de
parceiro (United/Copa) a partir da vaga saver no Aeroplan e no LifeMiles.
"""
import asyncio
import sys
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.adapters import registry  # noqa: E402
from app.adapters.base import BaseAdapter  # noqa: E402
from app.adapters.seats_aero import _cias_da_cabine  # noqa: E402
from app.config import settings  # noqa: E402
from app.schemas.busca import BuscaRequest  # noqa: E402
from app.schemas.oferta import Cabine, Oferta, Sentido  # noqa: E402
from app.services import orquestrador  # noqa: E402
from app.services import azul_pelo_mundo  # noqa: E402
from app.services.azul_pelo_mundo import (  # noqa: E402
    FONTE_ESTIMATIVA,
    TARIFAS_CALIBRADAS,
    eh_internacional,
    estimar_ofertas_azul,
    pais_do_destino,
    pontos_da_tabela,
    tarifas_vigentes,
    url_azul_pelo_mundo,
)

DATA = date(2027, 2, 10)


def _sinal(programa="aeroplan", origem="GRU", destino="IAH", cias=("AC", "CM", "UA"), cabine=Cabine.ECONOMICA,
           paradas=0, sentido=Sentido.IDA, visto=None, data=DATA) -> Oferta:
    extra = {"atualizado_em": visto} if visto else {}
    return Oferta(
        origem=origem, destino=destino, data_ida=data, cia_aerea=programa, cabine=cabine, paradas=paradas,
        programa=programa, milhas=40000, taxas_moeda="USD", taxas_valor=Decimal("50"), fonte="seats_aero",
        cias_operadoras=list(cias) if cias is not None else None, sentido=sentido, **extra,
    )


# ── link ──────────────────────────────────────────────────────────────────────

def test_link_da_busca_exata():
    assert url_azul_pelo_mundo("gru", "PTY", DATA, Cabine.ECONOMICA) == (
        "https://azulpelomundo.voeazul.com.br/flights/OW/GRU/PTY/-/-/2027-02-10/-/1/0/0/0/0/ALL/F/ECONOMY/-/-/-/-/A/-"
    )


@pytest.mark.parametrize("cabine,esperado", [
    ("premium_economica", "/ECONOMY/"), ("executiva", "/BUSINESS/"), ("primeira", "/BUSINESS/"),
])
def test_link_por_cabine(cabine, esperado):
    assert esperado in url_azul_pelo_mundo("GRU", "MAO", DATA, cabine)


@pytest.mark.parametrize("origem,destino,cabine", [("GR", "PTY", "economica"), ("GRU", "P/Y", "economica"),
                                                    ("GRU", "PTY", "luxo")])
def test_link_recusa_entrada_invalida(origem, destino, cabine):
    assert url_azul_pelo_mundo(origem, destino, DATA, cabine) is None


def test_rota_internacional():
    assert eh_internacional("GRU", "MIA") is True
    assert eh_internacional("GRU", "VCP") is False
    assert eh_internacional("GRU", "ZZQ") is False  # aeroporto desconhecido


# ── estimativa ────────────────────────────────────────────────────────────────

def test_united_para_os_eua():
    (est,) = estimar_ofertas_azul([_sinal(cias=("UA",))])
    assert est.programa == "azul" and est.estimada and est.fonte == FONTE_ESTIMATIVA
    assert est.milhas == 99_000 and est.cia_aerea == "UA" and est.paradas == 0
    assert est.taxas_informadas is False and est.taxas_valor == 0 and est.taxas_moeda == "BRL"
    assert est.internacional is True
    assert est.link_reserva.endswith("/GRU/IAH/-/-/2027-02-10/-/1/0/0/0/0/ALL/F/ECONOMY/-/-/-/-/A/-")


def test_copa_mais_barata_vence_a_united():
    (est,) = estimar_ofertas_azul([_sinal(destino="IAD", cias=("CM", "UA"), paradas=1)])
    assert (est.milhas, est.cia_aerea, est.paradas) == (79_500, "CM", 1)


def test_copa_por_destino_e_lifemiles_conta():
    (est,) = estimar_ofertas_azul([_sinal(programa="lifemiles", destino="PTY", cias=("AV", "CM"))])
    assert (est.milhas, est.cia_aerea) == (78_500, "CM")


@pytest.mark.parametrize("oferta", [
    _sinal(programa="united", destino="MCO", cias=("CM", "UA")),     # só United: errou na calibração
    _sinal(programa="smiles", destino="PTY", cias=("CM",)),          # Smiles vende Copa por outra via
    _sinal(cabine=Cabine.EXECUTIVA),                                 # executiva: um caso só
    _sinal(origem="IAH", destino="GRU", sentido=Sentido.VOLTA),      # saída fora do Brasil
    _sinal(destino="CUN", cias=("CM",)),                             # destino Copa não calibrado
    _sinal(destino="LHR", cias=("UA",)),                             # United fora dos EUA
    _sinal(destino="IAH", cias=("AC",)),                             # sem UA/CM
    _sinal(destino="IAH", cias=None),                                # fonte não informou as cias
    _sinal(origem="GRU", destino="MAO", cias=("UA",)),               # doméstico
])
def test_sem_estimativa(oferta):
    assert estimar_ofertas_azul([oferta]) == []


ANTES = datetime(2026, 12, 10, tzinfo=timezone.utc)
DEPOIS = ANTES + timedelta(days=2)


def test_uma_estimativa_por_dia_e_rota_a_menor():
    ests = estimar_ofertas_azul([
        _sinal(programa="aeroplan", destino="ORD", cias=("UA",), paradas=0, visto=ANTES),
        _sinal(programa="lifemiles", destino="ORD", cias=("CM",), paradas=1, visto=DEPOIS),
    ])
    assert len(ests) == 1
    assert (ests[0].milhas, ests[0].cia_aerea, ests[0].atualizado_em) == (91_000, "CM", DEPOIS)


def test_data_vem_do_sinal_da_estimativa_escolhida():
    # Sinal United mais recente não pode "rejuvenescer" a estimativa Copa (mais barata).
    (est,) = estimar_ofertas_azul([
        _sinal(programa="aeroplan", destino="IAD", cias=("CM",), paradas=1, visto=ANTES),
        _sinal(programa="lifemiles", destino="IAD", cias=("UA",), paradas=1, visto=DEPOIS),
    ])
    assert (est.cia_aerea, est.atualizado_em) == ("CM", ANTES)
    # Ordem inversa: a mesma resposta.
    (est,) = estimar_ofertas_azul([
        _sinal(programa="lifemiles", destino="IAD", cias=("UA",), paradas=1, visto=DEPOIS),
        _sinal(programa="aeroplan", destino="IAD", cias=("CM",), paradas=1, visto=ANTES),
    ])
    assert (est.cia_aerea, est.atualizado_em) == ("CM", ANTES)


def test_sinais_da_mesma_estimativa_ficam_com_a_visita_mais_recente():
    (est,) = estimar_ofertas_azul([
        _sinal(programa="aeroplan", destino="PTY", cias=("CM",), visto=ANTES),
        _sinal(programa="lifemiles", destino="PTY", cias=("AV", "CM"), visto=DEPOIS),
    ])
    assert (est.milhas, est.atualizado_em) == (78_500, DEPOIS)


def test_estimativa_nao_gera_estimativa():
    (est,) = estimar_ofertas_azul([_sinal(cias=("UA",))])
    assert estimar_ofertas_azul([est]) == []


# ── tabela editável ───────────────────────────────────────────────────────────

def test_aeroporto_vale_antes_do_pais():
    tabela = {("UA", "IAH", "economica"): 90_000, ("UA", "US", "economica"): 99_000}
    assert pontos_da_tabela(tabela, "UA", "IAH", "economica") == 90_000
    assert pontos_da_tabela(tabela, "UA", "EWR", "economica") == 99_000
    assert pontos_da_tabela(tabela, "UA", "LHR", "economica") is None
    assert pontos_da_tabela(tabela, "CM", "IAH", "economica") is None


def test_executiva_estima_quando_a_tabela_tem_a_linha():
    tabela = {**TARIFAS_CALIBRADAS, ("CM", "PTY", "executiva"): 146_000}
    (est,) = estimar_ofertas_azul([_sinal(destino="PTY", cias=("CM",), cabine=Cabine.EXECUTIVA)], tabela)
    assert (est.milhas, est.cabine) == (146_000, Cabine.EXECUTIVA)
    assert "/BUSINESS/" in est.link_reserva
    # Sem a linha de executiva, nada (a tabela padrão só tem econômica).
    assert estimar_ofertas_azul([_sinal(destino="PTY", cias=("CM",), cabine=Cabine.EXECUTIVA)]) == []


def test_tabela_vazia_nao_estima():
    assert estimar_ofertas_azul([_sinal(cias=("UA",))], {}) == []


def test_econ_e_executiva_do_mesmo_dia_sao_estimativas_separadas():
    tabela = {**TARIFAS_CALIBRADAS, ("UA", "US", "executiva"): 250_000}
    ests = estimar_ofertas_azul([_sinal(cias=("UA",)), _sinal(cias=("UA",), cabine=Cabine.EXECUTIVA)], tabela)
    assert sorted(e.milhas for e in ests) == [99_000, 250_000]


def test_pais_do_destino():
    assert pais_do_destino("PTY") == "PA"
    assert pais_do_destino("us") == "US"
    assert pais_do_destino("ZZ") is None
    assert pais_do_destino("ZZQ") is None


class _SessaoTabela:
    def __init__(self, linhas=None, erro=None):
        self.linhas, self.erro, self.consultas, self.rollbacks = linhas or [], erro, 0, 0

    async def rollback(self):
        self.rollbacks += 1

    async def execute(self, *_a, **_k):
        self.consultas += 1
        if self.erro:
            raise self.erro

        class R:
            def __init__(self, linhas):
                self._l = linhas

            def all(self):
                return self._l
        return R(self.linhas)


@pytest.fixture
def sem_cache(monkeypatch):
    monkeypatch.setattr(settings, "upstash_redis_rest_url", "")
    monkeypatch.setattr(settings, "upstash_redis_rest_token", "")
    from app.services import cache as cache_mod
    monkeypatch.setattr(cache_mod, "_client", None)
    monkeypatch.setattr(azul_pelo_mundo, "_mem", {"tabela": None, "ts": 0.0})


def test_tabela_vem_do_banco_e_fica_em_memoria(sem_cache):
    sessao = _SessaoTabela([("CM", "PTY", "economica", 80_000)])
    assert asyncio.run(tarifas_vigentes(sessao)) == {("CM", "PTY", "economica"): 80_000}
    assert asyncio.run(tarifas_vigentes(sessao)) == {("CM", "PTY", "economica"): 80_000}
    assert sessao.consultas == 1
    asyncio.run(azul_pelo_mundo.invalidar_tarifas())
    asyncio.run(tarifas_vigentes(sessao))
    assert sessao.consultas == 2


def test_banco_fora_do_ar_usa_a_calibracao_e_libera_a_sessao(sem_cache):
    sessao = _SessaoTabela(erro=RuntimeError("db"))
    assert asyncio.run(tarifas_vigentes(sessao)) == TARIFAS_CALIBRADAS
    assert sessao.rollbacks == 1  # a valoração usa a mesma sessão logo depois


def test_banco_fora_do_ar_usa_a_ultima_tabela_lida(sem_cache):
    asyncio.run(tarifas_vigentes(_SessaoTabela([("CM", "PTY", "economica", 80_000)])))
    azul_pelo_mundo._mem["ts"] = 0.0  # cópia local vencida
    sessao = _SessaoTabela(erro=RuntimeError("db"))
    assert asyncio.run(tarifas_vigentes(sessao)) == {("CM", "PTY", "economica"): 80_000}


# ── cias do seats.aero ────────────────────────────────────────────────────────

def test_cias_da_cabine():
    assert _cias_da_cabine({"YAirlines": "UA, CM , ua"}, "Y") == ["CM", "UA"]
    assert _cias_da_cabine({"JAirlinesRaw": "AC,NH"}, "J") == ["AC", "NH"]
    assert _cias_da_cabine({"YAirlines": ""}, "Y") is None
    assert _cias_da_cabine({"YAirlines": "???, X"}, "Y") is None
    assert _cias_da_cabine({}, "Y") is None


# ── orquestrador ──────────────────────────────────────────────────────────────

DATA_BUSCA = date.today() + timedelta(days=30)


class _Fonte(BaseAdapter):
    nome = "fonte_apm"

    async def buscar(self, req):
        return [_sinal(cias=("UA",), data=DATA_BUSCA), Oferta(
            origem="GRU", destino="IAH", data_ida=DATA_BUSCA, cia_aerea="smiles", cabine=Cabine.ECONOMICA,
            programa="smiles", milhas=90000, taxas_valor=Decimal("300"), fonte=self.nome,
        )]


class _Sessao:
    async def execute(self, *_a, **_k):
        class R:
            def all(self):
                return [("smiles", Decimal("16.00")), ("azul", Decimal("14.00")), ("aeroplan", Decimal("70.00"))]
        return R()


@pytest.fixture
def ambiente(monkeypatch):
    from app.services import cache as cache_mod
    from app.services import valoracao

    monkeypatch.setattr(settings, "upstash_redis_rest_url", "")
    monkeypatch.setattr(settings, "upstash_redis_rest_token", "")
    monkeypatch.setattr(cache_mod, "_client", None)
    monkeypatch.setattr(valoracao, "_mem", {"cotacoes": {}, "ts": 0.0})
    monkeypatch.setattr(registry, "_cache", {})
    monkeypatch.setitem(registry._DISPONIVEIS, "fonte_apm", _Fonte)
    monkeypatch.setattr(settings, "fontes_disponibilidade", "fonte_apm")
    dados: dict = {}

    async def _get(key):
        return dados.get(key)

    async def _set(key, value, ttl=900):
        dados[key] = value
        return True

    monkeypatch.setattr(orquestrador, "cache_get", _get)
    monkeypatch.setattr(orquestrador, "cache_set", _set)

    async def _tarifas(_session):
        return dict(TARIFAS_CALIBRADAS)

    monkeypatch.setattr(orquestrador, "tarifas_vigentes", _tarifas)
    return dados


def _req(**extra) -> BuscaRequest:
    return BuscaRequest(origem="GRU", destino="IAH", data_ida=DATA_BUSCA, **extra)


def test_busca_inclui_estimativa_valorada_e_marca_internacional(ambiente, monkeypatch):
    r = asyncio.run(orquestrador.buscar_passagens(_req(), _Sessao()))
    (est,) = [o for o in r.ofertas if o.estimada]
    assert est.custo_total_brl == Decimal("1386.00")  # 99 × R$ 14, sem taxa
    assert est.taxas_informadas is False
    assert all(o.internacional for o in r.ofertas)
    # Parcial (taxa não informada) nunca vem antes de total completo.
    assert r.ofertas[-1] is est
    (gravado,) = ambiente.values()
    assert any(o["estimada"] for o in gravado["ofertas"])
    assert all(k.startswith("busca:v7:") for k in ambiente)


@pytest.mark.parametrize("programas,esperado", [(["smiles"], 0), (["azul"], 1), (["azul", "aeroplan"], 1)])
def test_filtro_de_programas_respeita_a_azul(ambiente, programas, esperado):
    r = asyncio.run(orquestrador.buscar_passagens(_req(programas=programas), _Sessao()))
    assert sum(o.estimada for o in r.ofertas) == esperado
    assert {o.programa for o in r.ofertas} <= set(programas)
