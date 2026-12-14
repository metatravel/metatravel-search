// Azul Pelo Mundo: link da busca exata (só ida, 1 adulto) para conferir voos de parceiros da Azul.
// Mesmo formato do backend (`app/services/azul_pelo_mundo.py`).

const BASE = "https://azulpelomundo.voeazul.com.br/flights/OW";
const IATA = /^[A-Z]{3}$/;
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Premium vira econômica e primeira vira executiva: o Azul Pelo Mundo só separa essas duas. */
const CABINE_URL: Record<string, string> = {
  economica: "ECONOMY", premium_economica: "ECONOMY", executiva: "BUSINESS", primeira: "BUSINESS",
};

/** Nome da cia operadora da tarifa estimada. */
export const CIA_PARCEIRA: Record<string, string> = { UA: "United", CM: "Copa" };

export function urlAzulPeloMundo(origem: string, destino: string, dataISO: string, cabine: string): string | null {
  const o = origem.toUpperCase();
  const d = destino.toUpperCase();
  const cab = CABINE_URL[cabine];
  if (!IATA.test(o) || !IATA.test(d) || !DATA_ISO.test(dataISO) || !cab) return null;
  return `${BASE}/${o}/${d}/-/-/${dataISO}/-/1/0/0/0/0/ALL/F/${cab}/-/-/-/-/A/-`;
}
