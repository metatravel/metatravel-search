import { describe, expect, it } from "vitest";
import { urlAzulPeloMundo } from "@/lib/azulPeloMundo";

describe("urlAzulPeloMundo", () => {
  it("monta a busca exata, igual ao backend", () => {
    expect(urlAzulPeloMundo("gru", "PTY", "2027-02-10", "economica")).toBe(
      "https://azulpelomundo.voeazul.com.br/flights/OW/GRU/PTY/-/-/2027-02-10/-/1/0/0/0/0/ALL/F/ECONOMY/-/-/-/-/A/-",
    );
  });

  it("premium vira econômica; primeira e executiva viram BUSINESS", () => {
    expect(urlAzulPeloMundo("GRU", "MIA", "2027-01-20", "premium_economica")).toContain("/ECONOMY/");
    expect(urlAzulPeloMundo("GRU", "MIA", "2027-01-20", "executiva")).toContain("/BUSINESS/");
    expect(urlAzulPeloMundo("GRU", "MIA", "2027-01-20", "primeira")).toContain("/BUSINESS/");
  });

  it("recusa entrada inválida em vez de montar link quebrado", () => {
    expect(urlAzulPeloMundo("GR", "MIA", "2027-01-20", "economica")).toBeNull();
    expect(urlAzulPeloMundo("GRU", "MIA", "20/01/2027", "economica")).toBeNull();
    expect(urlAzulPeloMundo("GRU", "MIA", "2027-01-20", "luxo")).toBeNull();
  });
});
