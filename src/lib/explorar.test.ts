import { describe, expect, it } from "vitest";
import type { DestinoResumo, Oferta } from "@/lib/api";
import {
  ESTADO_VEIO_DO_EXPLORAR, correspondeFiltro, diasDoDestino, estimarConsultas, montarRequest, ordenarDestinos, urlBusca, validarExplorar, veioDoExplorar, resumoProgramas, rotuloProgramas, type FormExplorar,
} from "@/lib/explorar";

function oferta(p: Partial<Oferta>): Oferta {
  return {
    origem: "GRU", destino: "LIS", data_ida: "2027-03-01", data_volta: null, sentido: "ida",
    cia_aerea: "TP", cabine: "executiva", paradas: 0, duracao_minutos: 600,
    programa: "tap", milhas: 100_000, taxas_moeda: "BRL", taxas_valor: 500, taxas_brl: 500,
    cotacao_milheiro_brl: 20, custo_total_brl: 2500, link_reserva: null, fonte: "seats_aero",
    atualizado_em: "2027-02-01T10:00:00+00:00",
    preco_cash_brl: null, preco_cash_moeda: null, valor_milha_brl: null, valor_milheiro_brl: null,
    economia_brl: null, economia_percentual: null, qualidade_resgate: null,
    ...p,
  };
}

function destino(iata: string, ofertas: Oferta[]): DestinoResumo {
  const porData = ofertas.map((o) => ({ data: o.data_ida, melhor: o }));
  const comValor = ofertas.filter((o) => o.custo_total_brl != null).sort((a, b) => Number(a.custo_total_brl) - Number(b.custo_total_brl));
  return {
    destino: iata, cidade: iata, pais: "X", melhor: comValor[0] ?? null,
    datas_com_disponibilidade: ofertas.length, programas: [...new Set(ofertas.map((o) => o.programa))], por_data: porData,
  };
}

const base: FormExplorar = {
  origens: ["GRU"], modo: "regiao", regiao: "europa", destinos: [],
  dataInicio: "2027-03-01", dataFim: "2027-04-30", cabine: "executiva", programas: [],
};
const HOJE = "2027-01-10";

describe("validarExplorar", () => {
  it("formulário completo passa", () => {
    expect(validarExplorar(base, HOJE)).toBeNull();
  });

  it("campos faltando são 'incompleto' (sem alarde)", () => {
    expect(validarExplorar({ ...base, origens: [] }, HOJE)?.tipo).toBe("incompleto");
    expect(validarExplorar({ ...base, regiao: "" }, HOJE)?.tipo).toBe("incompleto");
    expect(validarExplorar({ ...base, modo: "destinos" }, HOJE)?.tipo).toBe("incompleto");
  });

  it("conflitos são 'invalido'", () => {
    expect(validarExplorar({ ...base, modo: "destinos", destinos: ["LIS", "GRU"] }, HOJE)?.mensagem).toMatch(/GRU/);
    expect(validarExplorar({ ...base, dataInicio: "2027-01-01" }, HOJE)?.mensagem).toMatch(/já passou/);
    expect(validarExplorar({ ...base, dataFim: "2027-02-01" }, HOJE)?.tipo).toBe("invalido");
    expect(validarExplorar({ ...base, origens: ["GRU", "VCP", "CNF", "GIG"] }, HOJE)?.tipo).toBe("invalido");
  });

  it("período: 121 dias passa, 122 não", () => {
    expect(validarExplorar({ ...base, dataFim: "2027-06-29" }, HOJE)).toBeNull(); // 01/03 + 120
    expect(validarExplorar({ ...base, dataFim: "2027-06-30" }, HOJE)?.mensagem).toMatch(/121/);
  });
});

describe("montarRequest", () => {
  it("manda exatamente um entre regiao e destinos", () => {
    const r1 = montarRequest(base);
    expect(r1).toMatchObject({ regiao: "europa", programas: [] });
    expect("destinos" in r1).toBe(false);
    const r2 = montarRequest({ ...base, modo: "destinos", destinos: ["LIS"] });
    expect(r2.destinos).toEqual(["LIS"]);
    expect("regiao" in r2).toBe(false);
  });
});

