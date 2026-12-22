"""
Adapter para a Partner API do seats.aero (Cached Search).
Docs: https://developers.seats.aero/reference/cached-search
"""
import asyncio
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional

import httpx

from app.adapters.base import BaseAdapter, ConsultaFonte, FonteErroHTTP, FonteTimeout, ResultadoFonte
from app.config import settings
from app.schemas.busca import BuscaRequest
from app.schemas.oferta import Cabine, Oferta
from app.schemas.trip import BookingLink, Segmento, Trip
from app.services.cache import cache_get, cache_set

CABINE_MAP = {
    Cabine.ECONOMICA: "economy",
    Cabine.PREMIUM_ECONOMICA: "premium",
    Cabine.EXECUTIVA: "business",
    Cabine.PRIMEIRA: "first",
}

# Prefixos de campo por cabine no JSON do seats.aero
_CABINE_PREFIX = {
    Cabine.ECONOMICA: "Y",
    Cabine.PREMIUM_ECONOMICA: "W",
    Cabine.EXECUTIVA: "J",
    Cabine.PRIMEIRA: "F",
}

# Mapeamento do campo Route.Source do seats.aero → slug do banco
# Verificado empiricamente em 2026-04-09 via buscas reais na API
SOURCE_SLUG_MAP: dict[str, str] = {
    "aeroplan":      "aeroplan",
    "american":      "aadvantage",
    "alaska":        "alaska",
    "azul":          "azul",
    "emirates":      "emirates",
    "etihad":        "etihad",
    "finnair":       "finnair_plus",
    "flyingblue":    "flying_blue",
    "iberia":        "avios_iberia",
    "british":       "avios_british",
    "lufthansa":     "lufthansa",
    "qantas":        "qantas",
    "qatar":         "avios_qatar",
    "singapore":     "singapore",
    "tap":           "tap",
    "turkish":       "turkish",
    "united":        "united",
    "delta":         "delta",
    "virginatlantic":"virgin_atlantic",
    # programas brasileiros (via Moblix futuramente)
    "smiles":        "smiles",
    "latam":         "latam_pass",
    "livelo":        "livelo",
    # fontes que o seats.aero passou a devolver (vistas em 2026-12-11)
    "aeromexico":    "aeromexico",
    "ethiopian":     "ethiopian",
    "jetblue":       "jetblue",
    "lifemiles":     "lifemiles",
    "porter":        "porter",
    "velocity":      "velocity",
}

# Fontes para as quais o seats.aero devolve taxa zerada por não conhecê-la
# (verificado em 2026-12-10: Livelo GRU→MCO com YTotalTaxes=0). Nesses casos a
# oferta sai com taxas_informadas=False e a tela mostra "+ taxas".
_FONTES_SEM_TAXA: frozenset[str] = frozenset({"livelo"})


def _cias_da_cabine(item: dict, prefix: str) -> Optional[list[str]]:
    """Cias com vaga na cabine ("CM, UA" → ["CM", "UA"]); None quando a fonte não informa."""
    bruto = item.get(f"{prefix}Airlines") or item.get(f"{prefix}AirlinesRaw")
    if not isinstance(bruto, str):
        return None
    cias = [c.strip().upper() for c in bruto.split(",")]
    cias = [c for c in cias if len(c) == 2 and c.isalnum()]
    return sorted(set(cias)) or None


def _taxas_informadas(slug: str, taxas_valor: object) -> bool:
    try:
        zero = Decimal(str(taxas_valor or 0)) == 0
    except Exception:  # noqa: BLE001
        zero = True
    return not (slug in _FONTES_SEM_TAXA and zero)

