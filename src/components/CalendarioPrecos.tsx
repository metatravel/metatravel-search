import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { diaDaSemana, formatDataCurta, formatDiaMes } from "@/lib/datas";
import { formatMilhas } from "@/lib/formato";
import type { DiaCalendario } from "@/lib/melhorPreco";
import { nomePrograma } from "@/lib/programas";
import { formatBRL } from "@/lib/valor";

const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

const STATUS_TEXTO = {
  sem_valor: "sem valor em R$",
  fora_dos_filtros: "fora dos filtros",
  sem_disponibilidade: "sem disponibilidade",
} as const;

function clicavel(d: DiaCalendario): boolean {
  return d.status === "com_valor" || d.status === "sem_valor";
}

function precoTexto(d: DiaCalendario): string {
  return d.total != null ? `${formatBRL(d.total)}${d.aproximado ? " ≈" : ""}` : "";
}

/** "+ taxas" ao lado do R$ quando a fonte não informa a taxa (o valor não a inclui). */
function MaisTaxas({ d, className }: { d: DiaCalendario; className?: string }) {
  if (!d.parcial || d.status !== "com_valor") return null;
  return <span className={cn("text-[10px] font-medium text-muted-foreground whitespace-nowrap", className)}>+ taxas</span>;
}

function descricao(d: DiaCalendario, mostrarRota: boolean): string {
  const partes = [formatDataCurta(d.data)];
  if (d.status === "com_valor") partes.push(d.parcial ? `${precoTexto(d)} + taxas (não informadas pela fonte)` : precoTexto(d));
  else partes.push(STATUS_TEXTO[d.status]);
  if (d.programa) partes.push(nomePrograma(d.programa));
  if (d.milhas != null) partes.push(formatMilhas(d.milhas));
  if (mostrarRota && d.rota) partes.push(d.rota);
  if (d.posicao) partes.push(`${d.posicao}ª mais barata`);
  return partes.join(" · ");
}

function Posicao({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center justify-center rounded px-1 text-[10px] font-bold leading-4 bg-green-600 text-white">
      {n}º
    </span>
  );
}

type Grupo = { tipo: "dia"; dia: DiaCalendario } | { tipo: "faixa"; inicio: string; fim: string; status: DiaCalendario["status"]; n: number };

/** No celular, dias seguidos sem oferta clicável viram uma linha só ("03/03 – 09/03 · sem disponibilidade"). */
function agrupar(dias: DiaCalendario[]): Grupo[] {
  const out: Grupo[] = [];
  for (const dia of dias) {
    const ultimo = out[out.length - 1];
    if (!clicavel(dia) && ultimo?.tipo === "faixa" && ultimo.status === dia.status) {
      ultimo.fim = dia.data;
      ultimo.n++;
    } else if (!clicavel(dia)) {
      out.push({ tipo: "faixa", inicio: dia.data, fim: dia.data, status: dia.status, n: 1 });
    } else {
      out.push({ tipo: "dia", dia });
    }
  }
  return out;
}

/**
 * Todas as datas do período: grade semanal (Dom–Sáb) a partir de 768 px e lista compacta abaixo disso.
 * Só datas com oferta são clicáveis; "sem valor em R$" nunca aparece como zero.
 */
