"""
Models SQLAlchemy mapeando as tabelas do buscador no Supabase.

As tabelas vivem no schema `metatravel` (projeto Supabase compartilhado com o
portal). Nomes de tabela e colunas conforme docs/schema-real.md.
"""
from datetime import datetime
from decimal import Decimal
from typing import Optional
from uuid import UUID

from sqlalchemy import BigInteger, Boolean, Date, ForeignKey, Integer, MetaData, Numeric, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

SCHEMA = "metatravel"


class Base(DeclarativeBase):
    metadata = MetaData(schema=SCHEMA)


class ProgramaMilhas(Base):
    __tablename__ = "programas_milhas"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    slug: Mapped[str] = mapped_column(Text, unique=True, index=True)
    nome: Mapped[str] = mapped_column(Text)
    moeda_taxas_default: Mapped[str] = mapped_column(Text, server_default="BRL")
    ativo: Mapped[bool] = mapped_column(Boolean, server_default="true")
    criado_em: Mapped[datetime] = mapped_column(server_default=func.now())

    cotacoes: Mapped[list["CotacaoMilheiro"]] = relationship(
        back_populates="programa", cascade="all, delete-orphan"
    )


class CotacaoMilheiro(Base):
    __tablename__ = "cotacoes_milheiro"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    programa_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey(f"{SCHEMA}.programas_milhas.id")
    )
    valor_brl: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    vigente_desde: Mapped[datetime] = mapped_column(server_default=func.now())
    fonte: Mapped[str] = mapped_column(Text, server_default="'manual'")

    programa: Mapped[ProgramaMilhas] = relationship(back_populates="cotacoes")


class BuscaLog(Base):
    __tablename__ = "buscas_log"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[Optional[UUID]] = mapped_column(nullable=True)
    origem: Mapped[str] = mapped_column(Text)
    destino: Mapped[str] = mapped_column(Text)
    data_ida: Mapped[datetime] = mapped_column(Date)
    data_volta: Mapped[Optional[datetime]] = mapped_column(Date, nullable=True)
    cabine: Mapped[str] = mapped_column(Text)
    total_ofertas: Mapped[int] = mapped_column(Integer, server_default="0")
    criado_em: Mapped[datetime] = mapped_column(server_default=func.now())


# Quantos dias o resultado completo de uma busca fica guardado (limpeza no cron diário).
RETENCAO_RESULTADOS_DIAS = 30


class BuscaResultado(Base):
    """Resposta completa de uma chamada de /api/busca, ligada à linha de buscas_log (1:1).

    Serve para reabrir o resultado em "Minhas Buscas" sem gastar cota da fonte.
    Guardado por RETENCAO_RESULTADOS_DIAS; a disponibilidade pode ter mudado desde então.
    """

    __tablename__ = "buscas_resultado"

    busca_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey(f"{SCHEMA}.buscas_log.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[Optional[UUID]] = mapped_column(nullable=True)
    resposta: Mapped[dict] = mapped_column(JSONB)
    criado_em: Mapped[datetime] = mapped_column(server_default=func.now())


class TarifaAzulParceiro(Base):
    """Pontos da tarifa de parceiro (United/Copa) no Azul Pelo Mundo, por destino e cabine.

    `destino` é um aeroporto (IATA, 3 letras) ou um país (ISO, 2 letras); o aeroporto vale
    antes do país. Editável na Administração; ver app/services/azul_pelo_mundo.py.
    """

    __tablename__ = "tarifas_azul_parceiros"
    __table_args__ = (UniqueConstraint("cia", "destino", "cabine", name="tarifas_azul_parceiros_unica"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    cia: Mapped[str] = mapped_column(Text)
    destino: Mapped[str] = mapped_column(Text)
    cabine: Mapped[str] = mapped_column(Text, server_default="economica")
    pontos: Mapped[int] = mapped_column(Integer)
    atualizado_em: Mapped[datetime] = mapped_column(server_default=func.now())
