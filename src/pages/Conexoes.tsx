import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, Clock, ExternalLink, Info, Plane, RefreshCw, Route, Search, SearchX, X,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Estado as EstadoVazio, PageHeading } from "@/components/mt/pecas";
import AeroportosInput from "@/components/AeroportosInput";
import ProgramasSelect, { type OpcaoPrograma } from "@/components/ProgramasSelect";
import AirlineLogo from "@/components/AirlineLogo";
import TotalBrl from "@/components/TotalBrl";
import AvisoEstimativa from "@/components/AvisoEstimativa";
import AvisoReserva from "@/components/AvisoReserva";
import NumeroVoo from "@/components/NumeroVoo";
import {
  ErroApi, buscarConexoes, ehCotaEsgotada, fetchTrips, mensagemErro, programasAtivos,
  type Combinacao, type ConexoesRequest, type ConexoesResponse, type DiasConexao, type Oferta, type Trip,
} from "@/lib/api";
import {
  FORM_CONEXOES_VAZIO, MAX_DIAS_JANELA, MAX_HUBS, MAX_ORIGENS_CONEXAO, OPCOES_DIAS_CONEXAO, ROTULO_CLASSE,
  alternativaDiaSeguinte, armazenamentoLocal, descreverEspera, separarPorPreco, fimMaximoJanela, gravarFormConexoes, lerFormConexoes,
  melhorCombinacao, montarRequestConexoes, paresViaveis, resumoVoo, validarConexoes,
  type ClasseConexao, type FormConexoes, type ModoHubs, type ParConexao,
} from "@/lib/conexoes";
import { diasEntre, formatDataBR, formatDataCurta, hojeISO } from "@/lib/datas";
import { SLUG_PROGRAMA, urlBusca } from "@/lib/explorar";
import { formatMilhas } from "@/lib/formato";
import { CABINES_ORDER, PROGRAM_NAMES, nomePrograma, rotuloCabine } from "@/lib/programas";
import { cn } from "@/lib/utils";
import { formatBRL } from "@/lib/valor";

// Valores em R$ desta tela: os do backend (custo_total_brl), que também calcula a economia.
// TotalBrl recebe cotacoes = null para não reconverter a taxa pelo câmbio da tela e manter
// trecho 1 + trecho 2 = total e a economia coerentes.

type Passo = 1 | 2 | 3;
const PASSOS: { n: Passo; rotulo: string }[] = [
  { n: 1, rotulo: "Rota" },
  { n: 2, rotulo: "Comparação" },
  { n: 3, rotulo: "Horários" },
];

/** Resumo curto do campo "2º voo" para a linha de resumo do resultado. */
const RESUMO_DIAS: Record<number, string> = {
  0: "2º voo no mesmo dia",
  1: "2º voo até 1 dia depois",
  2: "2º voo até 2 dias depois",
};

const FUNDO_CABECALHO = "bg-[linear-gradient(100deg,oklch(0.26_0.117_294.3),oklch(0.371_0.178_296.3))]";

