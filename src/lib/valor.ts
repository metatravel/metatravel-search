// Cálculo do total em R$ de uma oferta: mesma regra na tabela, no Melhor preço e no Explorar.
import { converterParaBRL } from "@/lib/cotacoes";
import type { Cotacoes } from "@/lib/cotacoes";
import type { Oferta } from "@/lib/api";

/** Campos de uma oferta (ou de uma célula de cabine da tabela) que entram no total. Já numéricos (ver normalizarOferta). */
export type ValorInfo = Pick<Oferta, "custo_total_brl" | "taxas_brl" | "taxas_valor" | "taxas_moeda" | "taxas_informadas">;

export interface DetalheTotal {
  /** Parte do total que vem das milhas (custo_total_brl - taxas_brl). */
  milhasBrl: number;
  /** Taxa na moeda original. */
  taxasValor: number;
  /** Taxa em R$: reconvertida pelo câmbio turismo quando a moeda é estrangeira. */
  taxasBrl: number;
  total: number;
  isEstrangeira: boolean;
  /** Taxa estrangeira convertida pelo câmbio da tela (valor aproximado). */
  isAproximado: boolean;
  hasTaxa: boolean;
}

export function formatBRL(v: number | null): string {
  if (v == null) return "—";
  return "R$ " + v.toFixed(2).replace(".", ",");
}

/**
 * Decompõe o total: a parte das milhas vem do backend; a taxa em moeda estrangeira é
 * reconvertida pelo câmbio turismo carregado na tela (quando disponível).
 */
export function detalharTotal(info: ValorInfo, cotacoes: Cotacoes | null): DetalheTotal {
  const milhasBrl = Number(info.custo_total_brl) - Number(info.taxas_brl ?? 0);
  const taxasValor = Number(info.taxas_valor);
  const isEstrangeira = info.taxas_moeda !== "BRL" && taxasValor > 0;
  let taxasBrl = Number(info.taxas_brl ?? 0);
  let isAproximado = false;
  if (isEstrangeira) {
    const converted = converterParaBRL(taxasValor, info.taxas_moeda, cotacoes);
    if (converted != null) { taxasBrl = converted; isAproximado = true; }
  }
  return {
    milhasBrl, taxasValor, taxasBrl,
    total: milhasBrl + taxasBrl,
    isEstrangeira, isAproximado,
    hasTaxa: taxasValor > 0,
  };
}

/**
 * Decomposição em texto, para nome acessível e `title`:
 * "R$ 1452,64, aproximado. Passagem R$ 1100,00 + taxa EUR 57,90 (R$ 352,64 pelo câmbio turismo)".
 */
export function descricaoTotal(info: ValorInfo, cotacoes: Cotacoes | null): string {
  const d = detalharTotal(info, cotacoes);
  const inicio = `${formatBRL(d.total)}${d.isAproximado ? ", aproximado" : ""}`;
  if (info.taxas_informadas === false) {
    return `${inicio}. Passagem ${formatBRL(d.milhasBrl)} + taxas (não informadas pela fonte, não incluídas)`;
  }
  if (!d.hasTaxa) return `${inicio}. Passagem ${formatBRL(d.milhasBrl)}, sem taxa`;
  const taxa = d.isEstrangeira
    ? `taxa ${info.taxas_moeda} ${d.taxasValor.toFixed(2).replace(".", ",")} (${formatBRL(d.taxasBrl)}${d.isAproximado ? " pelo câmbio turismo" : ""})`
    : `taxa ${formatBRL(d.taxasBrl)}`;
  return `${inicio}. Passagem ${formatBRL(d.milhasBrl)} + ${taxa}`;
}

/** Total em R$ (milhas valoradas + taxas). null quando o programa não tem cotação do milheiro. */
export function computeTotalBrl(info: ValorInfo, cotacoes: Cotacoes | null): number | null {
  if (info.custo_total_brl == null) return null;
  return detalharTotal(info, cotacoes).total;
}

