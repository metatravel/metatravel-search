// Regras de tela do Explorar destinos: validação do formulário, estimativa de consultas e ranking.
import type { DestinoResumo, ExplorarRequest, Oferta } from "@/lib/api";
import type { Cotacoes } from "@/lib/cotacoes";
import { dataISOValida, diasEntre } from "@/lib/datas";
import { datasDaFaixa, marcarMaisBaratos, type DiaCalendario } from "@/lib/melhorPreco";
import { compararOpcoes, computeTotalBrl, detalharTotal, ehParcial } from "@/lib/valor";

export const MAX_ORIGENS = 3;
export const MAX_DESTINOS = 30;
/** Período máximo, contando o primeiro e o último dia. */
export const MAX_DIAS_PERIODO = 121;
/** Como o backend fatia a consulta: grupos de destinos × janelas de datas. */
const GRUPO_DESTINOS = 15;
const JANELA_DIAS = 31;

const IATA = /^[A-Z]{3}$/;

export type ModoDestino = "regiao" | "destinos";

export interface FormExplorar {
  origens: string[];
  modo: ModoDestino;
  regiao: string;
  destinos: string[];
  dataInicio: string;
  dataFim: string;
  cabine: string;
  /** Slugs dos programas (ex.: "latam_pass"); vazio = todos. Vai para a fonte na consulta. */
  programas: string[];
}

export interface ProblemaForm {
  mensagem: string;
  /** "incompleto" = falta preencher (não vale alarde); "invalido" = conflito que o usuário precisa corrigir. */
  tipo: "incompleto" | "invalido";
}

/** Quantos dias o período tem, contando início e fim; 0 se incompleto ou invertido. */
export function diasNoPeriodo(inicio: string, fim: string): number {
  if (!dataISOValida(inicio) || !dataISOValida(fim)) return 0;
  const d = diasEntre(inicio, fim) + 1;
  return d > 0 ? d : 0;
}

/** Chamadas que o backend fará à fonte (grupos de 15 destinos × janelas de 31 dias). */
export function estimarConsultas(nDestinos: number, inicio: string, fim: string): number {
  const dias = diasNoPeriodo(inicio, fim);
  if (!nDestinos || !dias) return 0;
  return Math.ceil(nDestinos / GRUPO_DESTINOS) * Math.ceil(dias / JANELA_DIAS);
}

export function validarExplorar(f: FormExplorar, hoje: string): ProblemaForm | null {
  const incompleto = (mensagem: string): ProblemaForm => ({ mensagem, tipo: "incompleto" });
  const invalido = (mensagem: string): ProblemaForm => ({ mensagem, tipo: "invalido" });

  if (!f.origens.length) return incompleto("Informe ao menos uma origem.");
  if (f.origens.length > MAX_ORIGENS) return invalido(`Use no máximo ${MAX_ORIGENS} origens.`);
  const origemRuim = f.origens.find((o) => !IATA.test(o));
  if (origemRuim) return invalido(`Código de origem inválido: ${origemRuim}.`);

  if (f.modo === "regiao") {
    if (!f.regiao) return incompleto("Escolha uma região.");
  } else {
    if (!f.destinos.length) return incompleto("Informe ao menos um destino.");
    if (f.destinos.length > MAX_DESTINOS) return invalido(`Use no máximo ${MAX_DESTINOS} destinos.`);
    const destinoRuim = f.destinos.find((d) => !IATA.test(d));
    if (destinoRuim) return invalido(`Código de destino inválido: ${destinoRuim}.`);
    const repetido = f.destinos.find((d) => f.origens.includes(d));
    if (repetido) return invalido(`${repetido} está nas origens e nos destinos.`);
  }

  if (!f.dataInicio) return incompleto("Informe a data de início.");
  if (!dataISOValida(f.dataInicio)) return invalido("Data de início inválida.");
  if (f.dataInicio < hoje) return invalido("A data de início já passou.");
  if (!f.dataFim) return incompleto("Informe a data de fim.");
  if (!dataISOValida(f.dataFim)) return invalido("Data de fim inválida.");
  if (f.dataFim < f.dataInicio) return invalido("A data de fim precisa ser igual ou posterior ao início.");
  if (diasNoPeriodo(f.dataInicio, f.dataFim) > MAX_DIAS_PERIODO) {
    return invalido(`O período pode ter no máximo ${MAX_DIAS_PERIODO} dias.`);
  }
  if (!f.cabine) return incompleto("Escolha a cabine.");
  return null;
}

export function montarRequest(f: FormExplorar): ExplorarRequest {
  return {
    origens: f.origens,
    ...(f.modo === "regiao" ? { regiao: f.regiao } : { destinos: f.destinos }),
    data_ida: f.dataInicio,
    data_fim: f.dataFim,
    cabine: f.cabine,
    programas: f.programas ?? [],
  };
}

/** Mesmo formato aceito pelo backend: só a-z e _, até 40 caracteres. */
export const SLUG_PROGRAMA = /^[a-z_]{1,40}$/;
export const MAX_PROGRAMAS = 40;

/**
 * Rótulo do seletor de programas. `null` = todos; lista vazia = nenhum marcado;
 * 1 programa = o nome; mais = "N programas".
 */
