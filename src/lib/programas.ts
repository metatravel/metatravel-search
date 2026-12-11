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
};

export const PROGRAM_IATA: Record<string, string> = {
  aeroplan: "AC", aadvantage: "AA", alaska: "AS", smiles: "G3", azul: "AD",
  latam_pass: "LA", united: "UA", delta: "DL", emirates: "EK", avios_british: "BA",
  avios_qatar: "QR", avios_iberia: "IB", flying_blue: "AF", singapore: "SQ",
  turkish: "TK", lufthansa: "LH", tap: "TP", finnair_plus: "AY",
  virgin_atlantic: "VS", etihad: "EY", qantas: "QF",
};

/** Nome amigável do programa; cai no próprio slug quando não há rótulo. */
export function nomePrograma(slug: string): string {
  return PROGRAM_NAMES[slug] || slug;
}

export function rotuloCabine(cabine: string): string {
  return CABINE_LABELS[cabine as Cabine] ?? cabine;
}
