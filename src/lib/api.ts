import { supabase } from "@/integrations/supabase/client";
/** Mensagem legível de qualquer erro capturado (Error, string ou objeto desconhecido). */
export function mensagemErro(err: unknown, padrao: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return padrao;
}

const API_BASE = `${import.meta.env.VITE_API_URL || ""}/api`;

/** Converte uma resposta de erro da API em mensagem legível (detail do FastAPI). */
export async function lerErro(res: Response): Promise<string> {
  const texto = await res.text().catch(() => "");
  try {
    const json = JSON.parse(texto);
    const d = json?.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) return d.map((e: unknown) => (e && typeof e === "object" && "msg" in e ? String((e as { msg: unknown }).msg) : JSON.stringify(e))).join("; ");
  } catch {
    /* não era JSON */
  }
  if (res.status === 401) return "Faça login para continuar.";
  if (res.status === 403) return "Sua conta não tem permissão para esta ação.";
  if (res.status === 429) return "Muitas buscas. Aguarde 1 minuto e tente novamente.";
  return texto || `Erro ${res.status}`;
}

/** Erro de resposta da API, com o status HTTP para a tela tratar casos como 429. */
export class ErroApi extends Error {
  status: number;
  /** Segundos do cabeçalho Retry-After (a cota da fonte manda; o limite por minuto não). */
  retryAfterS: number | null;
  constructor(message: string, status: number, retryAfterS: number | null = null) {
    super(message);
    this.name = "ErroApi";
    this.status = status;
    this.retryAfterS = retryAfterS;
  }
}

/** 429 da cota diária da fonte (com Retry-After), diferente do limite de buscas por minuto. */
export function ehCotaEsgotada(err: unknown): boolean {
  return err instanceof ErroApi && err.status === 429 && err.retryAfterS != null;
}

function retryAfter(res: Response): number | null {
  const n = Number(res.headers.get("Retry-After"));
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) {
    return { Authorization: `Bearer ${token}` };
  }
  return {};
}

export interface Programa {
  slug: string;
  nome: string;
  cotacao_milheiro_brl: number | null;
  ativo: boolean;
  /** Cotação vigente do milheiro (R$ por 1.000) e desde quando vale, como a API pública devolve. */
  cotacao_atual_brl?: number | string | null;
  cotacao_vigente_desde?: string | null;
}

/**
 * Oferta já normalizada: os campos Decimal do backend (que o Pydantic serializa como texto,
 * ex. "1364.45") chegam aqui como number, ou null quando o backend manda null.
 */
export interface Oferta {
  origem: string;
  destino: string;
  data_ida: string;
  data_volta: string | null;
  cia_aerea: string;
  cabine: string;
  paradas: number;
  duracao_minutos: number | null;
  programa: string;
  milhas: number;
  taxas_moeda: string;
  /** false: a fonte não informa a taxa deste programa (ex.: Livelo); o total em R$ não inclui taxa. */
  taxas_informadas?: boolean;
  taxas_valor: number;
  taxas_brl: number | null;
  cotacao_milheiro_brl: number | null;
  custo_total_brl: number | null;
  link_reserva: string | null;
  fonte: string;
  /** true: tarifa de parceiro da Azul estimada (não vista pela fonte); o link leva ao Azul Pelo Mundo. */
  estimada?: boolean;
  /** true: origem e destino em países diferentes. */
  internacional?: boolean;
  /** Cias com vaga nesta cabine segundo a fonte; na estimada, a cia parceira (UA ou CM). */
  cias_operadoras?: string[] | null;
  /** "ida" = origem→destino; "volta" = destino→origem (só em buscas de ida e volta). */
  sentido: "ida" | "volta";
  /** Quando a fonte viu a disponibilidade pela última vez. */
  atualizado_em: string;
  // Campos CPM (Duffel)
  preco_cash_brl: number | null;
  preco_cash_moeda: string | null;
  valor_milha_brl: number | null;
  valor_milheiro_brl: number | null;
  economia_brl: number | null;
  economia_percentual: number | null;
  qualidade_resgate: string | null;
}

/** Campos Decimal da Oferta no backend (`app/schemas/oferta.py`). */
const CAMPOS_DECIMAIS = [
  "taxas_valor", "taxas_brl", "cotacao_milheiro_brl", "custo_total_brl", "preco_cash_brl",
  "valor_milha_brl", "valor_milheiro_brl", "economia_brl", "economia_percentual",
] as const;

