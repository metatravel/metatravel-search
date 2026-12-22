"""
Detalhe de voos (GET /api/trips via seats.aero /trips/{id}).

Formato baseado numa resposta real do seats.aero (GRU→MCO 2027-02-01, LATAM):
cada voo do /trips tem o PRÓPRIO MileageCost/TotalTaxes/RemainingSeats/Cabin,
e a resposta mistura cabines. A disponibilidade do /search só traz o menor
valor do dia (40.715), que antes era copiado para todos os voos.
"""
import asyncio

import httpx

from tests.test_explorar import _Resp, cache  # noqa: F401 — fixture
from app.adapters import seats_aero
from app.config import settings

_AVAIL = {
    "ID": "avail-1", "Date": "2027-02-01", "Source": "latam",
    "YAvailable": True, "YMileageCost": "40715", "YTotalTaxes": 17428, "TaxesCurrency": "BRL",
    "YDirect": True, "YRemainingSeats": 9,
    "JAvailable": True, "JMileageCost": "222082", "JTotalTaxes": 17428, "JDirect": True, "JRemainingSeats": 7,
    "Route": {"OriginAirport": "GRU", "DestinationAirport": "MCO", "Source": "latam"},
}


def _seg(voo, parte, chega, cabine="economy", origem="GRU", destino="MCO"):
    return {"FlightNumber": voo, "OriginAirport": origem, "DestinationAirport": destino,
            "DepartsAt": f"2027-02-01T{parte}:00Z", "ArrivesAt": f"2027-02-02T{chega}:00Z",
            "Cabin": cabine, "FareClass": "", "Duration": 300, "Distance": 1000}


def _trip(ident, milhas, taxas, segs, cabine="economy", paradas=None, assentos=9):
    return {"ID": ident, "Cabin": cabine, "MileageCost": milhas, "TotalTaxes": taxas,
            "TaxesCurrency": "BRL", "RemainingSeats": assentos,
            "Stops": paradas if paradas is not None else len(segs) - 1,
            "AvailabilitySegments": segs}


_TRIPS = {
    "data": [
        _trip("t-2paradas", 127919, 20611, [_seg("LA8190", "23:00", "02:00"), _seg("LA6690", "04:00", "06:00"),
                                             _seg("LA6533", "08:00", "11:40")]),
        _trip("t-direto-eco", 142132, 17428, [_seg("LA8186", "11:55", "18:45")]),
        _trip("t-direto-exec", 222082, 17428, [_seg("LA8186", "11:55", "18:45", cabine="business")],
              cabine="business", assentos=7),
        _trip("t-promo", 40715, 17428, [_seg("LA8212", "23:55", "05:00"), _seg("LA4406", "07:00", "13:15")]),
        # Repetido: mesmo itinerário e mesmo preço com outro ID
        _trip("t-promo-dup", 40715, 17428, [_seg("LA8212", "23:55", "05:00"), _seg("LA4406", "07:00", "13:15")]),
        _trip("t-texto", "127919", "23794", [_seg("LA8190", "23:00", "02:00"), _seg("LA6513", "04:00", "11:40")]),
    ],
    "booking_links": [{"label": "LATAM Pass", "link": "https://latam.example/reservar", "primary": True}],
    "carriers": {"LA": "LATAM"},
}


def _mock(monkeypatch, trips=_TRIPS):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")

    async def _get(self, url, params=None, headers=None):
        if url.endswith("/search"):
            return _Resp({"data": [_AVAIL], "hasMore": False}, cota="981")
        return _Resp(trips, cota="980")

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)


def _detalhar(cabine="economica"):
    return asyncio.run(seats_aero.SeatsAeroAdapter().detalhar_voos("GRU", "MCO", "2027-02-01", cabine, "latam_pass"))


def test_cada_voo_tem_o_proprio_preco_e_nao_o_minimo_do_dia(cache, monkeypatch):
    _mock(monkeypatch)
    trips = _detalhar()
    precos = {t.segmentos[0].numero_voo + "/" + str(len(t.segmentos)): (t.milhas, t.taxas_valor) for t in trips}
    assert precos["LA8212/2"] == (40715, 174.28)
    assert precos["LA8186/1"] == (142132, 174.28)
    assert precos["LA8190/3"] == (127919, 206.11)
    # Só o promo custa 40.715
    assert sum(1 for t in trips if t.milhas == 40715) == 1


