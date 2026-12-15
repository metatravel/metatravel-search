"""
Conexões em bilhete separado: o voo direto origem→destino comparado com
origem→HUB num bilhete e HUB→destino em outro (ex.: GRU→DFW + DFW→LAX).

Só disponibilidade em milhas das fontes do explorar (seats.aero). Reaproveita a
execução do explorar: mesma concorrência, orçamento das fontes, prazo total,
cota mínima, falha parcial e cache de 15 min (chave própria). Consultas:
- direto: origens → [destino], data_ida..data_fim;
- trecho 1: origens → hubs (grupos de até 15), data_ida..data_fim;
- trecho 2: hubs como ORIGENS (grupos de até 8) → [destino],
  data_ida..data_fim + dias_conexao.
O trecho 2 usa grupos menores porque rotas domésticas dos EUA têm muitos
programas: 15 hubs → LAX em 8 dias passou de 1000 itens por página no seats.aero.

Todas as ofertas são valoradas juntas; estimadas são descartadas. Para cada hub,
data d e k em 0..dias_conexao, combina o melhor trecho 1 de d com o melhor
trecho 2 de d+k saindo exatamente do hub. Contrato: docs/contrato-conexoes.md.
"""
import asyncio
import hashlib
import logging
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.base import ConsultaFonte
from app.config import settings
from app.data.regioes import REGIOES
from app.schemas.conexoes import MAX_HUBS, Combinacao, ConexoesRequest, HubOut
from app.schemas.oferta import Oferta
from app.services import explorar as exp
from app.services.cache import cache_get, cache_set
from app.services.explorar import CotaInsuficiente, PrazoEsgotado  # noqa: F401 — reexport p/ o endpoint
from app.services.valoracao import faixa_valor, valorar_ofertas

logger = logging.getLogger(__name__)

GRUPO_MAX_TRECHO1 = exp.GRUPO_MAX_DESTINOS  # 15 destinos (hubs) por chamada
GRUPO_MAX_TRECHO2 = 8                       # 8 hubs como origens por chamada
MAX_COMBINACOES = 60
# Oferta que a fonte não vê há mais que isto fica fora da comparação (inclusive do direto).
# Ex. real (15/12/2026): Azul MCO→LAX a 39.748 pts, visto pela última vez em 21/07/2026,
# aparecia como a melhor combinação. Com bilhetes separados, dado velho vira prejuízo.
MAX_IDADE_DIAS = 14

_CACHE_VERSAO = "v3"  # v3: sem ofertas de data desconhecida; v2: sem antigas (> MAX_IDADE_DIAS)

MSG_PRAZO_VALORACAO = (
    "A comparação de conexões passou do tempo limite ao calcular os valores em R$. "
    "Tente de novo em instantes ou reduza a janela de datas ou a lista de hubs."
)


class HubsIndisponiveis(ValueError):
    """Sem hubs informados e o destino não está em nenhuma região curada (o endpoint responde 422)."""


@dataclass
class ResultadoConexoes:
    hubs: list[str]
    direto_por_data: list[Oferta] = field(default_factory=list)
    melhor_direto: Optional[Oferta] = None
    combinacoes: list[Combinacao] = field(default_factory=list)
    cache_hit: bool = False
    fontes_consultadas: list[str] = field(default_factory=list)
    fontes_com_falha: list[str] = field(default_factory=list)
    truncado: bool = False
    cota_restante: Optional[int] = None
    total_ofertas: int = 0
    antigas_descartadas: int = 0


# ── Hubs ─────────────────────────────────────────────────────────────────────

def hubs_automaticos(destino: str, origens: list[str]) -> list[str]:
    """
    Aeroportos da região curada do destino (a primeira, na ordem de GET /api/regioes,
    quando ele está em mais de uma), na ordem curada, sem o destino e sem as origens,
    no máximo MAX_HUBS. Destino fora das regiões: HubsIndisponiveis.
    """
    regiao = next(
        (r for r in REGIOES.values() if any(a.iata == destino for a in r.aeroportos)), None,
    )
    if regiao is None:
        raise HubsIndisponiveis(
            f"{destino} não está em nenhuma região curada, então não há hubs automáticos. "
            f"Escolha os hubs manualmente (até {MAX_HUBS})."
        )
    excluidos = {destino, *origens}
    hubs = [a.iata for a in regiao.aeroportos if a.iata not in excluidos][:MAX_HUBS]
    if not hubs:
        raise HubsIndisponiveis(
            f"A região de {destino} não tem hubs além do destino e das origens. "
            f"Escolha os hubs manualmente (até {MAX_HUBS})."
        )
    return hubs


def hubs_efetivos(req: ConexoesRequest) -> list[str]:
    """Os hubs informados (já validados no schema) ou os automáticos."""
    return list(req.hubs) if req.hubs else hubs_automaticos(req.destino, req.origens)


