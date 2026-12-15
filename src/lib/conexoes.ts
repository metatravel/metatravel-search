// Regras de tela do Conexões (bilhete separado): formulário, destaque "direto × dois bilhetes"
// e conferência dos horários dos dois trechos (conexão mínima no hub).
import type { Combinacao, ConexoesRequest, DiasConexao, Trip } from "@/lib/api";
import { dataISOValida, diasEntre, formatDataBR, somarDias } from "@/lib/datas";
import { SLUG_PROGRAMA, type ProblemaForm } from "@/lib/explorar";

export const MAX_ORIGENS_CONEXAO = 3;
export const MAX_HUBS = 30;
/** Janela de datas de ida, contando o primeiro e o último dia (data de ida + até 6 dias). */
export const MAX_DIAS_JANELA = 7;
/** Conexão a partir deste tempo é "ok" (4 h). */
export const CONEXAO_OK_MIN = 240;
/** Conexão a partir deste tempo (e abaixo de 4 h) é "apertada" (2 h). */
export const CONEXAO_APERTADA_MIN = 120;

const IATA = /^[A-Z]{3}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

// ─── Formulário ──────────────────────────────────────────────────────────────

export type ModoHubs = "auto" | "manual";

export interface FormConexoes {
  origens: string[];
  /** IATA do destino final; vazio = não preenchido. */
  destino: string;
  dataIda: string;
  /** Fim da janela (opcional): vazio = só a data de ida. */
  dataFim: string;
  cabine: string;
  /** Slugs; vazio = todos. */
  programas: string[];
  diasConexao: DiasConexao;
  modoHubs: ModoHubs;
  /** Só vale no modo manual. */
  hubs: string[];
}

export const FORM_CONEXOES_VAZIO: FormConexoes = {
  origens: [], destino: "", dataIda: "", dataFim: "", cabine: "economica", programas: [],
  diasConexao: 1, modoHubs: "auto", hubs: [],
};

export const OPCOES_DIAS_CONEXAO: { valor: DiasConexao; rotulo: string }[] = [
  { valor: 0, rotulo: "2º voo no mesmo dia da partida" },
  { valor: 1, rotulo: "Até 1 dia depois (padrão; voo noturno chega de manhã)" },
  { valor: 2, rotulo: "Até 2 dias depois (com pernoite no hub)" },
];

/** Último dia que a janela aceita para uma data de ida. */
export function fimMaximoJanela(dataIda: string): string {
  return somarDias(dataIda, MAX_DIAS_JANELA - 1);
}

export function validarConexoes(f: FormConexoes, hoje: string): ProblemaForm | null {
  const incompleto = (mensagem: string): ProblemaForm => ({ mensagem, tipo: "incompleto" });
  const invalido = (mensagem: string): ProblemaForm => ({ mensagem, tipo: "invalido" });

  if (!f.origens.length) return incompleto("Informe ao menos uma origem.");
  if (f.origens.length > MAX_ORIGENS_CONEXAO) return invalido(`Use no máximo ${MAX_ORIGENS_CONEXAO} origens.`);
  const origemRuim = f.origens.find((o) => !IATA.test(o));
  if (origemRuim) return invalido(`Código de origem inválido: ${origemRuim}.`);
  if (new Set(f.origens).size !== f.origens.length) return invalido("Há origens repetidas.");

  if (!f.destino) return incompleto("Informe o destino final.");
  if (!IATA.test(f.destino)) return invalido(`Código de destino inválido: ${f.destino}.`);
  if (f.origens.includes(f.destino)) return invalido(`${f.destino} está nas origens e no destino.`);

  if (!f.dataIda) return incompleto("Informe a data de ida.");
  if (!dataISOValida(f.dataIda)) return invalido("Data de ida inválida.");
  if (f.dataIda < hoje) return invalido("A data de ida já passou.");
  if (f.dataFim) {
    if (!dataISOValida(f.dataFim)) return invalido("Data final inválida.");
    if (f.dataFim < f.dataIda) return invalido("A data final precisa ser igual ou posterior à data de ida.");
    if (f.dataFim > fimMaximoJanela(f.dataIda)) {
      return invalido(`A janela pode ter no máximo ${MAX_DIAS_JANELA} dias (até ${formatDataBR(fimMaximoJanela(f.dataIda))}).`);
    }
  }
  if (!f.cabine) return incompleto("Escolha a cabine.");

  if (f.modoHubs === "manual") {
    if (!f.hubs.length) return incompleto("Informe ao menos um hub ou use o automático.");
    if (f.hubs.length > MAX_HUBS) return invalido(`Use no máximo ${MAX_HUBS} hubs.`);
    const hubRuim = f.hubs.find((h) => !IATA.test(h));
    if (hubRuim) return invalido(`Código de hub inválido: ${hubRuim}.`);
    const conflito = f.hubs.find((h) => h === f.destino || f.origens.includes(h));
    if (conflito) return invalido(`${conflito} não pode ser hub: já é origem ou destino.`);
  }
  return null;
}

