// Último resultado do Explorar guardado na aba (sessionStorage), com validação na leitura:
// o conteúdo pode ser de uma versão antiga da tela, estar incompleto ou corrompido.
import type { DestinoResumo, ExplorarResponse, MelhorPorData, Oferta } from "@/lib/api";
import { MAX_PROGRAMAS, SLUG_PROGRAMA, type FormExplorar } from "@/lib/explorar";

export const CHAVE_SALVO = "mt_explorar_ultimo";
export const VERSAO_SALVO = 1;
export const VALIDADE_SALVO_MS = 60 * 60 * 1000;

export interface Salvo {
  v: typeof VERSAO_SALVO;
  form: FormExplorar;
  resultado: ExplorarResponse | null;
  salvoEm: number;
}

type Armazenamento = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const ehObjeto = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const ehTexto = (x: unknown): x is string => typeof x === "string";
const ehNumero = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const ehNumeroOuNulo = (x: unknown) => x === null || ehNumero(x);
const ehTextoOuNulo = (x: unknown) => x === null || ehTexto(x);
const ehListaDeTexto = (x: unknown): x is string[] => Array.isArray(x) && x.every(ehTexto);

const DECIMAIS_OFERTA = [
  "taxas_brl", "cotacao_milheiro_brl", "custo_total_brl", "preco_cash_brl",
  "valor_milha_brl", "valor_milheiro_brl", "economia_brl", "economia_percentual",
] as const;

function ofertaValida(x: unknown): x is Oferta {
  if (!ehObjeto(x)) return false;
  return ehTexto(x.origem) && ehTexto(x.destino) && ehTexto(x.data_ida) && ehTexto(x.cabine)
    && ehTexto(x.programa) && ehTexto(x.taxas_moeda) && ehTexto(x.atualizado_em)
    && ehNumero(x.milhas) && ehNumero(x.paradas) && ehNumero(x.taxas_valor)
    && DECIMAIS_OFERTA.every((c) => ehNumeroOuNulo(x[c]))
    // Opcional (respostas anteriores à Livelo não têm); quando vem, precisa ser booleano.
    && (x.taxas_informadas === undefined || typeof x.taxas_informadas === "boolean");
}

function porDataValida(x: unknown): x is MelhorPorData {
  return ehObjeto(x) && ehTexto(x.data) && ofertaValida(x.melhor);
}

function destinoValido(x: unknown): x is DestinoResumo {
  if (!ehObjeto(x)) return false;
  return ehTexto(x.destino) && ehTextoOuNulo(x.cidade ?? null) && ehTextoOuNulo(x.pais ?? null)
    && (x.melhor === null || ofertaValida(x.melhor))
    && ehNumero(x.datas_com_disponibilidade)
    && ehListaDeTexto(x.programas)
    && Array.isArray(x.por_data) && x.por_data.every(porDataValida);
}

export function respostaValida(x: unknown): x is ExplorarResponse {
  if (!ehObjeto(x)) return false;
  return ehListaDeTexto(x.origens) && ehTextoOuNulo(x.regiao ?? null)
    && ehListaDeTexto(x.destinos_consultados)
    && ehTexto(x.data_ida) && ehTexto(x.data_fim) && ehTexto(x.cabine)
    && typeof x.cache_hit === "boolean"
    && ehListaDeTexto(x.fontes_consultadas) && ehListaDeTexto(x.fontes_com_falha) && ehListaDeTexto(x.fontes_truncadas)
    && ehNumeroOuNulo(x.cota_restante ?? null)
    && Array.isArray(x.destinos) && x.destinos.every(destinoValido);
}

/** `programas` é opcional (formulários salvos antes do filtro não têm); quando vem, slugs válidos e sem repetidos. */
function programasValidos(x: unknown): boolean {
  if (x === undefined) return true;
  return ehListaDeTexto(x) && x.length <= MAX_PROGRAMAS && x.every((s) => SLUG_PROGRAMA.test(s))
    && new Set(x).size === x.length;
}