def hubs_out(hubs: list[str]) -> list[HubOut]:
    """Cidade e país em português quando o hub é curado; senão, do airportsdata."""
    saida: list[HubOut] = []
    for iata in hubs:
        cidade, pais = exp.cidade_pais(iata)
        saida.append(HubOut(iata=iata, cidade=cidade, pais=pais))
    return saida


# ── Consultas ────────────────────────────────────────────────────────────────

def fim_trecho2(req: ConexoesRequest) -> date:
    return req.data_fim + timedelta(days=req.dias_conexao)


def montar_consultas(req: ConexoesRequest, hubs: list[str]) -> list[ConsultaFonte]:
    """Direto, trecho 1 (hubs como destinos, até 15) e trecho 2 (hubs como origens, até 8)."""
    programas = tuple(sorted(set(req.programas)))
    direto = exp.fatiar(req.origens, [req.destino], req.data_ida, req.data_fim, req.cabine, req.programas)
    trecho1 = [
        ConsultaFonte(origens=tuple(req.origens), destinos=grupo, data_ida=req.data_ida,
                      data_fim=req.data_fim, cabine=req.cabine, fontes=programas)
        for grupo in exp.grupos_equilibrados(hubs, GRUPO_MAX_TRECHO1)
    ]
    trecho2 = [
        ConsultaFonte(origens=grupo, destinos=(req.destino,), data_ida=req.data_ida,
                      data_fim=fim_trecho2(req), cabine=req.cabine, fontes=programas)
        for grupo in exp.grupos_equilibrados(hubs, GRUPO_MAX_TRECHO2)
    ]
    return direto + trecho1 + trecho2


# ── Combinação ───────────────────────────────────────────────────────────────

def _guardar_melhor(mapa: dict, chave: object, oferta: Oferta) -> None:
    atual = mapa.get(chave)
    if atual is None or exp.chave_oferta(oferta) < exp.chave_oferta(atual):
        mapa[chave] = oferta