function formatPercentual(p: number): string {
  return `${Math.abs(p).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

function chaveCombinacao(c: Combinacao): string {
  return `${c.trecho1.origem}-${c.hub}-${c.data_ida}-${c.dias_conexao}`;
}

// ─── Peças comuns ────────────────────────────────────────────────────────────

function BadgePts({ oferta }: { oferta: Pick<Oferta, "milhas" | "paradas"> }) {
  return (
    <span className={cn("mt-pts", oferta.paradas === 0 ? "mt-pts--direto" : "mt-pts--conexao")}>
      {oferta.milhas.toLocaleString("pt-BR")} pts
    </span>
  );
}

function ValorOferta({ oferta }: { oferta: Oferta }) {
  if (oferta.custo_total_brl == null) return <span className="mt-indisp">sem valor em R$</span>;
  return <TotalBrl info={oferta} cotacoes={null} />;
}

function TotalCombinacao({ c }: { c: Combinacao }) {
  if (c.custo_total_brl == null) return <span className="mt-indisp">sem valor em R$</span>;
  return (
    <span className="inline-flex items-baseline gap-1 mt-valor">
      {formatBRL(c.custo_total_brl)}
      {!c.taxas_informadas && (
        <span className="text-[10px] font-semibold text-muted-foreground" title="Um dos programas não informa a taxa: o total não a inclui.">
          + taxas
        </span>
      )}
    </span>
  );
}

/** Economia da combinação vs o direto do mesmo dia: verde se mais barata, texto neutro se mais cara. */
function EconomiaCombinacao({ c }: { c: Combinacao }) {
  if (c.economia_brl == null) {
    return <span className="text-xs text-muted-foreground">{c.direto_mesmo_dia_brl == null ? "sem direto no dia" : "—"}</span>;
  }
  if (c.economia_brl > 0) {
    return (
      <span className="inline-flex flex-col rounded-[9px] bg-ok-fundo px-2.5 py-1 leading-tight text-ok">
        <span className="whitespace-nowrap font-extrabold">{formatBRL(c.economia_brl)}</span>
        <span className="whitespace-nowrap text-xs font-bold">
          {c.economia_percentual != null ? `${formatPercentual(c.economia_percentual)} mais barata` : "mais barata"}
        </span>
      </span>
    );
  }
  if (c.economia_brl < 0) {
    return <span className="whitespace-nowrap text-sm text-muted-foreground">{formatBRL(-c.economia_brl)} mais cara</span>;
  }
  return <span className="text-sm text-muted-foreground">mesmo valor</span>;
}

/** Data do 2º trecho, só quando difere da partida do 1º ("qua, 11/02 · +1 dia"). */
function DataTrecho2({ c, className }: { c: Combinacao; className?: string }) {
  if (c.trecho2.data_ida === c.trecho1.data_ida) return null;
  const dias = diasEntre(c.trecho1.data_ida, c.trecho2.data_ida);
  return (
    <span className={cn("whitespace-nowrap text-xs font-semibold text-laranja", className)}>
      {formatDataCurta(c.trecho2.data_ida)} · +{dias} dia{dias !== 1 ? "s" : ""}
    </span>
  );
}

/** Com `compacto` (passo 3, onde o aviso já foi lido no passo 2), a lista fica dobrada num "ver detalhes". */
function AvisoBilhetesSeparados({ compacto = false }: { compacto?: boolean }) {
  if (compacto) {
    return (
      <details className="mt-aviso mt-aviso--alerta !block" role="note">
        <summary className="flex cursor-pointer items-center gap-2 font-bold [&::-webkit-details-marker]:hidden">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">Bilhetes separados: a conexão é por sua conta.</span>
          <span className="shrink-0 text-xs font-semibold underline underline-offset-2">detalhes</span>
        </summary>
        <ul className="mt-2 list-disc space-y-0.5 pl-9">
          <li>Sem proteção se o 1º voo atrasar: perder o 2º é prejuízo seu.</li>
          <li>Bagagem despachada não segue direto: retire no hub e despache de novo.</li>
          <li>A imigração é no primeiro aeroporto dos EUA, antes do 2º voo.</li>
          <li>Prefira 4 h ou mais de conexão.</li>
        </ul>
      </details>
    );
  }
  return (
    <div className="mt-aviso mt-aviso--alerta" role="note">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-bold">Bilhetes separados: a conexão é por sua conta.</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          <li>Sem proteção se o 1º voo atrasar: perder o 2º é prejuízo seu.</li>
          <li>Bagagem despachada não segue direto: retire no hub e despache de novo.</li>
          <li>A imigração é no primeiro aeroporto dos EUA, antes do 2º voo.</li>
          <li>Prefira 4 h ou mais de conexão.</li>
        </ul>
      </div>
    </div>
  );
}

/** Indicador de passos: o atual tem aria-current="step"; passos ainda sem conteúdo ficam desabilitados. */
function IndicadorPassos({ passo, liberado, irPara }: { passo: Passo; liberado: (n: Passo) => boolean; irPara: (n: Passo) => void }) {
  return (
    <nav aria-label="Etapas" className="superficie mt-rev p-1.5">
      <ol className="grid grid-cols-3 gap-1">
        {PASSOS.map(({ n, rotulo }) => {
          const atual = n === passo;
          const pode = liberado(n);
          const feito = n < passo;
          return (
            <li key={n} className="min-w-0">
              <button
                type="button"
                disabled={!pode}
                aria-current={atual ? "step" : undefined}
                onClick={() => irPara(n)}
                className={cn(
                  "flex w-full min-w-0 flex-col items-center justify-center gap-1 rounded-[14px] px-1.5 py-2 text-[13px] font-bold transition-colors sm:flex-row sm:justify-start sm:gap-2.5 sm:px-3 sm:text-sm",
                  atual ? "bg-grad-marca text-white shadow-relevo-cor"
                    : pode ? "text-marca hover:bg-lavanda"
                    : "cursor-not-allowed text-muted-foreground opacity-60",
                )}
              >
                <span
                  className={cn(
                    "grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-extrabold sm:h-7 sm:w-7",
                    atual ? "bg-white/20" : "bg-lavanda",
                  )}
                  aria-hidden="true"
                >
                  {feito ? <Check className="h-3.5 w-3.5" /> : n}
                </span>
                <span className="truncate">
                  <span className="sr-only">Etapa {n}: </span>{rotulo}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function RodapePassos({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-3">{children}</div>;
}

// ─── Passo 2: comparação ─────────────────────────────────────────────────────

function Destaque({ resultado, onConferir, nomeHub }: {
  resultado: ConexoesResponse; onConferir: (c: Combinacao) => void; nomeHub: (iata: string) => string;
}) {
  const combo = melhorCombinacao(resultado.combinacoes);
  // Comparação justa: direto do MESMO dia de partida da combinação (economia calculada no backend).
  const direto = combo
    ? resultado.direto_por_data.find((d) => d.data_ida === combo.data_ida) ?? null
    : resultado.melhor_direto;
  const melhorJanela = resultado.melhor_direto;
  const variasOrigens = resultado.origens.length > 1;
  const algumaMaisBarata = resultado.combinacoes.some((c) => c.economia_brl != null && c.economia_brl > 0);
  const comboSemTaxa = !!combo && !combo.taxas_informadas;
  const diretoSemTaxa = !!direto && direto.taxas_informadas === false;
  // Sem taxa na combinação, a economia real tende a ser menor; sem taxa no direto, maior.
  const avisoTaxa = comboSemTaxa && diretoSemTaxa
    ? "Nenhum dos lados inclui todas as taxas (o programa não informa): a diferença real pode mudar."
    : comboSemTaxa
      ? "A combinação não inclui a taxa de um trecho (o programa não informa): a economia real pode ser menor."
      : diretoSemTaxa
        ? "O direto não inclui a taxa (o programa não informa): a economia real pode ser maior."
        : null;
  // Direto de outro dia ainda mais barato que a melhor combinação: avisa com as datas.
  const janelaMaisBarata = combo && combo.custo_total_brl != null && melhorJanela?.custo_total_brl != null
    && melhorJanela.data_ida !== combo.data_ida && melhorJanela.custo_total_brl < combo.custo_total_brl
    ? melhorJanela : null;

  let conclusao: ReactNode;
  if (combo && combo.economia_brl != null && combo.economia_brl > 0) {
    conclusao = (
      <p className="text-sm text-noite">
        <strong className="text-lg font-extrabold text-ok">
          Economia de {formatBRL(combo.economia_brl)}
          {combo.economia_percentual != null && ` (${formatPercentual(combo.economia_percentual)})`}
        </strong>{" "}
        com dois bilhetes, em relação ao direto do mesmo dia.
      </p>
    );
  } else if (combo && combo.economia_brl != null) {
    conclusao = (
      <p className="text-sm text-noite">
        <strong className="font-extrabold">Neste dia, o direto sai {combo.economia_brl < 0 ? "mais barato" : "pelo mesmo valor"}.</strong>{" "}
        {combo.economia_brl < 0 && `A combinação custa ${formatBRL(-combo.economia_brl)} a mais.`}
        {algumaMaisBarata && " Há combinação mais barata que o direto em outra data: veja a tabela."}
      </p>
    );
  } else if (combo && !direto) {
    conclusao = (
      <p className="text-sm text-noite">
        Sem voo direto com milhas em {formatDataCurta(combo.data_ida)}: a conexão é a opção encontrada nesse dia.
      </p>
    );
  } else if (!combo) {
    conclusao = <p className="text-sm text-muted-foreground">Nenhuma combinação com valor em R$ para comparar.</p>;
  } else {
    conclusao = <p className="text-sm text-muted-foreground">Sem valores em R$ suficientes para comparar.</p>;
  }

  return (
    <section aria-labelledby="destaque-titulo" className="superficie mt-rev overflow-hidden">
      <h3 id="destaque-titulo" className="sr-only">Melhor combinação e direto do mesmo dia</h3>
      <div className="grid sm:grid-cols-2">
        <div className="min-w-0 border-b border-border p-5 sm:border-b-0 sm:border-r sm:p-6">
          <p className="text-sm font-semibold text-muted-foreground">
            {combo ? `Direto no mesmo dia (${formatDataCurta(combo.data_ida)})` : "Melhor direto"}
          </p>
          {direto ? (
            <>
              <p className="mt-1 font-titulo text-3xl font-extrabold tabular-nums text-noite">
                {direto.custo_total_brl != null ? formatBRL(direto.custo_total_brl) : "sem valor em R$"}
                {direto.taxas_informadas === false && <span className="ml-1 text-sm font-semibold text-muted-foreground">+ taxas</span>}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <AirlineLogo programa={direto.programa} moldura />
                <span className="font-semibold text-noite">{nomePrograma(direto.programa)}</span>
                <BadgePts oferta={direto} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {formatDataCurta(direto.data_ida)}
                {variasOrigens && <> · de <span className="font-mono">{direto.origem}</span></>}
                {" "}· {direto.paradas === 0 ? "voo direto" : `${direto.paradas} parada${direto.paradas > 1 ? "s" : ""}, mesmo bilhete`}
              </p>
            </>
          ) : (
            <p className="mt-1 text-lg font-bold text-noite">
              {combo ? "Sem voo direto com milhas nesse dia" : "Sem voo direto com milhas na janela"}
            </p>
          )}
          {janelaMaisBarata && (
            <p className="mt-3 rounded-xl bg-lavanda/60 px-3 py-2 text-xs text-noite">
              Em outra data o direto sai mais barato: {formatBRL(janelaMaisBarata.custo_total_brl as number)} em{" "}
              {formatDataCurta(janelaMaisBarata.data_ida)} ({nomePrograma(janelaMaisBarata.programa)}).
            </p>
          )}
        </div>
        <div className="min-w-0 p-5 sm:p-6">
          <p className="text-sm font-semibold text-muted-foreground">Melhor em dois bilhetes</p>
          {combo ? (
            <>
              <p className="mt-1 font-titulo text-3xl font-extrabold tabular-nums text-noite">
                {formatBRL(combo.custo_total_brl)}
                {!combo.taxas_informadas && <span className="ml-1 text-sm font-semibold text-muted-foreground">+ taxas</span>}
              </p>
              <p className="mt-3 text-sm">
                via <span className="mt-iata">{combo.hub}</span>
                {nomeHub(combo.hub) && <span className="text-muted-foreground"> {nomeHub(combo.hub)}</span>}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {formatDataCurta(combo.data_ida)}
                {variasOrigens && <> · de <span className="font-mono">{combo.trecho1.origem}</span></>}
                {" "}· {nomePrograma(combo.trecho1.programa)} + {nomePrograma(combo.trecho2.programa)}
              </p>
              <DataTrecho2 c={combo} className="mt-1 block" />
            </>
          ) : (
            <p className="mt-1 text-lg font-bold text-noite">Nenhuma combinação com valor em R$</p>
          )}
        </div>
      </div>
      <div
        className={cn(
          "flex flex-col gap-3 border-t border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6",
          combo?.economia_brl != null && combo.economia_brl > 0 ? "bg-ok-fundo" : "bg-lavanda/60",
        )}
      >
        <div className="min-w-0">
          {conclusao}
          {avisoTaxa && <p className="mt-1 text-xs text-muted-foreground">{avisoTaxa}</p>}
        </div>
        {combo && (
          <button type="button" className="botao botao--p shrink-0 self-start sm:self-auto" onClick={() => onConferir(combo)}>
            <Clock aria-hidden="true" /> Conferir horários
          </button>
        )}
      </div>
    </section>
  );
}

function TrechoCelula({ oferta, rotulo, extra }: { oferta: Oferta; rotulo: string; extra?: ReactNode }) {
  return (
    <span className="flex items-center gap-2.5">
      <AirlineLogo programa={oferta.programa} moldura />
      <span className="min-w-0 leading-tight">
        <span className="block whitespace-nowrap font-semibold text-noite">
          <span className="sr-only">{rotulo}: </span>{nomePrograma(oferta.programa)}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <BadgePts oferta={oferta} />
          <ValorOferta oferta={oferta} />
        </span>
        <span className="mt-1 block whitespace-nowrap font-mono text-xs text-muted-foreground">{oferta.origem} → {oferta.destino}</span>
        {extra}
      </span>
    </span>
  );
}

function TabelaCombinacoes({ combinacoes, nomeHub, onConferir }: {
  combinacoes: Combinacao[]; nomeHub: (iata: string) => string; onConferir: (c: Combinacao) => void;
}) {
  return (
    <div className="mt-tabela-caixa mt-rev hidden lg:block">
      <div className="mt-tabela-rolagem">
        <table className="mt-tabela min-w-[980px]">
          <caption className="sr-only">Combinações de dois bilhetes, da mais barata para a mais cara</caption>
          <thead>
            <tr>
              <th scope="col">Data</th>
              <th scope="col">Via</th>
              <th scope="col">Trecho 1</th>
              <th scope="col">Trecho 2</th>
              <th scope="col">Total</th>
              <th scope="col">Economia vs direto</th>
              <th scope="col"><span className="sr-only">Ação</span></th>
            </tr>
          </thead>
          <tbody>
            {combinacoes.map((c) => (
              <tr key={chaveCombinacao(c)} className="linha">
                <td className="whitespace-nowrap">{formatDataCurta(c.data_ida)}</td>
                <td>
                  <span className="mt-iata">{c.hub}</span>
                  {nomeHub(c.hub) && <span className="block text-xs text-muted-foreground">{nomeHub(c.hub)}</span>}
                </td>
                <td><TrechoCelula oferta={c.trecho1} rotulo="Trecho 1" /></td>
                <td><TrechoCelula oferta={c.trecho2} rotulo="Trecho 2" extra={<DataTrecho2 c={c} className="mt-1 block" />} /></td>
                <td className="whitespace-nowrap"><TotalCombinacao c={c} /></td>
                <td><EconomiaCombinacao c={c} /></td>
                <td className="text-right">
                  <button type="button" className="botao botao--claro botao--p" onClick={() => onConferir(c)}>
                    <Clock aria-hidden="true" /> Conferir horários
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CartoesCombinacoes({ combinacoes, nomeHub, onConferir }: {
  combinacoes: Combinacao[]; nomeHub: (iata: string) => string; onConferir: (c: Combinacao) => void;
}) {
  return (
    <ol className="mt-rev flex flex-col gap-3 lg:hidden" aria-label="Combinações de dois bilhetes">
      {combinacoes.map((c, i) => (
        <li key={chaveCombinacao(c)} className="superficie overflow-hidden">
          {/* cabeçalho: posição, data e hub à esquerda; total grande à direita */}
          <div className="flex items-start justify-between gap-3 p-4 pb-3">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{i + 1}ª opção</p>
              <p className="mt-0.5 font-semibold text-noite">
                {formatDataCurta(c.data_ida)} · via <span className="mt-iata">{c.hub}</span>
              </p>
              {nomeHub(c.hub) && <p className="truncate text-xs text-muted-foreground">{nomeHub(c.hub)}</p>}
            </div>
            <div className="shrink-0 text-right">
              {c.custo_total_brl == null ? (
                <span className="mt-indisp">sem valor em R$</span>
              ) : (
                <>
                  <p className="font-titulo text-2xl font-extrabold leading-none tabular-nums text-noite">{formatBRL(c.custo_total_brl)}</p>
                  {!c.taxas_informadas && <p className="mt-0.5 text-[11px] font-semibold text-muted-foreground">+ taxas</p>}
                </>
              )}
            </div>
          </div>
          {/* economia numa linha própria, sem disputar espaço com o preço */}
          <div className="px-4"><EconomiaLinha c={c} /></div>
          <ul className="mt-3 divide-y divide-border border-t border-border text-sm">
            {([["1", c.trecho1], ["2", c.trecho2]] as const).map(([n, o]) => (
              <li key={n} className="flex items-center gap-3 px-4 py-2.5">
                <span className="mt-rank shrink-0" aria-hidden="true">{n}</span>
                <AirlineLogo programa={o.programa} moldura />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-noite"><span className="sr-only">Trecho {n}: </span>{nomePrograma(o.programa)}</p>
                  <p className="text-xs text-muted-foreground">
                    <span className="font-mono">{o.origem} → {o.destino}</span>
                  </p>
                  {n === "2" && <DataTrecho2 c={c} className="block text-xs" />}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <BadgePts oferta={o} />
                  <ValorOferta oferta={o} />
                </div>
              </li>
            ))}
          </ul>
          <div className="border-t border-border p-3">
            <button type="button" className="botao botao--claro botao--p w-full" onClick={() => onConferir(c)}>
              <Clock aria-hidden="true" /> Conferir horários
            </button>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Economia em uma linha (cartão do celular): faixa verde quando mais barata, texto neutro senão. */
function EconomiaLinha({ c }: { c: Combinacao }) {
  if (c.economia_brl == null) {
    return <p className="text-xs text-muted-foreground">{c.direto_mesmo_dia_brl == null ? "Sem voo direto nesse dia para comparar" : "—"}</p>;
  }
  if (c.economia_brl > 0) {
    return (
      <p className="inline-flex items-center gap-1.5 rounded-[9px] bg-ok-fundo px-2.5 py-1 text-xs font-bold text-ok">
        <span className="text-sm font-extrabold">{formatBRL(c.economia_brl)}</span>
        {c.economia_percentual != null ? `(${formatPercentual(c.economia_percentual)}) mais barata que o direto` : "mais barata que o direto"}
      </p>
    );
  }
  if (c.economia_brl < 0) return <p className="text-xs text-muted-foreground">{formatBRL(-c.economia_brl)} mais cara que o direto do dia</p>;
  return <p className="text-xs text-muted-foreground">Mesmo valor do direto do dia</p>;
}

function DiretosPorData({ diretos, variasOrigens }: { diretos: Oferta[]; variasOrigens: boolean }) {
  return (
    <section aria-labelledby="diretos-titulo" className="flex flex-col gap-3">
      <h3 id="diretos-titulo" className="font-titulo text-lg font-extrabold text-noite">Direto por data (referência)</h3>
      <div className="mt-tabela-caixa mt-tabela-caixa--larga">
        <div className="mt-tabela-rolagem">
          <table className="mt-tabela min-w-[480px]">
            <thead>
              <tr>
                <th scope="col">Data</th>
                <th scope="col">Programa</th>
                <th scope="col">Pontos</th>
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {diretos.map((o) => (
                <tr key={`${o.origem}-${o.data_ida}-${o.programa}`} className="linha">
                  <td className="whitespace-nowrap">
                    {formatDataCurta(o.data_ida)}
                    {variasOrigens && <span className="block text-xs text-muted-foreground">de <span className="font-mono">{o.origem}</span></span>}
                  </td>
                  <td className="whitespace-nowrap font-semibold text-noite">{nomePrograma(o.programa)}</td>
                  <td><BadgePts oferta={o} /></td>
                  <td className="whitespace-nowrap"><ValorOferta oferta={o} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function SkeletonComparacao() {
  return (
    <div className="flex flex-col gap-5" aria-hidden="true">
      <div className="superficie grid gap-6 p-5 sm:grid-cols-2 sm:p-6">
        {[0, 1].map((i) => (
          <div key={i} className="space-y-3">
            <Skeleton className="h-3 w-28 rounded-full" />
            <Skeleton className="h-8 w-40 max-w-full rounded-full" />
            <Skeleton className="h-3 w-48 max-w-full rounded-full" />
          </div>
        ))}
      </div>
      <div className="mt-tabela-caixa">
        <div className={cn(FUNDO_CABECALHO, "px-5 py-4")}>
          <Skeleton className="h-3 w-48 max-w-full rounded-full opacity-40" />
        </div>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-t border-border px-5 py-4">
            <div className="min-w-0 space-y-2">
              <Skeleton className="h-3.5 w-40 max-w-full rounded-full" />
              <Skeleton className="h-2.5 w-24 rounded-full" />
            </div>
            <Skeleton className="h-6 w-24 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Passo 3: horários ───────────────────────────────────────────────────────

type EstadoTrecho =
  | { status: "carregando" }
  | { status: "ok"; trips: Trip[] }
  | { status: "erro"; mensagem: string };

const ESTILO_CLASSE: Record<ClasseConexao, string> = {
  ok: "bg-ok-fundo text-ok",
  apertada: "bg-alerta-fundo text-alerta",
  inviavel: "bg-destructive/10 text-destructive",
  sem_data: "bg-lavanda text-muted-foreground",
};

function SeloClasse({ classe }: { classe: ClasseConexao }) {
  return (
    <span className={cn("inline-flex min-h-6 items-center rounded-lg px-2.5 text-xs font-extrabold", ESTILO_CLASSE[classe])}>
      {ROTULO_CLASSE[classe]}
    </span>
  );
}

function SkeletonVoos() {
  return (
    <div aria-hidden="true" className="divide-y divide-border">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center justify-between gap-4 py-3">
          <div className="min-w-0 space-y-2">
            <Skeleton className="h-4 w-32 max-w-full rounded-full" />
            <Skeleton className="h-2.5 w-44 max-w-full rounded-full" />
          </div>
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>
      ))}
    </div>
  );
}

function ListaVoos({ trips }: { trips: Trip[] }) {
  return (
    <ul className="divide-y divide-border">
      {trips.map((t) => {
        const r = resumoVoo(t);
        return (
          <li key={t.id} className="flex items-start justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-titulo font-extrabold tabular-nums text-noite">
                {r.partida ?? "--:--"} <span className="font-sans font-medium text-muted-foreground">→</span> {r.chegada ?? "--:--"}
                {r.diasDepois != null && r.diasDepois > 0 && (
                  <span className="ml-1.5 text-xs font-bold text-laranja" title={`Chega ${r.diasDepois} dia(s) depois`}>+{r.diasDepois}d</span>
                )}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {r.voos.length
                  ? r.voos.map((v, i) => (
                      <span key={`${v}-${i}`}>
                        {i > 0 && <span aria-hidden="true"> · </span>}
                        <NumeroVoo numero={v} carriers={t.carriers} />
                      </span>
                    ))
                  : <span className="font-mono">voo sem número</span>}
                {" "}· {t.paradas === 0 ? "direto" : `${t.paradas} parada${t.paradas > 1 ? "s" : ""}${r.escalas.length ? ` em ${r.escalas.join(", ")}` : ""}`}
              </p>
            </div>
            <span className="shrink-0 text-sm font-extrabold text-noite">{formatMilhas(t.milhas)}</span>
          </li>
        );
      })}
    </ul>
  );
}

function SecaoTrecho({ numero, oferta, estado, cabine, onTentarNovamente }: {
  numero: 1 | 2; oferta: Oferta; estado: EstadoTrecho; cabine: string; onTentarNovamente: () => void;
}) {
  const nome = nomePrograma(oferta.programa);
  const linkReserva = (estado.status === "ok" ? estado.trips.find((t) => t.link_reserva)?.link_reserva : null) ?? oferta.link_reserva;
  return (
    <section aria-labelledby={`trecho-${numero}-titulo`} className="superficie mt-rev min-w-0 p-5">
      <div className="flex items-start gap-3">
        <AirlineLogo programa={oferta.programa} moldura />
        <div className="min-w-0 flex-1">
          <h3 id={`trecho-${numero}-titulo`} className="font-titulo text-lg font-extrabold text-noite">
            Trecho {numero}: <span className="font-mono">{oferta.origem} → {oferta.destino}</span>
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span>{formatDataCurta(oferta.data_ida)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-noite">{nome}</span>
            <BadgePts oferta={oferta} />
            <ValorOferta oferta={oferta} />
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {linkReserva && (
          <a href={linkReserva} target="_blank" rel="noopener noreferrer" className="botao botao--p max-w-full !whitespace-normal text-left">
            <ExternalLink aria-hidden="true" /> Reservar trecho {numero} via {nome}
            <span className="sr-only"> (abre em nova aba)</span>
          </a>
        )}
        <Link
          to={urlBusca(oferta.origem, oferta.destino, oferta.data_ida, cabine)}
          target="_blank"
          rel="noopener noreferrer"
          className="botao botao--claro botao--p"
        >
          <Search aria-hidden="true" /> Abrir na Busca
          <span className="sr-only"> (abre em nova aba)</span>
        </Link>
      </div>
      <AvisoReserva programa={oferta.programa} link={linkReserva} />
      <div className="mt-3 border-t border-border">
        {estado.status === "carregando" ? (
          <div aria-busy="true">
            <span className="sr-only" role="status">Carregando voos do trecho {numero}…</span>
            <SkeletonVoos />
          </div>
        ) : estado.status === "erro" ? (
          <div role="alert" className="flex flex-col items-start gap-3 py-4 text-sm">
            <p className="text-destructive">{estado.mensagem}</p>
            <button type="button" className="botao botao--claro botao--p" onClick={onTentarNovamente}>
              <RefreshCw aria-hidden="true" /> Tentar novamente
            </button>
          </div>
        ) : estado.trips.length === 0 ? (
          <p className="flex items-start gap-2 py-4 text-sm text-muted-foreground">
            <SearchX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            A fonte não trouxe os voos deste trecho. Confira no site do programa ou na Busca.
          </p>
        ) : (
          <VoosDoTrecho trips={estado.trips} milhas={oferta.milhas} />
        )}
      </div>
    </section>
  );
}

/** Voos pelo preço da combinação primeiro; os mais caros ficam recolhidos. */
function VoosDoTrecho({ trips, milhas }: { trips: Trip[]; milhas: number }) {
  const { noPreco, outros } = separarPorPreco(trips, milhas);
  const [verOutros, setVerOutros] = useState(noPreco.length === 0);
  return (
    <>
      {noPreco.length === 0 ? (
        <p role="note" className="mt-aviso mt-aviso--alerta mt-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Nenhum voo pelo preço da combinação ({formatMilhas(milhas)}): a disponibilidade mudou desde a comparação.
            Os voos abaixo custam mais.
          </span>
        </p>
      ) : (
        <>
          <p className="pt-3 text-xs font-semibold text-muted-foreground">
            {noPreco.length} voo{noPreco.length !== 1 ? "s" : ""} pelo preço da combinação
          </p>
          <ListaVoos trips={noPreco} />
        </>
      )}
      {outros.length > 0 && (
        <div className="border-t border-border pt-3">
          <button type="button" aria-expanded={verOutros} className="botao botao--claro botao--p" onClick={() => setVerOutros((v) => !v)}>
            {verOutros ? "Ocultar voos mais caros" : `Ver ${outros.length} voo${outros.length !== 1 ? "s" : ""} com mais pontos`}
          </button>
          {verOutros && <ListaVoos trips={outros} />}
        </div>
      )}
    </>
  );
}

function horaEData(iso: string | null, horaSemData: string | null): ReactNode {
  if (!iso) return horaSemData ?? "--:--";
  return <>{iso.slice(11, 16)} <span className="text-muted-foreground">({formatDataCurta(iso.slice(0, 10))})</span></>;
}

const LIMITE_PARES = 10;

function ListaPares({ pares }: { pares: ParConexao[] }) {
  const [verInviaveis, setVerInviaveis] = useState(false);
  const [verTodos, setVerTodos] = useState(false);
  const conta = useMemo(() => {
    const c: Record<ClasseConexao, number> = { ok: 0, apertada: 0, inviavel: 0, sem_data: 0 };
    for (const p of pares) c[p.classe]++;
    return c;
  }, [pares]);
  const visiveis = pares.filter((p) => verInviaveis || p.classe !== "inviavel");
  const mostrados = verTodos ? visiveis : visiveis.slice(0, LIMITE_PARES);

  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span><strong className="text-ok">{conta.ok}</strong> boa{conta.ok !== 1 ? "s" : ""} (4 h ou mais)</span>
        <span><strong className="text-alerta">{conta.apertada}</strong> apertada{conta.apertada !== 1 ? "s" : ""} (2 a 4 h)</span>
        <span><strong className="text-destructive">{conta.inviavel}</strong> inviáve{conta.inviavel !== 1 ? "is" : "l"}</span>
        {conta.sem_data > 0 && <span><strong className="text-noite">{conta.sem_data}</strong> sem data</span>}
      </p>
      {conta.ok + conta.apertada === 0 && (
        <p className="mt-aviso mt-aviso--alerta">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {conta.sem_data > 0
              ? "A fonte não informou a data dos horários: confira a conexão no site do programa antes de emitir."
              : "Nenhum par de voos dá 2 h ou mais de conexão. Veja outra combinação ou outra data."}
          </span>
        </p>
      )}
      {mostrados.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl bg-white/70 shadow-afundado">
          {mostrados.map((p) => {
            const r1 = resumoVoo(p.trecho1);
            const r2 = resumoVoo(p.trecho2);
            return (
              <li key={`${p.trecho1.id}-${p.trecho2.id}`} className="grid gap-2 px-4 py-3 sm:grid-cols-[6.5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                <span><SeloClasse classe={p.classe} /></span>
                <p className="min-w-0 text-sm text-noite">
                  {r1.voos.length
                    ? <NumeroVoo numero={r1.voos[r1.voos.length - 1]} carriers={p.trecho1.carriers} className="font-semibold" />
                    : <span className="font-semibold">Trecho 1</span>} chega {horaEData(p.chegada, r1.chegada)}
                  <span className="mx-1.5 text-muted-foreground" aria-hidden="true">→</span>
                  <span className="sr-only">; </span>
                  {r2.voos.length
                    ? <NumeroVoo numero={r2.voos[0]} carriers={p.trecho2.carriers} className="font-semibold" />
                    : <span className="font-semibold">Trecho 2</span>} sai {horaEData(p.partida, r2.partida)}
                </p>
                <span className={cn("text-sm font-semibold sm:text-right", p.classe === "inviavel" ? "text-destructive" : "text-noite")}>
                  {descreverEspera(p.minutos)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {visiveis.length > LIMITE_PARES && (
          <button type="button" className="botao botao--claro botao--p" onClick={() => setVerTodos((v) => !v)}>
            {verTodos ? "Mostrar menos" : `Mostrar todos (${visiveis.length})`}
          </button>
        )}
        {conta.inviavel > 0 && (
          <button type="button" aria-pressed={verInviaveis} className="botao botao--claro botao--p" onClick={() => setVerInviaveis((v) => !v)}>
            {verInviaveis ? "Ocultar inviáveis" : `Mostrar ${conta.inviavel} inviáve${conta.inviavel !== 1 ? "is" : "l"}`}
          </button>
        )}
      </div>
    </div>
  );
}

function PassoHorarios({ combinacao, cabine, destino, nomeHub, alternativa, onAlternativa }: {
  combinacao: Combinacao; cabine: string; destino: string; nomeHub: (iata: string) => string;
  /** Mesma ida com o 2º voo mais dias depois (oferecida quando nenhum par serve). */
  alternativa: Combinacao | null; onAlternativa: (c: Combinacao) => void;
}) {
  const [trecho1, setTrecho1] = useState<EstadoTrecho>({ status: "carregando" });
  const [trecho2, setTrecho2] = useState<EstadoTrecho>({ status: "carregando" });
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    // Sair do passo (ou trocar de combinação) cancela as duas consultas em andamento.
    const controller = new AbortController();
    setTrecho1({ status: "carregando" });
    setTrecho2({ status: "carregando" });
    const carregar = (o: Oferta, definir: (e: EstadoTrecho) => void) =>
      fetchTrips(o.origem, o.destino, o.data_ida, cabine, o.programa, controller.signal)
        .then((trips) => { if (!controller.signal.aborted) definir({ status: "ok", trips }); })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) definir({ status: "erro", mensagem: mensagemErro(err, "Não foi possível carregar os voos.") });
        });
    // Os dois trechos em paralelo.
    void carregar(combinacao.trecho1, setTrecho1);
    void carregar(combinacao.trecho2, setTrecho2);
    return () => controller.abort();
  }, [combinacao, cabine, tentativa]);

  const tentarNovamente = () => setTentativa((n) => n + 1);
  const pares = useMemo(
    () => (trecho1.status === "ok" && trecho2.status === "ok"
      // Só os voos que custam o que a combinação somou; os mais caros não entram nos pares.
      ? paresViaveis(
        separarPorPreco(trecho1.trips, combinacao.trecho1.milhas).noPreco,
        separarPorPreco(trecho2.trips, combinacao.trecho2.milhas).noPreco,
      )
      : []),
    [trecho1, trecho2, combinacao],
  );
  const c = combinacao;
  // Algum trecho sem voo pelo preço somado: não há conexão a conferir por esse preço.
  const semVooNoPreco = trecho1.status === "ok" && trecho2.status === "ok"
    && trecho1.trips.length > 0 && trecho2.trips.length > 0
    && (separarPorPreco(trecho1.trips, c.trecho1.milhas).noPreco.length === 0
      || separarPorPreco(trecho2.trips, c.trecho2.milhas).noPreco.length === 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="superficie mt-rev flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-muted-foreground">Combinação escolhida</p>
          <p className="mt-1 font-titulo text-xl font-extrabold text-noite">
            <span className="font-mono">{c.trecho1.origem} → {c.hub} → {destino}</span>
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {formatDataCurta(c.data_ida)}
            {nomeHub(c.hub) && <> · via {nomeHub(c.hub)}</>}
            <DataTrecho2 c={c} className="ml-2" />
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
          <TotalCombinacao c={c} />
          <EconomiaCombinacao c={c} />
        </div>
      </div>

      <AvisoBilhetesSeparados compacto />

      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <SecaoTrecho numero={1} oferta={c.trecho1} estado={trecho1} cabine={cabine} onTentarNovamente={tentarNovamente} />
        <SecaoTrecho numero={2} oferta={c.trecho2} estado={trecho2} cabine={cabine} onTentarNovamente={tentarNovamente} />
      </div>

      <section aria-labelledby="pares-titulo" className="superficie mt-rev p-5">
        <h3 id="pares-titulo" className="font-titulo text-lg font-extrabold text-noite">Conexão em {c.hub}</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Cada voo do trecho 1 com cada voo do trecho 2, pelo tempo entre a chegada e a partida no hub (horário local).
        </p>
        <div className="mt-4">
          {trecho1.status === "carregando" || trecho2.status === "carregando" ? (
            <div aria-busy="true">
              <span className="sr-only" role="status">Conferindo conexões…</span>
              <div aria-hidden="true" className="space-y-3">
                {[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
              </div>
            </div>
          ) : trecho1.status === "erro" || trecho2.status === "erro" ? (
            <div role="alert" className="flex flex-col items-start gap-3 text-sm">
              <p className="text-muted-foreground">Para conferir a conexão, os voos dos dois trechos precisam carregar.</p>
              <button type="button" className="botao botao--p" onClick={tentarNovamente}>
                <RefreshCw aria-hidden="true" /> Tentar novamente
              </button>
            </div>
          ) : semVooNoPreco ? (
            <p role="alert" className="flex items-start gap-2 text-sm text-noite">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-laranja" aria-hidden="true" />
              Um dos trechos não tem mais voo pelo preço desta combinação: a conexão não pode ser conferida por esse
              valor. Refaça a comparação para ver os preços atuais.
            </p>
          ) : pares.length === 0 ? (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <SearchX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Sem voos detalhados em um dos trechos: confira os horários no site de cada programa.
            </p>
          ) : (
            <>
              <ListaPares pares={pares} />
              {alternativa && !pares.some((p) => p.classe === "ok" || p.classe === "apertada") && (
                <div className="mt-4 flex flex-col items-start gap-2 rounded-2xl bg-lavanda/60 p-4 text-sm text-noite">
                  <p>
                    Nenhum par pôde ser confirmado com pelo menos 2 h de conexão neste dia. A mesma ida com o 2º voo em{" "}
                    <strong>{formatDataCurta(alternativa.trecho2.data_ida)}</strong> sai por{" "}
                    <strong>{formatBRL(alternativa.custo_total_brl)}</strong>
                    {!alternativa.taxas_informadas && " + taxas"}.
                  </p>
                  <button type="button" className="botao botao--p" onClick={() => onAlternativa(alternativa)}>
                    <Clock aria-hidden="true" /> Conferir com o 2º voo em {formatDataCurta(alternativa.trecho2.data_ida)}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}

// ─── Página ──────────────────────────────────────────────────────────────────

type EstadoComparacao = "ocioso" | "carregando" | "resultado" | "erro";

/** Cartão de opção (radio) dos grupos "2º voo" e "Hubs". */
const CARTAO_OPCAO = cn(
  "flex cursor-pointer items-start gap-2.5 rounded-[14px] bg-white/80 p-3 text-sm leading-snug text-noite shadow-afundado transition-colors",
  "hover:bg-lavanda has-[:checked]:bg-lavanda has-[:checked]:font-semibold has-[:checked]:shadow-[inset_0_0_0_2px_hsl(var(--marca-viva-hsl))]",
);

const Conexoes = () => {
  const hoje = hojeISO();
  const [form, setForm] = useState<FormConexoes>(() => lerFormConexoes(armazenamentoLocal(), hojeISO()) ?? FORM_CONEXOES_VAZIO);
  const [passo, setPasso] = useState<Passo>(1);
  const [estado, setEstado] = useState<EstadoComparacao>("ocioso");
  const [resultado, setResultado] = useState<ConexoesResponse | null>(null);
  // Requisição que gerou o resultado na tela (a última tentada pode ter sido cancelada ou falhado).
  const [reqDoResultado, setReqDoResultado] = useState<ConexoesRequest | null>(null);
  const [erro, setErro] = useState<{ mensagem: string; status: number; cota: boolean } | null>(null);
  const [escolhida, setEscolhida] = useState<Combinacao | null>(null);
  // Programas: null = todos; [] = nenhum marcado (pede ao menos um); lista = só esses.
  const [selecaoProgramas, setSelecaoProgramas] = useState<string[] | null>(() => (form.programas.length ? form.programas : null));
  const [listaProgramas, setListaProgramas] = useState<OpcaoPrograma[]>([]);
  const [carregandoProgramas, setCarregandoProgramas] = useState(true);
  const [erroProgramas, setErroProgramas] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const ultimoReqRef = useRef<ConexoesRequest | null>(null);
  const tituloPassoRef = useRef<HTMLHeadingElement>(null);
  const montadoRef = useRef(false);

  // Guarda o último formulário para não redigitar (try/catch dentro do helper).
  useEffect(() => { gravarFormConexoes(armazenamentoLocal(), form); }, [form]);

  // Ao trocar de passo, o foco vai para o título do passo (leitor de tela e teclado acompanham).
  useEffect(() => {
    if (!montadoRef.current) { montadoRef.current = true; return; }
    tituloPassoRef.current?.focus();
  }, [passo]);

  const carregarListaProgramas = useCallback(() => {
    setErroProgramas(null);
    setCarregandoProgramas(true);
    programasAtivos()
      .then((lista) => setListaProgramas(
        lista
          .filter((p) => SLUG_PROGRAMA.test(p.slug))
          .map((p) => ({ slug: p.slug, nome: PROGRAM_NAMES[p.slug] || p.nome || p.slug }))
          .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
      ))
      .catch((err: unknown) => setErroProgramas(mensagemErro(err, "Não foi possível carregar os programas.")))
      .finally(() => setCarregandoProgramas(false));
  }, []);
  useEffect(() => { carregarListaProgramas(); }, [carregarListaProgramas]);

  // Cancela a consulta em andamento ao sair da tela.
  useEffect(() => () => abortRef.current?.abort(), []);

  const atualizar = (parcial: Partial<FormConexoes>) => setForm((f) => ({ ...f, ...parcial }));

  const problema = validarConexoes(form, hoje)
    ?? (selecaoProgramas !== null && selecaoProgramas.length === 0
      ? { mensagem: "Escolha ao menos um programa ou marque “Todos”.", tipo: "invalido" as const }
      : null);
  const reqAtual = problema ? null : montarRequestConexoes(form);
  const formMudou = !!resultado && !!reqDoResultado && JSON.stringify(reqAtual) !== JSON.stringify(reqDoResultado);

  const executar = async (req: ConexoesRequest) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    ultimoReqRef.current = req;
    setErro(null);
    setEscolhida(null);
    setEstado("carregando");
    setPasso(2);
    try {
      const resp = await buscarConexoes(req, controller.signal);
      if (controller.signal.aborted) return;
      setResultado(resp);
      setReqDoResultado(req);
      setEstado("resultado");
    } catch (err: unknown) {
      if (controller.signal.aborted) return; // cancelado pelo usuário ou saída da tela
      setErro({
        mensagem: mensagemErro(err, "Erro ao comparar. Tente novamente."),
        status: err instanceof ErroApi ? err.status : 0,
        cota: ehCotaEsgotada(err),
      });
      setEstado("erro");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!reqAtual || estado === "carregando") return;
    void executar(reqAtual);
  };

  const tentarNovamente = () => {
    if (ultimoReqRef.current) void executar(ultimoReqRef.current);
  };

  const cancelar = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (resultado) {
      setEstado("resultado");
    } else {
      setEstado("ocioso");
      setPasso(1);
    }
  };

  const conferir = (c: Combinacao) => {
    setEscolhida(c);
    // Já no passo 3 (alternativa do dia seguinte): leva o foco de volta ao título do passo.
    if (passo === 3) tituloPassoRef.current?.focus();
    else setPasso(3);
  };

  const liberado = (n: Passo) => n === 1 || (n === 2 && estado !== "ocioso") || (n === 3 && !!escolhida && estado === "resultado");
  const irPara = (n: Passo) => { if (liberado(n)) setPasso(n); };

  const nomeHub = useCallback(
    (iata: string) => resultado?.hubs.find((h) => h.iata === iata)?.cidade ?? "",
    [resultado],
  );

  const periodo = resultado
    ? (resultado.data_fim && resultado.data_fim !== resultado.data_ida
      ? `${formatDataBR(resultado.data_ida)} a ${formatDataBR(resultado.data_fim)}`
      : formatDataBR(resultado.data_ida))
    : "";

  return (
    <>
      <PageHeading
        eyebrow="Conexões"
        titulo="Direto ou em dois bilhetes"
        descricao="Compare o voo direto com duas passagens separadas, trocando de avião num hub. Só disponibilidade com milhas."
      />

      <IndicadorPassos passo={passo} liberado={liberado} irPara={irPara} />

      {/* ── Passo 1: rota ── */}
      {passo === 1 && (
        <section aria-labelledby="passo-titulo" className="superficie mt-rev relative z-10 p-5">
          <h2 id="passo-titulo" ref={tituloPassoRef} tabIndex={-1} className="font-titulo text-lg font-extrabold text-noite outline-none">
            Rota
          </h2>
          <form onSubmit={onSubmit} aria-label="Rota para comparar" className="mt-4 flex flex-col gap-5">
            <div className="grid grid-cols-[minmax(0,1fr)] items-end gap-4 md:grid-cols-2 xl:grid-cols-3">
              <AeroportosInput
                label={`Origens (até ${MAX_ORIGENS_CONEXAO})`}
                values={form.origens}
                onChange={(v) => atualizar({ origens: v })}
                placeholder="GRU"
                max={MAX_ORIGENS_CONEXAO}
                className="min-w-0"
              />
              <AeroportosInput
                label="Destino final"
                values={form.destino ? [form.destino] : []}
                onChange={(v) => atualizar({ destino: v[0] ?? "" })}
                placeholder="LAX"
                max={1}
                className="min-w-0"
              />
              <div className="min-w-0">
                <label htmlFor="conexoes-cabine" className="rotulo">Cabine</label>
                <select id="conexoes-cabine" value={form.cabine} onChange={(e) => atualizar({ cabine: e.target.value })} className="campo">
                  {CABINES_ORDER.map((c) => <option key={c} value={c}>{rotuloCabine(c)}</option>)}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="conexoes-ida" className="rotulo">Data de ida</label>
                <input
                  id="conexoes-ida"
                  type="date"
                  value={form.dataIda}
                  min={hoje}
                  onChange={(e) => {
                    const ida = e.target.value;
                    // Fim fora da nova janela: limpa em vez de deixar o formulário inválido.
                    const fim = form.dataFim && ida && (form.dataFim < ida || form.dataFim > fimMaximoJanela(ida)) ? "" : form.dataFim;
                    atualizar({ dataIda: ida, dataFim: fim });
                  }}
                  className="campo"
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="conexoes-fim" className="rotulo">
                  Até <span className="font-medium opacity-70">(opcional, janela de até {MAX_DIAS_JANELA} dias)</span>
                </label>
                <input
                  id="conexoes-fim"
                  type="date"
                  value={form.dataFim}
                  min={form.dataIda || hoje}
                  max={form.dataIda ? fimMaximoJanela(form.dataIda) : undefined}
                  disabled={!form.dataIda}
                  onChange={(e) => atualizar({ dataFim: e.target.value })}
                  className="campo"
                />
              </div>
              <ProgramasSelect
                id="conexoes-programas"
                label="Programas"
                opcoes={listaProgramas}
                carregando={carregandoProgramas}
                erro={erroProgramas}
                onTentarNovamente={carregarListaProgramas}
                selecao={selecaoProgramas}
                onChange={(sel) => { setSelecaoProgramas(sel); atualizar({ programas: sel ?? [] }); }}
                acao="Comparar"
                className="min-w-0"
              />
            </div>

            <fieldset className="min-w-0">
              <legend className="rotulo">2º voo</legend>
              <div className="grid gap-2 md:grid-cols-3">
                {OPCOES_DIAS_CONEXAO.map((o) => (
                  <label key={o.valor} className={CARTAO_OPCAO}>
                    <input
                      type="radio"
                      name="conexoes-dias"
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[hsl(var(--marca-viva-hsl))]"
                      checked={form.diasConexao === o.valor}
                      onChange={() => atualizar({ diasConexao: o.valor as DiasConexao })}
                    />
                    <span>{o.rotulo}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="min-w-0">
              <legend className="rotulo">Hubs (onde trocar de avião)</legend>
              <div className="grid gap-2 md:grid-cols-2">
                {([["auto", "Automático (região do destino)"], ["manual", "Escolher os hubs"]] as [ModoHubs, string][]).map(([modo, rotulo]) => (
                  <label key={modo} className={CARTAO_OPCAO}>
                    <input
                      type="radio"
                      name="conexoes-hubs"
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[hsl(var(--marca-viva-hsl))]"
                      checked={form.modoHubs === modo}
                      onChange={() => atualizar({ modoHubs: modo })}
                    />
                    <span>{rotulo}</span>
                  </label>
                ))}
              </div>
              {form.modoHubs === "manual" && (
                <AeroportosInput
                  ariaLabel={`Hubs (até ${MAX_HUBS})`}
                  values={form.hubs}
                  onChange={(v) => atualizar({ hubs: v })}
                  placeholder="DFW, MIA, IAH..."
                  max={MAX_HUBS}
                  className="mt-3 min-w-0"
                />
              )}
            </fieldset>

            <RodapePassos>
              <p className="min-w-0 flex-[1_1_16rem] text-xs text-muted-foreground">
                {problema?.tipo === "invalido"
                  ? <span role="alert" className="font-semibold text-destructive">{problema.mensagem}</span>
                  : problema
                    ? problema.mensagem
                    : "Consulta a disponibilidade em milhas do direto e de cada hub. Pode levar até 45 s."}
              </p>
              <div className="flex flex-wrap gap-2">
                {resultado && estado !== "carregando" && (
                  <button type="button" className="botao botao--claro" onClick={() => setPasso(2)}>
                    Avançar <ArrowRight aria-hidden="true" />
                  </button>
                )}
                <button type="submit" disabled={!!problema || estado === "carregando"} title={problema?.mensagem} className="botao">
                  <Route aria-hidden="true" /> Comparar
                </button>
              </div>
            </RodapePassos>
          </form>
        </section>
      )}

      {/* ── Passo 2: comparação ── */}
      {passo === 2 && (
        <section aria-labelledby="passo-titulo" className="flex min-w-0 flex-col gap-5">
          <h2 id="passo-titulo" ref={tituloPassoRef} tabIndex={-1} className="mt-titulo-secao outline-none">Comparação</h2>

          {estado === "carregando" && (
            <div aria-busy="true" className="flex flex-col gap-5">
              <div className="superficie mt-rev flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0" role="status">
                  <p className="font-titulo font-extrabold text-noite">
                    Comparando o direto com conexões{ultimoReqRef.current?.hubs?.length ? ` em ${ultimoReqRef.current.hubs.length} hubs` : " pelos hubs da região"}…
                  </p>
                  <p className="mt-0.5 text-sm text-muted-foreground">Pode levar até 45 s. Se passar de 60 s, a consulta é encerrada.</p>
                </div>
                <button type="button" className="botao botao--claro botao--p shrink-0 self-start sm:self-auto" onClick={cancelar}>
                  <X aria-hidden="true" /> Cancelar
                </button>
              </div>
              <SkeletonComparacao />
            </div>
          )}

          {estado === "erro" && erro && (
            <EstadoVazio
              role="alert"
              tom="alerta"
              icone={erro.status === 429 ? <Clock /> : <AlertTriangle />}
              titulo={erro.cota ? "Cota de consultas esgotada" : erro.status === 429 ? "Muitas comparações seguidas" : "Não foi possível comparar"}
              acoes={(
                <>
                  <button type="button" onClick={tentarNovamente} className="botao">
                    <RefreshCw aria-hidden="true" /> Tentar novamente
                  </button>
                  <button type="button" onClick={() => setPasso(1)} className="botao botao--claro">Ajustar a rota</button>
                  {erro.cota && (
                    <Link to="/busca" className="botao botao--claro"><Search aria-hidden="true" /> Ir para a Busca</Link>
                  )}
                </>
              )}
            >
              <p>{erro.mensagem}</p>
              {erro.cota && <p className="text-xs">A Busca de uma rota específica continua liberada.</p>}
            </EstadoVazio>
          )}

          {estado === "resultado" && resultado && (
            <>
              {formMudou && (
                <div role="status" className="mt-aviso mt-rev flex-wrap items-center gap-x-3 gap-y-2.5">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 self-start text-marca-viva" aria-hidden="true" />
                  <span className="min-w-0 flex-[1_1_15rem]">Você mudou a rota. A comparação abaixo ainda é da consulta anterior.</span>
                  <button type="button" className="botao botao--p" disabled={!reqAtual} onClick={() => reqAtual && void executar(reqAtual)}>
                    <Route aria-hidden="true" /> Comparar de novo
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="min-w-0 text-sm text-muted-foreground">
                  <span className="font-semibold text-noite">
                    <span className="font-mono">{resultado.origens.join(", ")}</span> → <span className="font-mono">{resultado.destino}</span>
                  </span>
                  {" "}· {periodo} · {rotuloCabine(resultado.cabine)} · {RESUMO_DIAS[resultado.dias_conexao] ?? ""}
                  {resultado.hubs.length > 0 && (
                    <span title={resultado.hubs.map((h) => `${h.iata}${h.cidade ? ` – ${h.cidade}` : ""}`).join("\n")}>
                      {" "}· {resultado.hubs.length} hub{resultado.hubs.length !== 1 ? "s" : ""}
                    </span>
                  )}
                  {resultado.cache_hit && <span className="mt-indisp ml-1.5 !min-h-5 !px-2 align-middle !text-[11px]">cache</span>}
                </p>
                {resultado.cota_restante != null && (
                  <span className="text-xs tabular-nums text-muted-foreground" title="Consultas restantes hoje na cota diária da fonte">
                    Cota da fonte: {resultado.cota_restante.toLocaleString("pt-BR")}
                  </span>
                )}
              </div>

              <AvisoBilhetesSeparados />

              {resultado.truncado && (
                <div className="mt-aviso">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-marca-viva" aria-hidden="true" />
                  <p>A fonte trouxe mais resultados do que conseguimos ler: algumas combinações podem faltar. Reduza a janela de datas ou a lista de hubs.</p>
                </div>
              )}
              {resultado.antigas_descartadas > 0 && (
                <div className="mt-aviso">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-marca-viva" aria-hidden="true" />
                  <p>
                    {resultado.antigas_descartadas} oferta{resultado.antigas_descartadas !== 1 ? "s" : ""} sem confirmação
                    recente da fonte (não vista{resultado.antigas_descartadas !== 1 ? "s" : ""} nos últimos 14 dias ou sem data)
                    ficar{resultado.antigas_descartadas !== 1 ? "am" : "ou"} fora da comparação: com bilhetes separados, dado
                    antigo vira prejuízo. Confira essas rotas direto no site do programa.
                  </p>
                </div>
              )}
              {resultado.fontes_com_falha.length > 0 && (
                <div className="mt-aviso mt-aviso--alerta">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p>Resultado parcial: parte das consultas à fonte falhou. Combinações podem estar faltando.</p>
                </div>
              )}

              {resultado.combinacoes.length === 0 ? (
                <EstadoVazio
                  icone={<SearchX />}
                  titulo="Nenhuma combinação encontrada"
                  acoes={(
                    <button type="button" onClick={() => setPasso(1)} className="botao">
                      <ArrowLeft aria-hidden="true" /> Ajustar datas e hubs
                    </button>
                  )}
                >
                  <p>
                    Nenhum hub teve assento em milhas nos dois trechos
                    {resultado.dias_conexao < 2 ? " dentro do prazo de conexão escolhido" : ""}.
                  </p>
                  <p>Tente ampliar a janela de datas, deixar o 2º voo sair até 2 dias depois ou escolher outros hubs.</p>
                </EstadoVazio>
              ) : (
                <>
                  <Destaque resultado={resultado} onConferir={conferir} nomeHub={nomeHub} />
                  <div className="flex flex-col gap-3">
                    <h3 className="font-titulo text-lg font-extrabold text-noite">
                      {resultado.combinacoes.length} combinaç{resultado.combinacoes.length !== 1 ? "ões" : "ão"}
                      <span className="ml-2 text-sm font-medium text-muted-foreground">da mais barata para a mais cara</span>
                    </h3>
                    <TabelaCombinacoes combinacoes={resultado.combinacoes} nomeHub={nomeHub} onConferir={conferir} />
                    <CartoesCombinacoes combinacoes={resultado.combinacoes} nomeHub={nomeHub} onConferir={conferir} />
                  </div>
                </>
              )}

              {resultado.direto_por_data.length > 0 && (
                <DiretosPorData diretos={resultado.direto_por_data} variasOrigens={resultado.origens.length > 1} />
              )}
              <AvisoEstimativa />
            </>
          )}

          <RodapePassos>
            <button type="button" className="botao botao--claro" onClick={() => setPasso(1)}>
              <ArrowLeft aria-hidden="true" /> Voltar
            </button>
            <button
              type="button"
              className="botao"
              disabled={!liberado(3)}
              title={liberado(3) ? undefined : "Escolha uma combinação em “Conferir horários”."}
              onClick={() => irPara(3)}
            >
              Avançar <ArrowRight aria-hidden="true" />
            </button>
          </RodapePassos>
        </section>
      )}

      {/* ── Passo 3: horários ── */}
      {passo === 3 && escolhida && resultado && (
        <section aria-labelledby="passo-titulo" className="flex min-w-0 flex-col gap-5">
          <h2 id="passo-titulo" ref={tituloPassoRef} tabIndex={-1} className="mt-titulo-secao outline-none">
            Horários <Plane className="ml-1 inline h-5 w-5 text-marca-viva" aria-hidden="true" />
          </h2>
          <PassoHorarios
            key={chaveCombinacao(escolhida)}
            combinacao={escolhida}
            cabine={resultado.cabine}
            destino={resultado.destino}
            nomeHub={nomeHub}
            alternativa={alternativaDiaSeguinte(escolhida, resultado.combinacoes)}
            onAlternativa={conferir}
          />
          <RodapePassos>
            <button type="button" className="botao botao--claro" onClick={() => setPasso(2)}>
              <ArrowLeft aria-hidden="true" /> Voltar
            </button>
          </RodapePassos>
        </section>
      )}
    </>
  );
};

export default Conexoes;
