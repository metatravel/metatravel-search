import { describe, expect, it, vi } from "vitest";
import type { ExplorarResponse, Oferta } from "@/lib/api";
import type { FormExplorar } from "@/lib/explorar";
import {
  CHAVE_ABERTOS, CHAVE_SALVO, VALIDADE_SALVO_MS, VERSAO_SALVO, gravarAbertos, gravarSalvo, interpretarSalvo, lerAbertos, restaurarSalvo,
} from "@/lib/explorarSalvo";

const AGORA = Date.parse("2027-02-10T12:00:00Z");

const oferta: Oferta = {
  origem: "GRU", destino: "LIS", data_ida: "2027-03-02", data_volta: null, sentido: "ida",
  cia_aerea: "TP", cabine: "executiva", paradas: 0, duracao_minutos: 600, programa: "tap", milhas: 70000,
  taxas_moeda: "EUR", taxas_valor: 120.5, taxas_brl: 732.64, cotacao_milheiro_brl: 22, custo_total_brl: 2272.64,
  preco_cash_brl: null, preco_cash_moeda: null, valor_milha_brl: null, valor_milheiro_brl: null,
  economia_brl: null, economia_percentual: null, qualidade_resgate: null,
  link_reserva: null, fonte: "seats_aero", atualizado_em: "2027-02-01T10:00:00+00:00",
};

const form: FormExplorar = {
  origens: ["GRU"], modo: "regiao", regiao: "europa", destinos: [],
  dataInicio: "2027-03-01", dataFim: "2027-03-31", cabine: "executiva", programas: [],
};

const resultado: ExplorarResponse = {
  origens: ["GRU"], regiao: "europa", destinos_consultados: ["LIS", "MAD"],
  data_ida: "2027-03-01", data_fim: "2027-03-31", cabine: "executiva", cache_hit: false,
  fontes_consultadas: ["seats_aero"], fontes_com_falha: [], fontes_truncadas: [], cota_restante: 812,
  destinos: [{
    destino: "LIS", cidade: "Lisboa", pais: "Portugal", melhor: oferta, datas_com_disponibilidade: 1,
    programas: ["tap"], por_data: [{ data: "2027-03-02", melhor: oferta }],
  }],
};

const valido = () => ({ v: VERSAO_SALVO, form, resultado, salvoEm: AGORA - 60_000 });

function storageFalso(inicial: Record<string, string> = {}) {
  const dados = { ...inicial };
  return {
    dados,
    getItem: vi.fn((k: string) => dados[k] ?? null),
    setItem: vi.fn((k: string, v: string) => { dados[k] = v; }),
    removeItem: vi.fn((k: string) => { delete dados[k]; }),
  };
}

describe("interpretarSalvo", () => {
  it("aceita o formato atual dentro de 1 h", () => {
    const s = interpretarSalvo(JSON.stringify(valido()), AGORA);
    expect(s?.resultado?.destinos[0].por_data[0].melhor.custo_total_brl).toBe(2272.64);
    expect(interpretarSalvo(JSON.stringify({ ...valido(), resultado: null }), AGORA)?.resultado).toBeNull();
  });

  it("descarta objeto antigo: sem versão, versão diferente ou vencido", () => {
    const { v: _v, ...semVersao } = valido();
    expect(interpretarSalvo(JSON.stringify(semVersao), AGORA)).toBeNull();
    expect(interpretarSalvo(JSON.stringify({ ...valido(), v: 0 }), AGORA)).toBeNull();
    expect(interpretarSalvo(JSON.stringify({ ...valido(), salvoEm: AGORA - VALIDADE_SALVO_MS - 1 }), AGORA)).toBeNull();
    // relógio no futuro ou salvoEm não numérico
    expect(interpretarSalvo(JSON.stringify({ ...valido(), salvoEm: AGORA + 60_000 }), AGORA)).toBeNull();
    expect(interpretarSalvo(JSON.stringify({ ...valido(), salvoEm: "ontem" }), AGORA)).toBeNull();
  });

  it("descarta objeto incompleto", () => {
    const semPorData = JSON.parse(JSON.stringify(valido()));
    delete semPorData.resultado.destinos[0].por_data;
    expect(interpretarSalvo(JSON.stringify(semPorData), AGORA)).toBeNull();

    const ofertaSemMilhas = JSON.parse(JSON.stringify(valido()));
    delete ofertaSemMilhas.resultado.destinos[0].por_data[0].melhor.milhas;
    expect(interpretarSalvo(JSON.stringify(ofertaSemMilhas), AGORA)).toBeNull();

    // Decimal em texto (formato anterior à normalização) não passa
    const decimalTexto = JSON.parse(JSON.stringify(valido()));
    decimalTexto.resultado.destinos[0].melhor.custo_total_brl = "2272.64";
    expect(interpretarSalvo(JSON.stringify(decimalTexto), AGORA)).toBeNull();

    expect(interpretarSalvo(JSON.stringify({ ...valido(), form: { ...form, modo: "outro" } }), AGORA)).toBeNull();
    expect(interpretarSalvo(JSON.stringify({ ...valido(), resultado: { destinos: [] } }), AGORA)).toBeNull();
  });

  it("descarta JSON quebrado", () => {
    expect(interpretarSalvo("{\"v\":1,\"form\":", AGORA)).toBeNull();
    expect(interpretarSalvo("null", AGORA)).toBeNull();
    expect(interpretarSalvo("[]", AGORA)).toBeNull();
  });
});

