"""
Adapter para a Partner API do seats.aero (Cached Search).
Docs: https://developers.seats.aero/reference/cached-search
"""
import asyncio
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Optional

import httpx

from app.adapters.base import BaseAdapter, FonteErroHTTP, FonteTimeout, ResultadoFonte
from app.config import settings
from app.schemas.busca import BuscaRequest
from app.schemas.oferta import Cabine, Oferta
from app.schemas.trip import BookingLink, Segmento, Trip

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
}

# Links de busca por programa. {o}=origem, {d}=destino, {dt}=data YYYY-MM-DD
_BOOKING_LINKS: dict[str, str] = {
    "aeroplan":      "https://www.aircanada.com/aeroplan/redeem/availability/outbound?org0={o}&dest0={d}&departureDate0={dt}&ADT=1&YTH=0&CHD=0&INF=0&INS=0&marketCode=INT",
    "aadvantage":    "https://www.aa.com/booking/find-flights",
    "alaska":        "https://www.alaskaair.com/search/results?o0={o}&d0={d}&dt0={dt}&px=1&tt=1&pt=MilesOnly",
    "emirates":      "https://www.emirates.com/english/book/",
    "etihad":        "https://www.etihad.com/en-us/etihad-guest/redeem/",
    "finnair_plus":  "https://www.finnair.com/en/flights",
    "flying_blue":   "https://www.flyingblue.com/en/spend/flights/search",
    "avios_iberia":  "https://www.iberia.com/en/avios/spend-avios/",
    "avios_british": "https://www.britishairways.com/travel/redeem/execclub/_gf/en_gb?eId=106013&od={o}{d}&dd={dt}&ar=1",
    "lufthansa":     "https://www.miles-and-more.com/row/en/earn/flight-award.html",
    "qantas":        "https://www.qantas.com/us/en/frequent-flyer/points/use-points/classic-flight-rewards.html",
    "avios_qatar":   "https://www.qatarairways.com/en/privilege-club/redeem-avios.html",
    "singapore":     "https://www.singaporeair.com/en_UK/us/plan-travel/book-a-flight/",
    "tap":           "https://www.flytap.com/en-pt/miles-points/use-miles",
    "turkish":       "https://www.turkishairlines.com/en-us/miles-and-smiles/use-miles/",
    "delta":         "https://www.delta.com/flight-search/book-a-flight",
    "united":        "https://www.united.com/ual/en/us/flight-search/book-a-flight/results/rev?f={o}&t={d}&d={dt}&tt=1&sc=7&px=1&taxer=1",
    "virgin_atlantic":"https://www.virginatlantic.com/flights/search",
    "smiles":        "https://www.smiles.com.br/compra/passagem/resultado?originAirportCode={o}&destinationAirportCode={d}&departureDate={dt}&adults=1&tripType=2",
    "azul":          "https://www.voeazul.com.br/tudo-azul/compra-com-pontos",
    "latam_pass":    "https://www.latamairlines.com/br/pt/latam-pass/usar-pontos",
}


def _build_link_data(slug: str, origem: str, destino: str, data_ida: date) -> str | None:
    template = _BOOKING_LINKS.get(slug)
    if not template:
        return None
    return template.format(o=origem, d=destino, dt=data_ida.isoformat())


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