# Links de busca por programa (usados quando o seats.aero não traz link próprio, e para
# trocar links genéricos dele). Formatos copiados dos links que o PRÓPRIO seats.aero
# devolve em /trips (coletados em 2026-12-11), que já abrem a busca de resgate com rota,
# data e cabine. Placeholders: ver _campos_link().
_BOOKING_LINKS: dict[str, str] = {
    "aeroplan":      "https://www.aircanada.com/aeroplan/redeem/availability/outbound?org0={o}&dest0={d}&departureDate0={dt}&lang=en-CA&tripType=O&ADT=1&YTH=0&CHD=0&INF=0&INS=0&marketCode=INT",
    "aadvantage":    "https://www.aa.com/booking/search?type=OneWay&searchType=Award&from={o}&to={d}&pax=1&cabin=&locale=en_US&nearbyAirports=true&depart={dt}&carriers=ALL&pos=US&adult=1",
    "alaska":        "https://www.alaskaair.com/search/results?O={o}&D={d}&OD={dt}&A=1&C=0&L=0&RT=false&ShoppingMethod=onlineaward",
    "emirates":      "https://www.emirates.com/booking/search-results/?searchRequest={emirates_req}",
    "etihad":        "https://digital.etihad.com/book/search?LANGUAGE=EN&CHANNEL=DESKTOP&B_LOCATION={o}&E_LOCATION={d}&TRIP_TYPE=O&CABIN={ey_cab}&TRAVELERS=ADT&TRIP_FLOW_TYPE=AVAILABILITY&DATE_1={ymd}0000&WDS_ENABLE_MILES_TOGGLE=TRUE&FLOW=AWARD",
    "finnair_plus":  "https://www.finnair.com/us-en/booking/flight-selection?json={finnair_json}",
    "flying_blue":   "https://wwws.airfrance.us/search/offers?activeConnection=0&bookingFlow=REWARD&cabinClass={af_cab}&pax=1:0:0:0:0:0:0:0&connections={o}%3AA%3A{ymd}%3E{d}%3AA",
    "avios_iberia":  "https://www.iberia.com/flights/?market=ES&TRIP_TYPE=1&language=es&BEGIN_CITY_01={o}&END_CITY_01={d}&BEGIN_DAY_01={dia}&BEGIN_MONTH_01={ym}&BEGIN_YEAR_01={ano}&ADT=1&CHD=0&INF=0&pagoAvios=true#!/availability",
    "avios_british": "https://www.britishairways.com/travel/redeem/execclub/_gf/en_us?eId=100002&pageid=PLANREDEMPTIONJOURNEY&tab_selected=redeem&redemption_type=STD_RED&amex_redemption_type=&upgradeOutbound=true&WebApplicationID=BOD&Output=&hdnAgencyCode=&RestrictionType=Restricted&aviosapp=true&departurePoint={o}&destinationPoint={d}&departInputDate={mdy}&NumberOfAdults=1&NumberOfYoungAdults=0&NumberOfChildren=0&NumberOfInfants=0&CabinCode={ba_cab}&oneWay=true",
    "lufthansa":     "https://www.miles-and-more.com/row/en/spend/flights/flight-award.html?adults=1&bookingclass=B&children=0&dateformat=MM%2Fdd%2Fyyyy&destinationcode={d}&infants=0&l=GB&origincode={o}&outbounddate={mdy_enc}&travellertype=M&triptype=OW&youths=0",
    "qantas":        "https://www.qantas.com/?departureAirportCode={o}&arrivalAirportCode={d}&travelClass={qf_cab}&tripType=O&usePoints=true&adults=1&departureDate={dt}",
    # O antigo /en/privilege-club/redeem-avios.html dá "Page not found" e o seats.aero
    # manda só a home. Este abre a seleção de voos já com rota/data/cabine e resgate
    # habilitado (Avios aparecem com login no Privilege Club). Verificado em 2026-12-11.
    "avios_qatar":   "https://www.qatarairways.com/app/booking/flight-selection?widget=QR&searchType=F&addTaxToFare=Y&minPurTime=0&selLang=en&tripType=O&fromStation={o}&toStation={d}&departing={dt}&bookingClass={qr_cls}&adults=1&children=0&infants=0&ofw=0&teenager=0&flexibleDate=off&allowRedemption=Y",
    # Singapore: a página antiga dava 404 (conferido em 2026-12-11) e nenhum link direto
    # para a busca funcionou; abre a home com "Redeem Flights".
    "singapore":     "https://www.singaporeair.com/en_UK/br/home/",
    # TAP: deeplink com rota e data (DD.MM.AAAA), aberto no navegador em 2026-12-22: cai na
    # seleção de voos já preenchida. "Pagar com milhas" só liga com login na conta.
    "tap":           "https://booking.flytap.com/booking/flights/deeplink?origin={o}&destination={d}&depDate={dmy_ponto}&adt=1&chd=0&inf=0&yth=0&language=PT&market=BR&flightType=single&networkName=EMUNDO&flightWithMiles=true&bookAwardFlights=true&starAlliance=true&payWithMilesEditableState=true&cabinOptions=E",
    "turkish":       "https://www.turkishairlines.com/en-int/miles-and-smiles/book-award-tickets",
    "delta":         "https://www.delta.com/flightsearch/search?action=findFlights&awardTravel=true&cabinFareClass={dl_cab}&deltaOnly=off&deltaOnlySearch=false&departureDate={mdy_enc}&destinationCity={d}&forceMiles=true&go=Find+Flights&originCity={o}&passengerInfo=ADT%3A1&priceSchedule=price&returnDate=&searchByCabin=true&tripType=ONE_WAY",
    "united":        "https://www.united.com/en/us/fsr/choose-flights?f={o}&t={d}&d={dt}&sc=7&st=bestmatches&cbm=-1&cbm2=-1&ft=0&cp=0&tt=1&at=1&rm=1&act=0&px=1&taxng=1&clm=7&tqp=A",
    "virgin_atlantic": "https://www.virginatlantic.com/flights/search/slice?origin={o}&destination={d}&departing={dt}&passengers=a1t0c0i0&awardSearch=true",
    # Formato novo da Smiles (o antigo /compra/passagem/resultado cai em "página não existe").
    # departureDate em milissegundos (meio-dia UTC da data); searchType=congenere traz GOL e parceiras.
    "smiles":        "https://www.smiles.com.br/mfe/emissao-passagem/?adults=1&cabin=ALL&children=0&departureDate={ms}&infants=0&isElegible=false&isFlexibleDateChecked=false&returnDate=&searchType=congenere&segments=1&tripType=2&originAirport={o}&originCity=&originCountry=&originAirportIsAny=false&destinationAirport={d}&destinCity=&destinCountry=&destinAirportIsAny=false&novo-resultado-voos=true",
    # Azul: seleção de voos em pontos (cc=PTS), data MM/DD/AAAA. Aberto no navegador em
    # 2026-12-22 sem login: VCP→FLL com os preços em pontos. Parceiras ficam no Azul Pelo Mundo.
    "azul":          "https://www.voeazul.com.br/br/pt/home/selecao-voo?c[0].ds={o}&c[0].std={mdy}&c[0].as={d}&p[0].t=ADT&p[0].c=1&p[0].cp=false&f.dl=3&f.dr=3&cc=PTS",
    "latam_pass":    "https://www.latamairlines.com/br/pt/oferta-voos?adt=1&cabin={la_cab}&chd=0&destination={d}&inf=0&origin={o}&outbound={dt}T12%3A00%3A00.000Z&redemption=true&sort=RECOMMENDED&trip=OW",
    "livelo":        "https://www.livelo.com.br/viagens/passagens",
    # Programas que o seats.aero passou a devolver (vistos em 2026-12-11)
    "aeromexico":    "https://www.aeromexico.com/bf/es-mx/reserva/opciones?itinerary={o}_{d}_{dt}&leg=1&travelers=A1_C0_I0_PH0_PC0&amrpoints=true",
    "ethiopian":     "https://dxbooking.ethiopianairlines.com/dx/ETDX/#/flight-selection?&date={mdy_traco}&origin={o}&destination={d}&journeyType=one-way&class={et_cab}&ADT=1&CHD=0&INF=0&awardBooking=true&locale=en-GB",
    "jetblue":       "https://www.jetblue.com/booking/flights?from={o}&to={d}&depart={dt}&isMultiCity=false&noOfRoute=1&lang=en&adults=1&children=0&infants=0&sharedMarket=false&roundTripFaresFlag=true&usePoints=true",
    "lifemiles":     "https://www.lifemiles.com/fly/find",
    "porter":        "https://www.flyporter.com/en-ca/flight/tickets/Select_BAF?bookWithPoints=1&depDate={mdy_enc}&departStation={o}&destination={d}&fareClass=R&paxADT=1&paxCHD=0&paxINF=0&trpType=OneWay",
    "velocity":      "https://book.virginaustralia.com/dx/VADX/#/flight-selection?journeyType=one-way&activeMonth={mdy_traco}&awardBooking=true&class={et_cab}&ADT=1&CHD=0&INF=0&origin={o}&destination={d}&date={mdy_traco}&promoCode=",
}