/** "1364.45" → 1364.45; null/""/inválido → null. */
export function paraNumero(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Converte os Decimal que chegam como texto. `taxas_valor` não é opcional no backend: ausente vira 0. */
export function normalizarOferta(bruta: unknown): Oferta {
  const o = { ...(bruta as Record<string, unknown>) };
  for (const campo of CAMPOS_DECIMAIS) o[campo] = paraNumero(o[campo]);
  if (o.taxas_valor == null) o.taxas_valor = 0;
  return o as unknown as Oferta;
}

export interface BuscaResponse {
  origem: string;
  destino: string;
  data_ida: string;
  data_fim?: string | null;
  data_volta: string | null;
  data_volta_fim?: string | null;
  cabine: string;
  total: number;
  cache_hit: boolean;
  /** Fontes de disponibilidade consultadas nesta busca. */
  fontes_consultadas: string[];
  /** Fontes que não responderam: o resultado pode estar incompleto. */
  fontes_com_falha: string[];
  /** Fontes com mais resultados do que o limite buscado: reduza o intervalo. */
  fontes_truncadas?: string[];
  ofertas: Oferta[];
}

export interface BuscaRequest {
  origem: string;
  destino: string;
  data_ida: string;
  /** Fim do intervalo de datas de ida (inclusive). Vazio = só data_ida. Máximo 121 dias. */
  data_fim?: string;
  /** Data da volta: preenchida, a API pesquisa também destino→origem. */
  data_volta?: string;
  /** Fim do intervalo da volta (inclusive). */
  data_volta_fim?: string;
  cabine: string;
  adultos?: number;
  programas?: string[];
}

// ── Aeroportos (autocomplete) ─────────────────────────────────────────────────

export interface Aeroporto {
  iata: string;
  name: string;
  city: string;
  country: string;
}

/** Autocomplete de aeroportos por IATA, cidade ou nome. Falha vira lista vazia (o campo aceita IATA digitado). */
export async function buscarAeroportos(q: string, signal?: AbortSignal): Promise<Aeroporto[]> {
  if (!q.trim()) return [];
  const res = await fetch(`${API_BASE}/airports?q=${encodeURIComponent(q)}`, { signal });
  if (!res.ok) return [];
  return res.json();
}

export async function fetchProgramas(): Promise<Programa[]> {
  const res = await fetch(`${API_BASE}/programas`);
  if (!res.ok) throw new Error("Erro ao carregar programas");
  return res.json();
}

// ── Admin ────────────────────────────────────────────────────────────────────

export interface ProgramaAdmin {
  id: number;
  slug: string;
  nome: string;
  moeda_taxas_default: string;
  ativo: boolean;
  cotacao_atual_brl: number | null;
  cotacao_vigente_desde: string | null;
  /** De onde veio a cotação atual ("seed", "manual" ou o nome do site). */
  cotacao_fonte?: string | null;
}

export interface CotacaoHistorico {
  id: number;
  programa_id: number;
  valor_brl: number;
  vigente_desde: string;
  fonte: string;
}

async function adminFetch(path: string, init?: RequestInit): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });
}

// ── Trips ─────────────────────────────────────────────────────────────────────

export interface Segmento {
  origem: string;
  destino: string;
  /** "HH:MM", horário local do aeroporto de origem do segmento. */
  partida: string | null;
  /** "HH:MM", horário local do aeroporto de destino do segmento. */
  chegada: string | null;
  /** "AAAA-MM-DD" local da partida (opcional: respostas antigas não trazem). */
  partida_data?: string | null;
  /** "AAAA-MM-DD" local da chegada; voo noturno chega no dia seguinte. */
  chegada_data?: string | null;
  numero_voo: string | null;
  duracao_minutos: number | null;
  layover_minutos?: number | null;
  escala: boolean;
  aeronave?: string | null;
}

