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

/** Legenda das cores das milhas (selo verde = voo direto, azul = com conexão). Usada também na tabela do /busca. */
export function LegendaParadas() {
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
      <span className="flex items-center gap-2">
        <span className="mt-pts mt-pts--direto !min-h-4 w-8 !p-0" aria-hidden="true" /> Voo direto
      </span>
      <span className="flex items-center gap-2">
        <span className="mt-pts mt-pts--conexao !min-h-4 w-8 !p-0" aria-hidden="true" /> Com conexão
      </span>
    </p>
  );
}

function CardTop({ dia, mostrarRota, cotacoes, onClick }: {
  dia: MelhorDoDia; mostrarRota: boolean; cotacoes: Cotacoes | null; onClick: () => void;
}) {
  const info = dia.info!;
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-dia mt-dia--top h-full w-full min-w-0 !gap-2 !p-4"
    >
      <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="mt-rank">
          {dia.posicao}º<span className="sr-only"> mais barata:</span>
        </span>
        <span className="truncate">
          {dia.atualizado_em ? vistoHa(dia.atualizado_em) : ""}<span className="sr-only">,</span>
        </span>
      </span>
      <span className="text-[15px] font-extrabold text-noite">
        {formatDataCurta(dia.data)}
        <span className="font-medium text-muted-foreground">/{dia.data.slice(0, 4)}</span>
      </span>
      <span className="text-xl leading-tight"><TotalBrl info={info} cotacoes={cotacoes} interativo={false} /></span>
      <span className={cn("mt-pts self-start", info.paradas === 0 ? "mt-pts--direto" : "mt-pts--conexao")}>
        {info.milhas.toLocaleString("pt-BR")} pts
        <span className="sr-only">{info.paradas === 0 ? ", voo direto" : ", com conexão"}</span>
      </span>
      <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
        {/* selo do logo um pouco menor que o da tabela, como no cartão do protótipo */}
        <span className="shrink-0 [&_.mt-logo]:h-7 [&_.mt-logo]:w-7 [&_.mt-logo]:rounded-lg [&_img]:h-[18px] [&_img]:w-[18px]">
          <AirlineLogo programa={dia.programa!} moldura />
        </span>
        <span className="truncate">{nomePrograma(dia.programa!)}</span>
      </span>
      {mostrarRota && dia.rota && (
        <span className="mt-iata truncate !text-[11px]">{dia.rota}</span>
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
    <section className="superficie mt-rev p-5 md:p-7" aria-label={`Melhor preço ${secao.sentido}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            {mostrarSentido && (
              <span className={cn(
                "self-center rounded-md px-1.5 py-0.5 text-[10px] font-bold",
                secao.sentido === "volta" ? "bg-alerta-fundo text-alerta" : "bg-lavanda text-muted-foreground",
              )}>
                {secao.sentido}
              </span>
            )}
            <h2 className="font-mono text-xl font-extrabold text-noite">{titulo}</h2>
            <span className="text-base font-semibold text-muted-foreground">· {rotuloCabine(cabine)}</span>
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{periodo}</p>
        </div>
        <p className="text-sm text-muted-foreground">
          {dias.length} data{dias.length !== 1 ? "s" : ""} · {contagem.com_valor} com valor
          {contagem.sem_valor > 0 && <> · {contagem.sem_valor} sem valor em R$</>}
          {" "}· {contagem.sem_disponibilidade} sem disponibilidade
          {contagem.fora_dos_filtros > 0 && <> · {contagem.fora_dos_filtros} fora dos filtros</>}
        </p>
      </header>

      <h3 className="mb-3 mt-6 text-[11px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground">
        {top.length > 1 ? `${top.length} datas mais baratas` : "Data mais barata"}
      </h3>
      {top.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {top.map((d) => (
            <li key={d.data} className="min-w-0">
              <CardTop dia={d} mostrarRota={mostrarRota} cotacoes={cotacoes} onClick={() => onSelecionar(d)} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-aviso flex-wrap items-start">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="min-w-[200px] flex-1">
            {comOferta > 0
              ? "Nenhuma data tem valor em R$: os programas encontrados não têm cotação do milheiro. Veja as milhas de cada data abaixo."
              : contagem.fora_dos_filtros > 0
                ? `Os filtros atuais escondem todas as ofertas desta cabine (${contagem.fora_dos_filtros} data${contagem.fora_dos_filtros !== 1 ? "s" : ""} com oferta).`
                : `Nenhuma disponibilidade em ${rotuloCabine(cabine)} no período.`}
          </p>
          {comOferta === 0 && contagem.fora_dos_filtros > 0 && onLimparFiltros && (
            <button type="button" onClick={onLimparFiltros} className="text-sm font-bold text-marca-viva hover:underline">
              Limpar filtros
            </button>
          )}
        </div>
      )}

      <h3 className="mb-3 mt-7 text-[11px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground">Todas as datas</h3>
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
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-semibold text-muted-foreground">Cabine</span>
          <div role="group" aria-label="Cabine do melhor preço" className="mt-seg flex-wrap">
            {cabinesDisponiveis.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={c === cabine}
                onClick={() => setCabineEscolhida(c)}
              >
                {rotuloCabine(c)}
              </button>
            ))}
          </div>
        </div>
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <CalendarDays className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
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

      <LegendaParadas />
    </div>
  );
}

export default MelhorPreco;
