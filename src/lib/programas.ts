// Cabines e programas de fidelidade: rótulos usados nas telas de busca e exploração.

export const CABINES_ORDER = ["economica", "premium_economica", "executiva", "primeira"] as const;
export type Cabine = typeof CABINES_ORDER[number];

export const CABINE_LABELS: Record<Cabine, string> = {
  economica: "Econômica",
  premium_economica: "Premium",
  executiva: "Executiva",
  primeira: "Primeira",
};

export const PROGRAM_NAMES: Record<string, string> = {
  aeroplan: "Aeroplan", aadvantage: "American", alaska: "Alaska", smiles: "Smiles",
  azul: "Azul", latam_pass: "LATAM Pass", united: "United", delta: "Delta SkyMiles",
  emirates: "Emirates", avios_british: "British Airways", avios_qatar: "Qatar Airways",
  avios_iberia: "Iberia", flying_blue: "Flying Blue", singapore: "Singapore",
  turkish: "Turkish", lufthansa: "Lufthansa", tap: "TAP", finnair_plus: "Finnair",
  virgin_atlantic: "Virgin Atlantic", etihad: "Etihad", qantas: "Qantas",
  livelo: "Livelo",
  // Programas que o seats.aero passou a devolver (vistos em 2026-12-11)
  aeromexico: "Aeromexico", ethiopian: "Ethiopian", jetblue: "JetBlue",
  lifemiles: "LifeMiles", porter: "Porter", velocity: "Velocity", copa: "Copa ConnectMiles",
};

/** Programas sem companhia aérea própria (sem logo IATA): sigla exibida no lugar do logo. */
export const PROGRAM_SIGLA: Record<string, string> = {
  livelo: "LV",
};

/** Sigla de 2 letras para programa sem logo: a cadastrada ou as iniciais do nome. */
export function siglaPrograma(slug: string): string {
  if (PROGRAM_SIGLA[slug]) return PROGRAM_SIGLA[slug];
  const nome = PROGRAM_NAMES[slug] || slug;
  return nome.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase() || "?";
}

export const PROGRAM_IATA: Record<string, string> = {
  aeroplan: "AC", aadvantage: "AA", alaska: "AS", smiles: "G3", azul: "AD",
  latam_pass: "LA", united: "UA", delta: "DL", emirates: "EK", avios_british: "BA",
  avios_qatar: "QR", avios_iberia: "IB", flying_blue: "AF", singapore: "SQ",
  turkish: "TK", lufthansa: "LH", tap: "TP", finnair_plus: "AY",
  virgin_atlantic: "VS", etihad: "EY", qantas: "QF",
  aeromexico: "AM", ethiopian: "ET", jetblue: "B6", lifemiles: "AV", porter: "PD", velocity: "VA", copa: "CM",
};

/** Nome amigável do programa; cai no próprio slug quando não há rótulo. */
export function nomePrograma(slug: string): string {
  return PROGRAM_NAMES[slug] || slug;
}

export function rotuloCabine(cabine: string): string {
  return CABINE_LABELS[cabine as Cabine] ?? cabine;
}

/**
 * Avisos sobre o site de reserva do programa, mostrados junto dos links "Reservar via…".
 * Alaska (Atmos Rewards): o alaskaair.com bloqueia acessos de fora dos EUA (HTTP 406,
 * página "Looks like we hit some turbulence"), inclusive a home; verificado em 2026-12-11.
 */
export const AVISO_RESERVA: Record<string, { completo: string; curto: string }> = {
  alaska: {
    completo: "O site da Alaska costuma bloquear acessos do Brasil (erro \"turbulence\"). Use VPN com saída nos EUA para abrir a reserva.",
    curto: "Site bloqueia o Brasil: use VPN dos EUA.",
  },
};

export function avisoReserva(slug: string | null | undefined, curto = false): string | null {
  const aviso = slug ? AVISO_RESERVA[slug] : undefined;
  if (!aviso) return null;
  return curto ? aviso.curto : aviso.completo;
}
