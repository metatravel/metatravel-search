"""
Endpoint de cron: PTAX diária, semente de cotação para programas sem nenhuma e
limpeza dos resultados de busca guardados há mais de RETENCAO_RESULTADOS_DIAS.
Chamado pelo Vercel Cron às 12:00 UTC (09:00 BRT).
"""
import hmac
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import delete, exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.data.cotacoes_referencia import COTACOES_REFERENCIA
from app.database import get_session
from app.models.milhas import RETENCAO_RESULTADOS_DIAS, BuscaResultado, CotacaoMilheiro, ProgramaMilhas
from app.services.cache import cache_set

router = APIRouter()

MOEDAS_PTAX = ["USD", "EUR", "GBP", "CAD"]

_BCB_URL = (
    "https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/"
    "CotacaoMoedaDia(moeda=@moeda,dataCotacao=@dataCotacao)"
)


def carregar_referencia() -> dict[str, Decimal]:
    """R$/1.000 milhas de referência, só para semear programas sem cotação."""
    return dict(COTACOES_REFERENCIA)


def _verificar_secret(request: Request) -> None:
    secret = settings.cron_secret
    auth = request.headers.get("Authorization", "")
    # Sem CRON_SECRET configurado o endpoint fica fechado (fail closed).
    if not secret or not auth.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Não autorizado")
    if not hmac.compare_digest(auth[7:].encode(), secret.encode()):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Não autorizado")


async def _fetch_ptax(moeda: str, data: date) -> tuple[str, Decimal | None]:
    params = {
        "@moeda": f"'{moeda}'",
        "@dataCotacao": f"'{data.strftime('%m-%d-%Y')}'",
        "$format": "json",
        "$select": "cotacaoVenda",
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(_BCB_URL, params=params)
            resp.raise_for_status()
            items = resp.json().get("value", [])
            if not items:
                return moeda, None
            return moeda, Decimal(str(items[-1]["cotacaoVenda"]))
    except Exception as exc:
        print(f"[cron] PTAX {moeda} falhou: {exc}")
        return moeda, None


async def limpar_resultados_antigos(session: AsyncSession) -> int | None:
    """Apaga resultados guardados há mais de RETENCAO_RESULTADOS_DIAS. None se falhar (não derruba o cron)."""
    limite = datetime.now(timezone.utc) - timedelta(days=RETENCAO_RESULTADOS_DIAS)
    try:
        res = await session.execute(delete(BuscaResultado).where(BuscaResultado.criado_em < limite))
        await session.commit()
        removidos = res.rowcount or 0
        print(f"[cron] buscas_resultado: removidos={removidos} (antes de {limite:%Y-%m-%d})")
        return removidos
    except Exception as exc:
        await session.rollback()
        print(f"[cron] limpeza de buscas_resultado falhou: {exc}")
        return None


# Vercel Cron chama com GET (Authorization: Bearer $CRON_SECRET); POST mantido p/ chamada manual.
@router.get("/api/cron/atualizar-cotacoes")
@router.post("/api/cron/atualizar-cotacoes")
async def atualizar_cotacoes(
    _autorizado: None = Depends(_verificar_secret),  # antes da sessão: não abre conexão sem auth
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:

    # 1. Semeia cotação de referência APENAS para programas ativos sem nenhuma
    #    cotação. Nunca sobrescreve valor definido no painel admin.
    referencia = carregar_referencia()
    tem_cotacao = exists().where(CotacaoMilheiro.programa_id == ProgramaMilhas.id)
    stmt = select(ProgramaMilhas).where(ProgramaMilhas.ativo == True, ~tem_cotacao)  # noqa: E712
    sem_cotacao = (await session.execute(stmt)).scalars().all()

    atualizadas = 0
    detalhes: list[dict] = []

    for programa in sem_cotacao:
        valor_ref = referencia.get(programa.slug)
        if valor_ref is None:
            print(f"[cron] programa {programa.slug} sem cotação e sem referência, pulando")
            detalhes.append({"programa": programa.slug, "status": "sem_referencia"})
            continue
        session.add(
            CotacaoMilheiro(
                programa_id=programa.id,
                valor_brl=valor_ref,
                fonte="referencia_inicial",
            )
        )
        atualizadas += 1
        detalhes.append({"programa": programa.slug, "valor_brl": float(valor_ref), "status": "semeado"})

    await session.commit()
    print(f"[cron] cotacoes_milheiro: semeadas={atualizadas}")

    # 2. Atualizar PTAX
    hoje = date.today()
    ptax_atualizadas = 0

    for moeda in MOEDAS_PTAX:
        _, valor = await _fetch_ptax(moeda, hoje)
        if valor is None:
            detalhes.append({"ptax": moeda, "status": "falha_bcb"})
            continue
        # Mesma chave que app.services.ptax lê (ptax:<moeda>:latest)
        gravou = await cache_set(f"ptax:{moeda}:latest", str(valor), ttl=86400)
        if gravou:
            ptax_atualizadas += 1
            detalhes.append({"ptax": moeda, "valor_brl": float(valor), "status": "ok"})
        else:
            detalhes.append({"ptax": moeda, "valor_brl": float(valor), "status": "falha_redis"})

    # 3. Limpa resultados de busca guardados há mais de RETENCAO_RESULTADOS_DIAS.
    #    O histórico (buscas_log) continua; só o resultado completo sai.
    resultados_removidos = await limpar_resultados_antigos(session)

    return {
        "atualizadas": atualizadas,
        "ptax_atualizadas": ptax_atualizadas,
        "resultados_removidos": resultados_removidos,
        "falhas": len(MOEDAS_PTAX) - ptax_atualizadas,
        "detalhes": detalhes,
    }