export function montarRequestConexoes(f: FormConexoes): ConexoesRequest {
  return {
    origens: f.origens,
    destino: f.destino,
    data_ida: f.dataIda,
    ...(f.dataFim && f.dataFim !== f.dataIda ? { data_fim: f.dataFim } : {}),
    cabine: f.cabine,
    programas: f.programas,
    hubs: f.modoHubs === "manual" ? f.hubs : [],
    dias_conexao: f.diasConexao,
  };
}

// ─── Último formulário (localStorage) ────────────────────────────────────────

export const CHAVE_FORM_CONEXOES = "mt_conexoes_form";
const VERSAO_FORM = 1;

type Armazenamento = Pick<Storage, "getItem" | "setItem">;

/** localStorage, ou null quando o navegador bloqueia (aba privada, cookies desligados). */
export function armazenamentoLocal(): Armazenamento | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const listaIata = (x: unknown, max: number): string[] =>
  Array.isArray(x) ? x.filter((v): v is string => typeof v === "string" && IATA.test(v)).slice(0, max) : [];

/**
 * Último formulário usado. Lixo, versão antiga ou acesso bloqueado → null.
 * Datas que já passaram são descartadas (o resto do formulário continua).
 */
export function lerFormConexoes(storage: Armazenamento | null | undefined, hoje: string): FormConexoes | null {
  try {
    const raw = storage?.getItem(CHAVE_FORM_CONEXOES);
    if (!raw) return null;
    const x = JSON.parse(raw) as Record<string, unknown> | null;
    if (!x || typeof x !== "object" || x.v !== VERSAO_FORM) return null;
    const f = x.form as Record<string, unknown> | null;
    if (!f || typeof f !== "object") return null;
    const texto = (v: unknown) => (typeof v === "string" ? v : "");
    const dataIda = dataISOValida(texto(f.dataIda)) && texto(f.dataIda) >= hoje ? texto(f.dataIda) : "";
    const dataFim = dataIda && dataISOValida(texto(f.dataFim)) && texto(f.dataFim) >= dataIda ? texto(f.dataFim) : "";
    const dias = f.diasConexao === 0 || f.diasConexao === 1 || f.diasConexao === 2 ? f.diasConexao : 1;
    return {
      origens: listaIata(f.origens, MAX_ORIGENS_CONEXAO),
      destino: IATA.test(texto(f.destino)) ? texto(f.destino) : "",
      dataIda,
      dataFim,
      cabine: texto(f.cabine) || "economica",
      programas: Array.isArray(f.programas)
        ? f.programas.filter((p): p is string => typeof p === "string" && SLUG_PROGRAMA.test(p))
        : [],
      diasConexao: dias,
      modoHubs: f.modoHubs === "manual" ? "manual" : "auto",
      hubs: listaIata(f.hubs, MAX_HUBS),
    };
  } catch {
    return null;
  }
}

