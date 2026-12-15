import { describe, expect, it } from "vitest";
import type { Combinacao, Oferta, Segmento, Trip } from "@/lib/api";
import {
  CHAVE_FORM_CONEXOES, FORM_CONEXOES_VAZIO,
  chegadaDoVoo, classificarConexao, compararComDireto, descreverEspera, formatarDuracao, gravarFormConexoes,
  lerFormConexoes, melhorCombinacao, minutosDeConexao, momentoLocal, montarRequestConexoes, paresViaveis,
  alternativaDiaSeguinte, partidaDoVoo, resumoVoo, separarPorPreco, validarConexoes,
  type FormConexoes,
} from "@/lib/conexoes";

const HOJE = "2027-01-15";

function seg(p: Partial<Segmento> & Pick<Segmento, "origem" | "destino">): Segmento {
  return { partida: null, chegada: null, numero_voo: null, duracao_minutos: null, escala: false, ...p };
}

function voo(id: string, segmentos: Segmento[]): Trip {
  return {
    id, origem: segmentos[0].origem, destino: segmentos[segmentos.length - 1].destino,
    data: segmentos[0].partida_data ?? "2027-02-10", cabine: "economica", milhas: 35000,
    taxas_valor: 0, taxas_moeda: "BRL", paradas: segmentos.length - 1, duracao_minutos: null,
    segmentos, link_reserva: null,
  };
}

/** GRU 22:05 (10/02) → DFW 06:10 do dia seguinte: o voo noturno típico do Brasil para os EUA. */
const NOTURNO = voo("t1", [seg({
  origem: "GRU", destino: "DFW", numero_voo: "AA962",
  partida: "22:05", partida_data: "2027-02-10", chegada: "06:10", chegada_data: "2027-02-11",
})]);

function saindoDeDfw(id: string, data: string, hora: string): Trip {
  return voo(id, [seg({ origem: "DFW", destino: "LAX", numero_voo: id, partida: hora, partida_data: data, chegada: "12:00", chegada_data: data })]);
}

describe("minutosDeConexao", () => {
  it("conta no relógio local do hub, no mesmo dia", () => {
    expect(minutosDeConexao("2027-02-11T06:10", "2027-02-11T10:30")).toBe(260);
  });

  it("2º trecho no dia seguinte (virada de dia)", () => {
    expect(minutosDeConexao("2027-02-10T20:00", "2027-02-11T08:00")).toBe(720);
  });

  it("virada de mês e de ano", () => {
    expect(minutosDeConexao("2027-02-28T23:30", "2027-03-01T02:00")).toBe(150);
    expect(minutosDeConexao("2027-12-31T23:30", "2028-01-01T01:30")).toBe(120);
  });

  it("negativo quando o 2º voo sai antes da chegada", () => {
    expect(minutosDeConexao("2027-02-11T06:10", "2027-02-11T05:10")).toBe(-60);
  });

  it("aceita segundos e o mesmo sufixo de fuso nos dois horários", () => {
    expect(minutosDeConexao("2027-02-11T06:10:00Z", "2027-02-11T10:10:00Z")).toBe(240);
    expect(minutosDeConexao("2027-02-11T06:10:00-06:00", "2027-02-11T08:40:00-06:00")).toBe(150);
  });

  it("null se faltar horário ou se for inválido", () => {
    expect(minutosDeConexao(null, "2027-02-11T10:30")).toBeNull();
    expect(minutosDeConexao("2027-02-11T06:10", undefined)).toBeNull();
    expect(minutosDeConexao("06:10", "10:30")).toBeNull();
    expect(minutosDeConexao("2027-02-31T06:10", "2027-03-01T10:30")).toBeNull();
    expect(minutosDeConexao("2027-02-11T25:10", "2027-02-11T10:30")).toBeNull();
  });
});

