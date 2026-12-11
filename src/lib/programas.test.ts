import { describe, expect, it } from "vitest";
import { avisoReserva, siglaPrograma } from "@/lib/programas";

describe("avisoReserva", () => {
  it("Alaska tem aviso completo e curto", () => {
    expect(avisoReserva("alaska")).toMatch(/VPN com saída nos EUA/);
    expect(avisoReserva("alaska", true)).toBe("Site bloqueia o Brasil: use VPN dos EUA.");
  });
  it("programas sem aviso e slug vazio → null", () => {
    expect(avisoReserva("smiles")).toBeNull();
    expect(avisoReserva(null)).toBeNull();
    expect(avisoReserva(undefined, true)).toBeNull();
  });
});

describe("siglaPrograma", () => {
  it("usa a sigla cadastrada ou as iniciais do nome", () => {
    expect(siglaPrograma("livelo")).toBe("LV");
    expect(siglaPrograma("smiles")).toBe("SM");
  });
});