export function gravarFormConexoes(storage: Armazenamento | null | undefined, form: FormConexoes): void {
  try {
    storage?.setItem(CHAVE_FORM_CONEXOES, JSON.stringify({ v: VERSAO_FORM, form }));
  } catch {
    /* cota cheia ou armazenamento bloqueado: só não lembra o formulário */
  }
}

// ─── Destaque: melhor direto × melhor combinação ─────────────────────────────

/**
 * Melhor combinação com valor em R$: total completo (os dois trechos informam taxa) vence
 * total parcial; depois o menor total; empate → menos dias de conexão.
 */
export function melhorCombinacao(combinacoes: Combinacao[]): Combinacao | null {
  let melhor: Combinacao | null = null;
  for (const c of combinacoes) {
    if (c.custo_total_brl == null) continue;
    if (!melhor) { melhor = c; continue; }
    const faixa = (x: Combinacao) => (x.taxas_informadas ? 0 : 1);
    const m = melhor.custo_total_brl as number;
    if (
      faixa(c) < faixa(melhor)
      || (faixa(c) === faixa(melhor) && (c.custo_total_brl < m || (c.custo_total_brl === m && c.dias_conexao < melhor.dias_conexao)))
    ) {
      melhor = c;
    }
  }
  return melhor;
}

export interface Economia {
  /** Direto − conexão. Positivo = a conexão sai mais barata. */
  brl: number;
  /** Em relação ao direto; null se o direto não tiver valor positivo. */
  percentual: number | null;
}

/** Economia da conexão em relação ao direto; null se faltar algum dos valores. */
export function compararComDireto(diretoBrl: number | null | undefined, conexaoBrl: number | null | undefined): Economia | null {
  if (diretoBrl == null || conexaoBrl == null) return null;
  const brl = Math.round((diretoBrl - conexaoBrl) * 100) / 100;
  const percentual = diretoBrl > 0 ? Math.round((brl / diretoBrl) * 1000) / 10 : null;
  return { brl, percentual };
}

// ─── Horários: tempo de conexão no hub ───────────────────────────────────────

export type ClasseConexao = "ok" | "apertada" | "inviavel" | "sem_data";

export const ROTULO_CLASSE: Record<ClasseConexao, string> = {
  ok: "Boa",
  apertada: "Apertada",
  inviavel: "Inviável",
  sem_data: "Sem data",
};

/** "AAAA-MM-DD" + "HH:MM" → "AAAA-MM-DDTHH:MM" (horário local do aeroporto); null se faltar algo ou for inválido. */
export function momentoLocal(data: string | null | undefined, hora: string | null | undefined): string | null {
  if (!data || !hora || !dataISOValida(data) || !HORA.test(hora)) return null;
  return `${data}T${hora}`;
}

const ISO_LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/;

/** Minutos no relógio local desde uma referência fixa; o sufixo de fuso (se houver) é ignorado. */
function minutosNoRelogio(iso: string): number | null {
  const m = ISO_LOCAL.exec(iso);
  if (!m) return null;
  if (!dataISOValida(`${m[1]}-${m[2]}-${m[3]}`)) return null;
  const h = Number(m[4]);
  const min = Number(m[5]);
  if (h > 23 || min > 59) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, min) / 60_000;
}

/**
 * Minutos entre a chegada do trecho 1 e a partida do trecho 2 no mesmo aeroporto (o hub).
 * Os dois horários são locais desse aeroporto, sem fuso ou com o mesmo fuso: a conta é no relógio.
 * Negativo = o 2º voo sai antes da chegada do 1º. null se faltar horário ou data.
 */
