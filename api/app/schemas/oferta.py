from datetime import date, datetime, timezone
from decimal import Decimal
from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


class Cabine(str, Enum):
    ECONOMICA = "economica"
    PREMIUM_ECONOMICA = "premium_economica"
    EXECUTIVA = "executiva"
    PRIMEIRA = "primeira"


class Sentido(str, Enum):
    IDA = "ida"
    VOLTA = "volta"


class Oferta(BaseModel):
    origem: str = Field(..., description="Código IATA de origem")
    destino: str = Field(..., description="Código IATA de destino")
    data_ida: date = Field(..., description="Data do voo desta oferta (na volta, é a data da volta)")
    data_volta: Optional[date] = None
    sentido: Sentido = Field(default=Sentido.IDA, description="ida = origem→destino; volta = destino→origem")

    cia_aerea: str
    cabine: Cabine
    paradas: int = 0
    duracao_minutos: Optional[int] = None

    programa: str = Field(..., description="Slug do programa (ex: smiles)")
    milhas: int
    taxas_moeda: str = "BRL"
    taxas_valor: Decimal = Decimal("0")

    taxas_informadas: bool = Field(
        default=True,
        description="False quando a fonte não informa a taxa (ex.: Livelo no seats.aero): o total em R$ não inclui taxa",
    )
    taxas_brl: Optional[Decimal] = None
    cotacao_milheiro_brl: Optional[Decimal] = None
    custo_total_brl: Optional[Decimal] = None

    # Campos CPM — preenchidos pelo cash_enrichment (Duffel)
    preco_cash_brl: Optional[Decimal] = None
    preco_cash_moeda: Optional[str] = None
    valor_milha_brl: Optional[Decimal] = None       # R$ por milha individual
    valor_milheiro_brl: Optional[Decimal] = None    # R$ por 1.000 milhas (CPM equivalente)
    economia_brl: Optional[Decimal] = None          # preco_cash_brl - custo_total_brl
    economia_percentual: Optional[Decimal] = None   # economia_brl / preco_cash_brl × 100
    qualidade_resgate: Optional[str] = None         # "excelente" | "bom" | "ok" | "ruim"

    link_reserva: Optional[str] = None
    fonte: str
    cias_operadoras: Optional[list[str]] = Field(
        default=None,
        description="Cias com vaga nesta cabine segundo a fonte (ex.: ['CM', 'UA']); None = a fonte não informou",
    )
    estimada: bool = Field(
        default=False,
        description="True: valor estimado (tarifa de parceiro da Azul), não visto pela fonte; o link leva à conferência",
    )
    internacional: bool = Field(
        default=False,
        description="True quando origem e destino ficam em países diferentes",
    )
    atualizado_em: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),
        description="Quando a fonte viu esta disponibilidade pela última vez (não a hora da busca)",
    )
    visto_conhecido: bool = Field(
        default=True,
        description="False quando a fonte não informou quando viu a vaga (atualizado_em vira a hora da busca)",
    )
