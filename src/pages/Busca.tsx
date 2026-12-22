import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowLeftRight, ArrowRight, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
  ChevronUp, Clock, Earth, ExternalLink, FileClock, Info, Plane, RotateCw, Search, SearchX, SlidersHorizontal, Table2, TriangleAlert, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import Modal from "@/components/Modal";
import AvisoReserva, { AvisoLoginProgramas } from "@/components/AvisoReserva";
import NumeroVoo from "@/components/NumeroVoo";
import { iataDoVoo } from "@/lib/cias";
import AvisoEstimativa from "@/components/AvisoEstimativa";
import AeroportosInput from "@/components/AeroportosInput";
import AirlineLogo from "@/components/AirlineLogo";
import MelhorPreco, { LegendaParadas } from "@/components/MelhorPreco";
import TotalBrl from "@/components/TotalBrl";
import { Estado, PageHeading } from "@/components/mt/pecas";
import type { BuscaResponse, Trip } from "@/lib/api";
import { buscarPassagens, emFila, fetchTrips, mensagemErro, resultadoSalvo } from "@/lib/api";
import { camposDoSalvo, quandoFoiSalvo } from "@/lib/resultadoSalvo";
import { toast } from "sonner";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { veioDoExplorar } from "@/lib/explorar";
import { useCotacoes } from "@/lib/cotacoes";
import type { Cotacoes } from "@/lib/cotacoes";
import { dataISOValida, dataLocalISO } from "@/lib/datas";
import { formatMilhas, formatRelativeTime } from "@/lib/formato";
import { urlLogoIata } from "@/lib/logos";
import { CIA_PARCEIRA, urlAzulPeloMundo } from "@/lib/azulPeloMundo";
import { groupOfertas, type ResultRow } from "@/lib/ofertas";
import { CABINE_LABELS, CABINES_ORDER, PROGRAM_IATA, PROGRAM_NAMES, nomePrograma, type Cabine } from "@/lib/programas";
import { cn } from "@/lib/utils";
import { computeTotalBrl, ehParcial, faixaValor, formatBRL, valorDoVoo } from "@/lib/valor";

// ─── Constants ───────────────────────────────────────────────────────────────

const LABEL_TO_SLUG: Record<string, string> = {
  "aeroplan": "aeroplan", "air canada aeroplan": "aeroplan",
  "american": "aadvantage", "american airlines aadvantage": "aadvantage",
  "alaska": "alaska", "alaska mileage plan": "alaska", "alaska atmos rewards": "alaska",
  "smiles": "smiles", "azul": "azul", "latam pass": "latam_pass", "latam": "latam_pass",
  "united": "united", "united mileageplus": "united",
  "delta": "delta", "delta skymiles": "delta",
  "emirates": "emirates", "emirates skywards": "emirates",
  "british airways": "avios_british", "british airways avios": "avios_british", "british airways club": "avios_british",
  "qatar airways": "avios_qatar", "qatar airways privilege club": "avios_qatar",
  "iberia": "avios_iberia",
  "air france-klm flying blue": "flying_blue", "flying blue": "flying_blue", "air france": "flying_blue",
  "singapore airlines krisflyer": "singapore", "singapore": "singapore",
  "turkish airlines miles&smiles": "turkish", "turkish": "turkish",
  "lufthansa miles & more": "lufthansa", "lufthansa": "lufthansa",
  "tap miles&go": "tap", "tap": "tap",
  "finnair plus": "finnair_plus", "finnair": "finnair_plus", "finnair plus (must login)": "finnair_plus",
  "virgin atlantic flying club": "virgin_atlantic", "virgin atlantic": "virgin_atlantic",
  "etihad guest": "etihad", "etihad": "etihad",
  "qantas frequent flyer": "qantas", "qantas": "qantas",
  "aeromexico rewards": "aeromexico", "aeromexico": "aeromexico",
  "ethiopian airlines shebamiles": "ethiopian", "ethiopian": "ethiopian",
  "jetblue trueblue": "jetblue", "jetblue": "jetblue",
  "avianca lifemiles": "lifemiles", "lifemiles": "lifemiles",
  "porter viporter": "porter", "porter": "porter",
  "virgin australia velocity": "velocity", "velocity": "velocity",
  "copa connectmiles": "copa", "copa": "copa",
  "miles & more": "lufthansa", "iberia club": "avios_iberia", "gol smiles": "smiles",
  "air france/klm flying blue": "flying_blue",
};

function labelToProgSlug(label: string): string | null {
  const cleaned = label.replace(/^Book via /i, "").toLowerCase().trim();
  if (LABEL_TO_SLUG[cleaned]) return LABEL_TO_SLUG[cleaned];
  for (const [key, slug] of Object.entries(LABEL_TO_SLUG)) {
    if (cleaned.includes(key) || key.includes(cleaned)) return slug;
  }
  return null;
}

const DIAS_PT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const PAGE_SIZE = 25;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatDuration(mins: number | null): string {
  if (!mins) return "";
  const h = Math.floor(mins / 60), m = mins % 60;
  return h > 0 ? `${h}h${m > 0 ? ` ${m}min` : ""}` : `${m}min`;
}


function layoverMinutes(arr: string, dep: string): number {
  const [ah, am] = arr.split(":").map(Number);
  const [dh, dm] = dep.split(":").map(Number);
  let diff = dh * 60 + dm - (ah * 60 + am);
  if (diff <= 0) diff += 1440;
  return diff;
}

// ─── Visual (classes repetidas do padrão vidro) ──────────────────────────────

/** Divide a mensagem de erro para exibição: a 1ª frase vira o título do estado, o resto o texto de apoio. */
function dividirMensagem(msg: string): { titulo: string; resto: string | null } {
  const m = msg.match(/^([\s\S]+?[.!?])\s+(\S[\s\S]*)$/);
  return m ? { titulo: m[1], resto: m[2] } : { titulo: msg, resto: null };
}

/** Selo de logo menor (lista de opções de reserva, trechos). */
const LOGO_MENOR = "!h-8 !w-8 !rounded-lg [&_img]:!h-5 [&_img]:!w-5";
const LOGO_MINI = "!h-6 !w-6 !rounded-md [&_img]:!h-4 [&_img]:!w-4 [&_b]:!text-[8px]";
/** Popover das listas suspensas (cabine, recentes, filtros). */
const POPOVER = "rounded-2xl bg-card shadow-relevo-alto";
/** Título pequeno em caixa alta dentro dos popovers. */
const ROTULO_POPOVER = "mb-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground";
/** Botão de opção (intervalo, dias da semana) com estado ativo em roxo. */
function classeOpcao(ativo: boolean) {
  return cn(
    "rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors",
    ativo ? "bg-grad-marca text-white shadow-relevo-cor" : "bg-lavanda text-muted-foreground hover:text-marca",
  );
}

// ─── Logos ────────────────────────────────────────────────────────────────────

/** Logo da companhia operadora no selo branco (.mt-logo); sem logo, mostra o código IATA. */
function SegmentLogo({ iata, className }: { iata: string | null; className?: string }) {
  const [falhou, setFalhou] = useState(false);
  return (
    <span className={cn("mt-logo", className)} title={iata ?? undefined} aria-hidden="true">
      {!iata ? (
        <Plane className="h-4 w-4 text-marca-viva" />
      ) : falhou ? (
        <b>{iata}</b>
      ) : (
        <img src={urlLogoIata(iata)} alt="" loading="lazy" onError={() => setFalhou(true)} />
      )}
    </span>
  );
}

// ─── TripCard ─────────────────────────────────────────────────────────────────

