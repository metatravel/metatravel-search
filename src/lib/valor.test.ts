import { describe, expect, it } from "vitest";
import type { Cotacoes } from "@/lib/cotacoes";
import { compararOpcoes, computeTotalBrl, descricaoTotal, detalharTotal, ehParcial, faixaValor, formatBRL, valorDoVoo } from "@/lib/valor";

const cotacoes: Cotacoes = { USD: 5.5, EUR: 6, GBP: 7, CAD: 4, atualizado_em: new Date() };

describe("computeTotalBrl", () => {
  it("devolve null quando o programa não tem valor em R$", () => {
    expect(computeTotalBrl({ custo_total_brl: null, taxas_brl: null, taxas_valor: 50, taxas_moeda: "USD" }, cotacoes)).toBeNull();
  });

  it("taxa em BRL entra como veio do backend", () => {
    expect(computeTotalBrl({ custo_total_brl: 1800, taxas_brl: 300, taxas_valor: 300, taxas_moeda: "BRL" }, cotacoes)).toBe(1800);
  });

  it("taxa estrangeira é reconvertida pelo câmbio turismo da tela", () => {
    // passagem = 2000 - 250 = 1750; taxa = 50 USD × 5,5 = 275
    const info = { custo_total_brl: 2000, taxas_brl: 250, taxas_valor: 50, taxas_moeda: "USD" };
    expect(computeTotalBrl(info, cotacoes)).toBeCloseTo(2025);
    expect(detalharTotal(info, cotacoes).isAproximado).toBe(true);
  });

  it("sem câmbio carregado, usa a taxa em R$ do backend", () => {
    const info = { custo_total_brl: 2000, taxas_brl: 250, taxas_valor: 50, taxas_moeda: "USD" };
    expect(computeTotalBrl(info, null)).toBe(2000);
    expect(detalharTotal(info, null).isAproximado).toBe(false);
  });
});

describe("compararOpcoes", () => {
  it("menor total primeiro; empate decide por milhas", () => {
    expect(compararOpcoes({ total: 100, milhas: 50_000 }, { total: 200, milhas: 10_000 })).toBeLessThan(0);
    expect(compararOpcoes({ total: 100, milhas: 50_000 }, { total: 100, milhas: 10_000 })).toBeGreaterThan(0);
  });

  it("sem valor nunca vale zero: fica depois de quem tem valor", () => {
    expect(compararOpcoes({ total: null, milhas: 1 }, { total: 99_999, milhas: 500_000 })).toBeGreaterThan(0);
    expect(compararOpcoes({ total: null, milhas: 30_000 }, { total: null, milhas: 40_000 })).toBeLessThan(0);
  });
});

describe("formatBRL", () => {
  it("mantém o formato da tabela", () => {
    expect(formatBRL(3245.9)).toBe("R$ 3245,90");
    expect(formatBRL(null)).toBe("—");
  });
});

describe("descricaoTotal", () => {
  it("traz total e decomposição para o nome acessível", () => {
    const info = { custo_total_brl: 2000, taxas_brl: 250, taxas_valor: 50, taxas_moeda: "USD" };
    expect(descricaoTotal(info, cotacoes)).toBe(
      "R$ 2025,00, aproximado. Passagem R$ 1750,00 + taxa USD 50,00 (R$ 275,00 pelo câmbio turismo)",
    );
    expect(descricaoTotal({ custo_total_brl: 1800, taxas_brl: 300, taxas_valor: 300, taxas_moeda: "BRL" }, cotacoes))
      .toBe("R$ 1800,00. Passagem R$ 1500,00 + taxa R$ 300,00");
  });
});

