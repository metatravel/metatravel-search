import { describe, expect, it } from "vitest";
import type { Oferta } from "@/lib/api";
import { calcularMelhorPreco } from "@/lib/melhorPreco";
import { groupOfertas } from "@/lib/ofertas";

function oferta(p: Partial<Oferta>): Oferta {
  return {
    origem: "GRU", destino: "LIS", data_ida: "2027-03-01", data_volta: null, sentido: "ida",
    cia_aerea: "TP", cabine: "economica", paradas: 0, duracao_minutos: 600,
    programa: "tap", milhas: 50_000, taxas_moeda: "BRL", taxas_valor: 300, taxas_brl: 300,
    cotacao_milheiro_brl: 20, custo_total_brl: 1300, link_reserva: null, fonte: "seats_aero",
    atualizado_em: "2027-02-01T10:00:00+00:00",
    preco_cash_brl: null, preco_cash_moeda: null, valor_milha_brl: null, valor_milheiro_brl: null,
    economia_brl: null, economia_percentual: null, qualidade_resgate: null,
    ...p,
  };
}

const intervaloIda = { inicio: "2027-03-01", fim: "2027-03-05" };

describe("calcularMelhorPreco", () => {
  const ofertas = [
    oferta({ data_ida: "2027-03-01", programa: "tap", custo_total_brl: 1300 }),
    oferta({ data_ida: "2027-03-01", programa: "smiles", custo_total_brl: 1100, milhas: 60_000 }),
    oferta({ data_ida: "2027-03-02", programa: "azul", custo_total_brl: null, taxas_brl: null, milhas: 40_000 }),
    oferta({ data_ida: "2027-03-04", programa: "flying_blue", custo_total_brl: 900, cabine: "executiva" }),
    oferta({ data_ida: "2027-03-05", programa: "latam_pass", custo_total_brl: 1500 }),
  ];
  const rows = groupOfertas(ofertas);

  it("lista todas as datas do intervalo com o status certo", () => {
    const [ida] = calcularMelhorPreco({
      todas: rows, filtradas: rows, cabine: "economica", maxPontos: 0, cotacoes: null, intervaloIda, intervaloVolta: null,
    });
    expect(ida.dias.map((d) => [d.data, d.status])).toEqual([
      ["2027-03-01", "com_valor"],
      ["2027-03-02", "sem_valor"],
      ["2027-03-03", "sem_disponibilidade"],
      // só tem executiva nessa data: na econômica é "sem disponibilidade"
      ["2027-03-04", "sem_disponibilidade"],
      ["2027-03-05", "com_valor"],
    ]);
    // menor total do dia 01 é o Smiles (1100), não o TAP
    expect(ida.dias[0].programa).toBe("smiles");
    expect(ida.dias[0].total).toBe(1100);
    // sem valor em R$ nunca vira zero
    expect(ida.dias[1].total).toBeNull();
    expect(ida.dias[1].milhas).toBe(40_000);
  });

  it("top 5 só com datas que têm valor, do mais barato ao mais caro", () => {
    const [ida] = calcularMelhorPreco({
      todas: rows, filtradas: rows, cabine: "economica", maxPontos: 0, cotacoes: null, intervaloIda, intervaloVolta: null,
    });
    expect(ida.top.map((d) => [d.data, d.posicao])).toEqual([["2027-03-01", 1], ["2027-03-05", 2]]);
    expect(ida.contagem).toEqual({ com_valor: 2, sem_valor: 1, fora_dos_filtros: 0, sem_disponibilidade: 2 });
  });

  it("respeita filtros: data escondida pelo filtro aparece como 'fora dos filtros'", () => {
    const filtradas = rows.filter((r) => r.programa !== "latam_pass");
    const [ida] = calcularMelhorPreco({
      todas: rows, filtradas, cabine: "economica", maxPontos: 0, cotacoes: null, intervaloIda, intervaloVolta: null,
    });
    expect(ida.dias.find((d) => d.data === "2027-03-05")?.status).toBe("fora_dos_filtros");
  });

  it("filtro de pontos vale para a cabine escolhida", () => {
    const [ida] = calcularMelhorPreco({
      todas: rows, filtradas: rows, cabine: "economica", maxPontos: 55_000, cotacoes: null, intervaloIda, intervaloVolta: null,
    });
    // Smiles (60k) sai; sobra o TAP (50k)
    expect(ida.dias[0].programa).toBe("tap");
  });

  it("troca de cabine muda o cálculo", () => {
    const [ida] = calcularMelhorPreco({
      todas: rows, filtradas: rows, cabine: "executiva", maxPontos: 0, cotacoes: null, intervaloIda, intervaloVolta: null,
    });
    expect(ida.top.map((d) => d.data)).toEqual(["2027-03-04"]);
  });

  it("ida e volta ficam em seções separadas", () => {
    const comVolta = groupOfertas([
      ...ofertas,
      oferta({ sentido: "volta", origem: "LIS", destino: "GRU", data_ida: "2027-03-20", custo_total_brl: 2000 }),
    ]);
    const secoes = calcularMelhorPreco({
      todas: comVolta, filtradas: comVolta, cabine: "economica", maxPontos: 0, cotacoes: null,
      intervaloIda, intervaloVolta: { inicio: "2027-03-20", fim: "2027-03-21" },
    });
    expect(secoes.map((s) => s.sentido)).toEqual(["ida", "volta"]);
    expect(secoes[1].dias.map((d) => d.status)).toEqual(["com_valor", "sem_disponibilidade"]);
    expect(secoes[1].rotas).toEqual(["LIS → GRU"]);
    // a volta não contamina a ida
    expect(secoes[0].dias.some((d) => d.data === "2027-03-20")).toBe(false);
  });
});

