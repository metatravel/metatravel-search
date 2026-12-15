"""
Explorar destinos: origem(ns) × região ou lista de destinos × intervalo de datas.

Fatia a consulta em chamadas ao adapter com listas separadas por vírgula
(grupos de até 15 destinos × janelas de até 31 dias), roda no máximo 4 em
paralelo dentro de um prazo total, valora todas as ofertas de uma vez e
resume por destino (melhor do período) e por data (melhor do dia).

Mesmas regras de robustez do orquestrador: chamada que falha ou estoura o
orçamento entra em `fontes_com_falha` e o resto segue; resultado com falha não
vai para o cache. Contrato: docs/contrato-p2.md.
"""
import asyncio
import hashlib
import logging
import math
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.base import BaseAdapter, ConsultaFonte, ResultadoFonte
from app.adapters.registry import fontes_ativas
from app.config import settings
from app.data.aeroportos import dados_iata
from app.data.regioes import aeroporto_curado
from app.models.milhas import ProgramaMilhas
from app.schemas.explorar import DestinoResumo, ExplorarRequest, MelhorPorData
from app.schemas.oferta import Cabine, Oferta
from app.services.cache import cache_get, cache_set
from app.services.valoracao import chave_valor, valorar_ofertas

logger = logging.getLogger(__name__)

GRUPO_MAX_DESTINOS = 15
JANELA_MAX_DIAS = 31
CONCORRENCIA_MAX = 4
# Prazo absoluto do POST /api/explorar, contado do início do handler (a função
# na Vercel tem maxDuration 60 s). Etapas dentro dele:
# - fontes: até ORCAMENTO_FONTES_S desde o início;
# - valoração: até o prazo menos RESERVA_POS_VALORACAO_S (senão 504);
# - cache_set: no máximo CACHE_TIMEOUT_S; log: min(5, restante - 1) ou pulado.
PRAZO_TOTAL_S = 50.0
ORCAMENTO_FONTES_S = 38.0
RESERVA_POS_VALORACAO_S = 4.0
CACHE_TIMEOUT_S = 2.0
# Chamada que só começaria com menos que isto de orçamento nem é feita (falha).
_ORCAMENTO_MIN_CHAMADA_S = 2.0
# Folga sobre o orçamento passado ao adapter antes de cancelar a chamada (o
# adapter já encerra sozinho dentro do orçamento; isto é a rede de segurança).
_FOLGA_CANCELAMENTO_S = 1.5

CACHE_TTL_S = 900
_CACHE_VERSAO = "v2"  # v2: ofertas com taxas_informadas (Livelo)

MSG_COTA_BAIXA = (
    "Cota diária da fonte quase no fim; a exploração fica bloqueada para preservar "
    "as cotações. Tente após 21h (horário de Brasília)."
)


MSG_PRAZO_VALORACAO = (
    "A exploração passou do tempo limite ao calcular os valores em R$. "
    "Tente de novo em instantes ou reduza o intervalo de datas ou a lista de destinos."
)


class PrazoEsgotado(Exception):
    """A valoração não terminou dentro do prazo total do endpoint."""


class CotaInsuficiente(Exception):
    """A última cota diária conhecida da fonte está abaixo de EXPLORAR_COTA_MINIMA."""

    def __init__(self, cota: int):
        super().__init__(f"cota restante {cota}")
        self.cota = cota


@dataclass
class ResultadoExplorar:
    destinos: list[DestinoResumo]
    destinos_consultados: list[str]
    cache_hit: bool = False
    fontes_consultadas: list[str] = field(default_factory=list)
    fontes_com_falha: list[str] = field(default_factory=list)
    fontes_truncadas: list[str] = field(default_factory=list)
    cota_restante: Optional[int] = None
    total_ofertas: int = 0


def prazo_final(inicio: float) -> float:
    """Instante (loop.time()) em que o POST /api/explorar precisa ter respondido."""
    return inicio + PRAZO_TOTAL_S


