"""
Endpoints de administração — programas, cotações do milheiro e pontos da tarifa de
parceiro do Azul Pelo Mundo. Requer usuário administrador (ver app.auth.require_admin).
"""
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import require_admin
from app.database import get_session
from app.models.milhas import CotacaoMilheiro, ProgramaMilhas, TarifaAzulParceiro
from app.services.azul_pelo_mundo import invalidar_tarifas, pais_do_destino

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


# ── Schemas ─────────────────────────────────────────────────────────────────

class ProgramaAdminOut(BaseModel):
    id: int
    slug: str
    nome: str
    moeda_taxas_default: str
    ativo: bool
    cotacao_atual_brl: Optional[Decimal] = None
    cotacao_vigente_desde: Optional[datetime] = None
    cotacao_fonte: Optional[str] = None


class ProgramaCreate(BaseModel):
    slug: str = Field(..., min_length=2, max_length=64)
    nome: str = Field(..., min_length=2, max_length=128)
    moeda_taxas_default: str = Field(default="BRL", max_length=3)


class ProgramaUpdate(BaseModel):
    nome: Optional[str] = Field(None, min_length=2, max_length=128)
    ativo: Optional[bool] = None
    moeda_taxas_default: Optional[str] = Field(None, max_length=3)


class CotacaoCreate(BaseModel):
    valor_brl: Decimal = Field(..., gt=0, description="R$ por 1.000 milhas")
    fonte: Optional[str] = Field(
        None, max_length=120,
        description="De onde veio o valor (ex.: 'Balcão de Milhas'). Vazio = 'manual'.",
    )


class CotacaoOut(BaseModel):
    id: int
    programa_id: int
    valor_brl: Decimal
    vigente_desde: datetime
    fonte: str


# ── Helpers ──────────────────────────────────────────────────────────────────

async def _get_programa(session: AsyncSession, programa_id: int) -> ProgramaMilhas:
    prog = await session.get(ProgramaMilhas, programa_id)
    if not prog:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Programa não encontrado")
    return prog


async def _latest_cotacao(session: AsyncSession, programa_id: int):
    stmt = (
        select(CotacaoMilheiro)
        .where(CotacaoMilheiro.programa_id == programa_id)
        .order_by(CotacaoMilheiro.vigente_desde.desc())
        .limit(1)
    )
    return (await session.execute(stmt)).scalar_one_or_none()


# ── Endpoints ────────────────────────────────────────────────────────────────

@router.get("/programas", response_model=list[ProgramaAdminOut])
async def listar_programas_admin(
    session: AsyncSession = Depends(get_session),
    _admin: UUID = Depends(require_admin),
) -> list[ProgramaAdminOut]:
    """Lista todos os programas (ativos e inativos) com cotação atual."""
    stmt = select(ProgramaMilhas).order_by(ProgramaMilhas.nome)
    programas = (await session.execute(stmt)).scalars().all()

    resultado = []
    for p in programas:
        cot = await _latest_cotacao(session, p.id)
        resultado.append(
            ProgramaAdminOut(
                id=p.id,
                slug=p.slug,
                nome=p.nome,
                moeda_taxas_default=p.moeda_taxas_default,
                ativo=p.ativo,
                cotacao_atual_brl=cot.valor_brl if cot else None,
                cotacao_vigente_desde=cot.vigente_desde if cot else None,
                cotacao_fonte=cot.fonte if cot else None,
            )
        )
    return resultado


@router.post("/programas", response_model=ProgramaAdminOut, status_code=201)
async def criar_programa(
    body: ProgramaCreate,
    session: AsyncSession = Depends(get_session),
    _admin: UUID = Depends(require_admin),
) -> ProgramaAdminOut:
    """Cria um novo programa de milhas."""
    prog = ProgramaMilhas(
        slug=body.slug,
        nome=body.nome,
        moeda_taxas_default=body.moeda_taxas_default,
    )
    session.add(prog)
    await session.commit()
    await session.refresh(prog)
    return ProgramaAdminOut(
        id=prog.id, slug=prog.slug, nome=prog.nome,
        moeda_taxas_default=prog.moeda_taxas_default, ativo=prog.ativo,
    )


@router.patch("/programas/{programa_id}", response_model=ProgramaAdminOut)
async def atualizar_programa(
    programa_id: int,
    body: ProgramaUpdate,
    session: AsyncSession = Depends(get_session),
    _admin: UUID = Depends(require_admin),
) -> ProgramaAdminOut:
    """Atualiza nome, status ou moeda de um programa."""
    prog = await _get_programa(session, programa_id)
    if body.nome is not None:
        prog.nome = body.nome
    if body.ativo is not None:
        prog.ativo = body.ativo
    if body.moeda_taxas_default is not None:
        prog.moeda_taxas_default = body.moeda_taxas_default
    await session.commit()
    await session.refresh(prog)
    cot = await _latest_cotacao(session, prog.id)
    return ProgramaAdminOut(
        id=prog.id, slug=prog.slug, nome=prog.nome,
        moeda_taxas_default=prog.moeda_taxas_default, ativo=prog.ativo,
        cotacao_atual_brl=cot.valor_brl if cot else None,
        cotacao_vigente_desde=cot.vigente_desde if cot else None,
        cotacao_fonte=cot.fonte if cot else None,
    )


