// Formatação de textos curtos compartilhada entre as telas.

/** "Agora mesmo", "12min atrás", "3h atrás", "2d atrás". */
export function formatRelativeTime(isoDate: string): string {
  const diff = Date.now() - new Date(isoDate).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Agora mesmo";
  if (mins < 60) return `${mins}min atrás`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h atrás`;
  return `${Math.floor(hrs / 24)}d atrás`;
}

/** 85000 → "85k pts"; 12500 → "12.5k pts"; 900 → "900 pts". */
export function formatMilhas(m: number): string {
  if (m >= 1000) {
    const k = m / 1000;
    return (k % 1 === 0 ? k.toString() : k.toFixed(1)) + "k pts";
  }
  return m + " pts";
}

/** "visto 2h atrás" / "visto agora mesmo": quando a fonte viu a disponibilidade. */
export function vistoHa(iso: string): string {
  return `visto ${formatRelativeTime(iso).toLowerCase()}`;
}
