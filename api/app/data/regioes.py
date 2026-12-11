"""
Regiões curadas para o Explorar destinos (GET /api/regioes e POST /api/explorar).

Só aeroportos relevantes para quem emite com milhas a partir do Brasil: hubs de
longo curso e destinos turísticos procurados por brasileiros. No máximo 30 por
região (o explorar fatia em grupos de até 15 por chamada à fonte).

Cidade e país em português. Um aeroporto pode aparecer em mais de uma região
quando o mercado brasileiro vende assim (ex.: Cairo em Oriente Médio e África).
Os códigos IATA são conferidos contra o airportsdata nos testes.
"""
from dataclasses import dataclass

MAX_AEROPORTOS_POR_REGIAO = 30


@dataclass(frozen=True)
class AeroportoRegiao:
    iata: str
    cidade: str
    pais: str


@dataclass(frozen=True)
class Regiao:
    slug: str
    nome: str
    aeroportos: tuple[AeroportoRegiao, ...]


def _a(iata: str, cidade: str, pais: str) -> AeroportoRegiao:
    return AeroportoRegiao(iata=iata, cidade=cidade, pais=pais)


_EUROPA = (
    _a("LIS", "Lisboa", "Portugal"),
    _a("OPO", "Porto", "Portugal"),
    _a("MAD", "Madri", "Espanha"),
    _a("BCN", "Barcelona", "Espanha"),
    _a("AGP", "Málaga", "Espanha"),
    _a("SVQ", "Sevilha", "Espanha"),
    _a("CDG", "Paris", "França"),
    _a("ORY", "Paris", "França"),
    _a("NCE", "Nice", "França"),
    _a("FCO", "Roma", "Itália"),
    _a("MXP", "Milão", "Itália"),
    _a("VCE", "Veneza", "Itália"),
    _a("FLR", "Florença", "Itália"),
    _a("NAP", "Nápoles", "Itália"),
    _a("LHR", "Londres", "Reino Unido"),
    _a("EDI", "Edimburgo", "Reino Unido"),
    _a("DUB", "Dublin", "Irlanda"),
    _a("AMS", "Amsterdã", "Países Baixos"),
    _a("BRU", "Bruxelas", "Bélgica"),
    _a("FRA", "Frankfurt", "Alemanha"),
    _a("MUC", "Munique", "Alemanha"),
    _a("BER", "Berlim", "Alemanha"),
    _a("ZRH", "Zurique", "Suíça"),
    _a("GVA", "Genebra", "Suíça"),
    _a("VIE", "Viena", "Áustria"),
    _a("PRG", "Praga", "Tchéquia"),
    _a("BUD", "Budapeste", "Hungria"),
    _a("CPH", "Copenhague", "Dinamarca"),
    _a("ATH", "Atenas", "Grécia"),
    _a("IST", "Istambul", "Turquia"),
)

_EUA = (
    _a("MIA", "Miami", "Estados Unidos"),
    _a("MCO", "Orlando", "Estados Unidos"),
    _a("FLL", "Fort Lauderdale", "Estados Unidos"),
    _a("TPA", "Tampa", "Estados Unidos"),
    _a("JFK", "Nova York", "Estados Unidos"),
    _a("EWR", "Nova York (Newark)", "Estados Unidos"),
    _a("LGA", "Nova York", "Estados Unidos"),
    _a("BOS", "Boston", "Estados Unidos"),
    _a("IAD", "Washington", "Estados Unidos"),
    _a("PHL", "Filadélfia", "Estados Unidos"),
    _a("ATL", "Atlanta", "Estados Unidos"),
    _a("CLT", "Charlotte", "Estados Unidos"),
    _a("ORD", "Chicago", "Estados Unidos"),
    _a("DTW", "Detroit", "Estados Unidos"),
    _a("MSP", "Minneapolis", "Estados Unidos"),
    _a("DFW", "Dallas", "Estados Unidos"),
    _a("IAH", "Houston", "Estados Unidos"),
    _a("AUS", "Austin", "Estados Unidos"),
    _a("MSY", "Nova Orleans", "Estados Unidos"),
    _a("BNA", "Nashville", "Estados Unidos"),
    _a("DEN", "Denver", "Estados Unidos"),
    _a("ASE", "Aspen", "Estados Unidos"),
    _a("SLC", "Salt Lake City", "Estados Unidos"),
    _a("PHX", "Phoenix", "Estados Unidos"),
    _a("LAS", "Las Vegas", "Estados Unidos"),
    _a("LAX", "Los Angeles", "Estados Unidos"),
    _a("SAN", "San Diego", "Estados Unidos"),
    _a("SFO", "São Francisco", "Estados Unidos"),
    _a("SEA", "Seattle", "Estados Unidos"),
    _a("HNL", "Honolulu", "Estados Unidos"),
)

