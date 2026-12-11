import { useMemo, useState } from "react";
import { CalendarDays, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import AirlineLogo from "@/components/AirlineLogo";
import CalendarioPrecos from "@/components/CalendarioPrecos";
import TotalBrl from "@/components/TotalBrl";
import type { BuscaResponse } from "@/lib/api";
import type { Cotacoes } from "@/lib/cotacoes";
import { formatDataBR, formatDataCurta } from "@/lib/datas";
import { vistoHa } from "@/lib/formato";
import { calcularMelhorPreco, type MelhorDoDia, type SecaoMelhorPreco } from "@/lib/melhorPreco";
import type { ResultRow } from "@/lib/ofertas";
import { CABINES_ORDER, nomePrograma, rotuloCabine } from "@/lib/programas";

function rotuloRota(lista: string): string {
  return lista.split(",").map((s) => s.trim()).filter(Boolean).join(", ");
}

function CardTop({ dia, mostrarRota, cotacoes, onClick }: {
  dia: MelhorDoDia; mostrarRota: boolean; cotacoes: Cotacoes | null; onClick: () => void;
}) {
  const info = dia.info!;
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left bg-background border border-border rounded-xl p-3 transition-colors hover:border-primary/40 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center justify-center rounded px-1.5 text-[11px] font-bold leading-5 bg-green-600 text-white">
          {dia.posicao}º<span className="sr-only"> mais barata:</span>
        </span>
        <span className="text-[11px] text-muted-foreground truncate">
          {dia.atualizado_em ? vistoHa(dia.atualizado_em) : ""}<span className="sr-only">,</span>
        </span>
      </div>
      <p className="mt-2 text-sm font-semibold text-foreground">
        {formatDataCurta(dia.data)}
        <span className="font-normal text-muted-foreground">/{dia.data.slice(0, 4)}</span>
      </p>
      <div className="mt-0.5 text-base"><TotalBrl info={info} cotacoes={cotacoes} interativo={false} /></div>
      <div className="mt-2 flex items-center gap-1.5 min-w-0">
        <span className={cn("shrink-0 inline-block px-2 py-0.5 rounded text-[11px] font-bold text-white", info.paradas === 0 ? "bg-green-600" : "bg-blue-600")}>
          {info.milhas.toLocaleString("pt-BR")} pts
          <span className="sr-only">{info.paradas === 0 ? ", voo direto" : ", com conexão"}</span>
        </span>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground min-w-0">
        <span className="shrink-0 w-5 h-5 flex items-center justify-center [&_img]:w-5 [&_img]:h-5"><AirlineLogo programa={dia.programa!} /></span>
        <span className="truncate">{nomePrograma(dia.programa!)}</span>
      </div>
      {mostrarRota && dia.rota && (
        <p className="mt-1 font-mono text-[11px] font-semibold text-blue-500 truncate">{dia.rota}</p>
      )}
      <span className="sr-only">. Abrir detalhes</span>
    </button>
  );
}

