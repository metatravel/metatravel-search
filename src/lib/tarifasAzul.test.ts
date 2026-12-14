import { describe, expect, it } from "vitest";
import { ehPais, lerDestino, lerPontos } from "@/lib/tarifasAzul";

describe("lerPontos", () => {
  it("aceita milhar com ponto, espaço ou sem separador", () => {
    expect(lerPontos("78.500")).toBe(78_500);
    expect(lerPontos("78 500")).toBe(78_500);
    expect(lerPontos("99000")).toBe(99_000);
  });
  it("recusa vazio e fora da faixa", () => {
    expect(lerPontos("")).toBeNull();
    expect(lerPontos("abc")).toBeNull();
    expect(lerPontos("999")).toBeNull();
    expect(lerPontos("2.000.001")).toBeNull();
  });
  it("recusa formato ambíguo em vez de adivinhar", () => {
    expect(lerPontos("78,5")).toBeNull();
    expect(lerPontos("78,500")).toBeNull();
    expect(lerPontos("-1000")).toBeNull();
    expect(lerPontos("78.50")).toBeNull();
    expect(lerPontos("78k")).toBeNull();
  });
});

describe("lerDestino", () => {
  it("normaliza aeroporto e país", () => {
    expect(lerDestino(" pty ")).toBe("PTY");
    expect(lerDestino("us")).toBe("US");
  });
  it("recusa formato inválido", () => {
    expect(lerDestino("P")).toBeNull();
    expect(lerDestino("PTYX")).toBeNull();
    expect(lerDestino("P1Y")).toBeNull();
  });
  it("país tem 2 letras", () => {
    expect(ehPais("US")).toBe(true);
    expect(ehPais("PTY")).toBe(false);
  });
});