# Cabine nos parâmetros de cada site (nossas cabines: economica, premium_economica, executiva, primeira).
_CABINES_SITE: dict[str, dict[str, str]] = {
    "qr_cls": {"economica": "E", "premium_economica": "E", "executiva": "B", "primeira": "F"},
    "ey_cab": {"economica": "E", "premium_economica": "E", "executiva": "B", "primeira": "F"},
    "af_cab": {"economica": "ECONOMY", "premium_economica": "PREMIUM", "executiva": "BUSINESS", "primeira": "FIRST"},
    "ba_cab": {"economica": "M", "premium_economica": "W", "executiva": "C", "primeira": "F"},
    "qf_cab": {"economica": "ECO", "premium_economica": "PRE", "executiva": "BUS", "primeira": "FIR"},
    "dl_cab": {"economica": "MAIN", "premium_economica": "PREMIUM-SELECT", "executiva": "BU", "primeira": "FIRST"},
    "la_cab": {"economica": "Economy", "premium_economica": "Economy", "executiva": "Business", "primeira": "Business"},
    "et_cab": {"economica": "Economy", "premium_economica": "Economy", "executiva": "Business", "primeira": "First"},
    "ek_cab": {"economica": "Y", "premium_economica": "W", "executiva": "J", "primeira": "F"},
}
# Compatibilidade com o nome antigo (testes e chamadas existentes).
_QR_CLASSE = _CABINES_SITE["qr_cls"]


def _cabine_str(cabine: object) -> str:
    return getattr(cabine, "value", None) or (str(cabine) if cabine else "economica")


def _campos_link(origem: str, destino: str, data_ida: date, cabine: object) -> dict[str, str]:
    """Valores dos placeholders dos modelos de link."""
    import base64
    import json as _json
    from urllib.parse import quote
    cab = _cabine_str(cabine)
    meio_dia_utc = datetime(data_ida.year, data_ida.month, data_ida.day, 12, tzinfo=timezone.utc)
    mdy = data_ida.strftime("%m/%d/%Y")
    campos = {
        "o": origem, "d": destino,
        "dt": data_ida.isoformat(),                    # 2027-02-01
        "ms": str(int(meio_dia_utc.timestamp() * 1000)),  # Smiles
        "mdy": mdy,                                    # 02/01/2027
        "mdy_enc": quote(mdy, safe=""),                # 02%2F01%2F2027
        "mdy_traco": data_ida.strftime("%m-%d-%Y"),    # 02-01-2027 (Ethiopian, Velocity)
        "dmy_ponto": data_ida.strftime("%d.%m.%Y"),    # 01.02.2027 (TAP)
        "ymd": data_ida.strftime("%Y%m%d"),            # 20270201
        "ym": data_ida.strftime("%Y%m"),               # 202702 (Iberia)
        "dia": str(data_ida.day),                      # 1 (Iberia, sem zero)
        "ano": str(data_ida.year),
    }
    for chave, mapa in _CABINES_SITE.items():
        campos[chave] = mapa.get(cab, next(iter(mapa.values())))
    # Emirates: searchRequest = JSON em base64 (igual ao link do seats.aero)
    req_ek = {
        "journeyType": "ONEWAY", "bookingType": "REDEMPTION",
        "passengers": [{"type": "ADT", "count": 1}],
        "segments": [{"departure": origem, "arrival": destino, "travelDate": data_ida.isoformat(),
                      "cabinClass": campos["ek_cab"]}],
        "referrer": "/booking/search-results", "source": "trip-summary",
    }
    campos["emirates_req"] = base64.b64encode(_json.dumps(req_ek, separators=(",", ":")).encode()).decode()
    # Finnair: json com a busca, URL-encoded
    req_ay = {
        "flights": [{"origin": origem, "destination": destino, "departureDate": data_ida.isoformat()}],
        "cabin": "MIXED", "adults": 1, "c15s": 0, "children": 0, "infants": 0,
        "directFlights": False, "isAward": True,
    }
    campos["finnair_json"] = quote(_json.dumps(req_ay, separators=(",", ":")), safe="")
    return campos


def _build_link_data(slug: str, origem: str, destino: str, data_ida: date | None, cabine: object = "economica") -> str | None:
    template = _BOOKING_LINKS.get(slug)
    if not template or data_ida is None:
        return None
    return template.format(**_campos_link(origem, destino, data_ida, cabine))


# Domínio do link → slug, para trocar links genéricos do seats.aero (ex.: a home da Qatar)
# pelo nosso modelo com a rota. Só entram programas cujo modelo leva origem/destino.
_DOMINIO_SLUG: dict[str, str] = {
    "qatarairways.com": "avios_qatar",
    "smiles.com.br": "smiles",
    "alaskaair.com": "alaska",
    "united.com": "united",
    "britishairways.com": "avios_british",
    "aircanada.com": "aeroplan",
    "aa.com": "aadvantage",
    "emirates.com": "emirates",
    "etihad.com": "etihad",
    "finnair.com": "finnair_plus",
    "airfrance.us": "flying_blue",
    "iberia.com": "avios_iberia",
    "miles-and-more.com": "lufthansa",
    "qantas.com": "qantas",
    "delta.com": "delta",
    "virginatlantic.com": "virgin_atlantic",
    "latamairlines.com": "latam_pass",
    "aeromexico.com": "aeromexico",
    "ethiopianairlines.com": "ethiopian",
    "jetblue.com": "jetblue",
    "flyporter.com": "porter",
    "virginaustralia.com": "velocity",
    "voeazul.com.br": "azul",
    "flytap.com": "tap",
}


# Código IATA isolado (não colado a outras letras) e campos que levam a rota nos modelos.
_CODIGO_IATA = re.compile(r"(?<![A-Z])[A-Z]{3}(?![A-Z])")
_CAMPOS_DE_ROTA = ("{o}", "{emirates_req}", "{finnair_json}")


def _codigos_em_base64(query: str) -> set[str]:
    """Códigos IATA dentro de parâmetros que são JSON em base64 (ex.: searchRequest da Emirates)."""
    import base64
    from urllib.parse import parse_qsl
    achados: set[str] = set()
    for _, valor in parse_qsl(query):
        if len(valor) < 16:
            continue
        try:
            bruto = base64.b64decode(valor + "=" * (-len(valor) % 4), validate=False).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            continue
        if bruto.lstrip().startswith(("{", "[")):
            achados |= set(_CODIGO_IATA.findall(bruto.upper()))
    return achados


