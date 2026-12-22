import { describe, expect, it } from "vitest";
import { avisoReserva, avisoReservaEhAlerta, paginaResgate, siglaPrograma } from "@/lib/programas";

describe("avisoReserva", () => {
  it("Alaska tem aviso completo e curto, e é alerta", () => {
    expect(avisoReserva("alaska")).toMatch(/VPN com saída nos EUA/);
    expect(avisoReserva("alaska", true)).toBe("Site bloqueia o Brasil: use VPN dos EUA.");
    expect(avisoReservaEhAlerta("alaska")).toBe(true);
  });
  it("Smiles avisa da aba \"Outras companhias\" e não é alerta", () => {
    expect(avisoReserva("smiles")).toBe(
      "A Smiles abre na aba \"GOL e Avianca\". Voo de parceira (American, Delta, Air France…) fica na aba \"Outras companhias\".",
    );
    expect(avisoReserva("smiles", true)).toBe("Parceiras ficam na aba \"Outras companhias\".");
    expect(avisoReservaEhAlerta("smiles")).toBe(false);
  });
  it("programas sem aviso e slug vazio → null", () => {
    expect(avisoReserva("united")).toBeNull();
    expect(avisoReserva(null)).toBeNull();
    expect(avisoReserva(undefined, true)).toBeNull();
    expect(avisoReservaEhAlerta(null)).toBe(false);
  });
});

describe("paginaResgate", () => {
  it("link com a busca nos parâmetros: a mesma página vazia é o plano B", () => {
    expect(paginaResgate("smiles", "https://www.smiles.com.br/mfe/emissao-passagem/?originAirport=GRU")).toBe(
      "https://www.smiles.com.br/mfe/emissao-passagem/",
    );
  });
  it("usa a página do programa quando cadastrada", () => {
    expect(paginaResgate("smiles", "https://www.smiles.com.br/mfe/emissao-passagem/?originAirport=GRU")).toBe(
      "https://www.smiles.com.br/mfe/emissao-passagem/",
    );
  });
  it("sem página cadastrada, usa o site do próprio link", () => {
    expect(paginaResgate("emirates", "https://www.emirates.com/booking/search-results/?searchRequest=abc")).toBe(
      "https://www.emirates.com/",
    );
  });
  it("nada quando o link já é a página inicial, quando não há link ou o link é inválido", () => {
    expect(paginaResgate("singapore", "https://www.singaporeair.com/")).toBeNull();
    // o link já é a página (com ou sem barra final e âncora) e não leva busca
    expect(paginaResgate("livelo", "https://www.livelo.com.br/#topo")).toBeNull();
    expect(paginaResgate("lifemiles", "https://www.lifemiles.com/fly/find/")).toBeNull();
    expect(paginaResgate("smiles", null)).toBeNull();
    expect(paginaResgate("emirates", "não é url")).toBeNull();
  });
});

describe("siglaPrograma", () => {
  it("usa a sigla cadastrada ou as iniciais do nome", () => {
    expect(siglaPrograma("livelo")).toBe("LV");
    expect(siglaPrograma("smiles")).toBe("SM");
  });
});