describe("classificarConexao", () => {
  it("limites de 4 h e 2 h", () => {
    expect(classificarConexao(600)).toBe("ok");
    expect(classificarConexao(240)).toBe("ok");
    expect(classificarConexao(239)).toBe("apertada");
    expect(classificarConexao(120)).toBe("apertada");
    expect(classificarConexao(119)).toBe("inviavel");
    expect(classificarConexao(0)).toBe("inviavel");
    expect(classificarConexao(-30)).toBe("inviavel");
  });

  it("sem minutos = sem_data", () => {
    expect(classificarConexao(null)).toBe("sem_data");
    expect(classificarConexao(undefined)).toBe("sem_data");
  });
});

describe("momentoLocal, chegadaDoVoo e partidaDoVoo", () => {
  it("junta data e horário locais", () => {
    expect(momentoLocal("2027-02-11", "06:10")).toBe("2027-02-11T06:10");
    expect(momentoLocal(null, "06:10")).toBeNull();
    expect(momentoLocal("2027-02-11", null)).toBeNull();
    expect(momentoLocal("2027-02-11", "24:00")).toBeNull();
  });

  it("chegada do voo noturno = data de chegada (dia seguinte) + horário do último segmento", () => {
    expect(chegadaDoVoo(NOTURNO)).toBe("2027-02-11T06:10");
    expect(partidaDoVoo(NOTURNO)).toBe("2027-02-10T22:05");
  });

  it("com escala, usa o último segmento para chegar e o primeiro para partir", () => {
    const comEscala = voo("t", [
      seg({ origem: "GRU", destino: "MIA", partida: "23:50", partida_data: "2027-02-10", chegada: "05:55", chegada_data: "2027-02-11" }),
      seg({ origem: "MIA", destino: "DFW", partida: "08:00", partida_data: "2027-02-11", chegada: "10:20", chegada_data: "2027-02-11" }),
    ]);
    expect(partidaDoVoo(comEscala)).toBe("2027-02-10T23:50");
    expect(chegadaDoVoo(comEscala)).toBe("2027-02-11T10:20");
  });

  it("sem a data (resposta antiga da fonte) devolve null em vez de adivinhar", () => {
    const semData = voo("t", [seg({ origem: "GRU", destino: "DFW", partida: "22:05", chegada: "06:10" })]);
    expect(chegadaDoVoo(semData)).toBeNull();
    expect(partidaDoVoo(semData)).toBeNull();
    expect(chegadaDoVoo(voo("x", [seg({ origem: "GRU", destino: "DFW" })]))).toBeNull();
  });
});

describe("paresViaveis", () => {
  it("voo noturno: classifica e ordena por classe e menor espera", () => {
    const trecho2 = [
      saindoDeDfw("AA15", "2027-02-11", "15:00"), // 8h50 → ok
      saindoDeDfw("AA07", "2027-02-11", "07:00"), // 50 min → inviável
      saindoDeDfw("AA09", "2027-02-11", "09:00"), // 2h50 → apertada
      saindoDeDfw("AA11", "2027-02-11", "11:00"), // 4h50 → ok
    ];
    const pares = paresViaveis([NOTURNO], trecho2);
    expect(pares.map((p) => [p.trecho2.id, p.classe, p.minutos])).toEqual([
      ["AA11", "ok", 290],
      ["AA15", "ok", 530],
      ["AA09", "apertada", 170],
      ["AA07", "inviavel", 50],
    ]);
    expect(pares[0].chegada).toBe("2027-02-11T06:10");
    expect(pares[0].partida).toBe("2027-02-11T11:00");
  });

  it("2º trecho no mesmo dia da partida do voo noturno é inviável (já saiu antes da chegada)", () => {
    const [par] = paresViaveis([NOTURNO], [saindoDeDfw("AA20", "2027-02-10", "20:00")]);
    expect(par.classe).toBe("inviavel");
    expect(par.minutos).toBe(-610);
    expect(descreverEspera(par.minutos)).toBe("2º voo sai 10h 10min antes da chegada");
  });

  it("chegada à noite e 2º trecho no dia seguinte (pernoite no hub)", () => {
    const tarde = voo("t1b", [seg({
      origem: "GRU", destino: "DFW", partida: "09:00", partida_data: "2027-02-10", chegada: "18:30", chegada_data: "2027-02-10",
    })]);
    const [par] = paresViaveis([tarde], [saindoDeDfw("AA08", "2027-02-11", "08:00")]);
    expect(par.minutos).toBe(810);
    expect(par.classe).toBe("ok");
  });

  it("sem data entra como sem_data, depois das apertadas e antes das inviáveis", () => {
    const semData = voo("AA99", [seg({ origem: "DFW", destino: "LAX", partida: "13:00", chegada: "14:00" })]);
    const pares = paresViaveis([NOTURNO], [saindoDeDfw("AA07", "2027-02-11", "07:00"), semData, saindoDeDfw("AA09", "2027-02-11", "09:00")]);
    expect(pares.map((p) => [p.trecho2.id, p.classe])).toEqual([
      ["AA09", "apertada"],
      ["AA99", "sem_data"],
      ["AA07", "inviavel"],
    ]);
    expect(pares[1].minutos).toBeNull();
  });

  it("inviáveis: os mais perto de dar certo primeiro", () => {
    const pares = paresViaveis([NOTURNO], [saindoDeDfw("A", "2027-02-11", "05:00"), saindoDeDfw("B", "2027-02-11", "07:30")]);
    expect(pares.map((p) => p.trecho2.id)).toEqual(["B", "A"]);
  });

  it("listas vazias → nenhum par", () => {
    expect(paresViaveis([], [saindoDeDfw("A", "2027-02-11", "10:00")])).toEqual([]);
    expect(paresViaveis([NOTURNO], [])).toEqual([]);
  });
});