describe("estimarConsultas", () => {
  it("grupos de 15 destinos × janelas de 31 dias", () => {
    expect(estimarConsultas(28, "2027-03-01", "2027-04-30")).toBe(4); // 2 × 2
    expect(estimarConsultas(10, "2027-03-01", "2027-03-31")).toBe(1);
    expect(estimarConsultas(0, "2027-03-01", "2027-03-31")).toBe(0);
  });
});

describe("ordenarDestinos", () => {
  it("menor total primeiro; sem valor no fim por menor milhas; destaque é a melhor data", () => {
    const lis = destino("LIS", [oferta({ data_ida: "2027-03-02", custo_total_brl: 3000 }), oferta({ data_ida: "2027-03-05", custo_total_brl: 2400 })]);
    const mad = destino("MAD", [oferta({ destino: "MAD", custo_total_brl: 2100 })]);
    const sem1 = destino("ZRH", [oferta({ destino: "ZRH", custo_total_brl: null, taxas_brl: null, milhas: 90_000 })]);
    const sem2 = destino("VIE", [oferta({ destino: "VIE", custo_total_brl: null, taxas_brl: null, milhas: 70_000 })]);
    const r = ordenarDestinos([sem1, lis, sem2, mad], null);
    expect(r.map((x) => x.resumo.destino)).toEqual(["MAD", "LIS", "VIE", "ZRH"]);
    expect(r[1].oferta?.data_ida).toBe("2027-03-05");
    expect(r[2].total).toBeNull();
  });
});

describe("diasDoDestino", () => {
  it("preenche o período e marca as mais baratas", () => {
    const lis = destino("LIS", [
      oferta({ data_ida: "2027-03-02", custo_total_brl: 3000 }),
      oferta({ data_ida: "2027-03-03", custo_total_brl: null, taxas_brl: null }),
    ]);
    const dias = diasDoDestino(lis, { inicio: "2027-03-01", fim: "2027-03-03" }, null);
    expect(dias.map((d) => [d.data, d.status, d.posicao])).toEqual([
      ["2027-03-01", "sem_disponibilidade", null],
      ["2027-03-02", "com_valor", 1],
      ["2027-03-03", "sem_valor", null],
    ]);
  });
});

describe("urlBusca", () => {
  it("usa o fluxo de refazer busca do /busca", () => {
    expect(urlBusca("VCP", "LIS", "2027-03-05", "executiva"))
      .toBe("/busca?origem=VCP&destino=LIS&dataIda=2027-03-05&cabine=executiva");
  });
});

describe("veioDoExplorar", () => {
  it("reconhece só o estado enviado pelo calendário do Explorar", () => {
    expect(veioDoExplorar(ESTADO_VEIO_DO_EXPLORAR)).toBe(true);
    expect(veioDoExplorar(null)).toBe(false);
    expect(veioDoExplorar(undefined)).toBe(false);
    expect(veioDoExplorar("explorar")).toBe(false);
    expect(veioDoExplorar({ de: "historico" })).toBe(false);
  });
});