/** Valor parcial: há R$, mas sem a taxa, que a fonte não informa (ex.: Livelo). */
export function ehParcial(info: { taxas_informadas?: boolean }): boolean {
  return info.taxas_informadas === false;
}

export interface OpcaoComparavel {
  total: number | null;
  milhas: number;
  /** Total sem a taxa (taxas_informadas = false). Ignorado quando não há total. */
  parcial?: boolean;
}

/** 0 = total completo; 1 = valor parcial; 2 = sem valor em R$ (mesma regra do backend, `faixa_valor`). */
export function faixaValor(o: OpcaoComparavel): 0 | 1 | 2 {
  if (o.total == null) return 2;
  return o.parcial ? 1 : 0;
}

/**
 * Ordem de "melhor oferta", em faixas: (1) total completo, pelo total; (2) valor parcial
 * (taxa não informada), pelo valor parcial; (3) sem valor em R$, pela menor milhagem.
 * Parcial nunca vence completo, e "sem valor" nunca vale zero. Empate no R$ → menor milhas.
 */
export function compararOpcoes(a: OpcaoComparavel, b: OpcaoComparavel): number {
  const fa = faixaValor(a);
  const fb = faixaValor(b);
  if (fa !== fb) return fa - fb;
  if (fa < 2 && a.total !== b.total) return (a.total as number) - (b.total as number);
  return a.milhas - b.milhas;
}

/**
 * Valor em R$ de UM voo do detalhe (GET /api/trips), que traz só milhas e taxa.
 * Usa o milheiro do programa da célula de referência (mesmo programa/rota/data);
 * sem cotação do milheiro → null (nunca mostrar o mínimo do dia no lugar do voo).
 * Taxa na mesma moeda estrangeira da referência usa a mesma taxa de câmbio do backend
 * como base; detalharTotal ainda reconverte pelo câmbio turismo da tela.
 */
export function valorDoVoo(
  voo: { milhas: number; taxas_valor: number; taxas_moeda: string; taxas_informadas?: boolean },
  ref: ValorInfo & { milhas: number; cotacao_milheiro_brl?: number | null },
  cotacoes: Cotacoes | null = null,
): ValorInfo | null {
  if (ref.custo_total_brl == null) return null;
  let milheiro = ref.cotacao_milheiro_brl != null ? Number(ref.cotacao_milheiro_brl) : NaN;
  if (!Number.isFinite(milheiro) && ref.milhas > 0) {
    milheiro = (Number(ref.custo_total_brl) - Number(ref.taxas_brl ?? 0)) / (ref.milhas / 1000);
  }
  if (!Number.isFinite(milheiro)) return null;
  const milhasBrl = (Number(voo.milhas) / 1000) * milheiro;
  const taxasValor = Number(voo.taxas_valor) || 0;
  let taxasBrl = 0;
  if (voo.taxas_moeda === "BRL") {
    taxasBrl = taxasValor;
  } else if (taxasValor > 0 && voo.taxas_moeda === ref.taxas_moeda && Number(ref.taxas_valor) > 0 && ref.taxas_brl != null) {
    taxasBrl = taxasValor * (Number(ref.taxas_brl) / Number(ref.taxas_valor));
  } else if (taxasValor > 0) {
    // Moeda diferente da referência: só o câmbio turismo da tela. Sem ele, não há total
    // confiável — devolve null em vez de somar a taxa como zero.
    const convertida = converterParaBRL(taxasValor, voo.taxas_moeda, cotacoes);
    if (convertida == null) return null;
    taxasBrl = convertida;
  }
  return {
    custo_total_brl: Math.round((milhasBrl + taxasBrl) * 100) / 100,
    taxas_brl: Math.round(taxasBrl * 100) / 100,
    taxas_valor: taxasValor,
    taxas_moeda: voo.taxas_moeda,
    taxas_informadas: voo.taxas_informadas ?? ref.taxas_informadas,
  };
}