def _link_com_rota(link: str, origem: str, destino: str, data: str, cabine: object) -> str:
    """
    Mantém o link do seats.aero quando ele já leva a rota (origem e destino no endereço).
    Se for genérico (home, página de programa) e houver modelo nosso com rota para aquele
    site, devolve o modelo. Senão, mantém o original.
    """
    if not link:
        return link
    from urllib.parse import unquote, urlparse
    partes = urlparse(link)
    # Só caminho, parâmetros e fragmento contam, e só códigos de 3 letras isolados:
    # assim "ATL" em virginatlantic.com ou "LIS" em "english" não passam por rota.
    texto = unquote(f"{partes.path}?{partes.query}#{partes.fragment}")
    codigos = set(_CODIGO_IATA.findall(texto.upper()))
    codigos |= _codigos_em_base64(partes.query)  # Emirates: a rota vai em JSON base64
    if origem.upper() in codigos and destino.upper() in codigos:
        return link
    host = (partes.hostname or "").lower()
    slug = next((s for dom, s in _DOMINIO_SLUG.items() if host == dom or host.endswith("." + dom)), None)
    if not slug or not any(c in _BOOKING_LINKS.get(slug, "") for c in _CAMPOS_DE_ROTA):
        return link
    try:
        return _build_link_data(slug, origem, destino, date.fromisoformat(data), cabine) or link
    except ValueError:
        return link


# Paginação do Cached Search (docs: "Pagination"): `cursor` vem na primeira
# resposta e fica fixo; `skip` = quantidade já recebida. Buscamos até
# PAGINAS_MAX páginas de PAGINA registros; passando disso o resultado é
# marcado como truncado e o cliente é avisado. Objetos podem repetir entre
# páginas, por isso a deduplicação por ID.
_PAGINA = 1000
_PAGINAS_MAX = 3
_TIMEOUT_PAGINA_S = 8.0


def _parse_visto_em(item: dict) -> datetime | None:
    """
    Última vez que o seats.aero viu a disponibilidade: ComputedLastSeen (quando
    presente) ou UpdatedAt. Devolve datetime com fuso (UTC), para que a resposta
    JSON leve o offset e o navegador não interprete como hora local.
    """
    for campo in ("ComputedLastSeen", "UpdatedAt"):
        bruto = item.get(campo)
        if not bruto or not isinstance(bruto, str):
            continue
        try:
            dt = datetime.fromisoformat(bruto.replace("Z", "+00:00"))
        except ValueError:
            continue
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)  # seats.aero fala UTC
        return dt.astimezone(timezone.utc)
    return None


# ── Cota diária (X-RateLimit-Remaining) ──────────────────────────────────────
# Toda resposta do seats.aero informa quantas chamadas restam no dia (reset à
# meia-noite UTC = 21h de Brasília). O Redis guarda o MÍNIMO visto no dia UTC
# (seats_aero:cota_restante) para o /api/explorar decidir se ainda pode gastar
# cota; sem Redis, vale o mínimo em memória desta instância. Falha do Redis
# nunca derruba a busca.
#
# Mínimo do dia, e não "último gravado": instâncias e chamadas em paralelo
# terminam fora de ordem, e uma chamada que começou antes (cota maior) não pode
# sobrescrever uma cota mais baixa já registrada. Dentro do dia a cota só cai,
# então o mínimo é o valor mais recente de verdade.
#
# A operação ler-comparar-gravar NÃO é atômica: duas gravações simultâneas
# podem se cruzar e a maior vencer até a próxima gravação. A janela é de
# milissegundos e aceitável, porque a cota mínima do explorar é uma proteção
# suave (folga de 100 chamadas), não um limite rígido.
#
# Uma gravação por chamada ao adapter (com o menor valor das páginas dela), e
# não uma por resposta: cada gravação custa um GET e um SET no Redis, e por
# página isso somaria latência dentro do orçamento da paginação.
_COTA_KEY = "seats_aero:cota_restante"
_COTA_TIMEOUT_REDIS_S = 0.8
_cota_mem: dict = {"valor": None, "em": None}


def _cota_do_header(resp: object) -> Optional[int]:
    """X-RateLimit-Remaining da resposta; None se ausente, inválido ou resposta sem headers."""
    try:
        bruto = resp.headers.get("X-RateLimit-Remaining")  # type: ignore[attr-defined]
    except Exception:  # noqa: BLE001
        return None
    if bruto is None:
        return None
    try:
        valor = int(str(bruto).strip())
    except ValueError:
        return None
    return valor if valor >= 0 else None


def _inicio_do_dia_utc(agora: datetime) -> datetime:
    return agora.replace(hour=0, minute=0, second=0, microsecond=0)


def _cota_gravada(bruto: object) -> Optional[tuple[datetime, int]]:
    """(em, valor) de uma entrada do Redis, ou None se o formato for inválido."""
    if not isinstance(bruto, dict):
        return None
    valor, em = bruto.get("valor"), bruto.get("em")
    if not isinstance(valor, int) or isinstance(valor, bool) or not isinstance(em, str):
        return None
    try:
        dt = datetime.fromisoformat(em.replace("Z", "+00:00"))
    except ValueError:
        return None
    return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)), valor


def _vale_hoje(em: Optional[datetime], agora: datetime) -> bool:
    return em is not None and em >= _inicio_do_dia_utc(agora)


async def _gravar_minimo_no_redis(valor: int, agora: datetime) -> None:
    atual = _cota_gravada(await cache_get(_COTA_KEY))
    if atual is not None and _vale_hoje(atual[0], agora) and atual[1] <= valor:
        return  # já há cota igual ou menor hoje: não sobrescreve com uma maior
    # Expira no reset (meia-noite UTC): depois disso o valor não vale mais.
    ttl = max(60, int((_inicio_do_dia_utc(agora) + timedelta(days=1) - agora).total_seconds()))
    await cache_set(_COTA_KEY, {"valor": valor, "em": agora.isoformat()}, ttl=ttl)


async def registrar_cota_restante(valor: int, timeout_s: float = _COTA_TIMEOUT_REDIS_S) -> None:
    """
    Registra a cota vista com a regra do mínimo do dia UTC, em memória e no
    Redis ({valor, em: ISO UTC}). timeout_s limita a espera pelo Redis (leitura
    e gravação juntas); sem tempo, só a memória é atualizada.
    """
    agora = datetime.now(timezone.utc)
    if not (_vale_hoje(_cota_mem["em"], agora) and _cota_mem["valor"] is not None and _cota_mem["valor"] <= valor):
        _cota_mem["valor"], _cota_mem["em"] = valor, agora
    timeout_s = min(timeout_s, _COTA_TIMEOUT_REDIS_S)
    if timeout_s < 0.05:
        return
    try:
        await asyncio.wait_for(_gravar_minimo_no_redis(valor, agora), timeout=timeout_s)
    except Exception as exc:  # noqa: BLE001 — a cota é informativa
        print(f"[seats_aero] cota não gravada no Redis: {type(exc).__name__}")


