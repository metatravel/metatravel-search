import { describe, expect, it } from "vitest";
import type { Oferta } from "@/lib/api";
import { groupOfertas } from "@/lib/ofertas";

function oferta(p: Partial<Oferta>): Oferta {
  return {
    origem: "GRU", destino: "IAH", data_ida: "2027-02-10", data_volta: null, sentido: "ida",
    cia_aerea: "azul", cabine: "economica", paradas: 0, duracao_minutos: null,
    programa: "azul", milhas: 120_000, taxas_moeda: "BRL", taxas_valor: 300, taxas_brl: 300,
    cotacao_milheiro_brl: 14, custo_total_brl: 1980, link_reserva: null, fonte: "seats_aero",
    atualizado_em: "2026-12-14T10:00:00+00:00",
    preco_cash_brl: null, preco_cash_moeda: null, valor_milha_brl: null, valor_milheiro_brl: null,
    economia_brl: null, economia_percentual: null, qualidade_resgate: null,
    ...p,
  };
}

describe("groupOfertas com estimativa do Azul Pelo Mundo", () => {
  it("a estimada fica numa linha própria, sem sobrescrever a Azul vista pela fonte", () => {
    const rows = groupOfertas([
      oferta({ internacional: true }),
      oferta({
        milhas: 99_000, taxas_valor: 0, taxas_brl: 0, custo_total_brl: 1386, taxas_informadas: false,
        estimada: true, internacional: true, cias_operadoras: ["UA"], fonte: "estimativa_azul_pelo_mundo",
      }),
    ]);
    expect(rows).toHaveLength(2);
    const [real, est] = rows;
    expect(real.estimada).toBe(false);
    expect(real.cabines.economica?.milhas).toBe(120_000);
    expect(est.estimada).toBe(true);
    expect(est.cabines.economica?.cia_estimada).toBe("UA");
    expect(est.cabines.economica?.taxas_informadas).toBe(false);
    expect(est.key).not.toBe(real.key);
  });

  it("marca a linha internacional quando qualquer oferta dela é internacional", () => {
    const [row] = groupOfertas([
      oferta({ cabine: "economica" }),
      oferta({ cabine: "executiva", internacional: true }),
    ]);
    expect(row.internacional).toBe(true);
    expect(row.cabines.economica?.cia_estimada).toBeNull();
  });

  it("estimada de econômica e de executiva no mesmo dia ficam na mesma linha, cada uma com sua cia", () => {
    const est = { estimada: true, taxas_informadas: false, internacional: true, fonte: "estimativa_azul_pelo_mundo" };
    const rows = groupOfertas([
      oferta({ ...est, milhas: 99_000, cias_operadoras: ["UA"] }),
      oferta({ ...est, cabine: "executiva", milhas: 146_000, cias_operadoras: ["CM"] }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].cabines.economica?.cia_estimada).toBe("UA");
    expect(rows[0].cabines.executiva?.cia_estimada).toBe("CM");
  });

  it("resultado salvo antes da mudança (sem os campos novos) continua agrupando", () => {
    const [row] = groupOfertas([oferta({})]);
    expect(row.estimada).toBe(false);
    expect(row.internacional).toBe(false);
  });
});