def _percentual(economia: Decimal, base: Decimal) -> Optional[float]:
    if base <= 0:
        return None
    return float((economia * 100 / base).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def _montar_combinacao(hub: str, dia: date, dias: int, t1: Oferta, t2: Oferta,
                       direto: Optional[Oferta]) -> Combinacao:
    total = None
    if t1.custo_total_brl is not None and t2.custo_total_brl is not None:
        total = t1.custo_total_brl + t2.custo_total_brl
    direto_brl = direto.custo_total_brl if direto is not None else None
    economia = direto_brl - total if total is not None and direto_brl is not None else None
    return Combinacao(
        hub=hub,
        data_ida=dia,
        dias_conexao=dias,
        trecho1=t1,
        trecho2=t2,
        custo_total_brl=total,
        taxas_informadas=t1.taxas_informadas and t2.taxas_informadas,
        direto_mesmo_dia_brl=direto_brl,
        economia_brl=economia,
        economia_percentual=_percentual(economia, direto_brl) if economia is not None else None,
    )


def _chave_combinacao(c: Combinacao) -> tuple:
    """
    Totais completos (os dois trechos com taxa) primeiro, depois os com taxa não
    informada (ex.: Livelo; mesma regra do `chave_valor`), depois sem total. Dentro
    de cada faixa: menor total, menos dias de conexão; o resto só desempata.
    """
    if c.custo_total_brl is None:
        faixa = 2
    else:
        faixa = max(faixa_valor(c.trecho1), faixa_valor(c.trecho2))
    total = c.custo_total_brl if c.custo_total_brl is not None else Decimal(0)
    return (faixa, total, c.dias_conexao, c.trecho1.milhas + c.trecho2.milhas, c.data_ida, c.hub)


def separar_antigas(ofertas: list[Oferta], agora: Optional[datetime] = None) -> tuple[list[Oferta], int]:
    """
    (ofertas vistas nos últimos MAX_IDADE_DIAS dias, quantas ficaram de fora). Sem a data
    em que a fonte viu a vaga, a idade é desconhecida: também fica de fora.
    """
    limite = (agora or datetime.now(timezone.utc)) - timedelta(days=MAX_IDADE_DIAS)
    recentes = [o for o in ofertas if o.visto_conhecido and o.atualizado_em >= limite]
    return recentes, len(ofertas) - len(recentes)


def combinar(
    ofertas: list[Oferta], req: ConexoesRequest, hubs: list[str]
) -> tuple[list[Oferta], Optional[Oferta], list[Combinacao]]:
    """
    Recebe ofertas já valoradas (e já sem as antigas) e devolve (direto_por_data,
    melhor_direto, combinações). Oferta fora das rotas e datas consultadas é ignorada.
    No máximo MAX_COMBINACOES.
    """
    origens, hubs_set = set(req.origens), set(hubs)
    ini, fim, fim2 = req.data_ida, req.data_fim, fim_trecho2(req)

    direto: dict[date, Oferta] = {}
    trecho1: dict[tuple[str, date], Oferta] = {}
    trecho2: dict[tuple[str, date], Oferta] = {}
    for o in ofertas:
        if o.origem in origens and o.destino == req.destino and ini <= o.data_ida <= fim:
            _guardar_melhor(direto, o.data_ida, o)
        elif o.origem in origens and o.destino in hubs_set and ini <= o.data_ida <= fim:
            _guardar_melhor(trecho1, (o.destino, o.data_ida), o)
        elif o.origem in hubs_set and o.destino == req.destino and ini <= o.data_ida <= fim2:
            # Trecho 2 sai exatamente do hub do trecho 1 (a chave é o próprio hub).
            _guardar_melhor(trecho2, (o.origem, o.data_ida), o)

    datas = [ini + timedelta(days=i) for i in range((fim - ini).days + 1)]
    combinacoes: list[Combinacao] = []
    for hub in hubs:
        for dia in datas:
            t1 = trecho1.get((hub, dia))
            if t1 is None:
                continue
            for k in range(req.dias_conexao + 1):
                t2 = trecho2.get((hub, dia + timedelta(days=k)))
                if t2 is not None:
                    combinacoes.append(_montar_combinacao(hub, dia, k, t1, t2, direto.get(dia)))
    combinacoes.sort(key=_chave_combinacao)

    direto_por_data = [direto[d] for d in sorted(direto)]
    melhor_direto = min(direto_por_data, key=exp.chave_oferta) if direto_por_data else None
    return direto_por_data, melhor_direto, combinacoes[:MAX_COMBINACOES]


# ── Cache ────────────────────────────────────────────────────────────────────

def _cache_key(req: ConexoesRequest, hubs: list[str]) -> str:
    payload = "|".join([
        ",".join(sorted(req.origens)),
        req.destino,
        ",".join(sorted(hubs)),
        req.data_ida.isoformat(),
        req.data_fim.isoformat(),
        req.cabine.value,
        ",".join(sorted(set(req.programas))),
        str(req.dias_conexao),
    ])
    digest = hashlib.sha256(payload.encode()).hexdigest()[:32]
    return f"conexoes:{_CACHE_VERSAO}:{digest}"


def _ler_cache(cached: object, hubs: list[str]) -> Optional[ResultadoConexoes]:
    """Entrada em formato inesperado ou corrompida conta como miss."""
    if not isinstance(cached, dict):
        return None
    if not isinstance(cached.get("direto_por_data"), list) or not isinstance(cached.get("combinacoes"), list):
        return None
    fontes = cached.get("fontes_consultadas")
    if not isinstance(fontes, list) or not fontes or not all(isinstance(f, str) for f in fontes):
        return None
    total = cached.get("total_ofertas")
    antigas = cached.get("antigas_descartadas")
    try:
        melhor = cached.get("melhor_direto")
        return ResultadoConexoes(
            hubs=list(hubs),
            direto_por_data=[Oferta.model_validate(o) for o in cached["direto_por_data"]],
            melhor_direto=Oferta.model_validate(melhor) if melhor is not None else None,
            combinacoes=[Combinacao.model_validate(c) for c in cached["combinacoes"]],
            cache_hit=True,
            fontes_consultadas=list(fontes),
            total_ofertas=total if isinstance(total, int) else 0,
            antigas_descartadas=antigas if isinstance(antigas, int) else 0,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("[conexoes] cache inválido, ignorando: %s", exc)
        return None


# ── Fluxo principal ──────────────────────────────────────────────────────────

async def comparar_conexoes(
    req: ConexoesRequest, session: AsyncSession, inicio: Optional[float] = None
) -> ResultadoConexoes:
    """
    `inicio` = loop.time() do início do handler (o prazo total do explorar conta dali).
    Levanta HubsIndisponiveis (sem hubs e destino fora das regiões), CotaInsuficiente
    (cota conhecida abaixo do mínimo) e PrazoEsgotado (valoração fora do prazo). Sem
    fonte que aceite listas, devolve fontes_consultadas vazio (o endpoint responde 503).
    """
    loop = asyncio.get_running_loop()
    inicio = loop.time() if inicio is None else inicio
    prazo = exp.prazo_final(inicio)
    hubs = hubs_efetivos(req)
    adapters = exp.fontes_exploracao()

    cota = await exp.cota_conhecida(adapters)

    # Cache primeiro: resultado em cache não gasta cota da fonte.
    key = _cache_key(req, hubs)
    try:
        cached = await asyncio.wait_for(cache_get(key), timeout=exp.CACHE_TIMEOUT_S)
    except Exception as exc:  # noqa: BLE001 — Redis lento ou fora: segue sem cache
        logger.warning("[conexoes] leitura do cache falhou (%s)", type(exc).__name__)
        cached = None
    if cached is not None:
        resultado = _ler_cache(cached, hubs)
        if resultado is not None:
            resultado.cota_restante = cota
            return resultado

    if cota is not None and cota < settings.explorar_cota_minima:
        raise CotaInsuficiente(cota)

    if not adapters:
        logger.error("[conexoes] nenhuma fonte que aceite listas de aeroportos está configurada")
        return ResultadoConexoes(hubs=hubs, cota_restante=cota)

    consultas = montar_consultas(req, hubs)
    logger.info("[conexoes] %s -> %s via %d hubs, %d chamadas por fonte via %s",
                req.origens, req.destino, len(hubs), len(consultas), [a.nome for a in adapters])
    prazo_fontes = min(inicio + exp.ORCAMENTO_FONTES_S, prazo - exp.RESERVA_POS_VALORACAO_S)
    resultados = await exp.executar_consultas(adapters, consultas, prazo_fontes)

    todas: list[Oferta] = []
    com_falha: list[str] = []
    truncado = False
    cotas: list[int] = []
    for adapter, resultado in resultados:
        if isinstance(resultado, Exception):
            logger.warning("[conexoes] fonte %s falhou numa chamada: %s", adapter.nome, resultado)
            if adapter.nome not in com_falha:
                com_falha.append(adapter.nome)
            continue
        if resultado.truncado:
            truncado = True
        if resultado.falha_parcial and adapter.nome not in com_falha:
            com_falha.append(adapter.nome)
        if resultado.cota_restante is not None:
            cotas.append(resultado.cota_restante)
        todas.extend(resultado.ofertas)

    # Só o que entra na comparação: período (com a folga do trecho 2), sem estimadas
    # (tarifa de parceiro não vista pela fonte), programas pedidos e rotas consultadas.
    todas = exp.no_periodo_sem_repetidas(todas, req.data_ida, fim_trecho2(req))
    todas = [o for o in todas if not o.estimada]
    if req.programas:
        slugs = set(req.programas)
        todas = [o for o in todas if o.programa in slugs]
    origens_set, hubs_set = set(req.origens), set(hubs)
    todas = [
        o for o in todas
        if (o.origem in origens_set and (o.destino == req.destino or o.destino in hubs_set))
        or (o.origem in hubs_set and o.destino == req.destino)
    ]

    # Uma chamada só, com tudo, dentro do prazo (sobrando a reserva para cache e log).
    try:
        todas = await asyncio.wait_for(
            valorar_ofertas(session, todas), timeout=prazo - loop.time() - exp.RESERVA_POS_VALORACAO_S,
        )
    except asyncio.TimeoutError as exc:
        logger.error("[conexoes] valoração estourou o prazo total (%d ofertas)", len(todas))
        raise PrazoEsgotado(MSG_PRAZO_VALORACAO) from exc

    recentes, antigas = separar_antigas(todas)
    direto_por_data, melhor_direto, combinacoes = combinar(recentes, req, hubs)
    consultadas = [a.nome for a in adapters]
    logger.info("[conexoes] concluido ofertas=%d combinacoes=%d falhas=%s truncado=%s",
                len(todas), len(combinacoes), com_falha, truncado)

    # Com falha ou truncado não vai para o cache: seria servido por 15 min como completo.
    timeout_cache = min(exp.CACHE_TIMEOUT_S, prazo - loop.time())
    if not com_falha and not truncado and timeout_cache > 0:
        try:
            await asyncio.wait_for(
                cache_set(
                    key,
                    {
                        "direto_por_data": [o.model_dump(mode="json") for o in direto_por_data],
                        "melhor_direto": melhor_direto.model_dump(mode="json") if melhor_direto else None,
                        "combinacoes": [c.model_dump(mode="json") for c in combinacoes],
                        "fontes_consultadas": consultadas,
                        "total_ofertas": len(todas),
                        "antigas_descartadas": antigas,
                    },
                    ttl=exp.CACHE_TTL_S,
                ),
                timeout=timeout_cache,
            )
        except Exception as exc:  # noqa: BLE001 — sem cache, a resposta segue
            logger.warning("[conexoes] gravação no cache falhou (%s)", type(exc).__name__)

    return ResultadoConexoes(
        hubs=hubs,
        direto_por_data=direto_por_data,
        melhor_direto=melhor_direto,
        combinacoes=combinacoes,
        cache_hit=False,
        fontes_consultadas=consultadas,
        fontes_com_falha=com_falha,
        truncado=truncado,
        cota_restante=min(cotas) if cotas else await exp.cota_conhecida(adapters),
        total_ofertas=len(todas),
        antigas_descartadas=antigas,
    )
