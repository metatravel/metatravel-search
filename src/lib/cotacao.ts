/** Idade da cotação do milheiro: milha não tem valor fixo, então a tela mostra há quanto tempo o valor foi atualizado. */

/** Acima disso a cotação aparece como desatualizada na Administração. */
export const DIAS_COTACAO_DESATUALIZADA = 30;

export interface IdadeCotacao {
  dias: number;
  /** "hoje", "há 1 dia", "há 12 dias". */
  texto: string;
  desatualizada: boolean;
}

/** Dias corridos entre a atualização e `agora`, contados pela data local (não por 24 h). */
export function idadeCotacao(iso: string | null, agora: Date = new Date()): IdadeCotacao | null {
  if (!iso) return null;
  const quando = new Date(iso);
  if (Number.isNaN(quando.getTime())) return null;
  const dia = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const dias = Math.max(0, Math.round((dia(agora) - dia(quando)) / 86_400_000));
  const texto = dias === 0 ? "hoje" : dias === 1 ? "há 1 dia" : `há ${dias} dias`;
  return { dias, texto, desatualizada: dias > DIAS_COTACAO_DESATUALIZADA };
}

/** Rótulo curto da fonte; "seed" é o valor inicial do sistema, sem conferência de mercado. */
export function rotuloFonte(fonte: string | null | undefined): string {
  const f = (fonte ?? "").trim();
  if (!f) return "—";
  if (f === "seed") return "valor inicial do sistema";
  if (f === "manual") return "manual";
  return f;
}
