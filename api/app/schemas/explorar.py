"""
Schemas do Explorar destinos (POST /api/explorar) e das regiões (GET /api/regioes).
Contrato: docs/contrato-p2.md.
"""
import re
from datetime import date
from typing import Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from app.data.regioes import REGIOES
from app.schemas.busca import INTERVALO_MAX_DIAS
from app.schemas.iata import CodigoIATA
from app.schemas.oferta import Cabine, Oferta

MAX_ORIGENS = 3
MAX_DESTINOS = 30
MAX_PROGRAMAS = 40
_SLUG_PROGRAMA = re.compile(r"^[a-z_]{1,40}$")


class AeroportoRegiaoOut(BaseModel):
    iata: str
    cidade: str
    pais: str


class RegiaoOut(BaseModel):
    slug: str
    nome: str
    aeroportos: list[AeroportoRegiaoOut]


def _sem_duplicados(valores: list[str], campo: str) -> list[str]:
    if len(set(valores)) != len(valores):
        raise ValueError(f"{campo} não pode ter códigos repetidos")
    return valores


def normalizar_programas(v: object) -> object:
    """
    Slugs de programa em minúsculas, só a-z e _, sem repetidos (validador `before`).
    Compartilhado com o POST /api/conexoes.
    """
    if not isinstance(v, list):
        return v  # o tipo list[str] do campo recusa
    normalizados: list[str] = []
    for p in v:
        if not isinstance(p, str):
            raise ValueError("programas deve ser uma lista de slugs")
        slug = p.strip().lower()
        if not _SLUG_PROGRAMA.match(slug):
            raise ValueError(f"slug de programa inválido: {slug[:40]!r} (use só a-z e _)")
        normalizados.append(slug)
    return _sem_duplicados(normalizados, "programas")


class ExplorarRequest(BaseModel):
    origens: list[CodigoIATA] = Field(..., min_length=1, max_length=MAX_ORIGENS)
    regiao: Optional[str] = Field(default=None, description="Slug de GET /api/regioes; exclusivo com destinos")
    destinos: Optional[list[CodigoIATA]] = Field(
        default=None, min_length=1, max_length=MAX_DESTINOS, description="IATA livres; exclusivo com regiao",
    )
    data_ida: date
    data_fim: date = Field(..., description=f"Fim do intervalo (inclusive), no máximo {INTERVALO_MAX_DIAS} dias após data_ida")
    cabine: Cabine = Cabine.ECONOMICA
    programas: list[str] = Field(
        default_factory=list, max_length=MAX_PROGRAMAS,
        description="Slugs dos programas (só a-z e _); vazio = todos. Slug desconhecido = 422 no endpoint",
    )

    @field_validator("origens")
    @classmethod
    def origens_unicas(cls, v: list[str]) -> list[str]:
        return _sem_duplicados(v, "origens")

    @field_validator("destinos")
    @classmethod
    def destinos_unicos(cls, v: Optional[list[str]]) -> Optional[list[str]]:
        return None if v is None else _sem_duplicados(v, "destinos")

    @field_validator("programas", mode="before")
    @classmethod
    def programas_validos(cls, v: object) -> object:
        return normalizar_programas(v)

    @field_validator("regiao", mode="before")
    @classmethod
    def regiao_conhecida(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("regiao deve ser o slug de uma região")
        slug = v.strip().lower()
        if slug not in REGIOES:
            raise ValueError(f"região desconhecida: {slug[:40]}")
        return slug

    @field_validator("data_ida")
    @classmethod
    def data_ida_nao_passado(cls, v: date) -> date:
        if v < date.today():
            raise ValueError("data_ida não pode ser no passado")
        return v

    @model_validator(mode="after")
    def regras_cruzadas(self) -> "ExplorarRequest":
        if (self.regiao is None) == (self.destinos is None):
            raise ValueError("informe exatamente um entre regiao e destinos")
        if self.destinos is not None:
            repetidas = [o for o in self.origens if o in self.destinos]
            if repetidas:
                raise ValueError(f"origem não pode estar nos destinos: {', '.join(repetidas)}")
        elif not self.destinos_efetivos:
            raise ValueError("a região não tem destinos além das origens informadas")
        if self.data_fim < self.data_ida:
            raise ValueError("data_fim deve ser maior ou igual a data_ida")
        if (self.data_fim - self.data_ida).days > INTERVALO_MAX_DIAS:
            raise ValueError(f"intervalo máximo de {INTERVALO_MAX_DIAS} dias")
        return self

    @property
    def destinos_efetivos(self) -> list[str]:
        """Destinos a consultar: os explícitos, ou os da região sem as origens (removidas em silêncio)."""
        if self.destinos is not None:
            return list(self.destinos)
        origens = set(self.origens)
        return [a.iata for a in REGIOES[self.regiao].aeroportos if a.iata not in origens]


class MelhorPorData(BaseModel):
    data: date
    melhor: Oferta


class DestinoResumo(BaseModel):
    destino: str
    cidade: str
    pais: str
    melhor: Optional[Oferta] = Field(
        default=None,
        description="Oferta de menor custo_total_brl no período; null se nenhuma oferta do destino tem valor em R$",
    )
    datas_com_disponibilidade: int
    programas: list[str]
    por_data: list[MelhorPorData] = Field(description="Melhor oferta de cada data, ordenado por data")


class ExplorarResponse(BaseModel):
    origens: list[str]
    regiao: Optional[str] = None
    destinos_consultados: list[str]
    data_ida: date
    data_fim: date
    cabine: Cabine
    cache_hit: bool = False
    fontes_consultadas: list[str] = Field(default_factory=list)
    fontes_com_falha: list[str] = Field(default_factory=list)
    fontes_truncadas: list[str] = Field(default_factory=list)
    cota_restante: Optional[int] = Field(
        default=None, description="Último X-RateLimit-Remaining conhecido da fonte; null se desconhecido",
    )
    destinos: list[DestinoResumo]
