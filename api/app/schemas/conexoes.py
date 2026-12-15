"""
Schemas das Conexões em bilhete separado (POST /api/conexoes).
Contrato: docs/contrato-conexoes.md.
"""
from datetime import date
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from app.data.aeroportos import dados_iata
from app.schemas.explorar import MAX_ORIGENS, MAX_PROGRAMAS, _sem_duplicados, normalizar_programas
from app.schemas.iata import CodigoIATA
from app.schemas.oferta import Cabine, Oferta

MAX_HUBS = 30
# data_fim vai no máximo até data_ida + 6 dias (janela de 7 datas).
JANELA_MAX_DIAS = 6
# 0 = 2º trecho só na data do 1º; 1 = até o dia seguinte (voo noturno); 2 = pernoite no hub.
DIAS_CONEXAO_VALIDOS = (0, 1, 2)


def _conhecidos(codigos: list[str], campo: str) -> list[str]:
    """Recusa IATA de 3 letras que não existe no airportsdata (ex.: 'XYZ')."""
    base = dados_iata()
    desconhecidos = [c for c in codigos if c not in base]
    if desconhecidos:
        raise ValueError(f"aeroporto desconhecido em {campo}: {', '.join(desconhecidos)}")
    return codigos


class ConexoesRequest(BaseModel):
    origens: list[CodigoIATA] = Field(..., min_length=1, max_length=MAX_ORIGENS)
    destino: CodigoIATA = Field(..., description="Destino final (1 aeroporto), diferente das origens")
    data_ida: date
    data_fim: Optional[date] = Field(
        default=None,
        description=f"Fim da janela de ida (inclusive); vazio = data_ida; no máximo data_ida + {JANELA_MAX_DIAS} dias",
    )
    cabine: Cabine = Cabine.ECONOMICA
    programas: list[str] = Field(
        default_factory=list, max_length=MAX_PROGRAMAS,
        description="Slugs dos programas (só a-z e _); vazio = todos. Slug desconhecido = 422 no endpoint",
    )
    hubs: list[CodigoIATA] = Field(
        default_factory=list, max_length=MAX_HUBS,
        description="Aeroportos de conexão; vazio = automático (região curada do destino)",
    )
    dias_conexao: Literal[0, 1, 2] = Field(
        default=1,
        description="Quantos dias depois da partida do 1º trecho o 2º pode sair: 0, 1 (padrão) ou 2",
    )

    @field_validator("origens")
    @classmethod
    def origens_validas(cls, v: list[str]) -> list[str]:
        return _conhecidos(_sem_duplicados(v, "origens"), "origens")

    @field_validator("destino")
    @classmethod
    def destino_valido(cls, v: str) -> str:
        _conhecidos([v], "destino")
        return v

    @field_validator("hubs")
    @classmethod
    def hubs_validos(cls, v: list[str]) -> list[str]:
        return _conhecidos(_sem_duplicados(v, "hubs"), "hubs")

    @field_validator("programas", mode="before")
    @classmethod
    def programas_validos(cls, v: object) -> object:
        return normalizar_programas(v)

    @field_validator("dias_conexao", mode="before")
    @classmethod
    def dias_conexao_valido(cls, v: object) -> object:
        # bool é int em Python: True não pode virar 1 dia em silêncio.
        if isinstance(v, bool) or not isinstance(v, int) or v not in DIAS_CONEXAO_VALIDOS:
            raise ValueError("dias_conexao deve ser 0, 1 ou 2")
        return v

    @field_validator("data_ida")
    @classmethod
    def data_ida_nao_passado(cls, v: date) -> date:
        if v < date.today():
            raise ValueError("data_ida não pode ser no passado")
        return v

    @model_validator(mode="after")
    def regras_cruzadas(self) -> "ConexoesRequest":
        if self.destino in self.origens:
            raise ValueError("o destino não pode ser uma das origens")
        excluidos = [h for h in self.hubs if h == self.destino or h in self.origens]
        if excluidos:
            raise ValueError(f"hub não pode ser o destino nem uma das origens: {', '.join(excluidos)}")
        if self.data_fim is None:
            self.data_fim = self.data_ida
        if self.data_fim < self.data_ida:
            raise ValueError("data_fim deve ser maior ou igual a data_ida")
        if (self.data_fim - self.data_ida).days > JANELA_MAX_DIAS:
            raise ValueError(f"janela máxima de {JANELA_MAX_DIAS + 1} dias (data_fim até data_ida + {JANELA_MAX_DIAS})")
        return self


class HubOut(BaseModel):
    iata: str
    cidade: str
    pais: str


class Combinacao(BaseModel):
    hub: str
    data_ida: date = Field(description="Data do 1º trecho")
    dias_conexao: int = Field(description="Dias entre a data do 1º e a do 2º trecho (0 = mesmo dia)")
    trecho1: Oferta
    trecho2: Oferta
    custo_total_brl: Optional[Decimal] = Field(
        default=None, description="Soma dos dois trechos; null se algum trecho não tem valor em R$",
    )
    taxas_informadas: bool = Field(description="True só quando os dois trechos informam a taxa")
    direto_mesmo_dia_brl: Optional[Decimal] = Field(
        default=None, description="Valor do melhor direto na mesma data de ida; null se não há",
    )
    economia_brl: Optional[Decimal] = Field(
        default=None, description="Direto do mesmo dia − total; negativo = a conexão sai mais cara",
    )
    economia_percentual: Optional[float] = Field(
        default=None, description="economia_brl / direto_mesmo_dia_brl × 100, com uma casa",
    )


class ConexoesResponse(BaseModel):
    origens: list[str]
    destino: str
    data_ida: date
    data_fim: date
    cabine: Cabine
    dias_conexao: int
    hubs: list[HubOut]
    direto_por_data: list[Oferta] = Field(description="Melhor direto de cada data com disponibilidade, por data")
    melhor_direto: Optional[Oferta] = Field(default=None, description="Melhor direto da janela; null se não há")
    combinacoes: list[Combinacao]
    fontes_com_falha: list[str] = Field(default_factory=list)
    truncado: bool = Field(
        default=False,
        description="True se alguma chamada à fonte tinha mais resultados do que o limite: pode faltar combinação",
    )
    antigas_descartadas: int = Field(
        default=0,
        description="Ofertas que a fonte não vê há mais de 14 dias (ou sem data), deixadas fora da comparação",
    )
    cache_hit: bool = False
    cota_restante: Optional[int] = Field(
        default=None, description="Último X-RateLimit-Remaining conhecido da fonte; null se desconhecido",
    )