_CANADA = (
    _a("YYZ", "Toronto", "Canadá"),
    _a("YUL", "Montreal", "Canadá"),
    _a("YVR", "Vancouver", "Canadá"),
    _a("YYC", "Calgary", "Canadá"),
    _a("YOW", "Ottawa", "Canadá"),
    _a("YQB", "Quebec", "Canadá"),
    _a("YHZ", "Halifax", "Canadá"),
    _a("YEG", "Edmonton", "Canadá"),
    _a("YWG", "Winnipeg", "Canadá"),
)

_MEXICO_CARIBE = (
    _a("CUN", "Cancún", "México"),
    _a("MEX", "Cidade do México", "México"),
    _a("GDL", "Guadalajara", "México"),
    _a("MTY", "Monterrey", "México"),
    _a("SJD", "Los Cabos", "México"),
    _a("PVR", "Puerto Vallarta", "México"),
    _a("CZM", "Cozumel", "México"),
    _a("PUJ", "Punta Cana", "República Dominicana"),
    _a("SDQ", "Santo Domingo", "República Dominicana"),
    _a("HAV", "Havana", "Cuba"),
    _a("VRA", "Varadero", "Cuba"),
    _a("AUA", "Aruba", "Aruba"),
    _a("CUR", "Curaçao", "Curaçao"),
    _a("BON", "Bonaire", "Caribe Neerlandês"),
    _a("SXM", "Sint Maarten", "Sint Maarten"),
    _a("MBJ", "Montego Bay", "Jamaica"),
    _a("NAS", "Nassau", "Bahamas"),
    _a("SJU", "San Juan", "Porto Rico"),
    _a("BGI", "Bridgetown", "Barbados"),
    _a("ADZ", "San Andrés", "Colômbia"),
    _a("PTY", "Cidade do Panamá", "Panamá"),
    _a("SJO", "San José", "Costa Rica"),
    _a("LIR", "Liberia", "Costa Rica"),
)

_AMERICA_DO_SUL = (
    _a("EZE", "Buenos Aires", "Argentina"),
    _a("AEP", "Buenos Aires", "Argentina"),
    _a("BRC", "Bariloche", "Argentina"),
    _a("MDZ", "Mendoza", "Argentina"),
    _a("COR", "Córdoba", "Argentina"),
    _a("SLA", "Salta", "Argentina"),
    _a("USH", "Ushuaia", "Argentina"),
    _a("FTE", "El Calafate", "Argentina"),
    _a("SCL", "Santiago", "Chile"),
    _a("CJC", "Calama (Atacama)", "Chile"),
    _a("PUQ", "Punta Arenas", "Chile"),
    _a("IPC", "Ilha de Páscoa", "Chile"),
    _a("LIM", "Lima", "Peru"),
    _a("CUZ", "Cusco", "Peru"),
    _a("BOG", "Bogotá", "Colômbia"),
    _a("MDE", "Medellín", "Colômbia"),
    _a("CTG", "Cartagena", "Colômbia"),
    _a("MVD", "Montevidéu", "Uruguai"),
    _a("PDP", "Punta del Este", "Uruguai"),
    _a("ASU", "Assunção", "Paraguai"),
    _a("VVI", "Santa Cruz de la Sierra", "Bolívia"),
    _a("LPB", "La Paz", "Bolívia"),
    _a("UIO", "Quito", "Equador"),
    _a("GYE", "Guayaquil", "Equador"),
    _a("GPS", "Galápagos", "Equador"),
)

_ORIENTE_MEDIO = (
    _a("DXB", "Dubai", "Emirados Árabes Unidos"),
    _a("AUH", "Abu Dhabi", "Emirados Árabes Unidos"),
    _a("DOH", "Doha", "Catar"),
    _a("TLV", "Tel Aviv", "Israel"),
    _a("AMM", "Amã", "Jordânia"),
    _a("CAI", "Cairo", "Egito"),
    _a("RUH", "Riad", "Arábia Saudita"),
    _a("JED", "Jidá", "Arábia Saudita"),
    _a("MCT", "Mascate", "Omã"),
    _a("BAH", "Manama", "Bahrein"),
    _a("KWI", "Cidade do Kuwait", "Kuwait"),
    _a("BEY", "Beirute", "Líbano"),
)