export function minutosDeConexao(
  chegadaTrecho1: string | null | undefined,
  partidaTrecho2: string | null | undefined,
): number | null {
  if (!chegadaTrecho1 || !partidaTrecho2) return null;
  const chegada = minutosNoRelogio(chegadaTrecho1);
  const partida = minutosNoRelogio(partidaTrecho2);
  if (chegada == null || partida == null) return null;
  return partida - chegada;
}

/** ok ≥ 4 h; apertada de 2 h a 4 h; inviável < 2 h ou negativa; sem_data quando não dá para calcular. */
export function classificarConexao(minutos: number | null | undefined): ClasseConexao {
  if (minutos == null || !Number.isFinite(minutos)) return "sem_data";
  if (minutos >= CONEXAO_OK_MIN) return "ok";
  if (minutos >= CONEXAO_APERTADA_MIN) return "apertada";
  return "inviavel";
}

/** Chegada do voo no destino dele: data + horário locais do ÚLTIMO segmento. Sem data → null (sem adivinhar). */
export function chegadaDoVoo(trip: Trip): string | null {
  const ultimo = trip.segmentos[trip.segmentos.length - 1];
  return ultimo ? momentoLocal(ultimo.chegada_data, ultimo.chegada) : null;
}

/** Partida do voo: data + horário locais do PRIMEIRO segmento. Sem data → null. */
export function partidaDoVoo(trip: Trip): string | null {
  const primeiro = trip.segmentos[0];
  return primeiro ? momentoLocal(primeiro.partida_data, primeiro.partida) : null;
}

export interface ParConexao {
  trecho1: Trip;
  trecho2: Trip;
  /** Chegada do trecho 1 no hub ("AAAA-MM-DDTHH:MM"), se conhecida. */
  chegada: string | null;
  /** Partida do trecho 2 do hub, se conhecida. */
  partida: string | null;
  minutos: number | null;
  classe: ClasseConexao;
}

const ORDEM_CLASSE: Record<ClasseConexao, number> = { ok: 0, apertada: 1, sem_data: 2, inviavel: 3 };

/**
 * Todos os pares (voo do trecho 1, voo do trecho 2) com o tempo de conexão e a classe.
 * Ordem: ok, apertada, sem data, inviável. Em ok e apertada, menor espera primeiro;
 * nos inviáveis, os mais perto de dar certo primeiro (maior espera); sem data mantém a ordem da fonte.
 */
/**
 * Voos do dia que saem pelo preço da combinação (as milhas do trecho, com 1% de folga).
 * A fonte lista todos os voos do dia, inclusive os de 3 a 4 vezes mais pontos; a conexão
 * tem de ser conferida nos voos que custam o que a comparação somou. `outros` são os demais.
 * Nenhum voo no preço (a disponibilidade mudou desde a comparação) = `noPreco` vazio: os
 * voos mais caros nunca passam por voos da combinação.
 */
export function separarPorPreco(trips: Trip[], milhas: number): { noPreco: Trip[]; outros: Trip[] } {
  const limite = milhas * 1.01;
  return { noPreco: trips.filter((t) => t.milhas <= limite), outros: trips.filter((t) => t.milhas > limite) };
}

function ultimoVoo(t: Trip): string {
  return t.segmentos[t.segmentos.length - 1]?.numero_voo ?? t.id;
}

function primeiroVoo(t: Trip): string {
  return t.segmentos[0]?.numero_voo ?? t.id;
}

/**
 * Mesma ida (hub, data, programa e pontos do trecho 1) com o 2º voo mais dias depois, a mais
 * barata. Voo noturno para os EUA chega no dia seguinte: sem par viável no mesmo dia, é a
 * alternativa natural para o agente conferir.
 */