describe("valor parcial (Livelo, taxa não informada) no Explorar", () => {
  const livelo = (p: Partial<Oferta>) =>
    oferta({ programa: "livelo", taxas_valor: 0, taxas_brl: 0, taxas_moeda: "USD", taxas_informadas: false, ...p });

  it("destino só com parcial fica depois dos completos e antes dos sem valor", () => {
    const mco = destino("MCO", [livelo({ destino: "MCO", custo_total_brl: 500 })]);
    const mia = destino("MIA", [oferta({ destino: "MIA", custo_total_brl: 3000 })]);
    const jfk = destino("JFK", [oferta({ destino: "JFK", custo_total_brl: 2000 })]);
    const ord = destino("ORD", [oferta({ destino: "ORD", custo_total_brl: null, taxas_brl: null, milhas: 1000 })]);
    const r = ordenarDestinos([mco, ord, mia, jfk], null);
    expect(r.map((x) => x.resumo.destino)).toEqual(["JFK", "MIA", "MCO", "ORD"]);
    expect(r[2].total).toBe(500);
  });

  it("o destaque do destino é a completa, mesmo com uma parcial mais barata em outra data", () => {
    const d = destino("MCO", [
      livelo({ destino: "MCO", data_ida: "2027-03-02", custo_total_brl: 700 }),
      oferta({ destino: "MCO", data_ida: "2027-03-05", custo_total_brl: 1800 }),
    ]);
    // o helper escolhe `melhor` só pelo R$ (a parcial); a tela não confia nisso
    expect(d.melhor?.programa).toBe("livelo");
    const [item] = ordenarDestinos([d], null);
    expect(item.oferta?.data_ida).toBe("2027-03-05");
    const dias = diasDoDestino(d, { inicio: "2027-03-02", fim: "2027-03-05" }, null);
    const medalhas = dias.filter((x) => x.posicao).sort((a, b) => (a.posicao ?? 0) - (b.posicao ?? 0));
    expect(medalhas.map((x) => [x.data, x.posicao, x.parcial])).toEqual([
      ["2027-03-05", 1, false], ["2027-03-02", 2, true],
    ]);
  });
});

describe("correspondeFiltro (filtro do ranking)", () => {
  const lax = ["LAX", "Los Angeles", "Estados Unidos", "alaska", "Alaska", "united", "United"];
  it("acha pelo IATA, sem diferenciar maiúsculas", () => {
    expect(correspondeFiltro(lax, "LAX")).toBe(true);
    expect(correspondeFiltro(lax, "lax")).toBe(true);
    expect(correspondeFiltro(lax, "MIA")).toBe(false);
  });
  it("acha pela cidade, país e programa, sem acento", () => {
    expect(correspondeFiltro(lax, "los ang")).toBe(true);
    expect(correspondeFiltro(["GRU", "São Paulo", "Brasil"], "sao paulo")).toBe(true);
    expect(correspondeFiltro(lax, "alaska")).toBe(true);
  });
  it("vírgula separa termos como 'ou'", () => {
    expect(correspondeFiltro(lax, "MIA, LAX")).toBe(true);
    expect(correspondeFiltro(lax, "MIA, JFK")).toBe(false);
  });
  it("vazio ou só vírgulas deixa passar tudo", () => {
    expect(correspondeFiltro(lax, "")).toBe(true);
    expect(correspondeFiltro(lax, " , ")).toBe(true);
  });
});

describe("filtro por programa", () => {
  const nome = (s: string) => ({ smiles: "Smiles", latam_pass: "LATAM Pass", azul: "Azul", tap: "TAP" }[s] ?? s);

  it("montarRequest envia os programas (vazio = todos)", () => {
    expect(montarRequest(base).programas).toEqual([]);
    expect(montarRequest({ ...base, programas: ["smiles", "latam_pass"] }).programas).toEqual(["smiles", "latam_pass"]);
  });

  it("rótulo do seletor: Todos, Nenhum, o nome ou N programas", () => {
    expect(rotuloProgramas(null, nome)).toBe("Todos");
    expect(rotuloProgramas([], nome)).toBe("Nenhum");
    expect(rotuloProgramas(["latam_pass"], nome)).toBe("LATAM Pass");
    expect(rotuloProgramas(["smiles", "latam_pass"], nome)).toBe("2 programas");
  });

  it("resumo do resultado: até 3 nomes, depois a contagem; todos = vazio", () => {
    expect(resumoProgramas([], nome)).toBe("");
    expect(resumoProgramas(["smiles", "latam_pass"], nome)).toBe("Smiles, LATAM Pass");
    expect(resumoProgramas(["smiles", "latam_pass", "azul", "tap"], nome)).toBe("4 programas");
  });
});
