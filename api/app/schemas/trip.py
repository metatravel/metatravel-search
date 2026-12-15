"""
Modelos de voo detalhado (resposta de GET /api/trips), independentes da fonte de dados.
"""
from typing import Optional

from pydantic import BaseModel


class Segmento(BaseModel):
    origem: str
    destino: str
    partida: Optional[str] = None   # "HH:MM", horário local do aeroporto de origem
    chegada: Optional[str] = None   # "HH:MM", horário local do aeroporto de destino
    # "AAAA-MM-DD" local de cada ponta: voo noturno chega no dia seguinte, e a tela de
    # Conexões precisa da data para calcular o tempo entre os dois bilhetes.
    partida_data: Optional[str] = None
    chegada_data: Optional[str] = None
    numero_voo: Optional[str] = None
    duracao_minutos: Optional[int] = None
    layover_minutos: Optional[int] = None
    escala: bool = False
    aeronave: Optional[str] = None


class BookingLink(BaseModel):
    label: str
    link: str
    primary: bool = False


class Trip(BaseModel):
    id: str
    origem: str
    destino: str
    data: str
    cabine: str
    milhas: int
    taxas_valor: float
    taxas_moeda: str
    taxas_informadas: bool = True  # False: a fonte não informa a taxa deste programa (ex.: Livelo)
    paradas: int
    duracao_minutos: Optional[int] = None
    segmentos: list[Segmento] = []
    link_reserva: Optional[str] = None
    assentos: Optional[int] = None
    airlines: list[str] = []
    carriers: dict[str, str] = {}   # {"AD": "Azul Airlines", ...}
    source: Optional[str] = None
    distancia_milhas: Optional[int] = None
    direto: bool = False
    booking_links: list[BookingLink] = []