function Secao({ secao, titulo, cabine, mostrarSentido, cotacoes, onSelecionar, onLimparFiltros }: {
  secao: SecaoMelhorPreco; titulo: string; cabine: string; mostrarSentido: boolean;
  cotacoes: Cotacoes | null; onSelecionar: (dia: MelhorDoDia) => void; onLimparFiltros?: () => void;
}) {
  const { contagem, dias, top } = secao;
  const mostrarRota = secao.rotas.length > 1;
  const comOferta = contagem.com_valor + contagem.sem_valor;
  const porData = useMemo(() => new Map(dias.map((d) => [d.data, d])), [dias]);
  const periodo = dias.length > 1
    ? `${formatDataBR(dias[0].data)} a ${formatDataBR(dias[dias.length - 1].data)}`
    : dias[0] ? formatDataBR(dias[0].data) : "";

  return (
    <section className="bg-card border border-border rounded-xl p-4 sm:p-5" aria-label={`Melhor preço ${secao.sentido}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 mb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {mostrarSentido && (
              <span className={cn(
                "text-[10px] font-medium px-1.5 py-0.5 rounded",
                secao.sentido === "volta" ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200" : "bg-muted text-muted-foreground",
              )}>
                {secao.sentido}
              </span>
            )}
            <h3 className="font-mono text-base font-semibold text-foreground">{titulo}</h3>
            <span className="text-sm text-muted-foreground">· {rotuloCabine(cabine)}</span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{periodo}</p>
        </div>
        <p className="text-xs text-muted-foreground">
          {dias.length} data{dias.length !== 1 ? "s" : ""} · {contagem.com_valor} com valor
          {contagem.sem_valor > 0 && <> · {contagem.sem_valor} sem valor em R$</>}
          {" "}· {contagem.sem_disponibilidade} sem disponibilidade
          {contagem.fora_dos_filtros > 0 && <> · {contagem.fora_dos_filtros} fora dos filtros</>}
        </p>
      </header>

      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
        {top.length > 1 ? `${top.length} datas mais baratas` : "Data mais barata"}
      </h4>
      {top.length > 0 ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3">
          {top.map((d) => (
            <CardTop key={d.data} dia={d} mostrarRota={mostrarRota} cotacoes={cotacoes} onClick={() => onSelecionar(d)} />
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
          <Info className="h-4 w-4 mt-0.5 shrink-0" />
          <p className="flex-1 min-w-[200px]">
            {comOferta > 0
              ? "Nenhuma data tem valor em R$: os programas encontrados não têm cotação do milheiro. Veja as milhas de cada data abaixo."
              : contagem.fora_dos_filtros > 0
                ? `Os filtros atuais escondem todas as ofertas desta cabine (${contagem.fora_dos_filtros} data${contagem.fora_dos_filtros !== 1 ? "s" : ""} com oferta).`
                : `Nenhuma disponibilidade em ${rotuloCabine(cabine)} no período.`}
          </p>
          {comOferta === 0 && contagem.fora_dos_filtros > 0 && onLimparFiltros && (
            <button type="button" onClick={onLimparFiltros} className="text-sm font-medium text-blue-600 hover:underline">
              Limpar filtros
            </button>
          )}
        </div>
      )}

      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mt-6 mb-2">Todas as datas</h4>
      <CalendarioPrecos
        dias={dias}
        mostrarRota={mostrarRota}
        acao="abrir detalhes"
        onSelecionar={(d) => { const m = porData.get(d.data); if (m) onSelecionar(m); }}
      />
    </section>
  );
}

/**
 * Visão "Melhor preço" do /busca: reaproveita o resultado carregado (sem nova chamada à API),
 * respeita os filtros da tela e mostra o menor total em R$ por data, por sentido.
 */
export function MelhorPreco({
  resultado, todas, filtradas, maxPontos, cotacoes, onSelecionar, onLimparFiltros,
}: {
  resultado: BuscaResponse;
  todas: ResultRow[];
  /** Linhas depois dos filtros da tela; vazio é válido (todas as datas com oferta ficam "fora dos filtros"). */
  filtradas: ResultRow[];
  maxPontos: number;
  cotacoes: Cotacoes | null;
  onSelecionar: (row: ResultRow, cabine: string) => void;
  /** Ação de limpar os filtros, oferecida quando eles escondem todas as ofertas. */
  onLimparFiltros?: () => void;
}) {
  const cabinesDisponiveis = useMemo(
    () => CABINES_ORDER.filter((c) => todas.some((r) => r.cabines[c])),
    [todas],
  );
  const [cabineEscolhida, setCabineEscolhida] = useState<string>(resultado.cabine);
  const cabine = cabinesDisponiveis.includes(cabineEscolhida as typeof CABINES_ORDER[number])
    ? cabineEscolhida
    : cabinesDisponiveis[0] ?? resultado.cabine;

  const secoes = useMemo(() => calcularMelhorPreco({
    todas, filtradas, cabine, maxPontos, cotacoes,
    intervaloIda: { inicio: resultado.data_ida, fim: resultado.data_fim || resultado.data_ida },
    intervaloVolta: resultado.data_volta
      ? { inicio: resultado.data_volta, fim: resultado.data_volta_fim || resultado.data_volta }
      : null,
  }), [todas, filtradas, cabine, maxPontos, cotacoes, resultado]);

  const temVolta = !!resultado.data_volta;
  const origem = rotuloRota(resultado.origem);
  const destino = rotuloRota(resultado.destino);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Cabine</span>
          <div role="group" aria-label="Cabine do melhor preço" className="inline-flex flex-wrap rounded-lg border border-border bg-background p-0.5">
            {cabinesDisponiveis.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={c === cabine}
                onClick={() => setCabineEscolhida(c)}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-semibold transition-colors",
                  c === cabine ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {rotuloCabine(c)}
              </button>
            ))}
          </div>
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5 shrink-0" />
          Menor total em R$ por data (milhas × milheiro + taxas). Clique numa data para ver os voos.
        </p>
      </div>

      {secoes.map((s) => (
        <Secao
          key={s.sentido}
          secao={s}
          titulo={s.sentido === "ida" ? `${origem} → ${destino}` : `${destino} → ${origem}`}
          cabine={cabine}
          mostrarSentido={temVolta}
          cotacoes={cotacoes}
          onSelecionar={(d) => { if (d.row) onSelecionar(d.row, cabine); }}
          onLimparFiltros={onLimparFiltros}
        />
      ))}
    </div>
  );
}

export default MelhorPreco;
