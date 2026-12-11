// Visão "Melhor preço": o menor total em R$ por data, a partir do resultado já carregado na busca.
import type { Cotacoes } from "@/lib/cotacoes";
import { diasEntre, listarDatas } from "@/lib/datas";
import type { CabineInfo, ResultRow } from "@/lib/ofertas";
import { compararOpcoes, computeTotalBrl, detalharTotal, ehParcial } from "@/lib/valor";

/**
 * - com_valor: há oferta e a melhor tem total em R$
 * - sem_valor: há oferta, mas nenhuma tem total em R$ (programa sem cotação do milheiro)
 * - fora_dos_filtros: havia oferta, mas os filtros da tela esconderam todas
 * - sem_disponibilidade: a fonte não devolveu nada para a data
 */
export type StatusDia = "com_valor" | "sem_valor" | "fora_dos_filtros" | "sem_disponibilidade";

/** Uma data no calendário de preços (compartilhado entre /busca e /explorar). */
export interface DiaCalendario {
  data: string;
  status: StatusDia;
  total: number | null;
  /** Taxa estrangeira convertida pelo câmbio da tela. */
  aproximado: boolean;
  /** Valor sem a taxa, que a fonte não informa (ex.: Livelo): mostrado com "+ taxas". */
  parcial: boolean;
  milhas: number | null;
  programa: string | null;
  paradas: number | null;
  /** "GRU → LIS" */
  rota: string | null;
  atualizado_em: string | null;
  /** 1..5 quando está entre as datas mais baratas; null fora do destaque. */
  posicao: number | null;
}

export interface MelhorDoDia extends DiaCalendario {
  /** Linha da tabela que tem a melhor oferta (abre o mesmo modal de detalhe). */
  row: ResultRow | null;
  info: CabineInfo | null;
}

export interface SecaoMelhorPreco {
  sentido: "ida" | "volta";
  rotas: string[];
  dias: MelhorDoDia[];
  /** Até 5 datas com valor em R$, da mais barata para a mais cara. */
  top: MelhorDoDia[];
  contagem: Record<StatusDia, number>;
}

export interface Intervalo { inicio: string; fim: string }

export const TOP_DATAS = 5;

/** Dia no formato de `compararOpcoes`. */
export function opcaoDoDia(d: DiaCalendario) {
  return { total: d.total, milhas: d.milhas ?? 0, parcial: d.parcial };
}

/**
 * Marca `posicao` 1..n nas datas mais baratas com valor em R$ e devolve essas datas em ordem.
 * Datas com valor parcial só entram depois de todas as completas (e só se sobrar vaga).
 */
export function marcarMaisBaratos<T extends DiaCalendario>(dias: T[], n = TOP_DATAS): T[] {
  const top = dias
    .filter((d) => d.status === "com_valor")
    .sort((a, b) => compararOpcoes(opcaoDoDia(a), opcaoDoDia(b)))
    .slice(0, n);
  top.forEach((d, i) => { d.posicao = i + 1; });
  return top;
}

/** Datas do intervalo + qualquer data que apareça nas ofertas (proteção contra ofertas fora da faixa). */
export function datasDaFaixa(intervalo: Intervalo, extras: Iterable<string>): string[] {
  const set = new Set<string>();
  if (intervalo.inicio && intervalo.fim && diasEntre(intervalo.inicio, intervalo.fim) <= 400) {
    for (const d of listarDatas(intervalo.inicio, intervalo.fim)) set.add(d);
  }
  for (const d of extras) set.add(d);
  return Array.from(set).sort();
}

function contar(dias: DiaCalendario[]): Record<StatusDia, number> {
  const c: Record<StatusDia, number> = { com_valor: 0, sem_valor: 0, fora_dos_filtros: 0, sem_disponibilidade: 0 };
  for (const d of dias) c[d.status]++;
  return c;
}

export function calcularMelhorPreco(params: {
  /** Todas as linhas do resultado (para distinguir "fora dos filtros" de "sem disponibilidade"). */
  todas: ResultRow[];
  /** Linhas depois dos filtros da tela (programas, pontos, dias, texto). */
  filtradas: ResultRow[];
  cabine: string;
  /** Filtro de pontos da tela (0 = sem limite), aplicado à cabine escolhida. */
  maxPontos: number;
  cotacoes: Cotacoes | null;
  intervaloIda: Intervalo;
  intervaloVolta: Intervalo | null;
}): SecaoMelhorPreco[] {
  const { todas, filtradas, cabine, maxPontos, cotacoes, intervaloIda, intervaloVolta } = params;
  const secoes: SecaoMelhorPreco[] = [];
  const sentidos: { sentido: "ida" | "volta"; intervalo: Intervalo }[] = [{ sentido: "ida", intervalo: intervaloIda }];
  if (intervaloVolta) sentidos.push({ sentido: "volta", intervalo: intervaloVolta });

  for (const { sentido, intervalo } of sentidos) {
    const doSentido = todas.filter((r) => r.sentido === sentido);
    const comCabine = new Set(doSentido.filter((r) => r.cabines[cabine]).map((r) => r.data_ida));

    const candidatos = new Map<string, MelhorDoDia[]>();
    for (const row of filtradas) {
      if (row.sentido !== sentido) continue;
      const info = row.cabines[cabine];
      if (!info) continue;
      if (maxPontos > 0 && info.milhas > maxPontos) continue;
      const total = computeTotalBrl(info, cotacoes);
      const opcao: MelhorDoDia = {
        data: row.data_ida,
        status: total != null ? "com_valor" : "sem_valor",
        total,
        aproximado: total != null && detalharTotal(info, cotacoes).isAproximado,
        parcial: total != null && ehParcial(info),
        milhas: info.milhas,
        programa: row.programa,
        paradas: info.paradas,
        rota: `${row.origem} → ${row.destino}`,
        atualizado_em: info.atualizado_em ?? row.atualizado_em,
        posicao: null,
        row,
        info,
      };
      const lista = candidatos.get(row.data_ida) ?? [];
      lista.push(opcao);
      candidatos.set(row.data_ida, lista);
    }

    const dias: MelhorDoDia[] = datasDaFaixa(intervalo, doSentido.map((r) => r.data_ida)).map((data) => {
      const opcoes = candidatos.get(data);
      if (opcoes?.length) {
        return opcoes.reduce((melhor, o) => (compararOpcoes(opcaoDoDia(o), opcaoDoDia(melhor)) < 0 ? o : melhor));
      }
      return {
        data,
        status: comCabine.has(data) ? "fora_dos_filtros" : "sem_disponibilidade",
        total: null, aproximado: false, parcial: false, milhas: null, programa: null, paradas: null,
        rota: null, atualizado_em: null, posicao: null, row: null, info: null,
      };
    });

    const rotas = Array.from(new Set(doSentido.map((r) => `${r.origem} → ${r.destino}`))).sort();
    const top = marcarMaisBaratos(dias);
    secoes.push({ sentido, rotas, dias, top, contagem: contar(dias) });
  }
  return secoes;
}
