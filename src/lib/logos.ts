// Logos das companhias que vieram no pacote visual (src/assets/airlines/<IATA>.png).
const LOCAIS = import.meta.glob<string>("../assets/airlines/*.png", { eager: true, query: "?url", import: "default" });
const LOGO_LOCAL: Record<string, string> = Object.fromEntries(
  Object.entries(LOCAIS).map(([caminho, url]) => [caminho.replace(/^.*\/([A-Z0-9]{2})\.png$/, "$1"), url]),
);

/** URL do logo da companhia: o do pacote quando existe, senão o do gstatic (programas novos). */
export function urlLogoIata(iata: string): string {
  return LOGO_LOCAL[iata] ?? `https://www.gstatic.com/flights/airline_logos/70px/${iata}.png`;
}