export function CalendarioPrecos({
  dias, onSelecionar, acao, mostrarRota = false,
}: {
  dias: DiaCalendario[];
  onSelecionar: (dia: DiaCalendario) => void;
  /** Complemento do rótulo acessível de cada data clicável, ex.: "abrir detalhes". */
  acao: string;
  /** Mostra a rota de cada data (quando o resultado tem mais de uma origem/destino). */
  mostrarRota?: boolean;
}) {
  if (!dias.length) return null;
  const vazias = diaDaSemana(dias[0].data);

  return (
    <>
      {/* Grade semanal (md+) */}
      <div className="hidden md:block">
        <div className="grid grid-cols-7 gap-1.5 mb-1.5">
          {SEMANA.map((s) => (
            <div key={s} className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground text-center">{s}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: vazias }, (_, i) => <div key={`v${i}`} aria-hidden="true" />)}
          {dias.map((d, i) => {
            const [, mes, dia] = d.data.split("-");
            // Mês em todos os dias (pedido do uso real: em períodos longos o dia sozinho confunde);
            // no 1º dia do mês e no 1º do calendário ele fica destacado para marcar a virada.
            const inicioMes = i === 0 || dia === "01";
            const cabecalho = (
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-foreground">
                  {dia}
                  <span className={inicioMes ? "ml-1 font-semibold text-foreground" : "ml-1 font-normal text-muted-foreground"}>
                    {MESES[Number(mes) - 1]}
                  </span>
                </span>
                {d.posicao != null && <Posicao n={d.posicao} />}
              </div>
            );
            if (!clicavel(d)) {
              return (
                <div
                  key={d.data}
                  title={descricao(d, mostrarRota)}
                  className={cn(
                    "rounded-lg border p-2 min-h-[68px] flex flex-col justify-between",
                    d.status === "fora_dos_filtros"
                      ? "border-dashed border-border text-muted-foreground"
                      : "border-transparent bg-muted/50 text-muted-foreground/80",
                  )}
                >
                  {cabecalho}
                  <span className="text-[10px] leading-tight">{STATUS_TEXTO[d.status as keyof typeof STATUS_TEXTO]}</span>
                </div>
              );
            }
            return (
              <button
                key={d.data}
                type="button"
                onClick={() => onSelecionar(d)}
                title={descricao(d, mostrarRota)}
                aria-label={`${descricao(d, mostrarRota)}: ${acao}`}
                className={cn(
                  "rounded-lg border p-2 min-h-[68px] flex flex-col justify-between gap-0.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  d.posicao != null
                    ? "border-green-600/50 bg-green-50 hover:bg-green-100 dark:bg-green-950/30 dark:hover:bg-green-950/50"
                    : "border-border bg-card hover:bg-muted/50 hover:border-primary/30",
                )}
              >
                {cabecalho}
                {d.status === "com_valor" ? (
                  <span className="flex flex-wrap items-baseline gap-x-1">
                    <span className="text-xs lg:text-sm font-bold text-green-600 dark:text-green-400 whitespace-nowrap">{precoTexto(d)}</span>
                    <MaisTaxas d={d} />
                  </span>
                ) : (
                  <span className="text-[10px] leading-tight text-muted-foreground">
                    <span className="block font-semibold text-foreground">{d.milhas != null ? formatMilhas(d.milhas) : ""}</span>
                    sem valor em R$
                  </span>
                )}
                {d.programa && (
                  <span className="text-[10px] text-muted-foreground truncate">{nomePrograma(d.programa)}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Lista compacta (< md) */}
      <ul className="md:hidden divide-y divide-border border border-border rounded-xl bg-card overflow-hidden">
        {agrupar(dias).map((g) => {
          if (g.tipo === "faixa") {
            return (
              <li key={g.inicio} className="px-3 py-2 text-xs text-muted-foreground bg-muted/30">
                {g.n === 1 ? formatDataCurta(g.inicio) : `${formatDiaMes(g.inicio)} – ${formatDiaMes(g.fim)}`}
                {" · "}{STATUS_TEXTO[g.status as keyof typeof STATUS_TEXTO]}
                {g.n > 1 && <span className="opacity-70"> ({g.n} dias)</span>}
              </li>
            );
          }
          const d = g.dia;
          return (
            <li key={d.data}>
              <button
                type="button"
                onClick={() => onSelecionar(d)}
                aria-label={`${descricao(d, mostrarRota)}: ${acao}`}
                className={cn(
                  "w-full flex items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:bg-muted/60",
                  d.posicao != null && "bg-green-50 dark:bg-green-950/30",
                )}
              >
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="text-sm font-medium text-foreground whitespace-nowrap">{formatDataCurta(d.data)}</span>
                    {d.posicao != null && <Posicao n={d.posicao} />}
                  </span>
                  <span className="block text-xs text-muted-foreground truncate">
                    {[
                      d.programa ? nomePrograma(d.programa) : null,
                      d.milhas != null ? formatMilhas(d.milhas) : null,
                      mostrarRota ? d.rota : null,
                    ].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className={cn(
                  "shrink-0 text-right whitespace-nowrap",
                  d.status === "com_valor" ? "text-sm font-bold text-green-600 dark:text-green-400" : "text-[11px] text-muted-foreground",
                )}>
                  {d.status === "com_valor" ? precoTexto(d) : "sem valor em R$"}
                  <MaisTaxas d={d} className="block text-right" />
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>

      {/* Legenda */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><Posicao n={1} /> as 5 datas mais baratas</span>
        <span><strong className="font-semibold">sem valor em R$</strong>: programa sem cotação do milheiro</span>
        <span><strong className="font-semibold">≈</strong>: taxa convertida pelo câmbio turismo</span>
        {dias.some((d) => d.parcial) && (
          <span><strong className="font-semibold">+ taxas</strong>: a fonte não informa a taxa (ex.: Livelo); o valor não a inclui e fica atrás dos completos</span>
        )}
      </div>
    </>
  );
}

export default CalendarioPrecos;