describe("formatarDuracao e descreverEspera", () => {
  it("formata horas e minutos", () => {
    expect(formatarDuracao(255)).toBe("4h 15min");
    expect(formatarDuracao(240)).toBe("4h");
    expect(formatarDuracao(45)).toBe("45min");
    expect(formatarDuracao(0)).toBe("0min");
    expect(formatarDuracao(-90)).toBe("1h 30min");
    expect(formatarDuracao(1500)).toBe("25h");
  });

  it("descreve a espera", () => {
    expect(descreverEspera(255)).toBe("4h 15min de espera");
    expect(descreverEspera(-60)).toBe("2º voo sai 1h antes da chegada");
    expect(descreverEspera(null)).toBe("confira o horário no site");
  });
});

describe("resumoVoo", () => {
  it("horários, chegada no dia seguinte, voos e escalas", () => {
    const comEscala = voo("t", [
      seg({ origem: "GRU", destino: "MIA", numero_voo: "AA930", partida: "23:50", partida_data: "2027-02-10", chegada: "05:55", chegada_data: "2027-02-11" }),
      seg({ origem: "MIA", destino: "DFW", numero_voo: "AA1500", partida: "08:00", partida_data: "2027-02-11", chegada: "10:20", chegada_data: "2027-02-11" }),
    ]);
    expect(resumoVoo(comEscala)).toEqual({
      partida: "23:50", chegada: "10:20", diasDepois: 1, voos: ["AA930", "AA1500"], escalas: ["MIA"],
    });
  });

  it("sem datas: diasDepois null", () => {
    const r = resumoVoo(voo("t", [seg({ origem: "GRU", destino: "DFW", partida: "22:05", chegada: "06:10" })]));
    expect(r.diasDepois).toBeNull();
    expect(r.escalas).toEqual([]);
  });
});

