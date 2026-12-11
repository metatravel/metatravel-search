"""
Contrato das fontes de disponibilidade em milhas.

Toda chamada a um fornecedor externo (seats.aero hoje, outro amanhã) fica
dentro de um adapter. Endpoints e serviços só falam com esta interface,
via app.adapters.registry. Trocar de fonte = novo adapter + variável
FONTES_DISPONIBILIDADE, sem mexer em endpoint.
"""
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import date
from typing import Optional

from app.schemas.busca import BuscaRequest
from app.schemas.oferta import Cabine, Oferta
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
    cota_restante: Optional[int] = None  # cota diária informada pela fonte nesta chamada, se houver


@dataclass(frozen=True)
class ConsultaFonte:
    """
    Consulta interna de disponibilidade, só ida, com uma ou mais origens e
    destinos. Não é contrato HTTP: /api/busca continua recebendo BuscaRequest e
    o adapter converte com de_busca(); o /api/explorar monta listas.
    """

    origens: tuple[str, ...]
    destinos: tuple[str, ...]
    data_ida: date
    data_fim: date
    cabine: Cabine
    # Slugs de programa do nosso banco (ex.: "latam_pass"); vazio = todos. Só o
    # /api/explorar preenche; a fonte que souber filtrar na origem usa (seats.aero:
    # parâmetro `sources`). O filtro depois da busca continua valendo.
    fontes: tuple[str, ...] = ()

    @classmethod
    def de_busca(cls, req: BuscaRequest) -> "ConsultaFonte":
        return cls(
            origens=(req.origem,),
            destinos=(req.destino,),
            data_ida=req.data_ida,
            data_fim=req.data_fim_efetiva,
            cabine=req.cabine,
        )


class BaseAdapter(ABC):
    nome: str
    # Tempo máximo que o orquestrador espera por buscar(); cada fonte tem o seu.
    timeout_s: float = 8.0
    # True quando a fonte aceita várias origens/destinos numa chamada (buscar_varios);
    # só essas fontes atendem o /api/explorar.
    aceita_listas: bool = False
    # Slugs de programa (do nosso banco) que a fonte sabe devolver; usado para
    # validar o filtro de programas do /api/explorar sem consultar o banco.
    programas_conhecidos: frozenset[str] = frozenset()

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

    async def buscar_varios(
        self, consulta: ConsultaFonte, orcamento_s: Optional[float] = None
    ) -> ResultadoFonte:
        """
        Disponibilidade de várias origens × destinos numa chamada (só ida).
        orcamento_s limita o tempo total da chamada (paginação inclusa); a fonte
        deve devolver o que já recebeu, com falha_parcial, em vez de estourar.
        Só implementada por fontes com aceita_listas = True.
        """
        raise NotImplementedError(f"{self.nome} não aceita listas de aeroportos")

    async def cota_restante(self) -> Optional[int]:
        """Última cota diária conhecida da fonte (chamadas restantes), ou None se não se aplica/desconhecida."""
        return None

    async def detalhar_voos(
        self, origem: str, destino: str, data: str, cabine: str, programa: str
    ) -> list[Trip]:
        """
        Voos individuais (segmentos, horários, links) de uma rota/data.
        Pode levantar FonteTimeout ou FonteErroHTTP.
        Adapters que não suportam detalhe retornam lista vazia.
        """
        return []