export function rotuloProgramas(selecao: string[] | null, nome: (slug: string) => string): string {
  if (selecao === null) return "Todos";
  if (selecao.length === 0) return "Nenhum";
  if (selecao.length === 1) return nome(selecao[0]);
  return `${selecao.length} programas`;
}

/** Programas usados no resumo do resultado: até 3 nomes; acima disso, "N programas". Vazio = todos (nada a mostrar). */
export function resumoProgramas(slugs: string[], nome: (slug: string) => string): string {
  if (!slugs.length) return "";
  if (slugs.length <= 3) return slugs.map(nome).join(", ");
  return `${slugs.length} programas`;
}

function opcao(o: Oferta, cotacoes: Cotacoes | null) {
  return { total: computeTotalBrl(o, cotacoes), milhas: o.milhas, parcial: ehParcial(o) };
}

export interface DestinoRanking {
  resumo: DestinoResumo;
  /** Melhor oferta do período pelo total calculado na tela (mesma função da tabela da busca). */
  oferta: Oferta | null;
  total: number | null;
}

/**
 * Melhor oferta do destino. Recalcula com a mesma função da tabela (taxa estrangeira pelo câmbio
 * turismo da tela) para o ranking, o destaque e o calendário nunca discordarem do valor exibido.
 */
export function ofertaDestaque(d: DestinoResumo, cotacoes: Cotacoes | null): Oferta | null {
  const candidatas = d.por_data.map((p) => p.melhor).filter(Boolean);
  if (d.melhor) candidatas.push(d.melhor);
  if (!candidatas.length) return null;
  return candidatas.reduce((melhor, o) =>
    compararOpcoes(opcao(o, cotacoes), opcao(melhor, cotacoes)) < 0 ? o : melhor,
  );
}

/**
 * Ranking: destinos com total completo pelo total; depois os que só têm valor parcial
 * (taxa não informada); por fim os sem valor, por menor milhas (mesma regra do backend).
 */
export function ordenarDestinos(destinos: DestinoResumo[], cotacoes: Cotacoes | null): DestinoRanking[] {
  return destinos
    .map((resumo) => {
      const oferta = ofertaDestaque(resumo, cotacoes);
      return { resumo, oferta, total: oferta ? computeTotalBrl(oferta, cotacoes) : null };
    })
    .sort((a, b) => {
      if (!a.oferta && !b.oferta) return 0;
      if (!a.oferta) return 1;
      if (!b.oferta) return -1;
      return compararOpcoes(
        { total: a.total, milhas: a.oferta.milhas, parcial: ehParcial(a.oferta) },
        { total: b.total, milhas: b.oferta.milhas, parcial: ehParcial(b.oferta) },
      );
    });
}

/** Todas as datas do período para um destino, marcando as 5 mais baratas. */
export function diasDoDestino(
  d: DestinoResumo,
  intervalo: { inicio: string; fim: string },
  cotacoes: Cotacoes | null,
): DiaCalendario[] {
  const porData = new Map(d.por_data.map((p) => [p.data, p.melhor]));
  const dias: DiaCalendario[] = datasDaFaixa(intervalo, porData.keys()).map((data) => {
    const o = porData.get(data);
    if (!o) {
      return {
        data, status: "sem_disponibilidade", total: null, aproximado: false, parcial: false, milhas: null,
        programa: null, paradas: null, rota: null, atualizado_em: null, posicao: null,
      };
    }
    const total = computeTotalBrl(o, cotacoes);
    return {
      data,
      status: total != null ? "com_valor" : "sem_valor",
      total,
      aproximado: total != null && detalharTotal(o, cotacoes).isAproximado,
      parcial: total != null && ehParcial(o),
      milhas: o.milhas,
      programa: o.programa,
      paradas: o.paradas,
      rota: `${o.origem} → ${o.destino}`,
      atualizado_em: o.atualizado_em,
      posicao: null,
    };
  });
  marcarMaisBaratos(dias);
  return dias;
}

/** Link para a busca normal (fluxo "Refazer"): dispara a busca daquela rota e data. */
export function urlBusca(origem: string, destino: string, data: string, cabine: string): string {
  const params = new URLSearchParams({ origem, destino, dataIda: data, cabine });
  return `/busca?${params.toString()}`;
}

/** Estado de navegação que a Busca usa para mostrar o botão "Voltar ao Explorar". */
export const ESTADO_VEIO_DO_EXPLORAR = { de: "explorar" } as const;

export function veioDoExplorar(state: unknown): boolean {
  return typeof state === "object" && state !== null && (state as { de?: unknown }).de === "explorar";
}

/** Minúsculas e sem acento, para comparar "São Paulo" com "sao paulo". */
export function normalizarBusca(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/**
 * Filtro do ranking do Explorar. Termos separados por vírgula valem como "ou"
 * ("LAX, MIA" traz os dois); cada termo é procurado no IATA, na cidade, no país e
 * nos nomes dos programas. Termo vazio deixa passar tudo.
 */
export function correspondeFiltro(campos: string[], filtro: string): boolean {
  const termos = filtro.split(",").map(normalizarBusca).filter(Boolean);
  if (!termos.length) return true;
  const alvo = campos.map(normalizarBusca);
  return termos.some((t) => alvo.some((c) => c.includes(t)));
}