describe("validarConexoes", () => {
  const ok: FormConexoes = { ...FORM_CONEXOES_VAZIO, origens: ["GRU"], destino: "LAX", dataIda: "2027-02-10" };

  it("formulário mínimo é válido", () => {
    expect(validarConexoes(ok, HOJE)).toBeNull();
  });

  it("campos faltando são 'incompleto'", () => {
    expect(validarConexoes({ ...ok, origens: [] }, HOJE)?.tipo).toBe("incompleto");
    expect(validarConexoes({ ...ok, destino: "" }, HOJE)?.tipo).toBe("incompleto");
    expect(validarConexoes({ ...ok, dataIda: "" }, HOJE)?.tipo).toBe("incompleto");
    expect(validarConexoes({ ...ok, modoHubs: "manual", hubs: [] }, HOJE)?.tipo).toBe("incompleto");
  });

  it("destino nas origens, data passada e hub repetido são 'invalido'", () => {
    expect(validarConexoes({ ...ok, origens: ["GRU", "LAX"] }, HOJE)?.mensagem).toMatch(/LAX/);
    expect(validarConexoes({ ...ok, dataIda: "2027-01-14" }, HOJE)?.mensagem).toMatch(/já passou/);
    expect(validarConexoes({ ...ok, modoHubs: "manual", hubs: ["DFW", "GRU"] }, HOJE)?.mensagem).toMatch(/GRU/);
    expect(validarConexoes({ ...ok, origens: ["GRU", "VCP", "CNF", "GIG"] }, HOJE)?.tipo).toBe("invalido");
  });

  it("janela de no máximo 7 dias (ida + 6)", () => {
    expect(validarConexoes({ ...ok, dataFim: "2027-02-16" }, HOJE)).toBeNull();
    const p = validarConexoes({ ...ok, dataFim: "2027-02-17" }, HOJE);
    expect(p?.tipo).toBe("invalido");
    expect(p?.mensagem).toMatch(/16\/02\/2027/);
    expect(validarConexoes({ ...ok, dataFim: "2027-02-09" }, HOJE)?.tipo).toBe("invalido");
  });

  it("hubs manuais: até 30", () => {
    const hubs = Array.from({ length: 31 }, (_, i) => `A${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`);
    expect(validarConexoes({ ...ok, modoHubs: "manual", hubs }, HOJE)?.mensagem).toMatch(/30/);
    expect(validarConexoes({ ...ok, modoHubs: "manual", hubs: hubs.slice(0, 30) }, HOJE)).toBeNull();
  });
});

describe("montarRequestConexoes", () => {
  const base: FormConexoes = { ...FORM_CONEXOES_VAZIO, origens: ["GRU"], destino: "LAX", dataIda: "2027-02-10", hubs: ["DFW"] };

  it("automático manda hubs vazio e omite data_fim vazia", () => {
    expect(montarRequestConexoes(base)).toEqual({
      origens: ["GRU"], destino: "LAX", data_ida: "2027-02-10", cabine: "economica", programas: [], hubs: [], dias_conexao: 1,
    });
  });

  it("manual manda os hubs; janela manda data_fim", () => {
    const r = montarRequestConexoes({ ...base, modoHubs: "manual", dataFim: "2027-02-12", diasConexao: 2 });
    expect(r.hubs).toEqual(["DFW"]);
    expect(r.data_fim).toBe("2027-02-12");
    expect(r.dias_conexao).toBe(2);
  });
});

describe("destaque direto × combinação", () => {
  const oferta = {} as Oferta;
  const combo = (p: Partial<Combinacao>): Combinacao => ({
    hub: "DFW", data_ida: "2027-02-10", dias_conexao: 0, trecho1: oferta, trecho2: oferta,
    custo_total_brl: 2000, taxas_informadas: true, direto_mesmo_dia_brl: null, economia_brl: null, economia_percentual: null, ...p,
  });

  it("melhorCombinacao: completo vence parcial; menor total; empate → menos dias", () => {
    expect(melhorCombinacao([])).toBeNull();
    expect(melhorCombinacao([combo({ custo_total_brl: null })])).toBeNull();
    const parcialBarata = combo({ hub: "MIA", custo_total_brl: 1000, taxas_informadas: false });
    const completa = combo({ hub: "DFW", custo_total_brl: 2000 });
    expect(melhorCombinacao([parcialBarata, completa])?.hub).toBe("DFW");
    const mesmaComUmDia = combo({ hub: "IAH", custo_total_brl: 2000, dias_conexao: 1 });
    expect(melhorCombinacao([mesmaComUmDia, completa])?.hub).toBe("DFW");
    expect(melhorCombinacao([completa, combo({ hub: "ORD", custo_total_brl: 1500 })])?.hub).toBe("ORD");
  });

  it("compararComDireto: economia positiva, negativa e sem valor", () => {
    expect(compararComDireto(4100, 2350)).toEqual({ brl: 1750, percentual: 42.7 });
    expect(compararComDireto(2000, 2300)).toEqual({ brl: -300, percentual: -15 });
    expect(compararComDireto(null, 2300)).toBeNull();
    expect(compararComDireto(2000, null)).toBeNull();
    expect(compararComDireto(0, 100)).toEqual({ brl: -100, percentual: null });
  });
});