export function alternativaDiaSeguinte(atual: Combinacao, combinacoes: Combinacao[]): Combinacao | null {
  let melhor: Combinacao | null = null;
  for (const c of combinacoes) {
    if (c.hub !== atual.hub || c.data_ida !== atual.data_ida || c.dias_conexao <= atual.dias_conexao) continue;
    if (c.trecho1.programa !== atual.trecho1.programa || c.trecho1.milhas !== atual.trecho1.milhas) continue;
    if (c.trecho1.origem !== atual.trecho1.origem) continue;
    const total = c.custo_total_brl ?? Number.POSITIVE_INFINITY;
    const totalMelhor = melhor?.custo_total_brl ?? Number.POSITIVE_INFINITY;
    if (!melhor || total < totalMelhor || (total === totalMelhor && c.dias_conexao < melhor.dias_conexao)) melhor = c;
  }
  return melhor;
}

export function paresViaveis(tripsTrecho1: Trip[], tripsTrecho2: Trip[]): ParConexao[] {
  const pares: ParConexao[] = [];
  // Itinerários diferentes que chegam no mesmo voo ao hub viram um par só (o de menos pontos).
  const vistos = new Set<string>();
  const t1Ordenados = [...tripsTrecho1].sort((a, b) => a.milhas - b.milhas);
  const t2Ordenados = [...tripsTrecho2].sort((a, b) => a.milhas - b.milhas);
  for (const t1 of t1Ordenados) {
    const chegada = chegadaDoVoo(t1);
    for (const t2 of t2Ordenados) {
      const partida = partidaDoVoo(t2);
      const chave = `${ultimoVoo(t1)}|${chegada}|${primeiroVoo(t2)}|${partida}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      const minutos = minutosDeConexao(chegada, partida);
      pares.push({ trecho1: t1, trecho2: t2, chegada, partida, minutos, classe: classificarConexao(minutos) });
    }
  }
  return pares.sort((a, b) => {
    const porClasse = ORDEM_CLASSE[a.classe] - ORDEM_CLASSE[b.classe];
    if (porClasse !== 0) return porClasse;
    if (a.minutos == null || b.minutos == null) return 0;
    return a.classe === "inviavel" ? b.minutos - a.minutos : a.minutos - b.minutos;
  });
}

/** 255 → "4h 15min"; 240 → "4h"; 45 → "45min"; negativo usa o valor absoluto. */
export function formatarDuracao(minutos: number): string {
  const total = Math.abs(Math.round(minutos));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}min`;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

/** Texto da espera no hub: "4h 15min de espera", "2º voo sai 1h antes da chegada" ou "confira o horário no site". */
export function descreverEspera(minutos: number | null): string {
  if (minutos == null) return "confira o horário no site";
  if (minutos < 0) return `2º voo sai ${formatarDuracao(minutos)} antes da chegada`;
  return `${formatarDuracao(minutos)} de espera`;
}

export interface ResumoVoo {
  /** "HH:MM" local de partida do primeiro segmento. */
  partida: string | null;
  /** "HH:MM" local de chegada do último segmento. */
  chegada: string | null;
  /** Dias entre a data de partida e a de chegada (1 = chega no dia seguinte); null sem as datas. */
  diasDepois: number | null;
  /** Números de voo de cada segmento, na ordem. */
  voos: string[];
  /** Aeroportos de escala (onde o voo para antes do destino). */
  escalas: string[];
}

export function resumoVoo(trip: Trip): ResumoVoo {
  const segs = trip.segmentos;
  const primeiro = segs[0];
  const ultimo = segs[segs.length - 1];
  const dataPartida = primeiro?.partida_data;
  const dataChegada = ultimo?.chegada_data;
  return {
    partida: primeiro?.partida ?? null,
    chegada: ultimo?.chegada ?? null,
    diasDepois: dataPartida && dataChegada && dataISOValida(dataPartida) && dataISOValida(dataChegada)
      ? diasEntre(dataPartida, dataChegada)
      : null,
    voos: segs.map((s) => s.numero_voo).filter((n): n is string => !!n),
    escalas: segs.slice(0, -1).map((s) => s.destino),
  };
}