describe("calcularMelhorPreco com filtros que zeram tudo", () => {
  it("datas com oferta viram 'fora dos filtros' e não há top 5", () => {
    const rows = groupOfertas([
      oferta({ data_ida: "2027-03-01" }),
      oferta({ data_ida: "2027-03-03", programa: "smiles" }),
    ]);
    const [ida] = calcularMelhorPreco({
      todas: rows, filtradas: [], cabine: "economica", maxPontos: 0, cotacoes: null,
      intervaloIda: { inicio: "2027-03-01", fim: "2027-03-03" }, intervaloVolta: null,
    });
    expect(ida.dias.map((d) => d.status)).toEqual(["fora_dos_filtros", "sem_disponibilidade", "fora_dos_filtros"]);
    expect(ida.top).toEqual([]);
  });
});

describe("calcularMelhorPreco com valor parcial (Livelo, taxa não informada)", () => {
  const livelo = (p: Partial<Oferta>) =>
    oferta({ programa: "livelo", taxas_valor: 0, taxas_brl: 0, taxas_moeda: "USD", taxas_informadas: false, ...p });
  const latam = (p: Partial<Oferta>) => oferta({ programa: "latam_pass", ...p });

  it("na mesma data, a completa mais cara vence a parcial mais barata", () => {
    const rows = groupOfertas([
      latam({ data_ida: "2027-03-01", custo_total_brl: 1192, taxas_brl: 292, taxas_valor: 292 }),
      livelo({ data_ida: "2027-03-01", custo_total_brl: 900, milhas: 60_000 }),
    ]);
    const [ida] = calcularMelhorPreco({
      todas: rows, filtradas: rows, cabine: "economica", maxPontos: 0, cotacoes: null,
      intervaloIda: { inicio: "2027-03-01", fim: "2027-03-01" }, intervaloVolta: null,
    });
    expect(ida.dias[0]).toMatchObject({ programa: "latam_pass", total: 1192, parcial: false, posicao: 1 });
  });

  it("data só com parcial: aparece com o valor parcial e entra no top 5 depois das completas", () => {
    const rows = groupOfertas([
      livelo({ data_ida: "2027-03-01", custo_total_brl: 500 }),
      latam({ data_ida: "2027-03-02", custo_total_brl: 1500 }),
      latam({ data_ida: "2027-03-03", custo_total_brl: 1200 }),
    ]);
    const [ida] = calcularMelhorPreco({
      todas: rows, filtradas: rows, cabine: "economica", maxPontos: 0, cotacoes: null,
      intervaloIda: { inicio: "2027-03-01", fim: "2027-03-03" }, intervaloVolta: null,
    });
    expect(ida.dias[0]).toMatchObject({ status: "com_valor", total: 500, parcial: true });
    expect(ida.top.map((d) => [d.data, d.posicao, d.parcial])).toEqual([
      ["2027-03-03", 1, false], ["2027-03-02", 2, false], ["2027-03-01", 3, true],
    ]);
  });

  it("com 5 datas completas, a parcial não ganha medalha mesmo sendo a mais barata", () => {
    const rows = groupOfertas([
      livelo({ data_ida: "2027-03-01", custo_total_brl: 300 }),
      ...["02", "03", "04", "05", "06"].map((d, i) => latam({ data_ida: `2027-03-${d}`, custo_total_brl: 1000 + i * 100 })),
    ]);
    const [ida] = calcularMelhorPreco({
      todas: rows, filtradas: rows, cabine: "economica", maxPontos: 0, cotacoes: null,
      intervaloIda: { inicio: "2027-03-01", fim: "2027-03-06" }, intervaloVolta: null,
    });
    expect(ida.dias[0]).toMatchObject({ parcial: true, posicao: null });
    expect(ida.top.every((d) => !d.parcial)).toBe(true);
    expect(ida.top).toHaveLength(5);
  });
});
