import { describe, expect, it } from "vitest";
import { iataDoVoo, nomeCia } from "./cias";

describe("iataDoVoo", () => {
  it("pega os 2 primeiros caracteres antes do número, inclusive códigos com dígito", () => {
    expect(iataDoVoo("AA950")).toBe("AA");
    expect(iataDoVoo("G31234")).toBe("G3");
    expect(iataDoVoo("4M0503")).toBe("4M");
    expect(iataDoVoo("la 8180")).toBe("LA");
  });
  it("sem número de voo reconhecível → null", () => {
    expect(iataDoVoo(null)).toBeNull();
    expect(iataDoVoo("")).toBeNull();
    expect(iataDoVoo("Trecho 1")).toBeNull();
  });
});

describe("nomeCia", () => {
  it("usa a nossa tabela primeiro, depois o nome da fonte", () => {
    expect(nomeCia("AA")).toBe("American Airlines");
    expect(nomeCia("aa", { AA: "American" })).toBe("American Airlines");
    expect(nomeCia("ZZ", { ZZ: " Cia Nova " })).toBe("Cia Nova");
  });
  it("desconhecida e sem nome da fonte → null", () => {
    expect(nomeCia("ZZ")).toBeNull();
    expect(nomeCia(null, { AA: "x" })).toBeNull();
  });
});