describe("valorDoVoo (detalhe de voos)", () => {
  // Linha da tabela = menor valor do dia (LATAM GRU→MCO 01/02/2027): 40.715 pts + R$ 174,28, milheiro R$ 25.
  const linha = {
    milhas: 40715, custo_total_brl: 1192.16, taxas_brl: 174.28, taxas_valor: 174.28, taxas_moeda: "BRL",
    cotacao_milheiro_brl: 25,
  };

  it("o voo promo mantém o valor da linha", () => {
    expect(valorDoVoo({ milhas: 40715, taxas_valor: 174.28, taxas_moeda: "BRL" }, linha)?.custo_total_brl).toBe(1192.16);
  });

  it("um voo mais caro usa as próprias milhas e taxa, não o mínimo do dia", () => {
    const v = valorDoVoo({ milhas: 127919, taxas_valor: 206.11, taxas_moeda: "BRL" }, linha);
    expect(v?.custo_total_brl).toBe(3404.09); // 127,919 × 25 = 3197,98 + 206,11
    expect(computeTotalBrl(v!, cotacoes)).toBe(3404.09);
  });

  it("sem cotacao_milheiro_brl deriva o milheiro da própria linha", () => {
    const { cotacao_milheiro_brl: _ignorado, ...semCotacao } = linha;
    // Milheiro deduzido de um total já arredondado: pode diferir em 1 centavo.
    expect(valorDoVoo({ milhas: 127919, taxas_valor: 206.11, taxas_moeda: "BRL" }, semCotacao)?.custo_total_brl).toBeCloseTo(3404.09, 1);
  });

  it("programa sem cotação do milheiro → null (nunca mostra o valor de outro voo)", () => {
    expect(valorDoVoo({ milhas: 50000, taxas_valor: 100, taxas_moeda: "BRL" },
      { ...linha, custo_total_brl: null, cotacao_milheiro_brl: null })).toBeNull();
  });

  it("taxa em moeda estrangeira usa o câmbio da linha como base e é reconvertida pelo turismo", () => {
    const usd = { milhas: 60000, custo_total_brl: 1404.45, taxas_brl: 404.45, taxas_valor: 80.89, taxas_moeda: "USD",
      cotacao_milheiro_brl: 16.67 };
    const v = valorDoVoo({ milhas: 90000, taxas_valor: 100, taxas_moeda: "USD" }, usd)!;
    expect(v.taxas_brl).toBe(500); // 404,45 / 80,89 = 5,00 por USD
    expect(computeTotalBrl(v, cotacoes)).toBeCloseTo(90 * 16.67 + 100 * 5.5, 2);
  });
});

describe("valorDoVoo com taxa em moeda diferente da linha", () => {
  const linhaBrl = { milhas: 40715, custo_total_brl: 1192.16, taxas_brl: 174.28, taxas_valor: 174.28, taxas_moeda: "BRL",
    cotacao_milheiro_brl: 25 };
  it("usa o câmbio turismo da tela", () => {
    const v = valorDoVoo({ milhas: 40000, taxas_valor: 100, taxas_moeda: "USD" }, linhaBrl, cotacoes)!;
    expect(v.taxas_brl).toBe(550);
    expect(v.custo_total_brl).toBe(1550);
  });
  it("sem câmbio → null (nunca soma a taxa como zero)", () => {
    expect(valorDoVoo({ milhas: 40000, taxas_valor: 100, taxas_moeda: "USD" }, linhaBrl, null)).toBeNull();
  });
});

describe("taxa não informada pela fonte (Livelo)", () => {
  const livelo = { custo_total_brl: 2394, taxas_brl: 0, taxas_valor: 0, taxas_moeda: "USD", taxas_informadas: false };
  it("a descrição avisa que a taxa não está incluída", () => {
    expect(descricaoTotal(livelo, cotacoes)).toBe("R$ 2394,00. Passagem R$ 2394,00 + taxas (não informadas pela fonte, não incluídas)");
  });
  it("valorDoVoo propaga a marcação", () => {
    const v = valorDoVoo({ milhas: 68400, taxas_valor: 0, taxas_moeda: "USD" }, { ...livelo, milhas: 68400, cotacao_milheiro_brl: 35 });
    expect(v?.taxas_informadas).toBe(false);
    expect(v?.custo_total_brl).toBe(2394);
  });
});

describe("compararOpcoes com valor parcial (taxa não informada)", () => {
  const completo = (total: number, milhas = 50_000) => ({ total, milhas });
  const parcial = (total: number, milhas = 50_000) => ({ total, milhas, parcial: true });
  const semValor = (milhas: number) => ({ total: null, milhas });

  it("parcial mais barato nunca vence completo", () => {
    expect(compararOpcoes(completo(1192), parcial(900))).toBeLessThan(0);
    expect(compararOpcoes(parcial(900), completo(1192))).toBeGreaterThan(0);
  });

  it("ordem em faixas: completos pelo total, parciais pelo valor parcial, sem valor por milhas", () => {
    const lista = [semValor(10_000), parcial(800), completo(2000), parcial(600), completo(1500), semValor(5_000)];
    const ordenada = [...lista].sort(compararOpcoes);
    expect(ordenada).toEqual([completo(1500), completo(2000), parcial(600), parcial(800), semValor(5_000), semValor(10_000)]);
  });

  it("parcial sem total conta como sem valor; empate no parcial decide por milhas", () => {
    expect(compararOpcoes({ total: null, milhas: 1, parcial: true }, semValor(2))).toBeLessThan(0);
    expect(compararOpcoes(parcial(900, 60_000), parcial(900, 40_000))).toBeGreaterThan(0);
    expect(faixaValor(parcial(1))).toBe(1);
    expect(ehParcial({ taxas_informadas: false })).toBe(true);
    expect(ehParcial({ taxas_informadas: true })).toBe(false);
    expect(ehParcial({})).toBe(false);
  });
});
