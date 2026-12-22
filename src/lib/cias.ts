/**
 * Nomes das companhias aéreas pelo código IATA de 2 caracteres (o começo do número
 * do voo: AA950 → AA). Usado no balão "Voando American Airlines" dos números de voo.
 * Quando o código não está aqui, vale o nome que a seats.aero manda em `carriers`.
 */
export const NOMES_CIAS: Record<string, string> = {
  // Brasil e América do Sul
  G3: "GOL", AD: "Azul", LA: "LATAM Airlines", JJ: "LATAM Brasil", LP: "LATAM Peru",
  XL: "LATAM Ecuador", "4C": "LATAM Colombia", "4M": "LATAM Argentina", AR: "Aerolíneas Argentinas",
  AV: "Avianca", "2K": "Avianca Ecuador", CM: "Copa Airlines", H2: "Sky Airline", JA: "JetSMART",
  OB: "Boliviana de Aviación", Z8: "Amaszonas", "2Z": "Voepass", PZ: "Paranair",
  // América do Norte
  AA: "American Airlines", UA: "United Airlines", DL: "Delta Air Lines", AS: "Alaska Airlines",
  B6: "JetBlue", WN: "Southwest Airlines", HA: "Hawaiian Airlines", F9: "Frontier Airlines",
  NK: "Spirit Airlines", AC: "Air Canada", WS: "WestJet", PD: "Porter Airlines", AM: "Aeroméxico",
  Y4: "Volaris", VB: "Viva Aerobus",
  // Europa
  IB: "Iberia", I2: "Iberia Express", UX: "Air Europa", VY: "Vueling", BA: "British Airways",
  VS: "Virgin Atlantic", EI: "Aer Lingus", AF: "Air France", KL: "KLM", LH: "Lufthansa",
  LX: "SWISS", OS: "Austrian Airlines", SN: "Brussels Airlines", EW: "Eurowings", TP: "TAP Air Portugal",
  AZ: "ITA Airways", SK: "SAS", AY: "Finnair", LO: "LOT Polish Airlines", A3: "Aegean Airlines",
  TK: "Turkish Airlines", FI: "Icelandair", DY: "Norwegian", U2: "easyJet", FR: "Ryanair",
  // Oriente Médio e África
  QR: "Qatar Airways", EK: "Emirates", EY: "Etihad Airways", SV: "Saudia", GF: "Gulf Air",
  WY: "Oman Air", RJ: "Royal Jordanian", LY: "El Al", MS: "EgyptAir", ET: "Ethiopian Airlines",
  SA: "South African Airways", AT: "Royal Air Maroc", KQ: "Kenya Airways",
  // Ásia e Oceania
  SQ: "Singapore Airlines", CX: "Cathay Pacific", JL: "Japan Airlines", NH: "ANA", KE: "Korean Air",
  OZ: "Asiana Airlines", CI: "China Airlines", BR: "EVA Air", CA: "Air China", MU: "China Eastern",
  CZ: "China Southern", HU: "Hainan Airlines", TG: "Thai Airways", MH: "Malaysia Airlines",
  GA: "Garuda Indonesia", VN: "Vietnam Airlines", PR: "Philippine Airlines", AI: "Air India",
  UL: "SriLankan Airlines", QF: "Qantas", VA: "Virgin Australia", NZ: "Air New Zealand", FJ: "Fiji Airways",
};

/** Código da companhia no número do voo: "AA950" → "AA", "G31234" → "G3", "4M0503" → "4M". */
export function iataDoVoo(numero: string | null | undefined): string | null {
  if (!numero) return null;
  const m = numero.trim().toUpperCase().match(/^([A-Z0-9]{2})\s?\d/);
  return m ? m[1] : null;
}

/** Nome da companhia: o da nossa tabela; senão o que a fonte mandou; senão null. */
export function nomeCia(iata: string | null | undefined, carriers?: Record<string, string> | null): string | null {
  if (!iata) return null;
  const codigo = iata.toUpperCase();
  return NOMES_CIAS[codigo] ?? carriers?.[codigo]?.trim() ?? null;
}