def segundos_ate_reset_cota(agora: Optional[datetime] = None) -> int:
    """Segundos até a próxima meia-noite UTC (reset da cota diária do seats.aero)."""
    agora = agora or datetime.now(timezone.utc)
    amanha = (agora + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return max(1, int((amanha - agora).total_seconds()))


def fontes_exploracao() -> list[BaseAdapter]:
    """Fontes ativas que aceitam listas de aeroportos numa chamada."""
    return [a for a in fontes_ativas() if a.aceita_listas]


async def cota_conhecida(adapters: list[BaseAdapter]) -> Optional[int]:
    """Menor cota conhecida entre as fontes; None se nenhuma informa."""
    valores: list[int] = []
    for adapter in adapters:
        try:
            valor = await adapter.cota_restante()
        except Exception as exc:  # noqa: BLE001 — cota desconhecida não bloqueia
            logger.warning("[explorar] cota de %s ilegível: %s", adapter.nome, exc)
            continue
        if valor is not None:
            valores.append(valor)
    return min(valores) if valores else None


# ── Fatiamento ───────────────────────────────────────────────────────────────

def _grupos(destinos: list[str], maximo: Optional[int] = None) -> list[tuple[str, ...]]:
    """
    Grupos de até 15 (ou `maximo`), equilibrados (20 → 10 + 10), para diluir o
    risco de truncar.
    """
    if not destinos:
        return []
    n_grupos = math.ceil(len(destinos) / (maximo or GRUPO_MAX_DESTINOS))
    tamanho = math.ceil(len(destinos) / n_grupos)
    return [tuple(destinos[i:i + tamanho]) for i in range(0, len(destinos), tamanho)]


def _janelas(data_ida: date, data_fim: date) -> list[tuple[date, date]]:
    """Janelas consecutivas de até 31 datas (inclusive), cobrindo data_ida..data_fim."""
    janelas: list[tuple[date, date]] = []
    inicio = data_ida
    while inicio <= data_fim:
        fim = min(inicio + timedelta(days=JANELA_MAX_DIAS - 1), data_fim)
        janelas.append((inicio, fim))
        inicio = fim + timedelta(days=1)
    return janelas


def fatiar(
    origens: list[str], destinos: list[str], data_ida: date, data_fim: date, cabine: Cabine,
    programas: list[str] | tuple[str, ...] = (),
) -> list[ConsultaFonte]:
    """
    Uma ConsultaFonte por par (grupo de destinos × janela de datas), com todas as origens.
    `programas` (slugs do banco; vazio = todos) vai em cada consulta, ordenado e sem repetidos.
    """
    fontes = tuple(sorted(set(programas)))
    return [
        ConsultaFonte(origens=tuple(origens), destinos=grupo, data_ida=ini, data_fim=fim, cabine=cabine,
                      fontes=fontes)
        for grupo in _grupos(destinos)
        for ini, fim in _janelas(data_ida, data_fim)
    ]


async def programas_desconhecidos(programas: list[str], session: AsyncSession) -> list[str]:
    """
    Slugs que nenhuma fonte do explorar conhece e que também não estão no banco.
    O banco só é consultado quando sobra algum slug fora do mapa das fontes; se a consulta
    falhar, não bloqueia (o filtro depois da busca continua garantindo o resultado).
    """
    conhecidos: set[str] = set()
    for adapter in fontes_exploracao():
        conhecidos |= adapter.programas_conhecidos
    faltam = [p for p in programas if p not in conhecidos]
    if not faltam:
        return []
    try:
        linhas = (await session.execute(
            select(ProgramaMilhas.slug).where(ProgramaMilhas.slug.in_(faltam))
        )).all()
    except Exception as exc:  # noqa: BLE001
        logger.warning("[explorar] não foi possível conferir programas no banco: %s", exc)
        return []
    no_banco = {linha[0] for linha in linhas}
    return [p for p in faltam if p not in no_banco]


# ── Execução com concorrência e orçamento ────────────────────────────────────

async def _executar(
    adapters: list[BaseAdapter], consultas: list[ConsultaFonte], prazo: float
) -> list[tuple[BaseAdapter, "ResultadoFonte | Exception"]]:
    """
    Roda cada (fonte × consulta) com no máximo CONCORRENCIA_MAX em paralelo, até
    `prazo` (loop.time()). Nunca levanta: falha, timeout ou cancelamento por
    orçamento viram uma exceção no lugar do resultado.
    """
    loop = asyncio.get_running_loop()
    semaforo = asyncio.Semaphore(CONCORRENCIA_MAX)

    async def _uma(adapter: BaseAdapter, consulta: ConsultaFonte) -> "ResultadoFonte | Exception":
        async with semaforo:
            restante = prazo - loop.time()
            if restante < _ORCAMENTO_MIN_CHAMADA_S:
                return TimeoutError(f"{adapter.nome}: orçamento do explorar esgotado")
            orcamento = min(adapter.timeout_s, restante)
            try:
                r = await asyncio.wait_for(
                    adapter.buscar_varios(consulta, orcamento_s=orcamento),
                    timeout=orcamento + _FOLGA_CANCELAMENTO_S,
                )
            except asyncio.TimeoutError:
                return TimeoutError(f"{adapter.nome}: sem resposta em {orcamento:.0f}s")
            except Exception as exc:  # noqa: BLE001 — a falha é registrada, não propagada
                return exc
            return r if isinstance(r, ResultadoFonte) else ResultadoFonte(ofertas=list(r))

    pares = [(a, c) for a in adapters for c in consultas]
    tarefas = [asyncio.create_task(_uma(a, c)) for a, c in pares]
    if not tarefas:
        return []
    try:
        # Rede de segurança: o que ainda estiver rodando depois do prazo (mais a
        # folga) é cancelado e conta como falha da fonte.
        espera = max(0.0, prazo - loop.time()) + _FOLGA_CANCELAMENTO_S + 0.5
        await asyncio.wait(tarefas, timeout=espera)
    finally:
        # Também quando o próprio explorar é cancelado (cliente desistiu, função
        # encerrada): nenhuma chamada à fonte pode seguir gastando cota sozinha.
        # O CancelledError de fora continua propagando depois do recolhimento.
        pendentes = [t for t in tarefas if not t.done()]
        for t in pendentes:
            t.cancel()
        if pendentes:
            await asyncio.gather(*pendentes, return_exceptions=True)

    resultados: list[tuple[BaseAdapter, "ResultadoFonte | Exception"]] = []
    for (adapter, _), tarefa in zip(pares, tarefas):
        if tarefa.cancelled():
            resultados.append((adapter, TimeoutError(f"{adapter.nome}: cancelada por orçamento")))
        elif tarefa.exception() is not None:
            resultados.append((adapter, tarefa.exception()))  # type: ignore[arg-type]
        else:
            resultados.append((adapter, tarefa.result()))
    return resultados


# ── Agregação ────────────────────────────────────────────────────────────────

def _chave_oferta(o: Oferta) -> tuple:
    """
    Melhor = total completo mais barato; sem nenhum completo, o valor parcial (taxa não
    informada, ex.: Livelo) mais barato; sem valor em R$, a menor milhagem.
    Empate → menor milhas. Resto só desempata.
    """
    return (*chave_valor(o), o.milhas, o.data_ida, o.programa, o.origem)


def _chave_destino(r: DestinoResumo) -> tuple:
    """Destinos com total completo, depois só com valor parcial, depois sem valor (por menor milhas)."""
    if r.melhor is not None and r.melhor.custo_total_brl is not None:
        return (*chave_valor(r.melhor), r.melhor.milhas, r.destino)
    menor_milhas = min((p.melhor.milhas for p in r.por_data), default=0)
    return (2, Decimal(0), menor_milhas, r.destino)


def _cidade_pais(iata: str) -> tuple[str, str]:
    """Região curada (português); fora dela, airportsdata (cidade em inglês, país ISO-2)."""
    curado = aeroporto_curado(iata)
    if curado is not None:
        return curado.cidade, curado.pais
    try:
        info = dados_iata().get(iata) or {}
    except Exception:  # noqa: BLE001
        info = {}
    return (info.get("city") or iata), (info.get("country") or "")


def no_periodo_sem_repetidas(ofertas: list[Oferta], inicio: date, fim: date) -> list[Oferta]:
    """
    Descarta ofertas com data fora de [inicio, fim] e repetidas entre chamadas
    (mesmo programa, rota, data, cabine, milhas e taxas); entre repetidas, fica
    a vista mais recentemente pela fonte. Repetida sem data da fonte (atualizado_em é a
    hora da busca) nunca substitui uma com data conhecida.
    """
    unicas: dict[tuple, Oferta] = {}
    for o in ofertas:
        if not (inicio <= o.data_ida <= fim):
            continue
        chave = (o.programa, o.origem, o.destino, o.data_ida, o.cabine, o.milhas, o.taxas_valor, o.taxas_moeda)
        atual = unicas.get(chave)
        if atual is None or (o.visto_conhecido, o.atualizado_em) > (atual.visto_conhecido, atual.atualizado_em):
            unicas[chave] = o
    return list(unicas.values())


def resumir(ofertas: list[Oferta]) -> list[DestinoResumo]:
    """Agrupa por destino; destino sem oferta não aparece."""
    por_destino: dict[str, list[Oferta]] = {}
    for o in ofertas:
        por_destino.setdefault(o.destino, []).append(o)

    resumos: list[DestinoResumo] = []
    for destino, lista in por_destino.items():
        por_data: dict[date, Oferta] = {}
        for o in lista:
            atual = por_data.get(o.data_ida)
            if atual is None or _chave_oferta(o) < _chave_oferta(atual):
                por_data[o.data_ida] = o
        com_valor = [o for o in lista if o.custo_total_brl is not None]
        cidade, pais = _cidade_pais(destino)
        resumos.append(
            DestinoResumo(
                destino=destino,
                cidade=cidade,
                pais=pais,
                melhor=min(com_valor, key=_chave_oferta) if com_valor else None,
                datas_com_disponibilidade=len(por_data),
                programas=sorted({o.programa for o in lista}),
                por_data=[MelhorPorData(data=d, melhor=por_data[d]) for d in sorted(por_data)],
            )
        )
    resumos.sort(key=_chave_destino)
    return resumos


# ── Cache ────────────────────────────────────────────────────────────────────

def _cache_key(req: ExplorarRequest, destinos: list[str]) -> str:
    payload = "|".join([
        ",".join(sorted(req.origens)),
        ",".join(sorted(destinos)),
        req.data_ida.isoformat(),
        req.data_fim.isoformat(),
        req.cabine.value,
        ",".join(sorted(set(req.programas))),
    ])
    digest = hashlib.sha256(payload.encode()).hexdigest()[:32]
    return f"explorar:{_CACHE_VERSAO}:{digest}"


def _ler_cache(cached: object, destinos: list[str]) -> Optional[ResultadoExplorar]:
    """Entrada em formato inesperado ou corrompida conta como miss."""
    if not isinstance(cached, dict) or not isinstance(cached.get("destinos"), list):
        return None
    fontes = cached.get("fontes_consultadas")
    if not isinstance(fontes, list) or not fontes or not all(isinstance(f, str) for f in fontes):
        return None
    truncadas = cached.get("fontes_truncadas") or []
    total = cached.get("total_ofertas")
    try:
        return ResultadoExplorar(
            destinos=[DestinoResumo.model_validate(d) for d in cached["destinos"]],
            destinos_consultados=list(destinos),
            cache_hit=True,
            fontes_consultadas=list(fontes),
            fontes_truncadas=[t for t in truncadas if isinstance(t, str)] if isinstance(truncadas, list) else [],
            total_ofertas=total if isinstance(total, int) else 0,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("[explorar] cache inválido, ignorando: %s", exc)
        return None


# ── Fluxo principal ──────────────────────────────────────────────────────────

async def explorar_destinos(
    req: ExplorarRequest, session: AsyncSession, inicio: Optional[float] = None
) -> ResultadoExplorar:
    """
    `inicio` = loop.time() do início do handler (o prazo total conta dali).
    Levanta CotaInsuficiente se a cota conhecida da fonte estiver abaixo do
    mínimo e PrazoEsgotado se a valoração não couber no prazo. Sem fonte que
    aceite listas, devolve fontes_consultadas vazio (o endpoint responde 503).
    """
    loop = asyncio.get_running_loop()
    inicio = loop.time() if inicio is None else inicio
    prazo = prazo_final(inicio)
    adapters = fontes_exploracao()
    destinos = req.destinos_efetivos

    cota = await cota_conhecida(adapters)

    # Cache primeiro: resultado em cache não gasta cota da fonte, então não há
    # motivo para recusá-lo quando a cota está baixa.
    key = _cache_key(req, destinos)
    try:
        cached = await asyncio.wait_for(cache_get(key), timeout=CACHE_TIMEOUT_S)
    except Exception as exc:  # noqa: BLE001 — Redis lento ou fora: segue sem cache
        logger.warning("[explorar] leitura do cache falhou (%s)", type(exc).__name__)
        cached = None
    if cached is not None:
        resultado = _ler_cache(cached, destinos)
        if resultado is not None:
            resultado.cota_restante = cota
            return resultado

    # A checagem é feita uma vez, antes do lote: um lote pode passar do mínimo em
    # até 24 chamadas (8 consultas × 3 páginas), o que é aceitável com mínimo de 100.
    if cota is not None and cota < settings.explorar_cota_minima:
        raise CotaInsuficiente(cota)

    if not adapters:
        logger.error("[explorar] nenhuma fonte que aceite listas de aeroportos está configurada")
        return ResultadoExplorar(destinos=[], destinos_consultados=destinos, cota_restante=cota)

    consultas = fatiar(req.origens, destinos, req.data_ida, req.data_fim, req.cabine, req.programas)
    logger.info("[explorar] %s -> %d destinos, %d chamadas por fonte via %s",
                req.origens, len(destinos), len(consultas), [a.nome for a in adapters])
    prazo_fontes = min(inicio + ORCAMENTO_FONTES_S, prazo - RESERVA_POS_VALORACAO_S)
    resultados = await _executar(adapters, consultas, prazo_fontes)

    todas: list[Oferta] = []
    com_falha: list[str] = []
    truncadas: list[str] = []
    cotas: list[int] = []
    for adapter, resultado in resultados:
        if isinstance(resultado, Exception):
            logger.warning("[explorar] fonte %s falhou numa chamada: %s", adapter.nome, resultado)
            if adapter.nome not in com_falha:
                com_falha.append(adapter.nome)
            continue
        if resultado.truncado and adapter.nome not in truncadas:
            truncadas.append(adapter.nome)
        if resultado.falha_parcial and adapter.nome not in com_falha:
            com_falha.append(adapter.nome)
        if resultado.cota_restante is not None:
            cotas.append(resultado.cota_restante)
        todas.extend(resultado.ofertas)

    # Só o que foi pedido: a fonte devolve rota e data no item, e o ranking é por
    # destino consultado dentro do período.
    todas = no_periodo_sem_repetidas(todas, req.data_ida, req.data_fim)
    origens_set, destinos_set = set(req.origens), set(destinos)
    todas = [o for o in todas if o.origem in origens_set and o.destino in destinos_set]
    if req.programas:
        slugs = set(req.programas)
        todas = [o for o in todas if o.programa in slugs]

    # Uma chamada só, com tudo, dentro do prazo (sobrando a reserva para cache e log).
    try:
        todas = await asyncio.wait_for(
            valorar_ofertas(session, todas), timeout=prazo - loop.time() - RESERVA_POS_VALORACAO_S,
        )
    except asyncio.TimeoutError as exc:
        logger.error("[explorar] valoração estourou o prazo total (%d ofertas)", len(todas))
        raise PrazoEsgotado(MSG_PRAZO_VALORACAO) from exc
    resumos = resumir(todas)
    consultadas = [a.nome for a in adapters]
    logger.info("[explorar] concluido ofertas=%d destinos=%d falhas=%s truncadas=%s",
                len(todas), len(resumos), com_falha, truncadas)

    # Resultado com falha não vai para o cache: seria servido por 15 min como completo.
    timeout_cache = min(CACHE_TIMEOUT_S, prazo - loop.time())
    if not com_falha and timeout_cache > 0:
        try:
            await asyncio.wait_for(
                cache_set(
                    key,
                    {
                        "destinos": [r.model_dump(mode="json") for r in resumos],
                        "fontes_consultadas": consultadas,
                        "fontes_truncadas": truncadas,
                        "total_ofertas": len(todas),
                    },
                    ttl=CACHE_TTL_S,
                ),
                timeout=timeout_cache,
            )
        except Exception as exc:  # noqa: BLE001 — sem cache, a resposta segue
            logger.warning("[explorar] gravação no cache falhou (%s)", type(exc).__name__)

    return ResultadoExplorar(
        destinos=resumos,
        destinos_consultados=destinos,
        cache_hit=False,
        fontes_consultadas=consultadas,
        fontes_com_falha=com_falha,
        fontes_truncadas=truncadas,
        cota_restante=min(cotas) if cotas else await cota_conhecida(adapters),
        total_ofertas=len(todas),
    )


# ── Reaproveitados pelo serviço de conexões (app/services/conexoes.py) ───────
# Nomes públicos para as mesmas funções; o comportamento do explorar não muda.
executar_consultas = _executar
grupos_equilibrados = _grupos
chave_oferta = _chave_oferta
cidade_pais = _cidade_pais
