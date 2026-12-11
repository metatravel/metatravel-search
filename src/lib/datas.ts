// Datas civis no formato AAAA-MM-DD, sempre no calendário local (sem passar por UTC).

/** AAAA-MM-DD em calendário local (sem converter para UTC). */
export function dataLocalISO(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "AAAA-MM-DD" que existe de fato no calendário (rejeita 2027-02-31, que Date normalizaria para março). */
export function dataISOValida(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [a, m, d] = v.split("-").map(Number);
  const dt = new Date(a, m - 1, d);
  return dt.getFullYear() === a && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function paraData(iso: string): Date {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(a, m - 1, d);
}

export function hojeISO(): string {
  return dataLocalISO(new Date());
}

export function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split("-").map(Number);
  return dataLocalISO(new Date(a, m - 1, d + dias));
}

/** Diferença em dias civis (fim - inicio). Usa meio-dia para não sofrer com horário de verão. */
export function diasEntre(inicio: string, fim: string): number {
  const a = paraData(inicio); a.setHours(12);
  const b = paraData(fim); b.setHours(12);
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** Todas as datas de inicio a fim (inclusive). Intervalo invertido devolve lista vazia. */
export function listarDatas(inicio: string, fim: string): string[] {
  const total = diasEntre(inicio, fim);
  const out: string[] = [];
  for (let i = 0; i <= total; i++) out.push(somarDias(inicio, i));
  return out;
}

/** 0 = domingo … 6 = sábado. */
export function diaDaSemana(iso: string): number {
  return paraData(iso).getDay();
}

const DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "ter, 02/03" */
export function formatDataCurta(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${DIAS_CURTOS[diaDaSemana(iso)]}, ${d}/${m}`;
}

/** "02/03" */
export function formatDiaMes(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}

/** "02/03/2027" sem passar por UTC (new Date("2027-03-02") vira 01/03 no Brasil). Aceita data com hora. */
export function formatDataBR(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}