describe("último formulário (localStorage)", () => {
  function memoria() {
    const dados = new Map<string, string>();
    return { getItem: (k: string) => dados.get(k) ?? null, setItem: (k: string, v: string) => { dados.set(k, v); }, dados };
  }
  const form: FormConexoes = {
    origens: ["GRU", "VCP"], destino: "LAX", dataIda: "2027-02-10", dataFim: "2027-02-12", cabine: "executiva",
    programas: ["latam_pass"], diasConexao: 2, modoHubs: "manual", hubs: ["DFW", "MIA"],
  };

  it("grava e lê de volta", () => {
    const s = memoria();
    gravarFormConexoes(s, form);
    expect(lerFormConexoes(s, HOJE)).toEqual(form);
  });

  it("datas que já passaram são descartadas, o resto fica", () => {
    const s = memoria();
    gravarFormConexoes(s, form);
    const lido = lerFormConexoes(s, "2027-03-01");
    expect(lido?.dataIda).toBe("");
    expect(lido?.dataFim).toBe("");
    expect(lido?.origens).toEqual(["GRU", "VCP"]);
  });

  it("lixo, outra versão ou armazenamento bloqueado → null, sem exceção", () => {
    const s = memoria();
    s.setItem(CHAVE_FORM_CONEXOES, "{não é json");
    expect(lerFormConexoes(s, HOJE)).toBeNull();
    s.setItem(CHAVE_FORM_CONEXOES, JSON.stringify({ v: 99, form }));
    expect(lerFormConexoes(s, HOJE)).toBeNull();
    const bloqueado = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceeded"); } };
    expect(lerFormConexoes(bloqueado, HOJE)).toBeNull();
    expect(() => gravarFormConexoes(bloqueado, form)).not.toThrow();
    expect(lerFormConexoes(null, HOJE)).toBeNull();
  });

  it("valores fora do esperado voltam ao padrão", () => {
    const s = memoria();
    s.setItem(CHAVE_FORM_CONEXOES, JSON.stringify({ v: 1, form: { ...form, diasConexao: 5, modoHubs: "x", origens: ["gru", "VCP", 3], destino: "lax" } }));
    const lido = lerFormConexoes(s, HOJE);
    expect(lido?.diasConexao).toBe(1);
    expect(lido?.modoHubs).toBe("auto");
    expect(lido?.origens).toEqual(["VCP"]);
    expect(lido?.destino).toBe("");
  });
});