export interface Trip {
  id: string;
  origem: string;
  destino: string;
  data: string;
  cabine: string;
  milhas: number;
  taxas_valor: number;
  taxas_moeda: string;
  /** false: a fonte não informa a taxa deste programa (ex.: Livelo); o total em R$ não inclui taxa. */
  taxas_informadas?: boolean;
  paradas: number;
  duracao_minutos: number | null;
  segmentos: Segmento[];
  link_reserva: string | null;
  assentos?: number | null;
  airlines?: string[];
  carriers?: Record<string, string>;
  source?: string | null;
  distancia_milhas?: number | null;
  direto?: boolean;
  booking_links?: { label: string; link: string; primary: boolean }[];
}

export async function fetchTrips(
  origem: string,
  destino: string,
  data: string,
  cabine: string,
  programa: string,
  signal?: AbortSignal,
): Promise<Trip[]> {
  const params = new URLSearchParams({ origem, destino, data, cabine, programa });
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`${API_BASE}/trips?${params}`, { headers: authHeaders, signal });
  if (!res.ok) throw new Error(await lerErro(res));
  return res.json();
}

// ── Histórico ─────────────────────────────────────────────────────────────────

export interface BuscaLogItem {
  id: number;
  origem: string;
  destino: string;
  data_ida: string;
  data_volta: string | null;
  cabine: string;
  total_ofertas: number;
  criado_em: string;
  /** Há resultado guardado (30 dias) para reabrir sem consultar a fonte. */
  tem_resultado?: boolean;
}

export interface BuscasResponse {
  total: number;
  pagina: number;
  por_pagina: number;
  items: BuscaLogItem[];
}

export async function minhasBuscas(pagina = 1, porPagina = 30): Promise<BuscasResponse> {
  const authHeaders = await getAuthHeaders();
  const params = new URLSearchParams({ pagina: String(pagina), por_pagina: String(porPagina) });
  const res = await fetch(`${API_BASE}/buscas/minhas?${params}`, { headers: authHeaders });
  if (!res.ok) throw new Error(await lerErro(res));
  return res.json();
}

export interface ResultadoSalvo {
  busca_id: number;
  salvo_em: string;
  resposta: BuscaResponse;
}

/** Resultado guardado de uma busca do próprio usuário (não gasta cota da fonte). */
export async function resultadoSalvo(buscaId: number): Promise<ResultadoSalvo> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`${API_BASE}/buscas/${buscaId}/resultado`, { headers: authHeaders });
  if (!res.ok) throw new Error(await lerErro(res));
  const dados: ResultadoSalvo = await res.json();
  // Mesma normalização da busca ao vivo (decimais chegam como texto no JSON).
  return { ...dados, resposta: { ...dados.resposta, ofertas: (dados.resposta.ofertas ?? []).map(normalizarOferta) } };
}

export async function adminListarProgramas(): Promise<ProgramaAdmin[]> {
  const res = await adminFetch("/admin/programas");
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text().catch(() => "")}`);
  return res.json();
}

export async function adminCriarPrograma(body: { slug: string; nome: string; moeda_taxas_default?: string }): Promise<ProgramaAdmin> {
  const res = await adminFetch("/admin/programas", { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function adminAtualizarPrograma(id: number, body: { nome?: string; ativo?: boolean }): Promise<ProgramaAdmin> {
  const res = await adminFetch(`/admin/programas/${id}`, { method: "PATCH", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function adminDeletarPrograma(id: number): Promise<void> {
  const res = await adminFetch(`/admin/programas/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await res.text());
}

