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
  return <span className={cn("text-[10px] font-semibold text-muted-foreground whitespace-nowrap", className)}>+ taxas</span>;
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

/** Selo verde de posição (1º a 5º) das datas mais baratas. */
function Posicao({ n }: { n: number }) {
  return <span className="mt-rank">{n}º</span>;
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
 * Visual: cartões .mt-dia (--top nas 5 mais baratas, --vazio sem assento), como no protótipo aprovado.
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
        <div className="mb-2 grid grid-cols-7 gap-1.5 lg:gap-2">
          {SEMANA.map((s) => (
            <div key={s} className="text-center text-[11px] font-extrabold uppercase tracking-widest text-muted-foreground">{s}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1.5 lg:gap-2">
          {Array.from({ length: vazias }, (_, i) => <div key={`v${i}`} aria-hidden="true" />)}
          {dias.map((d, i) => {
            const [, mes, dia] = d.data.split("-");
            // Mês em todos os dias (pedido do uso real: em períodos longos o dia sozinho confunde);
            // no 1º dia do mês e no 1º do calendário ele fica destacado para marcar a virada.
            const inicioMes = i === 0 || dia === "01";
            const cabecalho = (
              <span className="flex items-center justify-between gap-1 text-[13px] lg:text-sm">
                <span className="whitespace-nowrap">
                  <b className="font-extrabold text-noite">{dia}</b>
                  <span className={inicioMes ? "ml-1 font-bold text-marca-viva" : "ml-1 text-muted-foreground"}>
                    {MESES[Number(mes) - 1]}
                  </span>
                </span>
                {d.posicao != null && <Posicao n={d.posicao} />}
              </span>
            );
            if (!clicavel(d)) {
              return (
                <div
                  key={d.data}
                  title={descricao(d, mostrarRota)}
                  className={cn(
                    "mt-dia mt-dia--vazio min-h-[78px] px-2 lg:min-h-[86px] lg:px-2.5",
                    d.status === "fora_dos_filtros" && "border border-dashed border-marca/25 shadow-none",
                  )}
                >
                  {cabecalho}
                  <span className="mt-auto text-[11px] leading-tight lg:text-xs">{STATUS_TEXTO[d.status as keyof typeof STATUS_TEXTO]}</span>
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
                className={cn("mt-dia min-h-[78px] min-w-0 px-2 lg:min-h-[86px] lg:px-2.5", d.posicao != null && "mt-dia--top")}
              >
                {cabecalho}
                {d.status === "com_valor" ? (
                  <span className="flex flex-wrap items-baseline gap-x-1">
                    {/* Grade estreita entre 768 e 1279 px: fonte menor e o "≈" pode descer de linha. */}
                    <span className="mt-valor whitespace-normal text-xs leading-tight lg:text-sm xl:text-[15px]">{precoTexto(d)}</span>
                    <MaisTaxas d={d} />
                  </span>
                ) : (
                  <span className="text-[11px] leading-tight text-muted-foreground lg:text-xs">
                    <b className="block font-bold text-noite">{d.milhas != null ? formatMilhas(d.milhas) : ""}</b>
                    sem valor em R$
                  </span>
                )}
                {d.programa && (
                  <span className="mt-auto truncate text-[11px] text-muted-foreground lg:text-xs">{nomePrograma(d.programa)}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Lista compacta (< md) */}
      <ul className="flex flex-col gap-2 md:hidden">
        {agrupar(dias).map((g) => {
          if (g.tipo === "faixa") {
            return (
              <li key={g.inicio} className="mt-dia mt-dia--vazio min-h-0 px-3 py-2 text-xs">
                <span>
                  {g.n === 1 ? formatDataCurta(g.inicio) : `${formatDiaMes(g.inicio)} – ${formatDiaMes(g.fim)}`}
                  {" · "}{STATUS_TEXTO[g.status as keyof typeof STATUS_TEXTO]}
                  {g.n > 1 && <span className="opacity-70"> ({g.n} dias)</span>}
                </span>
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
                  "mt-dia min-h-0 w-full flex-row items-center gap-3 px-3 py-2.5",
                  d.posicao != null && "mt-dia--top",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="whitespace-nowrap text-sm font-extrabold text-noite">{formatDataCurta(d.data)}</span>
                    {d.posicao != null && <Posicao n={d.posicao} />}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[
                      d.programa ? nomePrograma(d.programa) : null,
                      d.milhas != null ? formatMilhas(d.milhas) : null,
                      mostrarRota ? d.rota : null,
                    ].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className={cn(
                  "shrink-0 whitespace-nowrap text-right",
                  d.status === "com_valor" ? "mt-valor text-sm" : "text-[11px] text-muted-foreground",
                )}>
                  {d.status === "com_valor" ? precoTexto(d) : "sem valor em R$"}
                  <MaisTaxas d={d} className="block text-right" />
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>

      {/* Legenda */}
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-2"><Posicao n={1} /> as 5 datas mais baratas</span>
        <span><strong className="font-semibold text-foreground">sem valor em R$</strong>: programa sem cotação do milheiro</span>
        <span><strong className="font-semibold text-foreground">≈</strong>: taxa convertida pelo câmbio turismo</span>
        {dias.some((d) => d.parcial) && (
          <span><strong className="font-semibold text-foreground">+ taxas</strong>: a fonte não informa a taxa (ex.: Livelo); o valor não a inclui e fica atrás dos completos</span>
        )}
      </div>
    </>
  );
}

export default CalendarioPrecos;