function TripCard({
  trip, nome, programa, row, allRows, activeCabine, cotacoes,
}: {
  trip: Trip; nome: string; programa: string; row: ResultRow;
  allRows: ResultRow[]; activeCabine: string; cotacoes: Cotacoes | null;
}) {
  // Linha correspondente ao voo: mesma rota, mesma data e mesmo sentido da linha aberta.
  // Sem a data, uma rota pesquisada em vários dias puxaria preço de outro dia.
  const findRow = (slug: string) =>
    allRows.find((r) =>
      r.programa === slug && r.origem === trip.origem && r.destino === trip.destino &&
      r.data_ida === row.data_ida && r.sentido === row.sentido
    );
  const [expanded, setExpanded] = useState(false);
  const [showBooking, setShowBooking] = useState(false);
  const [extraInfo, setExtraInfo] = useState<Record<string, { milhas: number; taxas_valor: number; taxas_moeda: string } | null>>({});
  const [loadingExtra, setLoadingExtra] = useState(false);

  useEffect(() => {
    if (!showBooking || !trip.booking_links?.length) return;
    const missing = trip.booking_links
      .map((bl) => labelToProgSlug(bl.label))
      .filter((slug): slug is string =>
        !!slug && !findRow(slug)?.cabines[activeCabine] && !(slug in extraInfo)
      );
    if (!missing.length) return;
    setLoadingExtra(true);
    Promise.all(
      missing.map((slug) =>
        fetchTrips(trip.origem, trip.destino, trip.data, activeCabine, slug)
          .then((trips) => trips.length > 0
            ? [slug, { milhas: trips[0].milhas, taxas_valor: trips[0].taxas_valor, taxas_moeda: trips[0].taxas_moeda }] as const
            : [slug, null] as const)
          .catch(() => [slug, null] as const)
      )
    ).then((results) => {
      setExtraInfo((prev) => { const next = { ...prev }; for (const [s, d] of results) next[s] = d; return next; });
      setLoadingExtra(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBooking]);

  const firstSeg = trip.segmentos[0];
  const lastSeg = trip.segmentos[trip.segmentos.length - 1];
  const depTime = firstSeg?.partida || null;
  const arrTime = lastSeg?.chegada || null;
  const nextDay = !!(depTime && arrTime && arrTime < depTime);
  const firstFlightNum = firstSeg?.numero_voo || null;
  const hasSegDetails = trip.segmentos.length > 0 && !!(depTime || firstFlightNum);
  const isDireto = trip.direto || trip.paradas === 0;

  const operatingIatas: string[] = trip.airlines?.length
    ? trip.airlines
    : [...new Set(trip.segmentos.map((s) => iataDoVoo(s.numero_voo)).filter(Boolean) as string[])];

  const taxasStr = Number(trip.taxas_valor) > 0
    ? (trip.taxas_moeda === "BRL"
        ? `R$ ${Number(trip.taxas_valor).toFixed(2).replace(".", ",")}`
        : `${trip.taxas_moeda} ${Number(trip.taxas_valor).toFixed(2)}`)
    : null;

  const currentRowInfo = findRow(programa)?.cabines[activeCabine] ?? null;
  // Total em R$ DESTE voo (milhas e taxa do voo × milheiro do programa), não o mínimo do dia da linha.
  const valorVoo = currentRowInfo ? valorDoVoo(trip, currentRowInfo, cotacoes) : null;

  return (
    <li className="py-5">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        {/* Logos */}
        <div className="flex flex-col items-center gap-1.5 pt-0.5">
          {operatingIatas.length > 0
            ? operatingIatas.slice(0, 2).map((iata) => <SegmentLogo key={iata} iata={iata} />)
            : <AirlineLogo programa={programa} moldura />}
        </div>

        {/* Flight info */}
        <div className="min-w-0">
          <p className="flex flex-wrap items-baseline gap-x-1.5 font-titulo text-base font-extrabold text-noite">
            <span>
              {depTime && <span>{depTime} </span>}
              {trip.origem} → {trip.destino}
              {arrTime && <span> {arrTime}</span>}
            </span>
            {nextDay && <span className="text-xs font-bold text-laranja">+1d</span>}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {firstFlightNum && <NumeroVoo numero={firstFlightNum} carriers={trip.carriers} />}
            {trip.duracao_minutos && (
              <>{firstFlightNum && <span className="opacity-40">|</span>}
                <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden="true" />{formatDuration(trip.duracao_minutos)}</span>
              </>
            )}
            {!hasSegDetails && trip.distancia_milhas && (
              <><span className="opacity-40">|</span><span>{trip.distancia_milhas.toLocaleString("en-US")} mi</span></>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
              className="botao botao--claro botao--p">
              <Info aria-hidden="true" /> Detalhes {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
            </button>
            {trip.link_reserva && (
              <a href={trip.link_reserva} target="_blank" rel="noopener noreferrer" className="botao botao--p">
                <ExternalLink aria-hidden="true" /> Reservar via {nome}
              </a>
            )}
            {trip.booking_links && trip.booking_links.length > 1 && (
              <button type="button" onClick={() => setShowBooking(!showBooking)} aria-expanded={showBooking}
                className="botao botao--claro botao--p">
                Opções de reserva {showBooking ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
              </button>
            )}
          </div>
        </div>

        {/* Cost */}
        <div className="col-span-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:col-span-1 sm:min-w-[110px] sm:flex-col sm:items-end sm:gap-0.5 sm:text-right">
          <b className="font-extrabold text-noite">{formatMilhas(trip.milhas)}</b>
          {taxasStr && <span className="text-xs text-muted-foreground">+ {taxasStr}</span>}
          {valorVoo?.custo_total_brl != null && (
            <span><TotalBrl info={valorVoo} cotacoes={cotacoes} /></span>
          )}
          {trip.assentos != null && trip.assentos > 0 && (
            <span className="text-xs text-muted-foreground">{trip.assentos} assento{trip.assentos !== 1 ? "s" : ""}</span>
          )}
          <span className={cn("mt-pts !min-h-[22px] !px-2.5 !text-xs", isDireto ? "mt-pts--direto" : "mt-pts--conexao")}>
            {isDireto ? "Direto" : "Conexão"}
          </span>
        </div>
      </div>

      {/* Detalhes expandidos */}
      {expanded && (
        <div className="mt-3 overflow-hidden rounded-2xl bg-white/70 text-xs shadow-afundado sm:ml-[50px]">
          {trip.segmentos.length > 0 ? (
            trip.segmentos.map((seg, i) => {
              const segIata = iataDoVoo(seg.numero_voo);
              const nextSeg = trip.segmentos[i + 1];
              const isLast = i === trip.segmentos.length - 1;
              const layoverMins = seg.layover_minutos ??
                (seg.chegada && nextSeg?.partida ? layoverMinutes(seg.chegada, nextSeg.partida) : null);
              return (
                <div key={i}>
                  <div className="px-4 py-3">
                    {(seg.partida || seg.chegada) && (
                      <div className="mb-1.5 flex flex-wrap items-baseline gap-x-1.5 font-titulo text-sm font-extrabold text-noite">
                        {seg.partida && <span>{seg.partida}</span>}
                        <span className="font-sans font-medium text-muted-foreground">{seg.origem} → {seg.destino}</span>
                        {seg.chegada && <span>{seg.chegada}</span>}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                      <SegmentLogo iata={segIata} className={LOGO_MINI} />
                      {seg.numero_voo && <NumeroVoo numero={seg.numero_voo} carriers={trip.carriers} className="font-semibold text-foreground" />}
                      {seg.duracao_minutos && (
                        <><span className="opacity-40">|</span>
                          <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" />{formatDuration(seg.duracao_minutos)}</span>
                        </>
                      )}
                      {i === 0 && trip.distancia_milhas && (
                        <><span className="opacity-40">|</span><span>{trip.distancia_milhas.toLocaleString("en-US")} mi</span></>
                      )}
                      {seg.aeronave && (
                        <><span className="opacity-40">|</span>
                          <span className="inline-flex items-center gap-1"><Plane className="h-3 w-3" aria-hidden="true" />{seg.aeronave}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {!isLast && (
                    <div className="flex items-center gap-2 border-y border-border/60 bg-alerta-fundo/70 px-4 py-2 font-semibold text-alerta">
                      <Clock className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                      <span className="text-[11px]">
                        {layoverMins ? `${formatDuration(layoverMins)} de escala em ${seg.destino}` : `Escala em ${seg.destino}`}
                      </span>
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <div className="space-y-2.5 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="w-24 text-muted-foreground">CIA operadora</span>
                <div className="flex flex-wrap items-center gap-2">
                  {operatingIatas.length > 0
                    ? operatingIatas.map((iata) => (
                        <span key={iata} className="flex items-center gap-1.5">
                          <SegmentLogo iata={iata} className={LOGO_MINI} /><span className="font-mono font-semibold">{iata}</span>
                        </span>
                      ))
                    : <span className="text-muted-foreground">—</span>}
                </div>
              </div>
              {trip.distancia_milhas && (
                <div className="flex items-center gap-2">
                  <span className="w-24 text-muted-foreground">Distância</span>
                  <span className="font-semibold">{trip.distancia_milhas.toLocaleString("en-US")} milhas</span>
                </div>
              )}
              {trip.assentos != null && trip.assentos > 0 && (
                <div className="flex items-center gap-2">
                  <span className="w-24 text-muted-foreground">Assentos</span>
                  <span className="font-semibold">{trip.assentos}</span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <span className="w-24 text-muted-foreground">Tipo</span>
                <span className={`font-bold ${isDireto ? "text-direto" : "text-conexao"}`}>
                  {isDireto ? "Voo direto" : "Com conexão"}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Opções de reserva */}
      {showBooking && trip.booking_links && trip.booking_links.length > 0 && (
        <ul className="mt-3 overflow-hidden rounded-2xl bg-white/70 text-xs shadow-afundado sm:ml-[50px]">
          <li className="px-4 pb-2 pt-3">
            <AvisoLoginProgramas />
          </li>
          {trip.booking_links.map((bl, i) => {
            const cleanLabel = bl.label.replace(/^Book via /i, "");
            const slug = labelToProgSlug(bl.label);
            const iata = slug ? PROGRAM_IATA[slug] : null;
            // Programa deste voo: preço DESTE itinerário. Outros programas: só temos o
            // menor valor do dia nesse programa (pode ser outro itinerário) → "a partir de".
            const mesmoPrograma = slug === programa;
            const matchedRow = slug ? findRow(slug) : null;
            const rowInfo = mesmoPrograma ? valorVoo : (matchedRow?.cabines[activeCabine] ?? null);
            const fallback = slug ? extraInfo[slug] : null;
            const milhasVal = mesmoPrograma ? trip.milhas : (matchedRow?.cabines[activeCabine]?.milhas ?? fallback?.milhas);
            const taxasValorVal = mesmoPrograma ? trip.taxas_valor : (matchedRow?.cabines[activeCabine]?.taxas_valor ?? fallback?.taxas_valor);
            const taxasMoedaVal = mesmoPrograma ? trip.taxas_moeda : (matchedRow?.cabines[activeCabine]?.taxas_moeda ?? fallback?.taxas_moeda);
            const hasData = milhasVal != null;
            const taxasStrBl = hasData && Number(taxasValorVal) > 0
              ? (taxasMoedaVal === "BRL" ? `R$ ${Number(taxasValorVal).toFixed(2).replace(".", ",")}` : `${taxasMoedaVal} ${Number(taxasValorVal).toFixed(2)}`)
              : null;
            const isPending = !hasData && loadingExtra && slug != null && !(slug in extraInfo);
            if (!isPending && !hasData && slug && slug in extraInfo) return null;
            return (
              <li key={i} className="border-t border-border/70 first:border-t-0">
                <a href={bl.link} target="_blank" rel="noopener noreferrer"
                  className={cn("flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent", bl.primary && "bg-accent/60")}>
                  <SegmentLogo iata={iata ?? null} className={LOGO_MENOR} />
                  <div className="min-w-0 flex-1">
                    <span className={cn("text-sm font-semibold", bl.primary ? "text-marca-viva" : "text-foreground")}>
                      {cleanLabel}
                      {bl.primary && <span className="ml-1.5 text-[11px] font-medium">· principal</span>}
                    </span>
                    {/* No modal do próprio programa o aviso já está no topo */}
                    {!mesmoPrograma && <AvisoReserva programa={slug} compacto />}
                    {isPending ? (
                      <Skeleton className="mt-1.5 h-3 w-28" />
                    ) : hasData ? (
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-muted-foreground">
                        {!mesmoPrograma && <span className="text-[10px] uppercase tracking-wide">a partir de</span>}
                        <span>{formatMilhas(milhasVal!)}</span>
                        {taxasStrBl && <><span className="opacity-40">+</span><span>{taxasStrBl}</span></>}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex-shrink-0 text-right">
                    {hasData && rowInfo?.custo_total_brl != null && (
                      <span className="text-sm"><TotalBrl info={rowInfo} cotacoes={cotacoes} interativo={false} /></span>
                    )}
                    {(!hasData || rowInfo?.custo_total_brl == null) && !isPending && (
                      <ExternalLink className="h-4 w-4 text-muted-foreground" />
                    )}
                  </div>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

// ─── SeloEstimada ─────────────────────────────────────────────────────────────

/** Marca a linha do Azul Pelo Mundo: valor estimado, não visto pela fonte. */
function SeloEstimada({ cias }: { cias: (string | null | undefined)[] }) {
  const nomes = [...new Set(cias.filter((c): c is string => !!c).map((c) => CIA_PARCEIRA[c] ?? c))];
  const parceira = nomes.length ? nomes.join("/") : null;
  const dica = `Tarifa de parceiro${parceira ? ` ${parceira}` : ""} estimada. Confira no Azul Pelo Mundo antes de cotar.`;
  return (
    <span title={dica} className="rounded-md bg-alerta-fundo px-1.5 py-0.5 text-[10px] font-bold text-alerta">
      estimado{parceira ? ` · ${parceira}` : ""}
      <span className="sr-only">. {dica}</span>
    </span>
  );
}

// ─── DetailModal ──────────────────────────────────────────────────────────────

function DetailModal({
  row, onClose, allRows, cotacoes, cabineInicial,
}: {
  row: ResultRow; onClose: () => void; allRows: ResultRow[]; cotacoes: Cotacoes | null;
  /** Cabine aberta ao entrar (Melhor preço abre na cabine escolhida); sem ela, a primeira disponível. */
  cabineInicial?: string;
}) {
  const estimada = row.estimada === true;
  const nome = estimada ? "Azul Pelo Mundo" : PROGRAM_NAMES[row.programa] || row.programa;
  const availableCabines = CABINES_ORDER.filter((c) => row.cabines[c]);
  const [activeCabine, setActiveCabine] = useState<string>(
    cabineInicial && row.cabines[cabineInicial] ? cabineInicial : availableCabines[0] || "economica",
  );
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loadingTrips, setLoadingTrips] = useState(false);

  const dataFmtShort = new Date(row.data_ida + "T00:00:00").toLocaleDateString("pt-BR", {
    weekday: "short", day: "2-digit", month: "short", year: "numeric",
  });

  useEffect(() => {
    setTrips([]);
    // Estimativa não tem voo na fonte: o detalhe é a conferência no Azul Pelo Mundo.
    if (estimada) { setLoadingTrips(false); return; }
    setLoadingTrips(true);
    fetchTrips(row.origem, row.destino, row.data_ida, activeCabine, row.programa)
      .then(setTrips)
      .catch((err: unknown) => toast.error(mensagemErro(err, "Erro ao carregar voos.")))
      .finally(() => setLoadingTrips(false));
  }, [row.origem, row.destino, row.data_ida, activeCabine, row.programa, estimada]);

  const info = row.cabines[activeCabine];
  const bookingLink = trips.find((t) => t.link_reserva)?.link_reserva || info?.link_reserva || null;
  const linkAzulPeloMundo = !estimada && row.internacional
    ? urlAzulPeloMundo(row.origem, row.destino, row.data_ida, activeCabine)
    : null;
  const ciaEstimada = info?.cia_estimada ? CIA_PARCEIRA[info.cia_estimada] ?? info.cia_estimada : "parceira";
  const cabineTexto = (CABINE_LABELS[activeCabine as Cabine] ?? activeCabine).toLowerCase();

  return (
    <Modal onClose={onClose} labelledBy="detalhe-titulo" className="flex max-h-[92vh] max-w-3xl flex-col overflow-hidden">
        <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-border py-2.5 pl-6 pr-3">
          <span className="text-sm text-muted-foreground">
            {dataFmtShort} · Visto {formatRelativeTime(row.atualizado_em)}
          </span>
          <button type="button" onClick={onClose} aria-label="Fechar detalhes"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-marca">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-shrink-0 bg-[radial-gradient(70%_150%_at_100%_0,oklch(0.869_0.087_60.1/45%),transparent_55%)] px-6 py-5">
          <h2 id="detalhe-titulo" className="flex flex-wrap items-center gap-x-3 font-titulo text-3xl font-extrabold text-noite">
            {row.origem} <ArrowRight className="h-6 w-6 text-laranja" aria-hidden="true" /><span className="sr-only">→</span> {row.destino}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5">
            {estimada ? (
              // O botão de conferência fica no corpo, junto da explicação da estimativa.
              <p className="text-sm font-semibold text-muted-foreground">Tarifa estimada · {nome}</p>
            ) : bookingLink ? (
              <a href={bookingLink} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-marca-viva hover:underline">
                Reservar via <span className="font-extrabold">{nome}</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : (
              <p className="text-sm font-semibold text-muted-foreground">via {nome}</p>
            )}
            {linkAzulPeloMundo && (
              <a href={linkAzulPeloMundo} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-marca-viva hover:underline">
                <Earth className="h-3.5 w-3.5" aria-hidden="true" />
                Conferir parceiros no Azul Pelo Mundo
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
          {!estimada && <AvisoReserva programa={row.programa} link={bookingLink} />}
        </div>
        <div className="grid flex-shrink-0 grid-cols-4 border-y border-border text-center">
          {CABINES_ORDER.map((c) => {
            const has = !!row.cabines[c];
            const ativa = activeCabine === c;
            return (
              <button key={c} type="button" onClick={() => has && setActiveCabine(c)}
                aria-pressed={ativa} aria-disabled={!has || undefined}
                className={cn(
                  "-mb-px border-b-[3px] px-1 py-3 text-xs transition-colors sm:text-sm",
                  ativa ? "border-marca font-bold text-noite"
                    : has ? "border-transparent font-semibold text-muted-foreground hover:text-marca"
                    : "cursor-not-allowed border-transparent text-muted-foreground/50",
                )}>
                {CABINE_LABELS[c as Cabine]}
                {has && row.cabines[c] && (
                  <span className="mt-0.5 block text-[11px] font-medium text-muted-foreground">{formatMilhas(row.cabines[c]!.milhas)}</span>
                )}
              </button>
            );
          })}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {estimada && info ? (
            <div className="space-y-4 px-6 py-6">
              <p className="mt-aviso mt-aviso--alerta" role="note">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Valor estimado, não visto pela fonte. Confira voo, pontos e taxa no Azul Pelo Mundo antes de cotar.
                </span>
              </p>
              <div className="superficie space-y-4 p-5">
                <div>
                  <p className="font-titulo text-xl font-extrabold text-noite">≈ {formatMilhas(info.milhas)}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    Tarifa de parceiro {ciaEstimada} na {cabineTexto}, mais taxas
                  </p>
                  {info.custo_total_brl != null && (
                    <p className="mt-0.5 text-sm">Total: <TotalBrl info={info} cotacoes={cotacoes} /></p>
                  )}
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Como estimamos: o Aeroplan ou o LifeMiles mostram vaga saver em voo {ciaEstimada} nesta data.
                  Nesses casos o Azul Pelo Mundo costuma vender a tarifa de parceiro por cerca desse valor.
                  Sem essa vaga, o preço lá é bem maior.
                </p>
                {info.link_reserva ? (
                  <Button asChild className="w-full">
                    <a href={info.link_reserva} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="h-4 w-4" /> Conferir no Azul Pelo Mundo
                    </a>
                  </Button>
                ) : (
                  <Button variant="outline" className="w-full" disabled>Link indisponível</Button>
                )}
              </div>
            </div>
          ) : loadingTrips ? (
            <div aria-busy="true">
              <span className="sr-only" role="status">Carregando voos…</span>
              <div className="divide-y divide-border px-6" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-start gap-4 py-5">
                    <Skeleton className="h-[34px] w-[34px] shrink-0" />
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <Skeleton className="h-4 w-44 max-w-full" />
                      <Skeleton className="h-3 w-28" />
                      <div className="flex gap-2 pt-1">
                        <Skeleton className="h-9 w-24" />
                        <Skeleton className="h-9 w-36" />
                      </div>
                    </div>
                    <div className="hidden w-20 space-y-2 sm:block">
                      <Skeleton className="ml-auto h-4 w-14" />
                      <Skeleton className="ml-auto h-4 w-20" />
                      <Skeleton className="ml-auto h-5 w-16" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : trips.length > 0 ? (
            <ul className="divide-y divide-border px-6">
              {trips.map((trip) => (
                <TripCard key={trip.id} trip={trip} nome={nome} programa={row.programa} row={row}
                  allRows={allRows} activeCabine={activeCabine} cotacoes={cotacoes} />
              ))}
            </ul>
          ) : info ? (
            <div className="space-y-4 px-6 py-6">
              <p className="mt-aviso">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  A fonte não trouxe os voos detalhados desta cabine. Abaixo, o menor valor do dia neste programa;
                  confirme o voo no site do programa.
                </span>
              </p>
              <div className="superficie space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-titulo text-xl font-extrabold text-noite">{formatMilhas(info.milhas)}</p>
                    {info.taxas_brl != null && (
                      <p className="mt-0.5 text-sm text-muted-foreground">+ {formatBRL(info.taxas_brl)} em taxas</p>
                    )}
                    {info.custo_total_brl != null && (
                      <p className="mt-0.5 text-sm">Total: <TotalBrl info={info} cotacoes={cotacoes} /></p>
                    )}
                    {/* Duffel CPM fields hidden — backend data still available */}
                  </div>
                  <span className={cn("mt-pts", info.paradas === 0 ? "mt-pts--direto" : "mt-pts--conexao")}>
                    {info.paradas === 0 ? "Direto" : `${info.paradas} parada${info.paradas > 1 ? "s" : ""}`}
                  </span>
                </div>
                {info.link_reserva ? (
                  <Button asChild variant="outline" className="w-full">
                    <a href={info.link_reserva} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="h-4 w-4" /> Reservar via {nome}
                    </a>
                  </Button>
                ) : (
                  <Button variant="outline" className="w-full" disabled>Link indisponível</Button>
                )}
              </div>
            </div>
          ) : (
            <p className="flex items-center justify-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <SearchX className="h-4 w-4 shrink-0" aria-hidden="true" />
              Nenhum voo encontrado para esta cabine.
            </p>
          )}
        </div>
    </Modal>
  );
}

// ─── Filter components ────────────────────────────────────────────────────────

function FilterChip({
  label, active, open, onToggle, children,
}: {
  label: string; active: boolean; open: boolean;
  onToggle: (e: React.MouseEvent) => void; children: React.ReactNode;
}) {
  return (
    // No celular o popover se ancora no grupo de filtros (não no botão), para caber na tela.
    <div className="sm:relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={cn(
          "botao botao--claro botao--p",
          active && "!bg-none !bg-accent !text-marca-viva ring-1 ring-marca-viva/40",
        )}
      >
        <SlidersHorizontal aria-hidden="true" />
        {label}
        <ChevronDown aria-hidden="true" className={cn("transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className={cn(POPOVER, "absolute left-0 top-full z-50 mt-2 w-[min(18rem,calc(100vw-2rem))] p-4 sm:w-auto sm:min-w-[240px]")}>
          {children}
        </div>
      )}
    </div>
  );
}

// ─── Recent searches ─────────────────────────────────────────────────────────

const CABINE_SHORT: Record<string, string> = {
  economica: "Eco", premium_economica: "Prem", executiva: "Exec", primeira: "1ª",
};

const RANGE_OPTIONS = [0, 1, 3, 7, 15, 30, 60] as const;

/**
 * Intervalo [dataBase - range, dataBase + range] em dias civis locais.
 * Datas anteriores a hoje são cortadas; se o intervalo inteiro já passou,
 * devolve null para a tela avisar em vez de buscar outra coisa em silêncio.
 */
function intervaloDatas(dataBase: string, range: number): { inicio: string; fim: string } | null {
  const [a, m, d] = dataBase.split("-").map(Number);
  const somar = (dias: number) => dataLocalISO(new Date(a, m - 1, d + dias));
  const hoje = dataLocalISO(new Date());
  const inicio = somar(-range);
  const fim = somar(range);
  if (fim < hoje) return null;
  return { inicio: inicio < hoje ? hoje : inicio, fim };
}

/** Chamadas simultâneas à API e espaçamento entre inícios (30/min por usuário). */
const BUSCAS_SIMULTANEAS = 4;
const ESPACAMENTO_BUSCAS_MS = 2000;

type SavedSearch = { origens: string[]; destinos: string[]; dataIda: string; dataVolta?: string; cabines: string[]; range?: number };

const LS_KEY = "mt_recent_searches";
const MAX_RECENTES = 3;

function loadRecentes(): SavedSearch[] {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || "[]"); } catch { return []; }
}

function saveRecente(s: SavedSearch) {
  const prev = loadRecentes().filter(
    (r) => !(r.origens.join() === s.origens.join() && r.destinos.join() === s.destinos.join() &&
             r.dataIda === s.dataIda && (r.dataVolta ?? "") === (s.dataVolta ?? "") &&
             r.cabines.slice().sort().join() === s.cabines.slice().sort().join() &&
             (r.range ?? 0) === (s.range ?? 0))
  );
  localStorage.setItem(LS_KEY, JSON.stringify([s, ...prev].slice(0, MAX_RECENTES)));
}

function formatRecenteLabel(s: SavedSearch): string {
  const date = s.dataIda ? new Date(s.dataIda + "T00:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }) : "";
  const cabs = s.cabines.length === CABINES_ORDER.length ? "Todas" : s.cabines.map((c) => CABINE_SHORT[c] || c).join(", ");
  const rng = s.range ? `  ·  ±${s.range}d` : "";
  return `${s.origens.join(", ")} → ${s.destinos.join(", ")}  ·  ${date}${rng}  ·  ${cabs}`;
}

// ─── Main Busca page ──────────────────────────────────────────────────────────

const Busca = () => {
  // Search form
  const [origens, setOrigens] = useState<string[]>([]);
  const [destinos, setDestinos] = useState<string[]>([]);
  const [dataIda, setDataIda] = useState("");
  const [dataVolta, setDataVolta] = useState("");
  const [cabines, setCabines] = useState<string[]>(["economica"]);
  const [range, setRange] = useState(0);
  const [showCabineRange, setShowCabineRange] = useState(false);
  const cabineRangeRef = useRef<HTMLDivElement>(null);

  // Recent searches
  const [recentes, setRecentes] = useState<SavedSearch[]>([]);
  const [showRecentes, setShowRecentes] = useState(false);
  const recentesRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setRecentes(loadRecentes()); }, []);

  useEffect(() => {
    if (!showRecentes) return;
    const handler = (e: MouseEvent) => {
      if (recentesRef.current && !recentesRef.current.contains(e.target as Node)) {
        setShowRecentes(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showRecentes]);

  // Results
  const [resultado, setResultado] = useState<BuscaResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [progresso, setProgresso] = useState<{ feitas: number; total: number } | null>(null);
  // Impede busca sobreposta (Enter no campo de data, "Recentes") enquanto outra roda.
  const buscandoRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // Resultado aberto de "Minhas Buscas" (guardado, não consultado agora): data em que foi salvo.
  const [salvoEm, setSalvoEm] = useState<string | null>(null);

  // Filters
  const [filterProgramas, setFilterProgramas] = useState<string[]>([]);
  const [filterMaxPontos, setFilterMaxPontos] = useState(0);
  const [filterDias, setFilterDias] = useState<number[]>([]);
  const [openFilter, setOpenFilter] = useState<"programas" | "pontos" | "dias" | null>(null);
  const [tableSearch, setTableSearch] = useState("");
  const [page, setPage] = useState(1);

  type SortCol = "data" | "atualizado" | "programa" | "origem" | "destino" | Cabine;
  const [sortCol, setSortCol] = useState<SortCol>("data");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const handleSort = (col: SortCol) => {
    if (sortCol === col) setSortDir((d) => d === "asc" ? "desc" : "asc");
    else { setSortCol(col); setSortDir("asc"); }
    setPage(1);
  };

  // Modal
  const [selectedRow, setSelectedRow] = useState<ResultRow | null>(null);
  const [cabineModal, setCabineModal] = useState<string | undefined>(undefined);
  const abrirDetalhe = (row: ResultRow, cabine?: string) => { setCabineModal(cabine); setSelectedRow(row); };

  // Visão do resultado: tabela completa ou menor preço por data (mesmo resultado, sem nova chamada)
  const [visao, setVisao] = useState<"tabela" | "melhor_preco">("tabela");

  // Cotacoes
  const { cotacoes } = useCotacoes();

  // Rows
  const rows = useMemo(() => resultado ? groupOfertas(resultado.ofertas) : [], [resultado]);
  // Disponibilidade vista pela fonte (sem as estimativas do Azul Pelo Mundo): base do Melhor preço e do detalhe.
  const rowsReais = useMemo(() => rows.filter((r) => !r.estimada), [rows]);

  const maxPontosData = useMemo(() => {
    let max = 0;
    for (const row of rows) {
      for (const info of Object.values(row.cabines)) {
        if (info && info.milhas > max) max = info.milhas;
      }
    }
    return max || 500000;
  }, [rows]);

  const filtered = useMemo(() => {
    let r = rows;
    if (filterProgramas.length) r = r.filter((row) => filterProgramas.includes(row.programa));
    if (filterMaxPontos > 0) {
      r = r.filter((row) => Object.values(row.cabines).some((info) => info && info.milhas <= filterMaxPontos));
    }
    if (filterDias.length) {
      r = r.filter((row) => filterDias.includes(new Date(row.data_ida + "T00:00:00").getDay()));
    }
    if (tableSearch) {
      const q = tableSearch.toLowerCase();
      r = r.filter((row) =>
        row.programa.toLowerCase().includes(q) ||
        (PROGRAM_NAMES[row.programa] || "").toLowerCase().includes(q) ||
        row.origem.toLowerCase().includes(q) ||
        row.destino.toLowerCase().includes(q)
      );
    }
    return r;
  }, [rows, filterProgramas, filterMaxPontos, filterDias, tableSearch]);

  const filtradasReais = useMemo(() => filtered.filter((r) => !r.estimada), [filtered]);

  const sorted = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortCol) {
        case "data":       return dir * a.data_ida.localeCompare(b.data_ida);
        case "atualizado": return dir * a.atualizado_em.localeCompare(b.atualizado_em);
        case "programa":   return dir * (PROGRAM_NAMES[a.programa] || a.programa).localeCompare(PROGRAM_NAMES[b.programa] || b.programa);
        case "origem":     return dir * a.origem.localeCompare(b.origem);
        case "destino":    return dir * a.destino.localeCompare(b.destino);
        default: {
          const aInfo = a.cabines[sortCol];
          const bInfo = b.cabines[sortCol];
          const av = aInfo ? computeTotalBrl(aInfo, cotacoes) : null;
          const bv = bInfo ? computeTotalBrl(bInfo, cotacoes) : null;
          // Faixas fixas em qualquer direção: total completo, depois valor parcial (taxa não
          // informada, ex.: Livelo), depois sem valor. A direção vale dentro de cada faixa.
          const fa = faixaValor({ total: av, milhas: 0, parcial: !!aInfo && ehParcial(aInfo) });
          const fb = faixaValor({ total: bv, milhas: 0, parcial: !!bInfo && ehParcial(bInfo) });
          if (fa !== fb) return fa - fb;
          if (av === null || bv === null) return 0;
          return dir * (av - bv);
        }
      }
    });
  }, [filtered, sortCol, sortDir, cotacoes]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const paginated = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // Fecha o dropdown cabine/range ao clicar fora
  useEffect(() => {
    if (!showCabineRange) return;
    const handler = (e: MouseEvent) => {
      if (cabineRangeRef.current && !cabineRangeRef.current.contains(e.target as Node)) {
        setShowCabineRange(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showCabineRange]);

  // Close filter on outside click
  useEffect(() => {
    if (!openFilter) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-filter]")) setOpenFilter(null);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [openFilter]);

  const handleBuscar = async (overrides?: Partial<SavedSearch>) => {
    const _origens = overrides?.origens ?? origens;
    const _destinos = overrides?.destinos ?? destinos;
    const _dataIda = overrides?.dataIda ?? dataIda;
    const _cabines = overrides?.cabines ?? cabines;
    const _dataVolta = overrides ? (overrides.dataVolta ?? "") : dataVolta;
    // Busca salva sem range (formato antigo) é busca de data exata, não o range atual da tela.
    const _range = overrides ? (overrides.range ?? 0) : range;
    if (!_origens.length || !_destinos.length || !_dataIda || !_cabines.length) return;
    if (buscandoRef.current) return;
    buscandoRef.current = true;
    setLoading(true);
    setError(null);
    setResultado(null);
    setSalvoEm(null);
    setPage(1);
    setFilterProgramas([]);
    setFilterMaxPontos(0);
    setFilterDias([]);
    setTableSearch("");

    try {
      // Uma chamada por origem × destino × cabine; o intervalo de datas vai na própria
      // chamada (data_ida..data_fim), em vez de uma chamada por dia.
      const intervalo = intervaloDatas(_dataIda, _range);
      if (!intervalo) {
        throw new Error("A data escolhida já passou. Informe uma data a partir de hoje.");
      }
      const { inicio, fim } = intervalo;
      let volta: { inicio: string; fim: string } | null = null;
      if (_dataVolta) {
        if (_dataVolta < _dataIda) throw new Error("A data de volta precisa ser igual ou posterior à data de ida.");
        volta = intervaloDatas(_dataVolta, _range);
        if (!volta) throw new Error("A data de volta já passou.");
        // a volta nunca começa antes do primeiro dia de ida
        if (volta.inicio < inicio) volta = { ...volta, inicio };
      }
      const combos = _origens.flatMap((o) =>
        _destinos.flatMap((d) => _cabines.map((c) => [o, d, c] as [string, string, string]))
      );
      setProgresso({ feitas: 0, total: combos.length });
      const settled = await emFila(
        combos.map(([o, d, c]) => () =>
          buscarPassagens({
            origem: o, destino: d, cabine: c,
            data_ida: inicio, data_fim: _range > 0 ? fim : undefined,
            data_volta: volta?.inicio, data_volta_fim: volta && _range > 0 ? volta.fim : undefined,
          })
        ),
        BUSCAS_SIMULTANEAS,
        (feitas, total) => setProgresso({ feitas, total }),
        ESPACAMENTO_BUSCAS_MS,
      );
      const results = settled
        .filter((r): r is PromiseFulfilledResult<BuscaResponse> => r.status === "fulfilled")
        .map((r) => r.value);
      if (results.length === 0) {
        const firstErr = settled.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
        throw new Error(firstErr?.reason?.message || "Erro ao buscar passagens.");
      }
      const fontesComFalha = Array.from(new Set(results.flatMap((r) => r.fontes_com_falha ?? [])));
      const combined: BuscaResponse = {
        origem: _origens.join(","),
        destino: _destinos.join(","),
        data_ida: inicio,
        data_fim: _range > 0 ? fim : null,
        data_volta: volta?.inicio ?? null,
        data_volta_fim: volta && _range > 0 ? volta.fim : null,
        cabine: _cabines[0],
        total: results.reduce((s, r) => s + r.total, 0),
        ofertas: results.flatMap((r) => r.ofertas),
        cache_hit: results.every((r) => r.cache_hit),
        fontes_consultadas: Array.from(new Set(results.flatMap((r) => r.fontes_consultadas ?? []))),
        fontes_com_falha: fontesComFalha,
      };
      setResultado(combined);
      // Resultado incompleto: consultas recusadas (ex.: limite por minuto) ou fonte fora do ar.
      const recusadas = settled.length - results.length;
      if (recusadas > 0) {
        const motivo = (settled.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined)
          ?.reason?.message;
        toast.warning(`${recusadas} de ${settled.length} consultas não foram atendidas${motivo ? `: ${motivo}` : "."}`);
      }
      if (fontesComFalha.length > 0) {
        toast.warning(`Fonte sem resposta (${fontesComFalha.join(", ")}): o resultado pode estar incompleto.`);
      }
      const fontesTruncadas = Array.from(new Set(results.flatMap((r) => r.fontes_truncadas ?? [])));
      if (fontesTruncadas.length > 0) {
        toast.warning("Há mais resultados do que o limite da busca. Reduza o intervalo de datas para ver tudo.");
      }
      saveRecente({ origens: _origens, destinos: _destinos, dataIda: _dataIda, dataVolta: _dataVolta || undefined, cabines: _cabines, range: _range });
      setRecentes(loadRecentes());
    } catch (err: unknown) {
      setError(mensagemErro(err, "Erro ao buscar passagens. Tente novamente."));
    } finally {
      buscandoRef.current = false;
      setLoading(false);
      setProgresso(null);
    }
  };

  const canSearch = origens.length > 0 && destinos.length > 0 && !!dataIda && cabines.length > 0 && !loading;


  const applyRecente = (s: SavedSearch) => {
    if (buscandoRef.current) return; // não troca os campos enquanto outra busca roda
    setOrigens(s.origens);
    setDestinos(s.destinos);
    setDataIda(s.dataIda);
    setDataVolta(s.dataVolta ?? "");
    setCabines(s.cabines);
    setRange(s.range ?? 0);
    setShowRecentes(false);
    handleBuscar(s);
  };

  // "Refazer busca" do histórico chega por query string (?origem=GRU&destino=LIS&dataIda=...&cabine=...).
  // Lemos uma vez, validamos, preenchemos o formulário, disparamos a busca e limpamos a URL
  // para que um refresh não repita a consulta (cada busca custa chamadas à fonte).
  const [searchParams, setSearchParams] = useSearchParams();
  const paramsAplicadosRef = useRef(false);
  // Quem chega pelo calendário do Explorar ganha um "Voltar" para lá. O estado da
  // navegação é repassado ao limpar a URL, para o botão sobreviver a um refresh.
  const location = useLocation();
  const navigate = useNavigate();
  const [deExplorar] = useState(() => veioDoExplorar(location.state));
  const estadoNav = deExplorar ? location.state : undefined;
  useEffect(() => {
    if (paramsAplicadosRef.current) return;
    // "Ver resultado" de Minhas Buscas: abre o resultado guardado, sem consultar a fonte.
    const salvoParam = searchParams.get("salvo");
    if (salvoParam) {
      paramsAplicadosRef.current = true;
      setSearchParams({}, { replace: true, state: estadoNav });
      const id = Number(salvoParam);
      if (!Number.isInteger(id) || id <= 0) {
        toast.error("Não foi possível abrir o resultado salvo.");
        return;
      }
      buscandoRef.current = true;
      setLoading(true);
      setError(null);
      setResultado(null);
      resultadoSalvo(id)
        .then(({ resposta, salvo_em }) => {
          const c = camposDoSalvo(resposta, RANGE_OPTIONS);
          setOrigens(c.origens);
          setDestinos(c.destinos);
          setCabines(c.cabines);
          setDataIda(c.dataIda);
          setDataVolta(c.dataVolta);
          setRange(c.range);
          setPage(1);
          setResultado(resposta);
          setSalvoEm(salvo_em);
        })
        .catch((err: unknown) => setError(mensagemErro(err, "Não foi possível abrir o resultado salvo.")))
        .finally(() => {
          buscandoRef.current = false;
          setLoading(false);
        });
      return;
    }
    const origem = (searchParams.get("origem") || "").toUpperCase();
    const destino = (searchParams.get("destino") || "").toUpperCase();
    const dataIdaParam = searchParams.get("dataIda") || "";
    const dataVoltaParam = searchParams.get("dataVolta") || "";
    const cabineParam = searchParams.get("cabine") || "";
    if (!origem && !destino && !dataIdaParam) return;
    paramsAplicadosRef.current = true;
    const iata = /^[A-Z]{3}$/;
    const cabineOk = (CABINES_ORDER as readonly string[]).includes(cabineParam) ? cabineParam : "economica";
    // dataVolta vazia é válida (só ida); presente mas inválida é erro, não descarte silencioso.
    const voltaValida = !dataVoltaParam || dataISOValida(dataVoltaParam);
    if (!iata.test(origem) || !iata.test(destino) || !dataISOValida(dataIdaParam) || !voltaValida) {
      toast.error("Não foi possível refazer a busca: parâmetros inválidos.");
      setSearchParams({}, { replace: true, state: estadoNav });
      return;
    }
    setSearchParams({}, { replace: true, state: estadoNav });
    applyRecente({
      origens: [origem],
      destinos: [destino],
      dataIda: dataIdaParam,
      dataVolta: dataVoltaParam || undefined,
      cabines: [cabineOk],
      range: 0,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Unique programs in results for filter
  const programasNoResult = useMemo(() => [...new Set(rows.map((r) => r.programa))], [rows]);

  const filtersActive =
    filterProgramas.length > 0 || filterMaxPontos > 0 || filterDias.length > 0;

  // Só apresentação: a mensagem de erro (inalterada) é exibida em título + texto de apoio.
  const erroPartes = error ? dividirMensagem(error) : null;

  // O <main> do AppShell já é a coluna (flex-col gap-5): a tela entrega só as seções.
  return (
    <>
      <PageHeading
        eyebrow="Busca"
        titulo="Busque passagens com milhas"
        descricao="Compare a disponibilidade de cada programa e o custo real em reais: milhas × cotação do milheiro + taxas."
        acoes={deExplorar ? (
          <button
            type="button"
            onClick={() => navigate("/explorar")}
            className="botao botao--claro botao--p"
          >
            <ArrowLeft aria-hidden="true" />
            Voltar ao Explorar
          </button>
        ) : undefined}
      />

      {/* ── Formulário de busca ── */}
      <section className="superficie mt-rev relative z-20 grid gap-4 p-5 md:grid-cols-3 xl:grid-cols-[minmax(0,1.2fr)_auto_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,1fr)] xl:items-end">
        {/* Origem ⇄ Destino numa linha própria até o xl; no xl os três entram direto na grade (contents) */}
        <div className="grid min-w-0 gap-2 md:col-span-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-end md:gap-4 xl:contents">
          <AeroportosInput label="Aeroportos de Origem" values={origens} onChange={setOrigens} placeholder="GRU" className="min-w-0" />

          <button
            type="button"
            onClick={() => { setOrigens(destinos); setDestinos(origens); }}
            className="botao botao--claro botao--icone justify-self-center md:mb-1 [&_svg]:rotate-90 md:[&_svg]:rotate-0"
            title="Inverter rota"
          >
            <ArrowLeftRight aria-hidden="true" />
          </button>

          <AeroportosInput label="Aeroportos de Destino" values={destinos} onChange={setDestinos} placeholder="MIA" className="min-w-0" />
        </div>

        <div className="min-w-0">
          <label htmlFor="busca-data-ida" className="rotulo">Data de Partida</label>
          <input
            id="busca-data-ida"
            type="date"
            value={dataIda}
            onChange={(e) => setDataIda(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleBuscar(); }}
            className="campo"
          />
        </div>

        <div className="min-w-0">
          <label htmlFor="busca-data-volta" className="rotulo">Volta <span className="font-medium opacity-70">(opcional)</span></label>
          <input
            id="busca-data-volta"
            type="date"
            value={dataVolta}
            min={dataIda || undefined}
            onChange={(e) => setDataVolta(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleBuscar(); }}
            className="campo"
            aria-label="Data de volta (opcional)"
          />
        </div>

        {/* Cabine + Intervalo — dropdown compacto */}
        <div className="relative min-w-0" ref={cabineRangeRef}>
          <label className="rotulo">Cabine / Intervalo</label>
          <button
            type="button"
            onClick={() => setShowCabineRange((v) => !v)}
            aria-expanded={showCabineRange}
            className="campo flex items-center justify-between gap-2 text-left"
          >
            <span className="truncate">
              {cabines.length === CABINES_ORDER.length ? "Todas" : cabines.map((c) => CABINE_SHORT[c]).join(", ")}
              {range > 0 && <span className="ml-1 text-muted-foreground">· ±{range}d</span>}
            </span>
            <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", showCabineRange && "rotate-180")} />
          </button>

          {showCabineRange && (
            <div className={cn(POPOVER, "absolute left-0 top-full z-50 mt-2 w-full min-w-[15rem] space-y-4 p-4 md:left-auto md:right-0")}>
              {/* Cabines */}
              <div>
                <p className={ROTULO_POPOVER}>Cabine</p>
                <label className="mb-1.5 flex cursor-pointer select-none items-center gap-2 text-sm font-bold text-noite">
                  <input
                    type="checkbox"
                    checked={cabines.length === CABINES_ORDER.length}
                    ref={(el) => {
                      if (el) el.indeterminate = cabines.length > 0 && cabines.length < CABINES_ORDER.length;
                    }}
                    onChange={() =>
                      setCabines(cabines.length === CABINES_ORDER.length ? ["economica"] : [...CABINES_ORDER])
                    }
                    className="h-4 w-4 accent-marca-viva"
                  />
                  Marcar todas
                </label>
                <div className="space-y-1.5 pl-0.5">
                  {CABINES_ORDER.map((c) => (
                    <label key={c} className="flex cursor-pointer select-none items-center gap-2 text-sm text-muted-foreground hover:text-noite">
                      <input
                        type="checkbox"
                        checked={cabines.includes(c)}
                        onChange={() => {
                          setCabines((prev) =>
                            prev.includes(c)
                              ? prev.length > 1 ? prev.filter((x) => x !== c) : prev
                              : [...prev, c]
                          );
                        }}
                        className="h-4 w-4 accent-marca-viva"
                      />
                      {CABINE_LABELS[c as Cabine]}
                    </label>
                  ))}
                </div>
              </div>

              {/* Intervalo */}
              <div>
                <p className={ROTULO_POPOVER}>Intervalo de datas</p>
                <div className="flex flex-wrap gap-1.5">
                  {RANGE_OPTIONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRange(r)}
                      aria-pressed={range === r}
                      className={classeOpcao(range === r)}
                    >
                      {r === 0 ? "Exato" : `±${r}d`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Ações: o popover de Recentes se ancora nesta linha (cabe no celular) */}
        <div className="relative flex flex-wrap items-center gap-3 md:col-span-3 xl:col-span-6">
          <Button
            id="btn-buscar"
            onClick={() => handleBuscar()}
            disabled={!canSearch}
            className="px-6"
          >
            {loading
              ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              : <Search className="h-4 w-4" />}
            Buscar
          </Button>

          {/* Recentes */}
          {recentes.length > 0 && (
            <div ref={recentesRef}>
              <button
                type="button"
                onClick={() => setShowRecentes((v) => !v)}
                aria-expanded={showRecentes}
                className="botao botao--claro"
              >
                Recentes
                <ChevronDown aria-hidden="true" className={cn("transition-transform", showRecentes && "rotate-180")} />
              </button>
              {showRecentes && (
                <div className={cn(POPOVER, "absolute left-0 top-full z-50 mt-2 w-full max-w-md overflow-hidden p-2")}>
                  {recentes.map((s, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => applyRecente(s)}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-accent"
                    >
                      <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg bg-lavanda text-marca">
                        <Search className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 text-sm font-semibold text-noite sm:truncate">{formatRecenteLabel(s)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Loading */}
      {loading && (
        <>
          <section className="superficie mt-rev px-6 py-10 text-center" aria-live="polite">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-grad-marca text-white shadow-relevo-alto" aria-hidden="true">
              <Plane className="h-6 w-6 animate-[mt-flutua_1.6s_ease-in-out_infinite]" />
            </span>
            <p className="mt-4 font-titulo text-lg font-extrabold text-noite">Buscando disponibilidade em todos os programas...</p>
            {progresso && progresso.total > 1 && (
              <p className="mt-1 text-sm text-muted-foreground">
                {progresso.feitas} de {progresso.total} consultas
              </p>
            )}
            <div className="mx-auto mt-5 h-2 max-w-md overflow-hidden rounded-full bg-lavanda shadow-afundado">
              {progresso && progresso.total > 1 ? (
                <div
                  className="h-full rounded-full bg-grad-laranja transition-all"
                  style={{ width: `${Math.round((progresso.feitas / progresso.total) * 100)}%` }}
                />
              ) : (
                <div className="h-full w-2/5 animate-[mt-progresso_1.4s_ease-in-out_infinite] rounded-full bg-grad-laranja" />
              )}
            </div>
          </section>

          {/* Prévia da tabela enquanto carrega */}
          <div className="mt-tabela-caixa" aria-hidden="true">
            <div className="h-12 bg-[linear-gradient(100deg,oklch(0.26_0.117_294.3),oklch(0.371_0.178_296.3))]" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-5 border-t border-border/70 px-5 py-4">
                <Skeleton className="h-3.5 w-20 shrink-0" />
                <Skeleton className="hidden h-3 w-14 shrink-0 sm:block" />
                <div className="flex min-w-0 items-center gap-2.5">
                  <Skeleton className="h-[34px] w-[34px] shrink-0" />
                  <Skeleton className="h-3.5 w-24" />
                </div>
                <Skeleton className="hidden h-3.5 w-10 shrink-0 md:block" />
                <Skeleton className="hidden h-3.5 w-10 shrink-0 md:block" />
                <div className="ml-auto space-y-2">
                  <Skeleton className="h-6 w-24" />
                  <Skeleton className="h-3.5 w-20" />
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Error */}
      {erroPartes && !loading && (
        <Estado
          tom="alerta"
          icone={<TriangleAlert />}
          titulo={erroPartes.titulo}
          role="alert"
          acoes={<Button onClick={() => handleBuscar()} disabled={!canSearch}><RotateCw aria-hidden="true" /> Tentar novamente</Button>}
        >
          {erroPartes.resto && <p>{erroPartes.resto}</p>}
        </Estado>
      )}

      {/* Results */}
      {resultado && !loading && (
        <>
          {salvoEm && (
            <div className="mt-aviso mt-aviso--alerta flex-wrap items-center" role="status">
              <FileClock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1">
                <strong>Resultado salvo em {quandoFoiSalvo(salvoEm)}</strong> ({formatRelativeTime(salvoEm).toLowerCase()}), aberto sem
                consultar a fonte. A disponibilidade em milhas muda rápido: atualize antes de cotar para o cliente.
              </p>
              <Button size="sm" onClick={() => handleBuscar()} disabled={!canSearch}>
                <RotateCw aria-hidden="true" /> Atualizar agora
              </Button>
            </div>
          )}
          {/* Filter bar */}
          <div className="relative z-10 flex flex-wrap items-center gap-3">
            <div role="group" aria-label="Visualização do resultado" className="mt-seg">
              {([
                { id: "tabela", label: "Tabela", Icon: Table2 },
                { id: "melhor_preco", label: "Melhor preço", Icon: CalendarDays },
              ] as const).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={visao === id}
                  onClick={() => setVisao(id)}
                >
                  <Icon aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            <span className="text-sm font-semibold text-muted-foreground">
              {resultado.total} oferta{resultado.total !== 1 ? "s" : ""}
              {resultado.cache_hit && <span className="ml-1.5 rounded-md bg-lavanda px-1.5 py-0.5 text-xs font-bold text-marca">cache</span>}
            </span>

            {/* Filtros (relative: no celular os popovers se ancoram aqui) */}
            <div className="relative flex flex-wrap items-center gap-2">
              {/* Programas */}
              <div data-filter="programas">
                <FilterChip
                  label={filterProgramas.length ? `Programas (${filterProgramas.length})` : "Programas"}
                  active={filterProgramas.length > 0}
                  open={openFilter === "programas"}
                  onToggle={(e) => { e.stopPropagation(); setOpenFilter((f) => f === "programas" ? null : "programas"); }}
                >
                  <div className="max-h-72 space-y-2 overflow-y-auto">
                    <button
                      type="button"
                      className="text-xs font-bold text-marca-viva hover:underline"
                      onClick={() => setFilterProgramas([])}
                    >
                      Limpar seleção
                    </button>
                    {programasNoResult.map((slug) => (
                      <label key={slug} className="flex cursor-pointer items-center gap-2.5 rounded-xl px-1 py-0.5 text-sm font-semibold text-foreground hover:bg-accent/60">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-marca-viva"
                          checked={filterProgramas.length === 0 || filterProgramas.includes(slug)}
                          onChange={() => {
                            setFilterProgramas((prev) => {
                              const all = programasNoResult;
                              const current = prev.length === 0 ? all : prev;
                              if (current.includes(slug)) return current.filter((s) => s !== slug);
                              return [...current, slug];
                            });
                          }}
                        />
                        <span className="[&_.mt-logo]:h-7 [&_.mt-logo]:w-7 [&_.mt-logo]:rounded-lg [&_img]:h-[18px] [&_img]:w-[18px]">
                          <AirlineLogo programa={slug} size="sm" moldura />
                        </span>
                        <span>{PROGRAM_NAMES[slug] || slug}</span>
                      </label>
                    ))}
                  </div>
                </FilterChip>
              </div>

              {/* Pontos */}
              <div data-filter="pontos">
                <FilterChip
                  label={filterMaxPontos > 0 ? `Pontos (até ${formatMilhas(filterMaxPontos)})` : "Pontos"}
                  active={filterMaxPontos > 0}
                  open={openFilter === "pontos"}
                  onToggle={(e) => { e.stopPropagation(); setOpenFilter((f) => f === "pontos" ? null : "pontos"); }}
                >
                  <div className="w-56 max-w-full space-y-3">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <label htmlFor="filtro-max-pontos" className="font-bold">Máximo de pontos</label>
                      <span className="font-extrabold text-noite">
                        {filterMaxPontos > 0 ? formatMilhas(filterMaxPontos) : "Sem limite"}
                      </span>
                    </div>
                    <input
                      id="filtro-max-pontos"
                      type="range"
                      aria-valuetext={filterMaxPontos > 0 ? `até ${formatMilhas(filterMaxPontos)}` : "sem limite"}
                      min={0}
                      max={maxPontosData}
                      step={Math.max(1000, Math.floor(maxPontosData / 100))}
                      value={filterMaxPontos || maxPontosData}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setFilterMaxPontos(v >= maxPontosData ? 0 : v);
                      }}
                      className="w-full accent-marca-viva"
                    />
                    <div className="flex justify-between text-[10px] text-muted-foreground">
                      <span>0</span><span>{formatMilhas(maxPontosData)}</span>
                    </div>
                    {filterMaxPontos > 0 && (
                      <button type="button" className="text-xs font-bold text-marca-viva hover:underline" onClick={() => setFilterMaxPontos(0)}>
                        Remover filtro
                      </button>
                    )}
                  </div>
                </FilterChip>
              </div>

              {/* Dias */}
              <div data-filter="dias">
                <FilterChip
                  label={filterDias.length ? `Dias (${filterDias.length})` : "Dias"}
                  active={filterDias.length > 0}
                  open={openFilter === "dias"}
                  onToggle={(e) => { e.stopPropagation(); setOpenFilter((f) => f === "dias" ? null : "dias"); }}
                >
                  <div className="space-y-2">
                    <p className={ROTULO_POPOVER}>Dias da semana</p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {DIAS_PT.map((d, i) => (
                        <button
                          key={i}
                          type="button"
                          aria-pressed={filterDias.includes(i)}
                          onClick={() => setFilterDias((prev) =>
                            prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]
                          )}
                          className={classeOpcao(filterDias.includes(i))}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                    {filterDias.length > 0 && (
                      <button type="button" className="mt-1 text-xs font-bold text-marca-viva hover:underline" onClick={() => setFilterDias([])}>
                        Limpar
                      </button>
                    )}
                  </div>
                </FilterChip>
              </div>

              {filtersActive && (
                <button
                  type="button"
                  onClick={() => { setFilterProgramas([]); setFilterMaxPontos(0); setFilterDias([]); }}
                  className="inline-flex items-center gap-1 px-1 text-xs font-bold text-muted-foreground hover:text-marca"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" /> Limpar filtros
                </button>
              )}
            </div>

            <div className="w-full sm:ml-auto sm:w-56">
              <input
                type="text"
                placeholder="Buscar..."
                aria-label="Buscar nas ofertas"
                value={tableSearch}
                onChange={(e) => { setTableSearch(e.target.value); setPage(1); }}
                className="campo !min-h-10"
              />
            </div>
          </div>

          <AvisoEstimativa className="px-1" />
          {rowsReais.length > 0 && <AvisoLoginProgramas className="px-1" />}

          {visao === "melhor_preco" && rowsReais.length > 0 ? (
            // Mesmo com os filtros zerando tudo, o calendário mostra as datas como "fora dos filtros".
            <MelhorPreco
              resultado={resultado}
              todas={rowsReais}
              filtradas={filtradasReais}
              maxPontos={filterMaxPontos}
              cotacoes={cotacoes}
              onSelecionar={abrirDetalhe}
              onLimparFiltros={() => { setFilterProgramas([]); setFilterMaxPontos(0); setFilterDias([]); setTableSearch(""); setPage(1); }}
            />
          ) : filtered.length === 0 ? (
            <Estado
              icone={<SearchX />}
              titulo="Nenhuma oferta encontrada"
              acoes={filtersActive ? (
                <button
                  type="button"
                  onClick={() => { setFilterProgramas([]); setFilterMaxPontos(0); setFilterDias([]); }}
                  className="botao botao--claro"
                >
                  Remover todos os filtros
                </button>
              ) : undefined}
            >
              <p>Tente alterar filtros, datas ou programas.</p>
            </Estado>
          ) : (
            <>
              <div className="mt-tabela-caixa mt-tabela-caixa--larga mt-rev">
                {/* relative: conteúdo sr-only (posição absoluta) fica dentro da rolagem, sem alargar a página */}
                <div className="mt-tabela-rolagem relative">
                  <table className="mt-tabela min-w-[1040px]">
                    <thead>
                      <tr>
                        {(
                          [
                            { col: "data" as SortCol,      label: "Data"        },
                            { col: "atualizado" as SortCol, label: "Última Viz." },
                            { col: "programa" as SortCol,  label: "Programa"    },
                            { col: "origem" as SortCol,    label: "Origem"      },
                            { col: "destino" as SortCol,   label: "Destino"     },
                            ...CABINES_ORDER.map((c) => ({ col: c as SortCol, label: CABINE_LABELS[c as Cabine] })),
                          ] as { col: SortCol; label: string }[]
                        ).map(({ col, label }) => (
                          <th
                            key={col}
                            scope="col"
                            aria-sort={sortCol === col ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                          >
                            <button
                              type="button"
                              onClick={() => handleSort(col)}
                              className="select-none rounded-md transition-opacity hover:opacity-80"
                            >
                              {label}
                              {sortCol === col
                                ? (sortDir === "asc"
                                    ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                                    : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />)
                                : <span aria-hidden="true" className="text-[10px] opacity-50">⇅</span>}
                            </button>
                          </th>
                        ))}
                        <th scope="col"><span className="sr-only">Detalhes</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginated.map((row) => {
                        const nome = row.estimada ? "Azul Pelo Mundo" : PROGRAM_NAMES[row.programa] || row.programa;
                        return (
                          <tr key={row.key} className="linha">
                            <td className="whitespace-nowrap font-semibold text-foreground">
                              {new Date(row.data_ida + "T00:00:00").toLocaleDateString("pt-BR")}
                            </td>
                            <td className="whitespace-nowrap text-xs text-muted-foreground">
                              {formatRelativeTime(row.atualizado_em)}
                            </td>
                            <td>
                              <span className="flex items-center gap-2.5 whitespace-nowrap font-semibold text-foreground">
                                <AirlineLogo programa={row.programa} moldura />
                                {nome}
                                {row.estimada && <SeloEstimada cias={Object.values(row.cabines).map((i) => i?.cia_estimada)} />}
                              </span>
                            </td>
                            <td className="whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="mt-iata">{row.origem}</span>
                                {resultado?.data_volta && (
                                  <span
                                    className={cn(
                                      "rounded-md px-1.5 py-0.5 text-[10px] font-bold",
                                      row.sentido === "volta" ? "bg-alerta-fundo text-alerta" : "bg-lavanda text-muted-foreground",
                                    )}
                                    title={row.sentido === "volta" ? "Trecho de volta" : "Trecho de ida"}
                                  >
                                    {row.sentido === "volta" ? "volta" : "ida"}
                                  </span>
                                )}
                              </span>
                            </td>
                            <td><span className="mt-iata">{row.destino}</span></td>
                            {CABINES_ORDER.map((cabineCol) => {
                              const info = row.cabines[cabineCol];
                              const classePts = cn("mt-pts", info?.paradas === 0 ? "mt-pts--direto" : "mt-pts--conexao");
                              return (
                                <td key={cabineCol}>
                                  {info ? (
                                    <div className="inline-flex flex-col items-start gap-1">
                                      {info.link_reserva ? (
                                        <a href={info.link_reserva} target="_blank" rel="noopener noreferrer" className="rounded-[9px]"
                                          title={row.estimada ? undefined : `Abre o site ${nomePrograma(row.programa)}. Entre antes na sua conta.`}
                                          aria-label={row.estimada ? `Cerca de ${info.milhas.toLocaleString("pt-BR")} pontos, valor estimado: conferir no Azul Pelo Mundo` : undefined}>
                                          <span className={cn(classePts, "cursor-pointer transition-[filter] hover:brightness-110")}>
                                            {row.estimada && "≈ "}{info.milhas.toLocaleString("pt-BR")} pts
                                          </span>
                                        </a>
                                      ) : (
                                        <span className={classePts}>
                                          {row.estimada && "≈ "}{info.milhas.toLocaleString("pt-BR")} pts
                                        </span>
                                      )}
                                      {info.custo_total_brl != null && (
                                        <div className="text-sm"><TotalBrl info={info} cotacoes={cotacoes} /></div>
                                      )}
                                      {/* Duffel CPM fields hidden — backend data still available */}
                                    </div>
                                  ) : (
                                    <span className="mt-indisp">
                                      Indisponível
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                            <td>
                              <button type="button" onClick={() => abrirDetalhe(row)}
                                aria-label={`Detalhes ${row.origem} ${row.destino} ${row.data_ida}`}
                                className="botao botao--claro botao--icone">
                                <Info aria-hidden="true" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Pagination */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <LegendaParadas />
                <div className="flex items-center gap-1.5">
                  <Button variant="outline" size="icon" aria-label="Primeira página" onClick={() => setPage(1)} disabled={page === 1}><ChevronsLeft /></Button>
                  <Button variant="outline" size="icon" aria-label="Página anterior" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft /></Button>
                  <span className="grid h-[38px] min-w-[38px] place-items-center rounded-xl bg-grad-marca px-2 text-sm font-bold text-white shadow-relevo-cor">{page}</span>
                  <Button variant="outline" size="icon" aria-label="Próxima página" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight /></Button>
                  <Button variant="outline" size="icon" aria-label="Última página" onClick={() => setPage(totalPages)} disabled={page === totalPages}><ChevronsRight /></Button>
                  <span className="ml-1 text-sm text-muted-foreground">/ {totalPages}</span>
                </div>
              </div>
            </>
          )}
        </>
      )}

      {/* Empty state */}
      {!resultado && !loading && !error && (
        <Estado icone={<Plane />} titulo="Busque passagens com milhas">
          <p>Digite a origem, destino e data acima para ver disponibilidade</p>
        </Estado>
      )}

      {selectedRow && (
        <DetailModal row={selectedRow} onClose={() => setSelectedRow(null)} allRows={rowsReais} cotacoes={cotacoes} cabineInicial={cabineModal} />
      )}
    </>
  );
};

export default Busca;