async def ler_cota_restante() -> Optional[int]:
    """
    Menor X-RateLimit-Remaining visto hoje (dia UTC), entre Redis e memória.
    Valor de antes da meia-noite UTC já não vale (a cota renovou) → None.
    """
    candidatos: list[tuple[datetime, int]] = []
    try:
        bruto = await asyncio.wait_for(cache_get(_COTA_KEY), timeout=_COTA_TIMEOUT_REDIS_S)
    except Exception:  # noqa: BLE001
        bruto = None
    gravada = _cota_gravada(bruto)
    if gravada is not None:
        candidatos.append(gravada)
    if _cota_mem["valor"] is not None and _cota_mem["em"] is not None:
        candidatos.append((_cota_mem["em"], _cota_mem["valor"]))
    agora = datetime.now(timezone.utc)
    hoje = [valor for em, valor in candidatos if _vale_hoje(em, agora)]
    return min(hoje) if hoje else None


class SeatsAeroAdapter(BaseAdapter):
    nome = "seats_aero"
    timeout_s = 30.0  # orçamento total; cada página recebe o que resta dele
    aceita_listas = True  # origin_airport/destination_airport aceitam "FRA,LHR"
    programas_conhecidos = frozenset(SOURCE_SLUG_MAP.values())

    def configurado(self) -> bool:
        return bool(settings.seats_aero_api_key)

    async def cota_restante(self) -> Optional[int]:
        return await ler_cota_restante()

    async def buscar(self, req: BuscaRequest) -> ResultadoFonte:
        return await self.buscar_varios(ConsultaFonte.de_busca(req))

    async def buscar_varios(
        self, consulta: ConsultaFonte, orcamento_s: Optional[float] = None
    ) -> ResultadoFonte:
        if not settings.seats_aero_api_key:
            print("[seats_aero] SEATS_AERO_API_KEY vazia, pulando")
            return ResultadoFonte()

        # Cached Search aceita listas separadas por vírgula ("Comma-delimited if
        # multiple, such as FRA,LHR"); com um aeroporto só, é o mesmo parâmetro de sempre.
        params: dict = {
            "origin_airport": ",".join(consulta.origens),
            "destination_airport": ",".join(consulta.destinos),
            "start_date": consulta.data_ida.isoformat(),
            "end_date": consulta.data_fim.isoformat(),
            "cabin": CABINE_MAP[consulta.cabine],
            "take": _PAGINA,
        }
        # Filtro de programas na origem ("A list of mileage programs to filter by.
        # Comma-delimited if multiple, such as 'aeroplan,united'"): menos dados e
        # menos risco de truncar. Só o explorar preenche `fontes`; a busca não.
        if consulta.fontes:
            params["sources"] = sources_seats_aero(consulta.fontes)
        orcamento = self.timeout_s if orcamento_s is None else min(self.timeout_s, orcamento_s)

        itens: list[dict] = []
        vistos: set[str] = set()
        recebidos = 0
        cursor_inicial = None  # fixo a partir da primeira resposta (ordenação estável)
        truncado = False
        falha_parcial = False
        cotas: list[int] = []  # X-RateLimit-Remaining de cada resposta
        # Orçamento total (timeout_s do adapter, aplicado pelo orquestrador, ou o
        # orcamento_s do explorar): cada página só pode usar o que resta, com 1 s
        # de folga, para que uma página lenta não cancele o adapter inteiro e
        # perca as páginas já recebidas.
        loop = asyncio.get_running_loop()
        inicio = loop.time()

        def _sobra() -> float:
            return orcamento - (loop.time() - inicio)

        try:
            async with httpx.AsyncClient(timeout=_TIMEOUT_PAGINA_S) as client:
                for pagina_n in range(_PAGINAS_MAX):
                    restante = _sobra() - 1.0
                    if pagina_n > 0 and restante < 1.0:
                        falha_parcial = True
                        break
                    try:
                        resp = await asyncio.wait_for(
                            client.get(
                                f"{settings.seats_aero_base_url}/search",
                                params=params,
                                headers={"Partner-Authorization": settings.seats_aero_api_key},
                            ),
                            timeout=max(0.5, min(_TIMEOUT_PAGINA_S, restante)),
                        )
                        cota = _cota_do_header(resp)  # antes do raise: 429 também informa a cota
                        if cota is not None:
                            cotas.append(cota)
                        resp.raise_for_status()
                        data = resp.json()
                        # Sem a chave "data" (ou com "data" que não é lista) é formato
                        # inválido, não "zero resultados": senão iria para o cache como completo.
                        if not isinstance(data, dict) or not isinstance(data.get("data"), list):
                            raise ValueError("resposta do seats.aero em formato inesperado")
                    except (httpx.HTTPError, asyncio.TimeoutError, ValueError) as exc:
                        if pagina_n == 0:
                            if isinstance(exc, (httpx.TimeoutException, asyncio.TimeoutError)):
                                raise FonteTimeout() from exc
                            if isinstance(exc, httpx.HTTPStatusError):
                                print(f"[seats_aero] HTTP {exc.response.status_code}: {exc.response.text[:200]}")
                                raise FonteErroHTTP(exc.response.status_code) from exc
                            raise
                        # Página seguinte falhou (rede, HTTP, JSON): entrega o que já veio
                        print(f"[seats_aero] página {pagina_n + 1} falhou ({type(exc).__name__}); resultado parcial")
                        falha_parcial = True
                        break
                    pagina = data["data"]
                    recebidos += len(pagina)
                    for item in pagina:
                        ident = str(item.get("ID") or "")
                        if ident and ident in vistos:
                            continue
                        vistos.add(ident)
                        itens.append(item)
                    if not data.get("hasMore"):
                        break
                    if cursor_inicial is None:
                        cursor_inicial = data.get("cursor")
                    if cursor_inicial is None:
                        truncado = True  # a API diz que há mais, mas não deu cursor para continuar
                        break
                    params = {**params, "cursor": cursor_inicial, "skip": recebidos}
                else:
                    truncado = True
        except Exception:
            # Primeira página falhou: a cota vista (ex.: 429 com Remaining 0) ainda vale.
            if cotas:
                await registrar_cota_restante(min(cotas), timeout_s=_sobra() - 0.2)
            raise

        cota_final = min(cotas) if cotas else None
        if cota_final is not None:
            await registrar_cota_restante(cota_final, timeout_s=_sobra() - 0.2)

        ofertas, sem_rota = self._parse_com_descartes({"data": itens}, consulta)
        if sem_rota:
            # Com listas, item sem Route completo não tem rota conhecida: o resultado
            # não é completo e não pode ir para o cache como se fosse.
            print(f"[seats_aero] {sem_rota} item(ns) sem Route.OriginAirport/DestinationAirport descartado(s)")
            falha_parcial = True
        print(f"[seats_aero] ok, total={len(ofertas)} truncado={truncado} falha_parcial={falha_parcial}")
        return ResultadoFonte(
            ofertas=ofertas, truncado=truncado, falha_parcial=falha_parcial, cota_restante=cota_final,
        )

    def _parse(self, data: dict, consulta: ConsultaFonte) -> list[Oferta]:
        return self._parse_com_descartes(data, consulta)[0]

    def _parse_com_descartes(self, data: dict, consulta: ConsultaFonte) -> tuple[list[Oferta], int]:
        """Ofertas e quantos itens disponíveis foram descartados por falta de rota no Route."""
        prefix = _CABINE_PREFIX[consulta.cabine]
        ofertas: list[Oferta] = []
        sem_rota = 0
        # Com um aeroporto de cada lado, um Route incompleto ainda identifica a
        # rota. Com listas, origem/destino vêm SÓ do Route: usar a string da
        # lista ("LIS,MAD") como aeroporto seria inventar a rota.
        origem_padrao = consulta.origens[0] if len(consulta.origens) == 1 else None
        destino_padrao = consulta.destinos[0] if len(consulta.destinos) == 1 else None

        for item in data.get("data", []):
            # Só inclui se houver disponibilidade na cabine solicitada
            if not item.get(f"{prefix}Available"):
                continue

            try:
                route = item.get("Route")
                if not isinstance(route, dict):
                    route = {}
                origem = route.get("OriginAirport") or origem_padrao
                destino = route.get("DestinationAirport") or destino_padrao
                if not origem or not destino:
                    sem_rota += 1
                    continue
                cia = route.get("Source") or "??"
                source_slug = SOURCE_SLUG_MAP.get(cia.lower(), cia.lower())

                milhas_raw = item.get(f"{prefix}MileageCost") or 0
                taxas_raw = item.get(f"{prefix}TotalTaxes") or 0
                taxas_moeda = item.get("TaxesCurrency") or "USD"

                # seats.aero devolve taxas em centavos
                taxas_valor = Decimal(str(taxas_raw)) / 100

                # seats.aero só informa se há voo direto na cabine; com conexão, 1 é o
                # mínimo e o detalhe real vem de /api/trips.
                direto = bool(item.get(f"{prefix}Direct") or item.get(f"{prefix}DirectRaw"))
                paradas = 0 if direto else 1

                oferta_kwargs = {}
                visto_em = _parse_visto_em(item)
                if visto_em is not None:
                    oferta_kwargs["atualizado_em"] = visto_em
                else:
                    oferta_kwargs["visto_conhecido"] = False

                ofertas.append(
                    Oferta(
                        origem=origem,
                        destino=destino,
                        data_ida=date.fromisoformat(item["Date"]),
                        cia_aerea=cia,
                        cabine=consulta.cabine,
                        paradas=paradas,
                        programa=source_slug,
                        milhas=int(milhas_raw),
                        taxas_moeda=taxas_moeda,
                        taxas_valor=taxas_valor,
                        taxas_informadas=_taxas_informadas(source_slug, taxas_valor),
                        link_reserva=item.get("URL") or _build_link_data(source_slug, origem, destino, date.fromisoformat(item["Date"]), consulta.cabine),
                        fonte=self.nome,
                        cias_operadoras=_cias_da_cabine(item, prefix),
                        **oferta_kwargs,
                    )
                )
            except (KeyError, ValueError, TypeError) as exc:
                print(f"[seats_aero] parse skip: {exc}")
                continue

        return ofertas, sem_rota

    async def detalhar_voos(
        self, origem: str, destino: str, data: str, cabine: str, programa: str
    ) -> list[Trip]:
        """Disponibilidade via /search + voos individuais via /trips/{id}."""
        if not settings.seats_aero_api_key:
            return []

        cabin_en = _CABINE_STR_MAP.get(cabine, "economy")
        source = _SLUG_TO_SOURCE.get(programa, programa)

        params: dict = {
            "origin_airport": origem.upper(),
            "destination_airport": destino.upper(),
            "start_date": data,
            "end_date": data,
            "cabin": cabin_en,
            "take": 20,
        }
        if source:
            params["source"] = source

        cotas: list[int] = []  # X-RateLimit-Remaining do /search e de cada /trips

        def _anotar_cota(resposta: object) -> None:
            cota = _cota_do_header(resposta)
            if cota is not None:
                cotas.append(cota)

        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                # 1) Busca disponibilidade para obter IDs
                resp = await client.get(
                    f"{settings.seats_aero_base_url}/search",
                    params=params,
                    headers={"Partner-Authorization": settings.seats_aero_api_key},
                )
                _anotar_cota(resp)
                resp.raise_for_status()
                search_data = resp.json()

                prefix = _CABINE_STR_PREFIX.get(cabine, "Y")
                available = [
                    it for it in search_data.get("data", [])
                    if it.get(f"{prefix}Available") and it.get("ID")
                ][:8]

                if not available:
                    return []

                # 2) Para cada disponibilidade, busca voos individuais via /trips/{id}
                async def fetch_trips_detail(avail_item: dict) -> list[Trip]:
                    avail = _parse_avail_item(avail_item, cabine, origem.upper(), destino.upper(), programa)
                    try:
                        r = await client.get(
                            f"{settings.seats_aero_base_url}/trips/{avail_item['ID']}",
                            headers={"Partner-Authorization": settings.seats_aero_api_key},
                        )
                        _anotar_cota(r)
                        if r.status_code == 200:
                            flights = r.json()
                            # Resposta: {"data": [...], "booking_links": [...], "carriers": {...}}
                            inner: list = []
                            raw_booking_links: list = []
                            raw_carriers: dict = {}
                            if isinstance(flights, dict):
                                inner = flights.get("data") or []
                                raw_booking_links = flights.get("booking_links") or []
                                raw_carriers = flights.get("carriers") or {}
                            elif isinstance(flights, list):
                                inner = flights
                            # Links genéricos (ex.: home da Qatar) viram o nosso modelo com a rota.
                            booking_links = [
                                BookingLink(
                                    label=bl.get("label", ""),
                                    link=_link_com_rota(bl.get("link", ""), avail["origem"], avail["destino"], data, cabine),
                                    primary=bl.get("primary", False),
                                )
                                for bl in raw_booking_links if bl.get("link")
                            ]
                            primary_link = next((bl.link for bl in booking_links if bl.primary), None)
                            if inner:
                                # /trips/{id} devolve voos de TODAS as cabines da disponibilidade
                                # (ex.: o mesmo LA8186 em economy e business). Só entram os da
                                # cabine pedida; sem campo Cabin, o voo é mantido.
                                da_cabine = [
                                    f for f in inner
                                    if isinstance(f, dict) and _trip_da_cabine(f, cabin_en)
                                ]
                                return [
                                    _parse_trip_detail(f, avail, cabine, i, booking_links, raw_carriers, primary_link)
                                    for i, f in enumerate(da_cabine)
                                ]
                    except Exception as exc:
                        print(f"[trips] /trips/{avail_item['ID']} erro: {exc}")
                    # Fallback: retorna um Trip com os dados de disponibilidade
                    return [Trip(
                        id=avail["id"], origem=avail["origem"], destino=avail["destino"],
                        data=avail["data"], cabine=cabine, milhas=avail["milhas"],
                        taxas_valor=avail["taxas_valor"], taxas_moeda=avail["taxas_moeda"],
                        taxas_informadas=avail["taxas_informadas"],
                        paradas=0 if avail["direto"] else 1, direto=avail["direto"],
                        assentos=avail["assentos"], airlines=avail["airlines"],
                        distancia_milhas=avail["distancia_milhas"],
                        link_reserva=avail["link_reserva"], source=avail["source"],
                        booking_links=[], carriers={},
                    )]

                results = await asyncio.gather(*[fetch_trips_detail(it) for it in available])
                return _ordenar_sem_repetidos([t for group in results for t in group])
        except httpx.TimeoutException as exc:
            raise FonteTimeout() from exc
        except httpx.HTTPStatusError as exc:
            raise FonteErroHTTP(exc.response.status_code) from exc
        finally:
            # Respostas em paralelo: a menor cota é a mais recente.
            if cotas:
                await registrar_cota_restante(min(cotas))