export async function adminRegistrarCotacao(programaId: number, valorBrl: number, fonte?: string): Promise<CotacaoHistorico> {
  const corpo: { valor_brl: number; fonte?: string } = { valor_brl: valorBrl };
  if (fonte?.trim()) corpo.fonte = fonte.trim();
  const res = await adminFetch(`/admin/programas/${programaId}/cotacao`, {
    method: "POST",
    body: JSON.stringify(corpo),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function adminHistoricoCotacoes(programaId: number): Promise<CotacaoHistorico[]> {
  const res = await adminFetch(`/admin/programas/${programaId}/cotacoes`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

// ── Azul Pelo Mundo: pontos da tarifa de parceiro (Administração) ────────────

export interface TarifaAzul {
  id: number;
  /** UA (United) ou CM (Copa). */
  cia: string;
  /** Aeroporto (IATA, ex.: PTY) ou país inteiro (ISO, ex.: US). */
  destino: string;
  cabine: "economica" | "executiva";
  pontos: number;
  atualizado_em: string;
}

export async function adminListarTarifasAzul(): Promise<TarifaAzul[]> {
  const res = await adminFetch("/admin/tarifas-azul");
  if (!res.ok) throw new Error(await lerErro(res));
  return res.json();
}

export async function adminSalvarTarifaAzul(
  body: Pick<TarifaAzul, "cia" | "destino" | "cabine" | "pontos">,
): Promise<TarifaAzul> {
  const res = await adminFetch("/admin/tarifas-azul", { method: "PUT", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(await lerErro(res));
  return res.json();
}

export async function adminRemoverTarifaAzul(id: number): Promise<void> {
  const res = await adminFetch(`/admin/tarifas-azul/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await lerErro(res));
}

export async function buscarPassagens(body: BuscaRequest): Promise<BuscaResponse> {
  const authHeaders = await getAuthHeaders();
  const controller = new AbortController();
  // A API pode levar até 60 s (fontes paginadas + ida e volta); o navegador espera um pouco mais.
  const timeout = setTimeout(() => controller.abort(), 65_000);

  try {
    const res = await fetch(`${API_BASE}/busca`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...authHeaders,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(await lerErro(res));
    }

    const dados = (await res.json()) as BuscaResponse;
    return { ...dados, ofertas: (dados.ofertas ?? []).map(normalizarOferta) };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("A busca demorou demais. Tente novamente.");
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

// ── Explorar destinos ─────────────────────────────────────────────────────────

export interface AeroportoRegiao {
  iata: string;
  cidade: string;
  pais: string;
}

export interface Regiao {
  slug: string;
  nome: string;
  aeroportos: AeroportoRegiao[];
}

export interface ExplorarRequest {
  /** 1 a 3 IATA. */
  origens: string[];
  /** Slug da região. Exatamente um entre `regiao` e `destinos`. */
  regiao?: string;
  /** 1 a 30 IATA. */
  destinos?: string[];
  data_ida: string;
  /** Fim do período (inclusive), no máximo 121 dias. */
  data_fim: string;
  cabine: string;
  /** Vazio = todos os programas. */
  programas?: string[];
}

export interface MelhorPorData {
  data: string;
  melhor: Oferta;
}

export interface DestinoResumo {
  destino: string;
  cidade: string | null;
  pais: string | null;
  /** Oferta de menor custo_total_brl no período; null se nenhuma tem valor em R$. */
  melhor: Oferta | null;
  datas_com_disponibilidade: number;
  programas: string[];
  /** Menor oferta de cada data com disponibilidade, ordenado por data. */
  por_data: MelhorPorData[];
}

export interface ExplorarResponse {
  origens: string[];
  regiao: string | null;
  destinos_consultados: string[];
  data_ida: string;
  data_fim: string;
  cabine: string;
  cache_hit: boolean;
  fontes_consultadas: string[];
  fontes_com_falha: string[];
  fontes_truncadas: string[];
  /** Consultas restantes na cota diária da fonte; null se desconhecido. */
  cota_restante: number | null;
  destinos: DestinoResumo[];
}

let _programasPromise: Promise<Programa[]> | null = null;

/** Programas ativos (público). Fica em cache na aba; falha libera nova tentativa. */
export function programasAtivos(): Promise<Programa[]> {
  if (!_programasPromise) {
    const p = (async () => {
      const res = await fetch(`${API_BASE}/programas`);
      if (!res.ok) throw new ErroApi(await lerErro(res), res.status);
      const lista = (await res.json()) as Programa[];
      return lista.filter((prog) => prog.ativo !== false);
    })();
    _programasPromise = p;
    p.catch(() => { if (_programasPromise === p) _programasPromise = null; });
  }
  return _programasPromise;
}

let _regioesPromise: Promise<Regiao[]> | null = null;

/** Regiões curadas (público, sem auth). Lista estática: fica em cache na aba; falha libera nova tentativa. */
export function regioes(): Promise<Regiao[]> {
  if (!_regioesPromise) {
    const p = (async () => {
      const res = await fetch(`${API_BASE}/regioes`);
      if (!res.ok) throw new ErroApi(await lerErro(res), res.status);
      return (await res.json()) as Regiao[];
    })();
    _regioesPromise = p;
    p.catch(() => { if (_regioesPromise === p) _regioesPromise = null; });
  }
  return _regioesPromise;
}

/** Tempo máximo de espera do navegador: o backend tem orçamento de 45 s e a função, 60 s. */
export const EXPLORAR_TIMEOUT_MS = 60_000;

/**
 * Ranking de destinos pelo menor custo no período. Exige login (Bearer).
 * `signal` permite cancelar pela tela; o tempo limite de 60 s (que já inclui obter a sessão)
 * vira erro legível.
 * Cancelamento pelo chamador propaga o AbortError original.
 */
/** Rejeita com AbortError assim que o sinal for abortado, mesmo que `p` ainda não tenha terminado. */
function comAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const aoAbortar = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", aoAbortar, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", aoAbortar));
  });
}

function normalizarExplorar(dados: ExplorarResponse): ExplorarResponse {
  return {
    ...dados,
    destinos: (dados.destinos ?? []).map((d) => ({
      ...d,
      melhor: d.melhor ? normalizarOferta(d.melhor) : null,
      por_data: (d.por_data ?? []).map((p) => ({ ...p, melhor: normalizarOferta(p.melhor) })),
    })),
  };
}

/**
 * POST autenticado com prazo de EXPLORAR_TIMEOUT_MS (que já inclui obter a sessão) e cancelamento
 * pela tela. Resposta de erro vira ErroApi com o status (429, 422, 504...) e a mensagem do backend;
 * prazo estourado vira ErroApi(mensagemPrazo, 0); cancelamento pelo chamador propaga o AbortError.
 */
async function postComPrazo(caminho: string, body: unknown, mensagemPrazo: string, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  let expirou = false;
  const timeout = setTimeout(() => { expirou = true; controller.abort(); }, EXPLORAR_TIMEOUT_MS);
  const repassarCancelamento = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", repassarCancelamento, { once: true });
  }

  try {
    // A sessão (que pode renovar o token pela rede) entra no mesmo prazo e no mesmo cancelamento.
    const authHeaders = await comAbort(getAuthHeaders(), controller.signal);
    const res = await fetch(`${API_BASE}${caminho}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new ErroApi(await lerErro(res), res.status, retryAfter(res));
    }
    return await res.json();
  } catch (err: unknown) {
    // DOMException nem sempre é `instanceof Error` (ex.: jsdom); o nome basta.
    if ((err as { name?: unknown } | null)?.name === "AbortError" && expirou) {
      throw new ErroApi(mensagemPrazo, 0);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", repassarCancelamento);
  }
}

export async function explorar(body: ExplorarRequest, signal?: AbortSignal): Promise<ExplorarResponse> {
  const dados = await postComPrazo(
    "/explorar", body,
    "A exploração passou de 60 s sem resposta. Tente um período menor ou menos destinos.",
    signal,
  );
  return normalizarExplorar(dados as ExplorarResponse);
}

// ── Conexões (bilhete separado) ───────────────────────────────────────────────

/** Até quantos dias depois da partida do 1º voo o 2º pode sair: 0, 1 (padrão) ou 2. */
export type DiasConexao = 0 | 1 | 2;

export interface ConexoesRequest {
  /** 1 a 3 IATA, sem repetidos. */
  origens: string[];
  /** 1 IATA, diferente das origens. */
  destino: string;
  data_ida: string;
  /** Opcional; padrão = data_ida; no máximo data_ida + 6 dias. */
  data_fim?: string;
  cabine: string;
  /** Vazio = todos os programas. */
  programas?: string[];
  /** Vazio = automático (região do destino); até 30 IATA, sem destino nem origens. */
  hubs?: string[];
  dias_conexao: DiasConexao;
}

export interface HubConexao {
  iata: string;
  cidade: string | null;
  pais: string | null;
}

export interface Combinacao {
  hub: string;
  /** Data de partida do trecho 1. */
  data_ida: string;
  /** 0 = 2º trecho no mesmo dia; 1 ou 2 = dias depois da partida do 1º. */
  dias_conexao: number;
  trecho1: Oferta;
  trecho2: Oferta;
  /** Soma dos dois trechos; null se algum não tiver valor em R$. */
  custo_total_brl: number | null;
  /** Os dois trechos informam taxa. */
  taxas_informadas: boolean;
  direto_mesmo_dia_brl: number | null;
  /** Direto do mesmo dia − total; negativo = conexão mais cara. */
  economia_brl: number | null;
  economia_percentual: number | null;
}

export interface ConexoesResponse {
  origens: string[];
  destino: string;
  data_ida: string;
  data_fim: string;
  cabine: string;
  dias_conexao: number;
  hubs: HubConexao[];
  /** Melhor direto de cada data com disponibilidade. */
  direto_por_data: Oferta[];
  /** Melhor direto da janela. */
  melhor_direto: Oferta | null;
  combinacoes: Combinacao[];
  fontes_com_falha: string[];
  cache_hit: boolean;
  cota_restante: number | null;
  /** A fonte devolveu mais do que foi possível ler: algumas combinações podem faltar. */
  truncado: boolean;
  /** Ofertas que a fonte não vê há mais de 14 dias, deixadas fora da comparação. */
  antigas_descartadas: number;
}

/** Decimais chegam como texto ("2350.00"); ofertas passam pelo mesmo normalizador da busca. */
export function normalizarConexoes(bruta: unknown): ConexoesResponse {
  const d = (bruta ?? {}) as Record<string, unknown>;
  const lista = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
  return {
    ...(d as unknown as ConexoesResponse),
    hubs: lista(d.hubs) as HubConexao[],
    direto_por_data: lista(d.direto_por_data).map(normalizarOferta),
    melhor_direto: d.melhor_direto ? normalizarOferta(d.melhor_direto) : null,
    combinacoes: lista(d.combinacoes).map((bruto) => {
      const c = bruto as Record<string, unknown>;
      return {
        ...(c as unknown as Combinacao),
        trecho1: normalizarOferta(c.trecho1),
        trecho2: normalizarOferta(c.trecho2),
        custo_total_brl: paraNumero(c.custo_total_brl),
        direto_mesmo_dia_brl: paraNumero(c.direto_mesmo_dia_brl),
        economia_brl: paraNumero(c.economia_brl),
        economia_percentual: paraNumero(c.economia_percentual),
      };
    }),
    fontes_com_falha: lista(d.fontes_com_falha) as string[],
    cota_restante: paraNumero(d.cota_restante),
    truncado: d.truncado === true,
    antigas_descartadas: paraNumero(d.antigas_descartadas) ?? 0,
  };
}

/** Direto × dois bilhetes (POST /api/conexoes). Mesmas regras de login, cota, prazo e cancelamento do explorar. */
export async function buscarConexoes(body: ConexoesRequest, signal?: AbortSignal): Promise<ConexoesResponse> {
  const dados = await postComPrazo(
    "/conexoes", body,
    "A comparação passou de 60 s sem resposta. Tente uma janela menor ou menos hubs.",
    signal,
  );
  return normalizarConexoes(dados);
}

/**
 * Executa tarefas assíncronas com no máximo `limite` em paralelo e, se
 * `espacamentoMs` for dado, nunca inicia duas tarefas com menos de esse
 * intervalo entre si. Com 2.000 ms ficam no máximo 30 inícios por minuto,
 * que é o limite da API por usuário logado.
 */
// Último início agendado, compartilhado entre chamadas de emFila nesta aba:
// duas buscas seguidas continuam respeitando o espaçamento.
let _ultimoInicioAgendado = 0;

export async function emFila<T>(
  tarefas: (() => Promise<T>)[],
  limite: number,
  aoConcluir?: (feitas: number, total: number) => void,
  espacamentoMs = 0,
): Promise<PromiseSettledResult<T>[]> {
  const resultados: PromiseSettledResult<T>[] = new Array(tarefas.length);
  let proxima = 0;
  let feitas = 0;
  const esperarVez = async () => {
    if (!espacamentoMs) return;
    const agora = Date.now();
    const proximoInicio = Math.max(agora, _ultimoInicioAgendado + espacamentoMs);
    _ultimoInicioAgendado = proximoInicio;
    if (proximoInicio > agora) await new Promise((r) => setTimeout(r, proximoInicio - agora));
  };
  const executor = async () => {
    while (proxima < tarefas.length) {
      const i = proxima++;
      await esperarVez();
      try {
        resultados[i] = { status: "fulfilled", value: await tarefas[i]() };
      } catch (reason) {
        resultados[i] = { status: "rejected", reason };
      }
      feitas++;
      aoConcluir?.(feitas, tarefas.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limite, tarefas.length) }, executor));
  return resultados;
}