_ASIA = (
    _a("NRT", "Tóquio", "Japão"),
    _a("HND", "Tóquio", "Japão"),
    _a("KIX", "Osaka", "Japão"),
    _a("ICN", "Seul", "Coreia do Sul"),
    _a("PEK", "Pequim", "China"),
    _a("PKX", "Pequim", "China"),
    _a("PVG", "Xangai", "China"),
    _a("CAN", "Cantão", "China"),
    _a("HKG", "Hong Kong", "Hong Kong"),
    _a("TPE", "Taipé", "Taiwan"),
    _a("SIN", "Singapura", "Singapura"),
    _a("BKK", "Bangkok", "Tailândia"),
    _a("HKT", "Phuket", "Tailândia"),
    _a("KUL", "Kuala Lumpur", "Malásia"),
    _a("DPS", "Bali", "Indonésia"),
    _a("CGK", "Jacarta", "Indonésia"),
    _a("MNL", "Manila", "Filipinas"),
    _a("SGN", "Ho Chi Minh", "Vietnã"),
    _a("HAN", "Hanói", "Vietnã"),
    _a("DEL", "Nova Délhi", "Índia"),
    _a("BOM", "Mumbai", "Índia"),
    _a("MLE", "Malé", "Maldivas"),
    _a("CMB", "Colombo", "Sri Lanka"),
    _a("KTM", "Katmandu", "Nepal"),
)

_AFRICA = (
    _a("JNB", "Joanesburgo", "África do Sul"),
    _a("CPT", "Cidade do Cabo", "África do Sul"),
    _a("LAD", "Luanda", "Angola"),
    _a("CMN", "Casablanca", "Marrocos"),
    _a("RAK", "Marrakech", "Marrocos"),
    _a("CAI", "Cairo", "Egito"),
    _a("ADD", "Adis Abeba", "Etiópia"),
    _a("NBO", "Nairóbi", "Quênia"),
    _a("ZNZ", "Zanzibar", "Tanzânia"),
    _a("JRO", "Kilimanjaro", "Tanzânia"),
    _a("DAR", "Dar es Salaam", "Tanzânia"),
    _a("VFA", "Victoria Falls", "Zimbábue"),
    _a("MPM", "Maputo", "Moçambique"),
    _a("MRU", "Maurício", "Maurício"),
    _a("SEZ", "Mahé", "Seicheles"),
    _a("DSS", "Dacar", "Senegal"),
    _a("LOS", "Lagos", "Nigéria"),
    _a("ACC", "Acra", "Gana"),
    _a("RAI", "Praia", "Cabo Verde"),
    _a("SID", "Ilha do Sal", "Cabo Verde"),
)

_OCEANIA = (
    _a("SYD", "Sydney", "Austrália"),
    _a("MEL", "Melbourne", "Austrália"),
    _a("BNE", "Brisbane", "Austrália"),
    _a("PER", "Perth", "Austrália"),
    _a("ADL", "Adelaide", "Austrália"),
    _a("OOL", "Gold Coast", "Austrália"),
    _a("CNS", "Cairns", "Austrália"),
    _a("AKL", "Auckland", "Nova Zelândia"),
    _a("CHC", "Christchurch", "Nova Zelândia"),
    _a("WLG", "Wellington", "Nova Zelândia"),
    _a("ZQN", "Queenstown", "Nova Zelândia"),
    _a("NAN", "Nadi", "Fiji"),
    _a("PPT", "Papeete (Taiti)", "Polinésia Francesa"),
)

# Ordem de exibição no select do frontend.
REGIOES: dict[str, Regiao] = {
    r.slug: r
    for r in (
        Regiao("europa", "Europa", _EUROPA),
        Regiao("eua", "Estados Unidos", _EUA),
        Regiao("canada", "Canadá", _CANADA),
        Regiao("mexico_caribe", "México, Caribe e América Central", _MEXICO_CARIBE),
        Regiao("america_do_sul", "América do Sul", _AMERICA_DO_SUL),
        Regiao("oriente_medio", "Oriente Médio", _ORIENTE_MEDIO),
        Regiao("asia", "Ásia", _ASIA),
        Regiao("africa", "África", _AFRICA),
        Regiao("oceania", "Oceania", _OCEANIA),
    )
}

# IATA → aeroporto curado (primeira ocorrência), para preencher cidade/país.
_POR_IATA: dict[str, AeroportoRegiao] = {}
for _r in REGIOES.values():
    for _ap in _r.aeroportos:
        _POR_IATA.setdefault(_ap.iata, _ap)


def aeroporto_curado(iata: str) -> AeroportoRegiao | None:
    """Aeroporto de qualquer região pelo IATA, ou None se não está curado."""
    return _POR_IATA.get(iata)
