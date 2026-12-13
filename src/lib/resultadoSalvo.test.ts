import { describe, expect, it } from "vitest";
import type { BuscaResponse } from "@/lib/api";
import { camposDoSalvo, quandoFoiSalvo } from "./resultadoSalvo";

const OPCOES = [0, 1, 3, 7, 15, 30, 60] as const;
const base: BuscaResponse = {
  origem: "GRU", destino: "MIA", data_ida: "2027-03-12", data_fim: null, data_volta: null, data_volta_fim: null,
  cabine: "economica", total: 0, ofertas: [], cache_hit: false, fontes_consultadas: [], fontes_com_falha: [],
};

describe("camposDoSalvo", () => {
  it("data exata vira data de ida sem intervalo", () => {
    expect(camposDoSalvo({ ...base, data_ida: "2027-03-15" }, OPCOES)).toEqual({
      origens: ["GRU"], destinos: ["MIA"], cabines: ["economica"], dataIda: "2027-03-15", dataVolta: "", range: 0,
    });
  });

  it("janela de ±3 dias volta para a data central e ±3", () => {
    const c = camposDoSalvo({ ...base, data_ida: "2027-03-12", data_fim: "2027-03-18" }, OPCOES);
    expect([c.dataIda, c.range]).toEqual(["2027-03-15", 3]);
  });

  it("janela cortada em hoje mantém o último dia e escolhe o intervalo que cobre o período", () => {
    // salvo em 13/12 para 14/12 ±3: a fonte recebeu 13/12..17/12 (4 dias de distância)
    const c = camposDoSalvo({ ...base, data_ida: "2026-12-13", data_fim: "2026-12-17" }, OPCOES);
    expect([c.dataIda, c.range]).toEqual(["2026-12-14", 3]);
  });

  it("volta com intervalo usa o mesmo deslocamento", () => {
    const c = camposDoSalvo(
      { ...base, data_ida: "2027-03-12", data_fim: "2027-03-18", data_volta: "2027-03-22", data_volta_fim: "2027-03-28" },
      OPCOES,
    );
    expect([c.dataIda, c.dataVolta, c.range]).toEqual(["2027-03-15", "2027-03-25", 3]);
  });

  it("vira do mês sem erro de fuso", () => {
    const c = camposDoSalvo({ ...base, data_ida: "2027-02-25", data_fim: "2027-03-11" }, OPCOES);
    expect([c.dataIda, c.range]).toEqual(["2027-03-04", 7]);
  });
});

describe("quandoFoiSalvo", () => {
  it("mostra data e hora locais", () => {
    expect(quandoFoiSalvo("2026-12-13T17:30:00+00:00")).toMatch(/^13\/12\/2026 às \d{2}:30$/);
  });
});