# ── Detalhe de voos (GET /api/trips) ─────────────────────────────────────────

_CABINE_STR_MAP = {
    "economica": "economy",
    "premium_economica": "premium",
    "executiva": "business",
    "primeira": "first",
}

_CABINE_STR_PREFIX = {
    "economica": "Y",
    "premium_economica": "W",
    "executiva": "J",
    "primeira": "F",
}

# slug do banco -> Route.Source do seats.aero
_SLUG_TO_SOURCE: dict[str, str] = {
    "aeroplan": "aeroplan", "aadvantage": "american", "alaska": "alaska",
    "smiles": "smiles", "azul": "azul", "latam_pass": "latam",
    "united": "united", "delta": "delta", "emirates": "emirates",
    "avios_british": "british", "avios_qatar": "qatar", "avios_iberia": "iberia",
    "flying_blue": "flyingblue", "singapore": "singapore", "turkish": "turkish",
    "lufthansa": "lufthansa", "tap": "tap", "finnair_plus": "finnair",
    "virgin_atlantic": "virginatlantic", "etihad": "etihad", "qantas": "qantas",
    "livelo": "livelo",
    "aeromexico": "aeromexico", "ethiopian": "ethiopian", "jetblue": "jetblue",
    "lifemiles": "lifemiles", "porter": "porter", "velocity": "velocity",
}


