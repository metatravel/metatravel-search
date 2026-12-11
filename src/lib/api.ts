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
}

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
  taxas_valor: number;
  taxas_brl: number | null;
  cotacao_milheiro_brl: number | null;
  custo_total_brl: number | null;
  link_reserva: string | null;
  fonte: string;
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
export async function buscarAeroportos(q: string): Promise<Aeroporto[]> {
  if (!q.trim()) return [];
  const res = await fetch(`${API_BASE}/airports?q=${encodeURIComponent(q)}`);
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
  partida: string | null;
  chegada: string | null;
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
): Promise<Trip[]> {
  const params = new URLSearchParams({ origem, destino, data, cabine, programa });
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`${API_BASE}/trips?${params}`, { headers: authHeaders });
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

export async function adminRegistrarCotacao(programaId: number, valorBrl: number): Promise<CotacaoHistorico> {
  const res = await adminFetch(`/admin/programas/${programaId}/cotacao`, {
    method: "POST",
    body: JSON.stringify({ valor_brl: valorBrl }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function adminHistoricoCotacoes(programaId: number): Promise<CotacaoHistorico[]> {
  const res = await adminFetch(`/admin/programas/${programaId}/cotacoes`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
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

    return res.json();
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("A busca demorou demais. Tente novamente.");
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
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