describe("restaurarSalvo / gravarSalvo", () => {
  it("grava e restaura", () => {
    const st = storageFalso();
    gravarSalvo(st, { form, resultado }, AGORA - 1000);
    expect(restaurarSalvo(st, AGORA)?.form).toEqual(form);
    expect(st.removeItem).not.toHaveBeenCalled();
  });

  it("conteúdo inválido é descartado e a chave é limpa", () => {
    for (const ruim of ["{quebrado", JSON.stringify({ form, resultado, salvoEm: AGORA })]) {
      const st = storageFalso({ [CHAVE_SALVO]: ruim });
      expect(restaurarSalvo(st, AGORA)).toBeNull();
      expect(st.removeItem).toHaveBeenCalledWith(CHAVE_SALVO);
      expect(st.dados[CHAVE_SALVO]).toBeUndefined();
    }
  });

  it("storage que lança ou ausente não quebra a tela", () => {
    const quebrado = {
      getItem: () => { throw new Error("SecurityError"); },
      setItem: () => { throw new Error("QuotaExceeded"); },
      removeItem: () => { throw new Error("SecurityError"); },
    };
    expect(restaurarSalvo(quebrado, AGORA)).toBeNull();
    expect(() => gravarSalvo(quebrado, { form, resultado }, AGORA)).not.toThrow();
    expect(restaurarSalvo(null, AGORA)).toBeNull();
  });
});

describe("destinos abertos (Voltar da Busca)", () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  const resultado = { destinos: [{ destino: "LIS" }, { destino: "MCO" }] } as unknown as ExplorarResponse;

  it("grava e relê os destinos abertos que existem no resultado", () => {
    const s = mem();
    gravarAbertos(s, new Set(["MCO", "XXX"]));
    expect([...lerAbertos(s, resultado)]).toEqual(["MCO"]);
  });

  it("sem resultado, sem storage ou com lixo guardado devolve vazio", () => {
    const s = mem();
    gravarAbertos(s, ["MCO"]);
    expect(lerAbertos(s, null).size).toBe(0);
    expect(lerAbertos(null, resultado).size).toBe(0);
    s.setItem(CHAVE_ABERTOS, "{quebrado");
    expect(lerAbertos(s, resultado).size).toBe(0);
    s.setItem(CHAVE_ABERTOS, JSON.stringify({ a: 1 }));
    expect(lerAbertos(s, resultado).size).toBe(0);
    s.setItem(CHAVE_ABERTOS, JSON.stringify(["mco", 3, "MCO"]));
    expect([...lerAbertos(s, resultado)]).toEqual(["MCO"]);
  });
});

describe("taxas_informadas no conteúdo salvo", () => {
  const comTaxas = (v: unknown) => {
    const x = JSON.parse(JSON.stringify(valido()));
    x.resultado.destinos[0].por_data[0].melhor.taxas_informadas = v;
    return JSON.stringify(x);
  };
  it("aceita ausente ou booleano", () => {
    expect(interpretarSalvo(JSON.stringify(valido()), AGORA)).not.toBeNull();
    expect(interpretarSalvo(comTaxas(false), AGORA)).not.toBeNull();
    expect(interpretarSalvo(comTaxas(true), AGORA)).not.toBeNull();
  });
  it("descarta quando não é booleano", () => {
    expect(interpretarSalvo(comTaxas("false"), AGORA)).toBeNull();
    expect(interpretarSalvo(comTaxas(0), AGORA)).toBeNull();
    expect(interpretarSalvo(comTaxas(null), AGORA)).toBeNull();
  });
});

describe("programas no formulário salvo", () => {
  const comForm = (f: Record<string, unknown>) => JSON.stringify({ ...valido(), form: f });

  it("formulário antigo, sem o campo, vira 'todos' ([])", () => {
    const { programas: _p, ...antigo } = form;
    const s = interpretarSalvo(comForm(antigo), AGORA);
    expect(s).not.toBeNull();
    expect(s?.form.programas).toEqual([]);
  });

  it("aceita lista de slugs válida", () => {
    expect(interpretarSalvo(comForm({ ...form, programas: ["smiles", "latam_pass"] }), AGORA)?.form.programas)
      .toEqual(["smiles", "latam_pass"]);
  });

  it("descarta lista inválida", () => {
    for (const ruim of ["smiles", [1], ["Smiles"], ["latam-pass"], ["smiles", "smiles"], null]) {
      expect(interpretarSalvo(comForm({ ...form, programas: ruim }), AGORA)).toBeNull();
    }
  });
});