def test_filtra_a_cabine_pedida(cache, monkeypatch):
    _mock(monkeypatch)
    eco = _detalhar("economica")
    assert all(t.milhas != 222082 for t in eco)
    assert sum(1 for t in eco if t.segmentos[0].numero_voo == "LA8186") == 1
    exe = _detalhar("executiva")
    assert [(t.segmentos[0].numero_voo, t.milhas, t.assentos) for t in exe] == [("LA8186", 222082, 7)]


def test_ordena_do_mais_barato_e_remove_repetidos(cache, monkeypatch):
    _mock(monkeypatch)
    trips = _detalhar()
    assert [t.milhas for t in trips] == sorted(t.milhas for t in trips)
    assert trips[0].milhas == 40715 and trips[0].segmentos[0].partida == "23:55"
    assert len(trips) == 4  # promo (sem o repetido), 2 de 127.919 com taxas diferentes, direto 142.132
    # Empate em milhas: a taxa menor vem antes
    dois = [t for t in trips if t.milhas == 127919]
    assert [t.taxas_valor for t in dois] == [206.11, 237.94]


def test_campos_em_texto_e_paradas_do_voo(cache, monkeypatch):
    _mock(monkeypatch)
    trips = _detalhar()
    texto = next(t for t in trips if t.taxas_valor == 237.94)
    assert texto.milhas == 127919 and texto.paradas == 1 and not texto.direto
    promo = trips[0]
    assert promo.paradas == 1 and promo.assentos == 9 and promo.link_reserva == "https://latam.example/reservar"


def test_sem_preco_no_voo_cai_no_valor_da_disponibilidade(cache, monkeypatch):
    sem_preco = {"data": [{"ID": "x", "Cabin": "economy", "AvailabilitySegments": [_seg("LA1", "10:00", "20:00")]}]}
    _mock(monkeypatch, sem_preco)
    [t] = _detalhar()
    assert (t.milhas, t.taxas_valor, t.taxas_moeda, t.assentos) == (40715, 174.28, "BRL", 9)


def test_so_outra_cabine_no_trips_devolve_vazio_e_nao_o_fallback(cache, monkeypatch):
    so_exec = {"data": [_trip("e", 222082, 17428, [_seg("LA8186", "11:55", "18:45", cabine="business")],
                              cabine="business")]}
    _mock(monkeypatch, so_exec)
    assert _detalhar("economica") == []


def test_mesmos_voos_com_conexao_em_horario_diferente_nao_sao_juntados(cache, monkeypatch):
    a = _trip("a", 50000, 10000, [_seg("LA1", "10:00", "05:00"), _seg("LA2", "07:00", "12:00")])
    b = _trip("b", 50000, 10000, [_seg("LA1", "10:00", "05:00"), _seg("LA2", "09:00", "14:00")])
    sem_numero = _trip("c", 50000, 10000, [_seg(None, "10:00", "05:00")])
    sem_numero2 = _trip("d", 50000, 10000, [_seg(None, "10:00", "05:00")])
    _mock(monkeypatch, {"data": [a, b, sem_numero, sem_numero2]})
    assert len(_detalhar()) == 4


def test_voo_noturno_traz_data_local_de_partida_e_de_chegada(cache, monkeypatch):
    # GRU 23:50 → LIM 06:30 do dia seguinte; LIM 09:10 → MCO 14:00 no mesmo dia da chegada
    noturno = _trip("n", 50000, 10000, [
        {**_seg("LA8180", "23:50", "06:30", destino="LIM"),
         "DepartsAt": "2027-02-01T23:50:00Z", "ArrivesAt": "2027-02-02T06:30:00Z"},
        {**_seg("LA2470", "09:10", "14:00", origem="LIM"),
         "DepartsAt": "2027-02-02T09:10:00Z", "ArrivesAt": "2027-02-02T14:00:00Z"},
    ])
    _mock(monkeypatch, {"data": [noturno]})
    [t] = _detalhar()
    s1, s2 = t.segmentos
    assert (s1.partida, s1.partida_data, s1.chegada, s1.chegada_data) == ("23:50", "2027-02-01", "06:30", "2027-02-02")
    assert (s2.partida, s2.partida_data, s2.chegada, s2.chegada_data) == ("09:10", "2027-02-02", "14:00", "2027-02-02")
    json_seg = t.model_dump(mode="json")["segmentos"][0]
    assert json_seg["partida"] == "23:50" and json_seg["partida_data"] == "2027-02-01"  # HH:MM inalterado