def sources_seats_aero(slugs: tuple[str, ...] | list[str]) -> str:
    """Slugs do banco → `sources` da Cached Search, sem repetidos e em ordem alfabética
    (estável para o mesmo conjunto). Slug sem mapeamento vai como está."""
    return ",".join(sorted({_SLUG_TO_SOURCE.get(s, s) for s in slugs}))


def _build_link_str(source: str, origem: str, destino: str, data: str, cabine: object = "economica") -> Optional[str]:
    try:
        return _build_link_data(source, origem, destino, date.fromisoformat(data), cabine)
    except Exception:
        return None


def _parse_avail_item(item: dict, cabine: str, origem: str, destino: str, programa: str) -> dict:
    """Extrai campos de disponibilidade de um item do /search."""
    prefix = _CABINE_STR_PREFIX.get(cabine, "Y")
    route = item.get("Route") or {}
    milhas = int(item.get(f"{prefix}MileageCostRaw") or item.get(f"{prefix}MileageCost") or 0)
    taxas_raw = int(item.get(f"{prefix}TotalTaxesRaw") or item.get(f"{prefix}TotalTaxes") or 0)
    taxas_moeda = item.get("TaxesCurrency") or "USD"
    taxas_valor = float(taxas_raw) / 100
    direto = bool(item.get(f"{prefix}Direct") or item.get(f"{prefix}DirectRaw"))
    assentos_raw = item.get(f"{prefix}RemainingSeatsRaw") or item.get(f"{prefix}RemainingSeats")
    airlines_raw = item.get(f"{prefix}AirlinesRaw") or item.get(f"{prefix}Airlines") or ""
    dist_raw = route.get("Distance")
    return {
        "id": str(item.get("ID") or ""),
        "programa_slug": programa,
        "origem": route.get("OriginAirport") or origem,
        "destino": route.get("DestinationAirport") or destino,
        "data": item.get("Date") or "",
        "milhas": milhas,
        "taxas_valor": taxas_valor,
        "taxas_moeda": taxas_moeda,
        "taxas_informadas": _taxas_informadas(programa, taxas_valor),
        "direto": direto,
        "assentos": _assentos_conhecidos(assentos_raw),
        "airlines": [a.strip() for a in airlines_raw.split(",") if a.strip()],
        "distancia_milhas": int(dist_raw) if dist_raw is not None else None,
        "link_reserva": item.get("URL") or _build_link_str(
            programa,
            route.get("OriginAirport") or origem,
            route.get("DestinationAirport") or destino,
            item.get("Date") or "",
            cabine,
        ),
        "source": item.get("Source") or programa,
    }


def _trip_da_cabine(flight: dict, cabin_en: str) -> bool:
    """O voo é da cabine pedida? (Cabin do /trips: economy | premium | business | first)."""
    cab = flight.get("Cabin")
    if not cab or not isinstance(cab, str):
        return True
    return cab.strip().lower() == cabin_en


def _assentos_conhecidos(valor: object) -> Optional[int]:
    """
    Assentos restantes, ou None quando a fonte não informa. Vários programas (American,
    Emirates, Aeroplan, Qantas, Aeromexico) não reportam a quantidade e vêm com 0 mesmo
    havendo voo; mostrar "0 assentos" faria o cotador achar que não há lugar.
    """
    n = _int_ou(valor, None)
    return n if n is not None and n > 0 else None


def _int_ou(valor: object, padrao: Optional[int]) -> Optional[int]:
    """Inteiro do campo da fonte (pode vir como texto); ausente ou inválido → padrão."""
    if valor is None or isinstance(valor, bool):
        return padrao
    try:
        return int(str(valor).strip())
    except (TypeError, ValueError):
        return padrao