class SeatsAeroAdapter(BaseAdapter):
    nome = "seats_aero"
    timeout_s = 30.0  # orçamento total; cada página recebe o que resta dele

    def configurado(self) -> bool:
        return bool(settings.seats_aero_api_key)

    async def buscar(self, req: BuscaRequest) -> ResultadoFonte:
        if not settings.seats_aero_api_key:
            print("[seats_aero] SEATS_AERO_API_KEY vazia, pulando")
            return ResultadoFonte()

        params: dict = {
            "origin_airport": req.origem,
            "destination_airport": req.destino,
            "start_date": req.data_ida.isoformat(),
            "end_date": req.data_fim_efetiva.isoformat(),
            "cabin": CABINE_MAP[req.cabine],
            "take": _PAGINA,
        }

        itens: list[dict] = []
        vistos: set[str] = set()
        recebidos = 0
        cursor_inicial = None  # fixo a partir da primeira resposta (ordenação estável)
        truncado = False
        falha_parcial = False
        # Orçamento total (timeout_s do adapter, aplicado pelo orquestrador): cada
        # página só pode usar o que resta, com 1 s de folga, para que uma página
        # lenta não cancele o adapter inteiro e perca as páginas já recebidas.
        inicio = asyncio.get_running_loop().time()
        async with httpx.AsyncClient(timeout=_TIMEOUT_PAGINA_S) as client:
            for pagina_n in range(_PAGINAS_MAX):
                restante = self.timeout_s - (asyncio.get_running_loop().time() - inicio) - 1.0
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
                    resp.raise_for_status()
                    data = resp.json()
                    if not isinstance(data, dict) or not isinstance(data.get("data", []), list):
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
                pagina = data.get("data") or []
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

        ofertas = self._parse({"data": itens}, req)
        print(f"[seats_aero] ok, total={len(ofertas)} truncado={truncado} falha_parcial={falha_parcial}")
        return ResultadoFonte(ofertas=ofertas, truncado=truncado, falha_parcial=falha_parcial)

    def _parse(self, data: dict, req: BuscaRequest) -> list[Oferta]:
        prefix = _CABINE_PREFIX[req.cabine]
        ofertas: list[Oferta] = []

        for item in data.get("data", []):
            # Só inclui se houver disponibilidade na cabine solicitada
            if not item.get(f"{prefix}Available"):
                continue

            try:
                route = item.get("Route", {})
                origem = route.get("OriginAirport") or req.origem
                destino = route.get("DestinationAirport") or req.destino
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

                ofertas.append(
                    Oferta(
                        origem=origem,
                        destino=destino,
                        data_ida=date.fromisoformat(item["Date"]),
                        cia_aerea=cia,
                        cabine=req.cabine,
                        paradas=paradas,
                        programa=source_slug,
                        milhas=int(milhas_raw),
                        taxas_moeda=taxas_moeda,
                        taxas_valor=taxas_valor,
                        link_reserva=item.get("URL") or _build_link_data(source_slug, origem, destino, date.fromisoformat(item["Date"])),
                        fonte=self.nome,
                        **oferta_kwargs,
                    )
                )
            except (KeyError, ValueError, TypeError) as exc:
                print(f"[seats_aero] parse skip: {exc}")
                continue

        return ofertas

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

        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                # 1) Busca disponibilidade para obter IDs
                resp = await client.get(
                    f"{settings.seats_aero_base_url}/search",
                    params=params,
                    headers={"Partner-Authorization": settings.seats_aero_api_key},
                )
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
                            booking_links = [
                                BookingLink(label=bl.get("label", ""), link=bl.get("link", ""), primary=bl.get("primary", False))
                                for bl in raw_booking_links if bl.get("link")
                            ]
                            primary_link = next((bl.link for bl in booking_links if bl.primary), None)
                            if inner:
                                return [
                                    _parse_trip_detail(f, avail, cabine, i, booking_links, raw_carriers, primary_link)
                                    for i, f in enumerate(inner)
                                ]
                    except Exception as exc:
                        print(f"[trips] /trips/{avail_item['ID']} erro: {exc}")
                    # Fallback: retorna um Trip com os dados de disponibilidade
                    return [Trip(
                        id=avail["id"], origem=avail["origem"], destino=avail["destino"],
                        data=avail["data"], cabine=cabine, milhas=avail["milhas"],
                        taxas_valor=avail["taxas_valor"], taxas_moeda=avail["taxas_moeda"],
                        paradas=0 if avail["direto"] else 1, direto=avail["direto"],
                        assentos=avail["assentos"], airlines=avail["airlines"],
                        distancia_milhas=avail["distancia_milhas"],
                        link_reserva=avail["link_reserva"], source=avail["source"],
                        booking_links=[], carriers={},
                    )]

                results = await asyncio.gather(*[fetch_trips_detail(it) for it in available])
                trips: list[Trip] = [t for group in results for t in group]
                return trips
        except httpx.TimeoutException as exc:
            raise FonteTimeout() from exc
        except httpx.HTTPStatusError as exc:
            raise FonteErroHTTP(exc.response.status_code) from exc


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
}


def _build_link_str(source: str, origem: str, destino: str, data: str) -> Optional[str]:
    try:
        return _build_link_data(source, origem, destino, date.fromisoformat(data))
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
        "origem": route.get("OriginAirport") or origem,
        "destino": route.get("DestinationAirport") or destino,
        "data": item.get("Date") or "",
        "milhas": milhas,
        "taxas_valor": taxas_valor,
        "taxas_moeda": taxas_moeda,
        "direto": direto,
        "assentos": int(assentos_raw) if assentos_raw is not None else None,
        "airlines": [a.strip() for a in airlines_raw.split(",") if a.strip()],
        "distancia_milhas": int(dist_raw) if dist_raw is not None else None,
        "link_reserva": item.get("URL") or _build_link_str(
            programa,
            route.get("OriginAirport") or origem,
            route.get("DestinationAirport") or destino,
            item.get("Date") or "",
        ),
        "source": item.get("Source") or programa,
    }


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
            numero_voo=seg.get("FlightNumber"),
            duracao_minutos=seg.get("Duration") or None,
            layover_minutos=layover_mins,
            aeronave=seg.get("AircraftName") or seg.get("Aircraft"),
            escala=i < len(raw_segs) - 1,
        ))

    paradas = max(0, len(segs) - 1)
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
        milhas=avail["milhas"],
        taxas_valor=avail["taxas_valor"],
        taxas_moeda=avail["taxas_moeda"],
        paradas=paradas,
        direto=paradas == 0,
        duracao_minutos=int(total_dur) if total_dur else None,
        segmentos=segs,
        assentos=avail["assentos"],
        airlines=airlines,
        distancia_milhas=int(dist) if dist else None,
        link_reserva=primary_link or flight.get("URL") or avail["link_reserva"],
        booking_links=booking_links,
        carriers=carriers,
        source=avail["source"],
    )