def test_data_do_segmento_invalida_ou_ausente_fica_vazia():
    for bruto in (None, "", "23:50", "2027-13-01T10:00:00Z", 20270201):
        assert seats_aero._iso_to_data(bruto) is None
    assert seats_aero._iso_to_data("2027-02-01T23:50:00") == "2027-02-01"


def test_falha_no_trips_cai_no_valor_da_disponibilidade(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")

    async def _get(self, url, params=None, headers=None):
        if url.endswith("/search"):
            return _Resp({"data": [_AVAIL], "hasMore": False}, cota="981")
        return _Resp({"erro": "x"}, status=500)

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    [t] = _detalhar()
    assert (t.milhas, t.taxas_valor, t.taxas_moeda) == (40715, 174.28, "BRL")


# ── Livelo: o seats.aero devolve taxa zerada (desconhecida) ──────────────────

def test_livelo_mapeada_e_marcada_sem_taxa_informada(cache, monkeypatch):
    from app.schemas.busca import BuscaRequest
    from app.schemas.oferta import Cabine
    item_livelo = {"ID": "l1", "Date": "2027-02-01", "YAvailable": True, "YMileageCost": 68400, "YTotalTaxes": 0,
                   "TaxesCurrency": "USD", "Route": {"OriginAirport": "GRU", "DestinationAirport": "MCO", "Source": "livelo"}}
    item_latam = {**_AVAIL, "ID": "a2"}
    item_smiles_sem_taxa = {"ID": "s1", "Date": "2027-02-01", "YAvailable": True, "YMileageCost": 50000, "YTotalTaxes": 0,
                            "TaxesCurrency": "BRL", "Route": {"OriginAirport": "GRU", "DestinationAirport": "MCO", "Source": "smiles"}}
    from app.adapters.base import ConsultaFonte
    req = ConsultaFonte.de_busca(BuscaRequest(origem="GRU", destino="MCO", data_ida="2027-02-01", cabine=Cabine.ECONOMICA))
    ofertas = seats_aero.SeatsAeroAdapter()._parse({"data": [item_livelo, item_latam, item_smiles_sem_taxa]}, req)
    por_prog = {o.programa: o for o in ofertas}
    assert por_prog["livelo"].taxas_informadas is False
    assert por_prog["livelo"].link_reserva == "https://www.livelo.com.br/viagens/passagens"
    assert por_prog["latam_pass"].taxas_informadas is True
    # Programa que não está na lista: taxa zero é taxa zero mesmo
    assert por_prog["smiles"].taxas_informadas is True


def test_livelo_no_detalhe_de_voos(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    avail = {"ID": "l1", "Date": "2027-02-01", "Source": "livelo", "YAvailable": True, "YMileageCost": 68400,
             "YTotalTaxes": 0, "TaxesCurrency": "USD",
             "Route": {"OriginAirport": "GRU", "DestinationAirport": "MCO", "Source": "livelo"}}
    trips = {"data": [_trip("t", 68400, 0, [_seg("LA8190", "23:00", "11:40")])]}

    async def _get(self, url, params=None, headers=None):
        if url.endswith("/search"):
            assert params["source"] == "livelo"
            return _Resp({"data": [avail], "hasMore": False})
        return _Resp(trips)

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    [t] = asyncio.run(seats_aero.SeatsAeroAdapter().detalhar_voos("GRU", "MCO", "2027-02-01", "economica", "livelo"))
    assert t.milhas == 68400 and t.taxas_informadas is False


def test_link_da_smiles_no_formato_novo_igual_ao_do_seats_aero():
    from datetime import date
    from urllib.parse import parse_qs, urlparse
    link = seats_aero._build_link_data("smiles", "GRU", "MCO", date(2027, 2, 1))
    u = urlparse(link)
    q = parse_qs(u.query, keep_blank_values=True)
    assert u.netloc == "www.smiles.com.br" and u.path == "/mfe/emissao-passagem/"
    # Mesmo valor que o seats.aero mandou para GRU→MCO 2027-02-01 (meio-dia UTC em ms)
    assert q["departureDate"] == ["1801483200000"]
    assert q["originAirport"] == ["GRU"] and q["destinationAirport"] == ["MCO"]
    assert q["searchType"] == ["congenere"] and q["tripType"] == ["2"] and q["adults"] == ["1"]
    assert "/compra/passagem/resultado" not in link


# ── Links de reserva: Qatar e links genéricos do seats.aero ──────────────────

def test_link_da_qatar_abre_a_busca_com_rota_data_e_cabine():
    from datetime import date
    from urllib.parse import parse_qs, urlparse
    link = seats_aero._build_link_data("avios_qatar", "EZE", "DFW", date(2027, 2, 10), "executiva")
    u = urlparse(link)
    q = parse_qs(u.query)
    assert u.netloc == "www.qatarairways.com" and u.path == "/app/booking/flight-selection"
    assert q["fromStation"] == ["EZE"] and q["toStation"] == ["DFW"] and q["departing"] == ["2027-02-10"]
    assert q["bookingClass"] == ["B"] and q["allowRedemption"] == ["Y"] and q["tripType"] == ["O"]
    assert parse_qs(urlparse(seats_aero._build_link_data("avios_qatar", "GRU", "DOH", date(2027, 2, 10))).query)["bookingClass"] == ["E"]
    assert "redeem-avios.html" not in link


def test_link_generico_do_seats_aero_vira_o_modelo_com_rota():
    casa_qatar = "https://www.qatarairways.com/en/homepage.html?utm_source=seatsaero"
    novo = seats_aero._link_com_rota(casa_qatar, "EZE", "DFW", "2027-02-10", "economica")
    assert "fromStation=EZE" in novo and "toStation=DFW" in novo
    # Link que já tem a rota fica como veio
    smiles = "https://www.smiles.com.br/mfe/emissao-passagem/?originAirport=GRU&destinationAirport=MCO&utm_source=seatsaero"
    assert seats_aero._link_com_rota(smiles, "GRU", "MCO", "2027-02-01", "economica") == smiles
    # Site sem modelo com rota: mantém o original
    turk = "https://www.turkishairlines.com/en-int/miles-and-smiles/book-award-tickets?utm_source=seatsaero"
    assert seats_aero._link_com_rota(turk, "GRU", "IST", "2027-02-01", "economica") == turk
    # Site com modelo com rota: link sem a rota vira o modelo
    aa = "https://www.aa.com/booking/search?type=OneWay"
    assert "from=GRU&to=MCO" in seats_aero._link_com_rota(aa, "GRU", "MCO", "2027-02-01", "economica")
    # Data inválida não quebra
    assert seats_aero._link_com_rota(casa_qatar, "EZE", "DFW", "", "economica") == casa_qatar


def test_detalhe_de_voos_troca_a_home_da_qatar_pelo_link_com_rota(cache, monkeypatch):
    monkeypatch.setattr(settings, "seats_aero_api_key", "k")
    avail = {"ID": "q1", "Date": "2027-02-10", "Source": "qatar", "YAvailable": True, "YMileageCost": 25750,
             "YTotalTaxes": 5610, "TaxesCurrency": "USD",
             "Route": {"OriginAirport": "EZE", "DestinationAirport": "DFW", "Source": "qatar"}}
    trips = {"data": [_trip("t", 25750, 5610, [_seg("AA996", "22:20", "06:20", origem="EZE", destino="DFW")])],
             "booking_links": [{"label": "Book via Qatar Airways", "link": "https://www.qatarairways.com/en/homepage.html?utm_source=seatsaero", "primary": True}]}

    async def _get(self, url, params=None, headers=None):
        if url.endswith("/search"):
            return _Resp({"data": [avail], "hasMore": False})
        return _Resp(trips)

    monkeypatch.setattr(httpx.AsyncClient, "get", _get)
    [t] = asyncio.run(seats_aero.SeatsAeroAdapter().detalhar_voos("EZE", "DFW", "2027-02-10", "economica", "avios_qatar"))
    assert "fromStation=EZE" in t.link_reserva and "departing=2027-02-10" in t.link_reserva
    assert "fromStation=EZE" in t.booking_links[0].link



def test_modelos_de_link_iguais_aos_do_seats_aero():
    """Os modelos reproduzem exatamente os links que o seats.aero devolveu em 2026-12-11."""
    from datetime import date
    from urllib.parse import parse_qs, unquote, urlparse
    L = seats_aero._build_link_data
    d1 = date(2027, 2, 1)
    # Emirates: base64 idêntico ao do seats.aero para GIG→DXB 2027-02-01 econômica
    assert L("emirates", "GIG", "DXB", d1).endswith(
        "eyJqb3VybmV5VHlwZSI6Ik9ORVdBWSIsImJvb2tpbmdUeXBlIjoiUkVERU1QVElPTiIsInBhc3NlbmdlcnMiOlt7InR5cGUiOiJBRFQiLCJjb3VudCI6MX1dLCJzZWdtZW50cyI6W3siZGVwYXJ0dXJlIjoiR0lHIiwiYXJyaXZhbCI6IkRYQiIsInRyYXZlbERhdGUiOiIyMDI3LTAyLTAxIiwiY2FiaW5DbGFzcyI6IlkifV0sInJlZmVycmVyIjoiL2Jvb2tpbmcvc2VhcmNoLXJlc3VsdHMiLCJzb3VyY2UiOiJ0cmlwLXN1bW1hcnkifQ==")
    # Finnair: mesmo JSON
    assert "%7B%22flights%22%3A%5B%7B%22origin%22%3A%22GRU%22%2C%22destination%22%3A%22MIA%22%2C%22departureDate%22%3A%222027-02-02%22%7D%5D%2C%22cabin%22%3A%22MIXED%22%2C%22adults%22%3A1%2C%22c15s%22%3A0%2C%22children%22%3A0%2C%22infants%22%3A0%2C%22directFlights%22%3Afalse%2C%22isAward%22%3Atrue%7D" in L("finnair_plus", "GRU", "MIA", date(2027, 2, 2))
    assert "connections=GRU%3AA%3A20270201%3EMEX%3AA" in L("flying_blue", "GRU", "MEX", d1)
    assert "BEGIN_DAY_01=1&BEGIN_MONTH_01=202702&BEGIN_YEAR_01=2027" in L("avios_iberia", "GIG", "MAD", d1)
    assert "departInputDate=02/01/2027" in L("avios_british", "GIG", "JFK", d1) and "CabinCode=M" in L("avios_british", "GIG", "JFK", d1)
    assert "CabinCode=C" in L("avios_british", "GIG", "JFK", d1, "executiva")
    assert "departureDate=02%2F01%2F2027&destinationCity=ATL" in L("delta", "GRU", "ATL", d1)
    assert "DATE_1=202702010000" in L("etihad", "GIG", "CDG", d1)
    assert "date=02-01-2027&origin=GRU&destination=JNB" in L("ethiopian", "GRU", "JNB", d1)
    assert "depDate=02%2F04%2F2027&departStation=GIG&destination=YYZ" in L("porter", "GIG", "YYZ", date(2027, 2, 4))
    assert "itinerary=GRU_ATL_2027-02-01" in L("aeromexico", "GRU", "ATL", d1)
    assert "outbound=2027-02-01T12%3A00%3A00.000Z" in L("latam_pass", "GRU", "MCO", d1)
    # Todos os modelos montam sem erro de placeholder, em todas as cabines
    for slug in seats_aero._BOOKING_LINKS:
        for cab in ("economica", "premium_economica", "executiva", "primeira"):
            assert L(slug, "GRU", "MIA", d1, cab).startswith("https://")
    # Todo programa mapeado tem modelo de link
    assert set(seats_aero.SOURCE_SLUG_MAP.values()) <= set(seats_aero._BOOKING_LINKS)


def test_links_genericos_nao_usam_mais_as_urls_404():
    """Singapore trocou a URL que dava 404 (aberta no navegador em 2026-12-11)."""
    L = seats_aero._BOOKING_LINKS
    assert L["singapore"] == "https://www.singaporeair.com/en_UK/br/home/"
    for antigo in ("plan-travel/book-a-flight", "miles-points/use-miles", "tudo-azul/compra-com-pontos",
                   "pt_br/passagens-milhas"):
        assert not any(antigo in v for v in L.values())


def test_links_da_azul_e_da_tap_abrem_a_busca_preenchida():
    """Formatos abertos no navegador em 2026-12-22: Azul em pontos (data MM/DD/AAAA), TAP em DD.MM.AAAA."""
    from datetime import date
    from urllib.parse import parse_qs, urlparse
    azul = seats_aero._build_link_data("azul", "VCP", "FLL", date(2027, 2, 10))
    q = parse_qs(urlparse(azul).query)
    assert azul.startswith("https://www.voeazul.com.br/br/pt/home/selecao-voo?")
    assert q["c[0].ds"] == ["VCP"] and q["c[0].as"] == ["FLL"] and q["c[0].std"] == ["02/10/2027"]
    assert q["cc"] == ["PTS"]
    tap = seats_aero._build_link_data("tap", "GRU", "LIS", date(2027, 2, 10))
    q = parse_qs(urlparse(tap).query)
    assert tap.startswith("https://booking.flytap.com/booking/flights/deeplink?")
    assert q["origin"] == ["GRU"] and q["destination"] == ["LIS"] and q["depDate"] == ["10.02.2027"]
    assert q["flightWithMiles"] == ["true"]


def test_link_generico_da_azul_e_da_tap_ganha_a_rota():
    f = seats_aero._link_com_rota
    azul = f("https://www.voeazul.com.br/br/pt/home", "VCP", "FLL", "2027-02-10", "economica")
    assert "c[0].ds=VCP" in azul and "c[0].as=FLL" in azul
    tap = f("https://www.flytap.com/pt-br/", "GRU", "LIS", "2027-02-10", "economica")
    assert "origin=GRU" in tap and "destination=LIS" in tap
    # o Azul Pelo Mundo já leva a rota no caminho e fica como veio
    apm = "https://azulpelomundo.voeazul.com.br/flights/OW/GRU/IAH/-/-/2027-02-10/-/1/0/0/0/0/ALL/F/ECONOMY/-/-/-/-/A/-"
    assert f(apm, "GRU", "IAH", "2027-02-10", "economica") == apm


def test_link_generico_nao_confunde_dominio_com_rota():
    """ATL em virginatlantic.com ou LIS em 'english' não contam como rota."""
    f = seats_aero._link_com_rota
    vs = "https://www.virginatlantic.com/flights/search/advanced?lang=english"
    novo = f(vs, "ATL", "LIS", "2027-02-01", "economica")
    assert novo != vs and "origin=ATL" in novo and "destination=LIS" in novo
    # link que já leva a rota continua o mesmo
    com_rota = "https://www.united.com/en/us/fsr/choose-flights?f=GRU&t=ORD&d=2027-02-01"
    assert f(com_rota, "GRU", "ORD", "2027-02-01", "economica") == com_rota


def test_link_generico_de_emirates_e_finnair_ganha_a_rota():
    """Os modelos de Emirates e Finnair levam a rota codificada (base64 / JSON)."""
    import base64
    import json
    from urllib.parse import parse_qs, unquote, urlparse
    f = seats_aero._link_com_rota
    ek = f("https://www.emirates.com/br/english/book/", "GIG", "DXB", "2027-02-01", "economica")
    req = json.loads(base64.b64decode(parse_qs(urlparse(ek).query)["searchRequest"][0]))
    assert req["segments"][0]["departure"] == "GIG" and req["segments"][0]["arrival"] == "DXB"
    ay = f("https://www.finnair.com/en", "GRU", "HEL", "2027-02-01", "economica")
    assert '"origin":"GRU"' in unquote(ay) and '"destination":"HEL"' in unquote(ay)
    # link da Emirates que já leva a rota em base64 é preservado como veio (com parâmetros extras)
    original = ek + "&utm_source=seatsaero"
    assert f(original, "GIG", "DXB", "2027-02-01", "executiva") == original
    # mas se a rota em base64 for outra, é trocado
    assert f(original, "GRU", "DXB", "2027-02-01", "economica") != original


def test_link_sem_data_nao_quebra():
    assert seats_aero._build_link_data("united", "GRU", "ORD", None) is None


def test_zero_assentos_vira_nao_informado(cache, monkeypatch):
    """American/Emirates/Aeroplan vêm com RemainingSeats 0 mesmo com voo: não é 'sem lugar'."""
    _mock(monkeypatch, {"data": [_trip("z", 18000, 3619, [_seg("AA950", "23:00", "19:17")], assentos=0)]})
    [t] = _detalhar()
    assert t.assentos is None


def test_assentos_da_disponibilidade_ignora_zero():
    assert seats_aero._assentos_conhecidos(0) is None
    assert seats_aero._assentos_conhecidos("0") is None
    assert seats_aero._assentos_conhecidos(None) is None
    assert seats_aero._assentos_conhecidos("7") == 7