def _ordenar_sem_repetidos(trips: list[Trip]) -> list[Trip]:
    """
    Mais barato primeiro (milhas, depois taxa, depois horário de partida) e sem
    repetidos: o mesmo itinerário (voos + partida) com o mesmo preço aparece uma vez.
    """
    vistos: set[tuple] = set()
    unicos: list[Trip] = []
    for t in trips:
        # Itinerário completo: cada segmento com voo, origem, destino e partida. Segmento sem
        # número de voo não serve de identidade → o voo só é deduplicado pelo próprio ID.
        segs = tuple((s.numero_voo, s.origem, s.destino, s.partida) for s in t.segmentos)
        identificavel = bool(segs) and all(s.numero_voo for s in t.segmentos)
        chave = (segs, t.cabine, t.milhas, round(t.taxas_valor, 2), t.taxas_moeda) if identificavel else (t.id,)
        if chave in vistos:
            continue
        vistos.add(chave)
        unicos.append(t)

    def _ordem(t: Trip) -> tuple:
        partida = (t.segmentos[0].partida if t.segmentos else None) or "99:99"
        return (t.milhas, t.taxas_valor, partida)

    return sorted(unicos, key=_ordem)


def _iso_to_hhmm(iso: Optional[str]) -> Optional[str]:
    """Extrai HH:MM de um datetime ISO 8601 (ex: '2026-05-21T23:45:00Z' → '23:45')."""
    if not iso:
        return None
    try:
        t = iso[11:16]  # posição fixa em ISO 8601
        if len(t) == 5 and ":" in t:
            return t
    except Exception:
        pass
    return None


def _iso_to_data(iso: Optional[str]) -> Optional[str]:
    """
    Extrai AAAA-MM-DD de um datetime ISO 8601 (ex: '2026-05-21T23:45:00Z' → '2026-05-21').
    O seats.aero manda o horário local do aeroporto (apesar do 'Z'), então a data
    também é a local: não converte fuso.
    """
    if not isinstance(iso, str) or len(iso) < 10:
        return None
    try:
        return date.fromisoformat(iso[:10]).isoformat()
    except ValueError:
        return None


def _parse_trip_detail(
    flight: dict, avail: dict, cabine: str, idx: int,
    booking_links: Optional[list[BookingLink]] = None,
    carriers: Optional[dict] = None,
    primary_link: Optional[str] = None,
) -> Trip:
    """Converte um voo individual do endpoint /trips/{id} em Trip."""
    booking_links = booking_links or []
    carriers = carriers or {}
    segs: list[Segmento] = []
    raw_segs = flight.get("AvailabilitySegments") or flight.get("Segments") or flight.get("segments") or []
    for i, seg in enumerate(raw_segs):
        next_seg = raw_segs[i + 1] if i + 1 < len(raw_segs) else None
        # Calcula layover: diferença entre chegada deste e partida do próximo
        layover_mins: Optional[int] = None
        if next_seg:
            try:
                from datetime import datetime, timezone
                arr = datetime.fromisoformat(seg["ArrivesAt"].replace("Z", "+00:00"))
                dep = datetime.fromisoformat(next_seg["DepartsAt"].replace("Z", "+00:00"))
                layover_mins = int((dep - arr).total_seconds() / 60)
            except Exception:
                pass

        segs.append(Segmento(
            origem=seg.get("OriginAirport") or avail["origem"],
            destino=seg.get("DestinationAirport") or avail["destino"],
            partida=_iso_to_hhmm(seg.get("DepartsAt")),
            chegada=_iso_to_hhmm(seg.get("ArrivesAt")),
            partida_data=_iso_to_data(seg.get("DepartsAt")),
            chegada_data=_iso_to_data(seg.get("ArrivesAt")),
            numero_voo=seg.get("FlightNumber"),
            duracao_minutos=seg.get("Duration") or None,
            layover_minutos=layover_mins,
            aeronave=seg.get("AircraftName") or seg.get("Aircraft"),
            escala=i < len(raw_segs) - 1,
        ))

    paradas = _int_ou(flight.get("Stops"), None)
    if paradas is None or paradas < 0:
        paradas = max(0, len(segs) - 1)

    # Preço, taxa e assentos são DESTE voo. A disponibilidade (/search) só traz o
    # menor valor do dia; copiar esse valor para todos os voos era o bug que mostrava
    # todos os voos da LATAM a 40.7k quando só um custava isso.
    milhas = _int_ou(flight.get("MileageCost"), avail["milhas"]) or 0
    taxas_centavos = _int_ou(flight.get("TotalTaxes"), None)
    taxas_valor = taxas_centavos / 100 if taxas_centavos is not None else avail["taxas_valor"]
    taxas_moeda = flight.get("TaxesCurrency") or avail["taxas_moeda"]
    # Campo ausente no voo: usa o da disponibilidade (como milhas e taxa). Presente com 0:
    # a fonte não informa a contagem, então fica sem número.
    assentos_voo = flight.get("RemainingSeats")
    assentos = _assentos_conhecidos(assentos_voo) if assentos_voo is not None else avail["assentos"]

    # Duração total = soma dos segmentos + layovers
    total_dur = avail.get("duracao_minutos") or flight.get("TotalDuration")
    if not total_dur and segs:
        seg_dur = sum(s.duracao_minutos or 0 for s in segs)
        lay_dur = sum(s.layover_minutos or 0 for s in segs)
        total_dur = seg_dur + lay_dur if seg_dur else None

    # CIAs: extraídas dos números de voo dos segmentos
    airlines = list({
        s.numero_voo[:2] for s in segs
        if s.numero_voo and len(s.numero_voo) >= 2
    }) or avail["airlines"]

    # Distância total = soma das distâncias dos segmentos
    dist = sum(seg.get("Distance") or 0 for seg in raw_segs) or avail["distancia_milhas"]

    return Trip(
        id=str(flight.get("ID") or f"{avail['id']}_{idx}"),
        origem=avail["origem"],
        destino=avail["destino"],
        data=avail["data"],
        cabine=cabine,
        milhas=milhas,
        taxas_valor=taxas_valor,
        taxas_moeda=taxas_moeda,
        taxas_informadas=_taxas_informadas(avail["programa_slug"], taxas_valor),
        paradas=paradas,
        direto=paradas == 0,
        duracao_minutos=int(total_dur) if total_dur else None,
        segmentos=segs,
        assentos=assentos,
        airlines=airlines,
        distancia_milhas=int(dist) if dist else None,
        link_reserva=primary_link or flight.get("URL") or avail["link_reserva"],
        booking_links=booking_links,
        carriers=carriers,
        source=avail["source"],
    )