export function formValido(x: unknown): x is FormExplorar {
  if (!ehObjeto(x)) return false;
  return ehListaDeTexto(x.origens) && (x.modo === "regiao" || x.modo === "destinos")
    && ehTexto(x.regiao) && ehListaDeTexto(x.destinos)
    && ehTexto(x.dataInicio) && ehTexto(x.dataFim) && ehTexto(x.cabine)
    && programasValidos(x.programas);
}

/** Valida o texto guardado. Devolve null para JSON quebrado, versão antiga, vencido ou incompleto. */
export function interpretarSalvo(raw: string | null, agora: number): Salvo | null {
  if (!raw) return null;
  let x: unknown;
  try { x = JSON.parse(raw); } catch { return null; }
  if (!ehObjeto(x) || x.v !== VERSAO_SALVO) return null;
  if (!ehNumero(x.salvoEm)) return null;
  const idade = agora - x.salvoEm;
  if (idade < 0 || idade > VALIDADE_SALVO_MS) return null;
  if (!formValido(x.form)) return null;
  if (x.resultado !== null && !respostaValida(x.resultado)) return null;
  const form: FormExplorar = { ...x.form, programas: x.form.programas ?? [] };
  return { v: VERSAO_SALVO, form, resultado: x.resultado as ExplorarResponse | null, salvoEm: x.salvoEm };
}

/** Lê e valida; se o que estava guardado não serve, apaga a chave. Storage indisponível = nada salvo. */
export function restaurarSalvo(storage: Armazenamento | null | undefined, agora = Date.now()): Salvo | null {
  if (!storage) return null;
  let raw: string | null = null;
  try { raw = storage.getItem(CHAVE_SALVO); } catch { return null; }
  if (raw == null) return null;
  const salvo = interpretarSalvo(raw, agora);
  if (!salvo) {
    try { storage.removeItem(CHAVE_SALVO); } catch { /* sem storage: nada a limpar */ }
  }
  return salvo;
}

export function gravarSalvo(
  storage: Armazenamento | null | undefined,
  dados: { form: FormExplorar; resultado: ExplorarResponse | null },
  agora = Date.now(),
) {
  if (!storage) return;
  const salvo: Salvo = { v: VERSAO_SALVO, ...dados, salvoEm: agora };
  try { storage.setItem(CHAVE_SALVO, JSON.stringify(salvo)); } catch { /* cota cheia ou bloqueado: segue sem lembrar */ }
}

/** sessionStorage pode lançar só de ser acessado (site data bloqueado). */
export function sessaoDaAba(): Armazenamento | null {
  try { return window.sessionStorage; } catch { return null; }
}

// Destinos com o calendário aberto. Guardado à parte para o "Voltar" da Busca reabrir
// o Explorar do jeito que o usuário deixou (mesmo destino com as datas visíveis).
export const CHAVE_ABERTOS = "mt_explorar_abertos";
const IATA = /^[A-Z]{3}$/;

export function gravarAbertos(storage: Armazenamento | null | undefined, abertos: Iterable<string>) {
  if (!storage) return;
  try { storage.setItem(CHAVE_ABERTOS, JSON.stringify([...abertos])); } catch { /* segue sem lembrar */ }
}

/** Lê os destinos abertos; só devolve os que existem no resultado restaurado. */
export function lerAbertos(storage: Armazenamento | null | undefined, resultado: ExplorarResponse | null): Set<string> {
  if (!storage || !resultado) return new Set();
  let x: unknown;
  try { x = JSON.parse(storage.getItem(CHAVE_ABERTOS) ?? "[]"); } catch { return new Set(); }
  if (!Array.isArray(x)) return new Set();
  const existentes = new Set(resultado.destinos.map((d) => d.destino));
  return new Set(x.filter((i): i is string => typeof i === "string" && IATA.test(i) && existentes.has(i)));
}