describe("separarPorPreco e pares sem repetição", () => {
  const trip = (id: string, milhas: number, voos: [string, string, string, string, string][]): Trip => ({
    id, origem: voos[0][1], destino: voos[voos.length - 1][2], data: "2027-02-11", cabine: "economica", milhas,
    taxas_valor: 0, taxas_moeda: "BRL", paradas: voos.length - 1, duracao_minutos: null, link_reserva: null,
    segmentos: voos.map(([numero, origem, destino, partida, chegada]) => ({
      origem, destino, numero_voo: numero, partida: partida.slice(11), chegada: chegada.slice(11),
      partida_data: partida.slice(0, 10), chegada_data: chegada.slice(0, 10), duracao_minutos: null, escala: false,
    })),
  });

  it("separa os voos pelo preço da combinação, com 1% de folga", () => {
    const barato = trip("a", 41112, [["LA8186", "GRU", "MCO", "2027-02-11T11:55", "2027-02-11T18:45"]]);
    const quase = trip("b", 41400, [["LA8126", "GRU", "MCO", "2027-02-11T08:50", "2027-02-11T15:40"]]);
    const caro = trip("c", 176400, [["LA2419", "GRU", "LIM", "2027-02-11T06:30", "2027-02-11T10:00"], ["LA5464", "ATL", "MCO", "2027-02-11T20:00", "2027-02-11T22:40"]]);
    const r = separarPorPreco([caro, barato, quase], 41112);
    expect(r.noPreco.map((t) => t.id)).toEqual(["a", "b"]);
    expect(r.outros.map((t) => t.id)).toEqual(["c"]);
  });

  it("sem nenhum voo no preço, nenhum passa por voo da combinação (a disponibilidade mudou)", () => {
    const t = trip("a", 50000, [["X1", "GRU", "MCO", "2027-02-11T11:55", "2027-02-11T18:45"]]);
    expect(separarPorPreco([t], 41112)).toEqual({ noPreco: [], outros: [t] });
  });

  it("itinerários que chegam no mesmo voo ao hub viram um par só, o de menos pontos", () => {
    const a = trip("a", 167000, [["LA8190", "GRU", "MIA", "2027-02-11T23:00", "2027-02-12T05:00"], ["LA8754", "ATL", "MCO", "2027-02-12T13:00", "2027-02-12T15:40"]]);
    const b = trip("b", 150000, [["LA8194", "GRU", "MIA", "2027-02-11T10:15", "2027-02-11T17:00"], ["LA8754", "ATL", "MCO", "2027-02-12T13:00", "2027-02-12T15:40"]]);
    const t2 = trip("x", 39748, [["UA1621", "MCO", "ORD", "2027-02-12T19:55", "2027-02-12T22:00"]]);
    const pares = paresViaveis([a, b], [t2]);
    expect(pares).toHaveLength(1);
    expect(pares[0].trecho1.id).toBe("b");
    expect(pares[0].minutos).toBe(255);
  });
});


describe("alternativaDiaSeguinte", () => {
  const of = (p: Partial<Oferta>): Oferta => ({
    origem: "GRU", destino: "JFK", data_ida: "2027-02-10", data_volta: null, cia_aerea: "AA", cabine: "economica", paradas: 0,
    duracao_minutos: null, programa: "smiles", milhas: 71000, taxas_moeda: "BRL", taxas_valor: 0, taxas_brl: 0,
    cotacao_milheiro_brl: 16.5, custo_total_brl: 1171.5, link_reserva: null, fonte: "seats_aero", atualizado_em: "",
    preco_cash_brl: null, preco_cash_moeda: null, valor_milha_brl: null, valor_milheiro_brl: null, economia_brl: null,
    economia_percentual: null, qualidade_resgate: null, sentido: "ida", ...p,
  });
  const combo = (dias: number, total: number, p: Partial<Oferta> = {}): Combinacao => ({
    hub: "JFK", data_ida: "2027-02-10", dias_conexao: dias, trecho1: of(p),
    trecho2: of({ origem: "JFK", destino: "LAX", data_ida: `2027-02-1${dias}`, programa: "avios_qatar", milhas: 16000 }),
    custo_total_brl: total, taxas_informadas: true, direto_mesmo_dia_brl: null, economia_brl: null, economia_percentual: null,
  });

  it("acha a mesma ida com o 2º voo mais dias depois, a mais barata", () => {
    const atual = combo(0, 2169.9);
    const d1 = combo(1, 2343), d2 = combo(2, 2300);
    expect(alternativaDiaSeguinte(atual, [atual, d1, d2])).toBe(d2);
  });

  it("ignora outro programa ou pontos no trecho 1, outro hub e dias anteriores", () => {
    const atual = combo(1, 2000);
    const outros = [combo(0, 1000), combo(2, 2100, { programa: "latam_pass" }), combo(2, 2100, { milhas: 80000 }),
      { ...combo(2, 2100), hub: "MIA" }];
    expect(alternativaDiaSeguinte(atual, outros)).toBeNull();
  });
});
