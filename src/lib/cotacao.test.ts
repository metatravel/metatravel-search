import { describe, expect, it } from "vitest";
import { DIAS_COTACAO_DESATUALIZADA, idadeCotacao, rotuloFonte } from "./cotacao";

const agora = new Date(2026, 11, 14, 14, 0); // 14/12/2026 14:00, horário local

describe("idadeCotacao", () => {
  it("sem data devolve null", () => {
    expect(idadeCotacao(null, agora)).toBeNull();
    expect(idadeCotacao("data-ruim", agora)).toBeNull();
  });

  it("mesmo dia é 'hoje', mesmo de madrugada", () => {
    const r = idadeCotacao(new Date(2026, 11, 14, 0, 5).toISOString(), agora);
    expect(r).toEqual({ dias: 0, texto: "hoje", desatualizada: false });
  });

  it("conta dias corridos pela data, não por 24 h", () => {
    const ontemTarde = new Date(2026, 11, 13, 23, 50).toISOString();
    expect(idadeCotacao(ontemTarde, agora)?.texto).toBe("há 1 dia");
    expect(idadeCotacao(new Date(2026, 11, 10, 2, 10).toISOString(), agora)?.texto).toBe("há 4 dias");
  });

  it("marca como desatualizada só acima do limite", () => {
    const noLimite = new Date(agora);
    noLimite.setDate(noLimite.getDate() - DIAS_COTACAO_DESATUALIZADA);
    expect(idadeCotacao(noLimite.toISOString(), agora)?.desatualizada).toBe(false);
    const passou = new Date(agora);
    passou.setDate(passou.getDate() - DIAS_COTACAO_DESATUALIZADA - 1);
    expect(idadeCotacao(passou.toISOString(), agora)?.desatualizada).toBe(true);
  });

  it("data no futuro não vira idade negativa", () => {
    expect(idadeCotacao(new Date(2026, 11, 20).toISOString(), agora)?.dias).toBe(0);
  });
});

describe("rotuloFonte", () => {
  it("traduz os valores internos", () => {
    expect(rotuloFonte("seed")).toBe("valor inicial do sistema");
    expect(rotuloFonte("manual")).toBe("manual");
    expect(rotuloFonte("  ")).toBe("—");
    expect(rotuloFonte(null)).toBe("—");
    expect(rotuloFonte("Balcão de Milhas (negociado em 13/12/2026)")).toBe("Balcão de Milhas (negociado em 13/12/2026)");
  });
});
