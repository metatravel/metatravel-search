from datetime import date
from typing import Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.oferta import Cabine, Oferta

INTERVALO_MAX_DIAS = 121  # ±60 dias em torno da data escolhida


class BuscaRequest(BaseModel):
    origem: str = Field(..., min_length=3, max_length=3, description="IATA origem")
    destino: str = Field(..., min_length=3, max_length=3, description="IATA destino")
    data_ida: date
    data_fim: Optional[date] = Field(
        default=None,
        description="Fim do intervalo de datas de ida (inclusive). Vazio = só data_ida. Máximo 121 dias.",
    )
    data_volta: Optional[date] = Field(default=None, description="Data da volta; preenchida, pesquisa também destino→origem")
    data_volta_fim: Optional[date] = Field(default=None, description="Fim do intervalo da volta (inclusive). Máximo 121 dias.")
    cabine: Cabine = Cabine.ECONOMICA
    adultos: int = Field(default=1, ge=1, le=9)
    programas: list[str] = Field(default_factory=list, description="Slugs dos programas; vazio = todos")
    enriquecer_cash: bool = Field(
        default=False,
        description="Busca preço em dinheiro via Duffel para cálculo de CPM (custo por chamada; desligado por padrão)",
    )

    @field_validator("origem", "destino", mode="before")
    @classmethod
    def uppercase_iata(cls, v: object) -> str:
        if not isinstance(v, str):
            raise ValueError("código IATA deve ser texto de 3 letras")
        v = v.strip().upper()
        if len(v) != 3 or not v.isascii() or not v.isalpha():
            raise ValueError("código IATA deve ter 3 letras de A a Z")
        return v

    @field_validator("data_ida")
    @classmethod
    def data_ida_nao_passado(cls, v: date) -> date:
        if v < date.today():
            raise ValueError("data_ida não pode ser no passado")
        return v

    @model_validator(mode="after")
    def datas_validas(self) -> "BuscaRequest":
        if self.data_volta is not None and self.data_volta < self.data_ida:
            raise ValueError("data_volta deve ser maior ou igual a data_ida")
        if self.data_volta_fim is not None:
            if self.data_volta is None:
                raise ValueError("data_volta_fim exige data_volta")
            if self.data_volta_fim < self.data_volta:
                raise ValueError("data_volta_fim deve ser maior ou igual a data_volta")
            if (self.data_volta_fim - self.data_volta).days > INTERVALO_MAX_DIAS:
                raise ValueError(f"intervalo máximo de {INTERVALO_MAX_DIAS} dias")
        if self.data_fim is not None:
            if self.data_fim < self.data_ida:
                raise ValueError("data_fim deve ser maior ou igual a data_ida")
            if (self.data_fim - self.data_ida).days > INTERVALO_MAX_DIAS:
                raise ValueError(f"intervalo máximo de {INTERVALO_MAX_DIAS} dias")
        return self

    @property
    def data_fim_efetiva(self) -> date:
        return self.data_fim or self.data_ida

    def trecho_volta(self) -> "BuscaRequest | None":
        """Requisição equivalente para o trecho de volta (destino→origem), ou None."""
        if self.data_volta is None:
            return None
        return self.model_copy(update={
            "origem": self.destino,
            "destino": self.origem,
            "data_ida": self.data_volta,
            "data_fim": self.data_volta_fim,
            "data_volta": None,
            "data_volta_fim": None,
        })


class BuscaResponse(BaseModel):
    origem: str
    destino: str
    data_ida: date
    data_fim: Optional[date] = None
    data_volta: Optional[date] = None
    data_volta_fim: Optional[date] = None
    cabine: Cabine
    total: int
    cache_hit: bool = False
    fontes_consultadas: list[str] = Field(default_factory=list)
    fontes_com_falha: list[str] = Field(
        default_factory=list,
        description="Fontes que não responderam (timeout/erro); o resultado pode estar incompleto",
    )
    fontes_truncadas: list[str] = Field(
        default_factory=list,
        description="Fontes que tinham mais resultados do que o limite buscado; reduza o intervalo",
    )
    ofertas: list[Oferta]
