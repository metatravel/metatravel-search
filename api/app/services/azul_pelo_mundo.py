"""
Azul Pelo Mundo: link da busca exata e estimativa da tarifa de parceiro (United e Copa).

O seats.aero não traz a Azul para voos de parceiros. Calibração de 14/12/2026, com
20 buscas no Azul Pelo Mundo saindo do Brasil:

- Quando Aeroplan ou LifeMiles mostram vaga saver em voo United (UA) ou Copa (CM)
  na data, o Azul Pelo Mundo mostrou a tarifa baixa de parceiro em 13 de 13 casos.
  O sinal vindo só do programa United errou 1 de 2 (GRU→MCO) e fica de fora.
- United para os EUA: 99.000 pontos na econômica (4 de 4), taxa ≈ R$ 175.
- Copa: depende do destino, não da origem brasileira. PTY 78.500 (6 de 6, de
  GRU/GIG/BSB/CNF/MAO/POA), SJO 68.000, MIA e IAD 79.500, ORD 91.000. Taxa até
  PTY ≈ R$ 76. Subiu 1.000 pontos em poucos dias (acompanha câmbio).
- Sem vaga saver aparece a tarifa cheia (177 mil a 850 mil): nada é estimado.
- Executiva: um caso só (Copa MAO→PTY, 146.000). Insuficiente: não estima.

A oferta estimada sai com `estimada=True` e `taxas_informadas=False` (a tela mostra
"+ taxas" e a põe depois dos totais completos). O link leva à busca exata no Azul
Pelo Mundo, onde o agente confere voo, pontos e taxa antes de cotar.
"""
import re
from datetime import date
from decimal import Decimal
from functools import lru_cache
from typing import Iterable, Optional

from app.data.aeroportos import dados_iata
from app.schemas.oferta import Cabine, Oferta

CALIBRADO_EM = "2026-12-14"
FONTE_ESTIMATIVA = "estimativa_azul_pelo_mundo"
PROGRAMA_AZUL = "azul"

# Programas cuja vaga em UA/CM indica tarifa saver de parceiro: Aeroplan e LifeMiles só
# vendem voo de parceiro Star Alliance com vaga saver. O seats.aero informa as cias por
# cabine e dia (campo agregado, não por voo); a calibração usou exatamente esse sinal.
# O programa United fica de fora: nele a UA tem preço dinâmico, sem relação com saver.
PROGRAMAS_SINAL = frozenset({"aeroplan", "lifemiles"})

PONTOS_UNITED_EUA = 99_000
PONTOS_COPA_POR_DESTINO: dict[str, int] = {
    "PTY": 78_500,
    "SJO": 68_000,
    "MIA": 79_500,
    "IAD": 79_500,
    "ORD": 91_000,
}

_BASE_URL = "https://azulpelomundo.voeazul.com.br/flights/OW"
_IATA = re.compile(r"^[A-Z]{3}$")
_CABINE_URL = {
    Cabine.ECONOMICA: "ECONOMY",
    Cabine.PREMIUM_ECONOMICA: "ECONOMY",
    Cabine.EXECUTIVA: "BUSINESS",
    Cabine.PRIMEIRA: "BUSINESS",
}


@lru_cache(maxsize=4096)
def _pais(iata: str) -> Optional[str]:
    aeroporto = dados_iata().get(iata.upper())
    pais = aeroporto.get("country") if aeroporto else None
    return pais or None


def eh_internacional(origem: str, destino: str) -> bool:
    """Países diferentes. Aeroporto desconhecido não conta como internacional."""
    po, pd = _pais(origem), _pais(destino)
    return po is not None and pd is not None and po != pd


def url_azul_pelo_mundo(origem: str, destino: str, data: date, cabine: Cabine | str) -> Optional[str]:
    """Busca só ida, 1 adulto, na cabine pedida (premium vira econômica; primeira, executiva)."""
    o, d = origem.upper(), destino.upper()
    if not _IATA.match(o) or not _IATA.match(d):
        return None
    try:
        cab = _CABINE_URL[Cabine(cabine)]
    except ValueError:
        return None
    return f"{_BASE_URL}/{o}/{d}/-/-/{data.isoformat()}/-/1/0/0/0/0/ALL/F/{cab}/-/-/-/-/A/-"


def _estimativa(o: Oferta) -> Optional[tuple[int, int, str]]:
    """(pontos, paradas, cia) estimados a partir de uma oferta-sinal; None se ela não é sinal."""
    if o.estimada or o.programa not in PROGRAMAS_SINAL or o.cabine != Cabine.ECONOMICA:
        return None
    if _pais(o.origem) != "BR" or _pais(o.destino) in (None, "BR"):
        return None
    cias = set(o.cias_operadoras or ())
    candidatos: list[tuple[int, int, str]] = []
    if "CM" in cias and o.destino in PONTOS_COPA_POR_DESTINO:
        candidatos.append((PONTOS_COPA_POR_DESTINO[o.destino], o.paradas, "CM"))
    if "UA" in cias and _pais(o.destino) == "US":
        candidatos.append((PONTOS_UNITED_EUA, o.paradas, "UA"))
    return min(candidatos) if candidatos else None


def estimar_ofertas_azul(ofertas: Iterable[Oferta]) -> list[Oferta]:
    """Uma oferta estimada por (sentido, data, origem, destino) com sinal; a menor, se houver mais de uma."""
    melhores: dict[tuple, Oferta] = {}
    for o in ofertas:
        est = _estimativa(o)
        if est is None:
            continue
        pontos, paradas, cia = est
        chave = (o.sentido, o.data_ida, o.origem, o.destino)
        atual = melhores.get(chave)
        if atual is not None:
            mesma = (atual.milhas, atual.paradas, atual.cia_aerea) == (pontos, paradas, cia)
            if mesma:
                # Outro sinal da mesma estimativa: vale a visita mais recente.
                if o.atualizado_em > atual.atualizado_em:
                    atual.atualizado_em = o.atualizado_em
                continue
            if (atual.milhas, atual.paradas) <= (pontos, paradas):
                continue
        # A data é a do sinal que sustenta esta estimativa, não a de outra cia.
        melhores[chave] = Oferta(
            origem=o.origem,
            destino=o.destino,
            data_ida=o.data_ida,
            data_volta=o.data_volta,
            sentido=o.sentido,
            cia_aerea=cia,
            cabine=Cabine.ECONOMICA,
            paradas=paradas,
            programa=PROGRAMA_AZUL,
            milhas=pontos,
            taxas_moeda="BRL",
            taxas_valor=Decimal("0"),
            taxas_informadas=False,
            link_reserva=url_azul_pelo_mundo(o.origem, o.destino, o.data_ida, Cabine.ECONOMICA),
            fonte=FONTE_ESTIMATIVA,
            cias_operadoras=[cia],
            estimada=True,
            internacional=True,
            atualizado_em=o.atualizado_em,
        )
    return list(melhores.values())


def marcar_internacional(ofertas: Iterable[Oferta]) -> None:
    for o in ofertas:
        o.internacional = eh_internacional(o.origem, o.destino)