@router.delete("/programas/{programa_id}", status_code=204)
async def deletar_programa(
    programa_id: int,
    session: AsyncSession = Depends(get_session),
    _admin: UUID = Depends(require_admin),
) -> None:
    """Remove um programa (hard delete). Use PATCH ativo=false para desativar."""
    prog = await _get_programa(session, programa_id)
    await session.delete(prog)
    await session.commit()


@router.get("/programas/{programa_id}/cotacoes", response_model=list[CotacaoOut])
async def historico_cotacoes(
    programa_id: int,
    session: AsyncSession = Depends(get_session),
    _admin: UUID = Depends(require_admin),
) -> list[CotacaoOut]:
    """Histórico de cotações de um programa."""
    await _get_programa(session, programa_id)
    stmt = (
        select(CotacaoMilheiro)
        .where(CotacaoMilheiro.programa_id == programa_id)
        .order_by(CotacaoMilheiro.vigente_desde.desc())
    )
    cotacoes = (await session.execute(stmt)).scalars().all()
    return [
        CotacaoOut(
            id=c.id, programa_id=c.programa_id,
            valor_brl=c.valor_brl, vigente_desde=c.vigente_desde, fonte=c.fonte,
        )
        for c in cotacoes
    ]


@router.post("/programas/{programa_id}/cotacao", response_model=CotacaoOut, status_code=201)
async def registrar_cotacao(
    programa_id: int,
    body: CotacaoCreate,
    session: AsyncSession = Depends(get_session),
    _admin: UUID = Depends(require_admin),
) -> CotacaoOut:
    """Registra uma nova cotação (R$/1.000 milhas) para o programa."""
    await _get_programa(session, programa_id)
    cot = CotacaoMilheiro(
        programa_id=programa_id,
        valor_brl=body.valor_brl,
        fonte=(body.fonte or "").strip() or "manual",
    )
    session.add(cot)
    await session.commit()
    await session.refresh(cot)
    return CotacaoOut(
        id=cot.id, programa_id=cot.programa_id,
        valor_brl=cot.valor_brl, vigente_desde=cot.vigente_desde, fonte=cot.fonte,
    )


# ── Azul Pelo Mundo: pontos da tarifa de parceiro (United/Copa) ──────────────

class TarifaAzulOut(BaseModel):
    id: int
    cia: str
    destino: str
    cabine: str
    pontos: int
    atualizado_em: datetime


class TarifaAzulIn(BaseModel):
    cia: Literal["UA", "CM"]
    destino: str = Field(..., min_length=2, max_length=3, description="IATA do aeroporto (PTY) ou país (US)")
    cabine: Literal["economica", "executiva"] = "economica"
    pontos: int = Field(..., ge=1000, le=2_000_000)

    @field_validator("destino", mode="before")
    @classmethod
    def _limpar_destino(cls, v: object) -> object:
        return v.strip().upper() if isinstance(v, str) else v


def _tarifa_out(t: TarifaAzulParceiro) -> TarifaAzulOut:
    return TarifaAzulOut(id=t.id, cia=t.cia, destino=t.destino, cabine=t.cabine, pontos=t.pontos,
                         atualizado_em=t.atualizado_em)


def _destino_valido(destino: str) -> str:
    d = destino.strip().upper()
    pais = pais_do_destino(d) if d.isalpha() and len(d) in (2, 3) else None
    if pais is None:
        raise HTTPException(
            status_code=422,
            detail="Destino desconhecido: use o código do aeroporto (ex.: PTY) ou do país (ex.: US).",
        )
    if pais == "BR":
        raise HTTPException(status_code=422, detail="Destino no Brasil não tem tarifa de parceiro estimada.")
    return d


@router.get("/tarifas-azul", response_model=list[TarifaAzulOut])
async def listar_tarifas_azul(session: AsyncSession = Depends(get_session)) -> list[TarifaAzulOut]:
    """Pontos usados na linha 'Azul Pelo Mundo · estimado' da busca."""
    stmt = select(TarifaAzulParceiro).order_by(
        TarifaAzulParceiro.cia, TarifaAzulParceiro.cabine, TarifaAzulParceiro.destino
    )
    return [_tarifa_out(t) for t in (await session.execute(stmt)).scalars().all()]


@router.put("/tarifas-azul", response_model=TarifaAzulOut)
async def salvar_tarifa_azul(body: TarifaAzulIn, session: AsyncSession = Depends(get_session)) -> TarifaAzulOut:
    """Cria ou atualiza os pontos de (cia, destino, cabine)."""
    destino = _destino_valido(body.destino)
    stmt = select(TarifaAzulParceiro).where(
        TarifaAzulParceiro.cia == body.cia,
        TarifaAzulParceiro.destino == destino,
        TarifaAzulParceiro.cabine == body.cabine,
    )
    tarifa = (await session.execute(stmt)).scalar_one_or_none()
    if tarifa is None:
        tarifa = TarifaAzulParceiro(cia=body.cia, destino=destino, cabine=body.cabine)
        session.add(tarifa)
    tarifa.pontos = body.pontos
    tarifa.atualizado_em = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(tarifa)
    await invalidar_tarifas()
    return _tarifa_out(tarifa)


@router.delete("/tarifas-azul/{tarifa_id}", status_code=204)
async def remover_tarifa_azul(tarifa_id: int, session: AsyncSession = Depends(get_session)) -> None:
    tarifa = await session.get(TarifaAzulParceiro, tarifa_id)
    if tarifa is None:
        raise HTTPException(status_code=404, detail="Tarifa não encontrada")
    await session.delete(tarifa)
    await session.commit()
    await invalidar_tarifas()
