"""
Contrato das fontes de disponibilidade em milhas.

Toda chamada a um fornecedor externo (seats.aero hoje, outro amanhã) fica
dentro de um adapter. Endpoints e serviços só falam com esta interface,
via app.adapters.registry. Trocar de fonte = novo adapter + variável
FONTES_DISPONIBILIDADE, sem mexer em endpoint.
"""
from abc import ABC, abstractmethod
from dataclasses import dataclass, field

from app.schemas.busca import BuscaRequest
from app.schemas.oferta import Oferta
from app.schemas.trip import Trip


class FonteTimeout(Exception):
    """A fonte não respondeu a tempo."""


class FonteErroHTTP(Exception):
    """A fonte respondeu com erro HTTP."""

    def __init__(self, status_code: int):
        super().__init__(f"HTTP {status_code}")
        self.status_code = status_code


@dataclass
class ResultadoFonte:
    """Retorno opcional de buscar(): ofertas mais a indicação de truncamento."""

    ofertas: list[Oferta] = field(default_factory=list)
    truncado: bool = False       # a fonte tinha mais resultados do que o limite buscado
    falha_parcial: bool = False  # uma página seguinte falhou: resultado incompleto por erro


class BaseAdapter(ABC):
    nome: str
    # Tempo máximo que o orquestrador espera por buscar(); cada fonte tem o seu.
    timeout_s: float = 8.0

    def configurado(self) -> bool:
        """False quando faltam credenciais; o adapter é ignorado sem erro."""
        return True

    @abstractmethod
    async def buscar(self, req: BuscaRequest) -> "list[Oferta] | ResultadoFonte":
        """
        Busca disponibilidade e retorna lista de Oferta normalizadas (ou um
        ResultadoFonte, quando precisa sinalizar truncamento).
        Pode levantar FonteTimeout ou FonteErroHTTP; o orquestrador registra a
        falha e devolve o que as outras fontes trouxeram.
        """
        ...

    async def detalhar_voos(
        self, origem: str, destino: str, data: str, cabine: str, programa: str
    ) -> list[Trip]:
        """
        Voos individuais (segmentos, horários, links) de uma rota/data.
        Pode levantar FonteTimeout ou FonteErroHTTP.
        Adapters que não suportam detalhe retornam lista vazia.
        """
        return []
