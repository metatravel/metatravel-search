// Agrupamento das ofertas da busca em linhas (sentido × data × programa × rota), uma coluna por cabine.
import type { Oferta } from "@/lib/api";

export type CabineInfo = {
  milhas: number; paradas: number; link_reserva: string | null;
  taxas_brl: number | null; taxas_valor: number; taxas_moeda: string;
  custo_total_brl: number | null;
  /** R$ por 1.000 milhas do programa (null = programa sem cotação). Usado para valorar cada voo do detalhe. */
  cotacao_milheiro_brl: number | null;
  /** false: a fonte não informa a taxa (ex.: Livelo) e o total não a inclui. */
  taxas_informadas: boolean;
  preco_cash_brl: number | null;
  valor_milheiro_brl: number | null;
  economia_percentual: number | null;
  qualidade_resgate: string | null;
  /** Quando a fonte viu esta cabine pela última vez. */
  atualizado_em: string;
};

export type ResultRow = {
  key: string; data_ida: string; atualizado_em: string;
  programa: string; origem: string; destino: string; sentido: "ida" | "volta";
  cabines: Partial<Record<string, CabineInfo>>;
};

export function groupOfertas(ofertas: Oferta[]): ResultRow[] {
  const map = new Map<string, ResultRow>();
  for (const o of ofertas) {
    const key = `${o.sentido ?? "ida"}|${o.data_ida}|${o.programa}|${o.origem}|${o.destino}`;
    if (!map.has(key)) {
      map.set(key, { key, data_ida: o.data_ida, atualizado_em: o.atualizado_em, programa: o.programa, origem: o.origem, destino: o.destino, sentido: o.sentido ?? "ida", cabines: {} });
    }
    const row = map.get(key)!;
    row.cabines[o.cabine] = {
      milhas: o.milhas, paradas: o.paradas, link_reserva: o.link_reserva,
      taxas_brl: o.taxas_brl, taxas_valor: o.taxas_valor,
      taxas_moeda: o.taxas_moeda, custo_total_brl: o.custo_total_brl,
      cotacao_milheiro_brl: o.cotacao_milheiro_brl ?? null,
      taxas_informadas: o.taxas_informadas !== false,
      preco_cash_brl: o.preco_cash_brl ?? null,
      valor_milheiro_brl: o.valor_milheiro_brl ?? null,
      economia_percentual: o.economia_percentual ?? null,
      qualidade_resgate: o.qualidade_resgate ?? null,
      atualizado_em: o.atualizado_em,
    };
    if (o.atualizado_em > row.atualizado_em) row.atualizado_em = o.atualizado_em;
  }
  return Array.from(map.values());
}
