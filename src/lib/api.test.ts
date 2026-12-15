import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn(async () => ({ data: { session: { access_token: "tok-123" } } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: () => getSession() } },
}));

import {
  ErroApi, EXPLORAR_TIMEOUT_MS, buscarConexoes, buscarPassagens, explorar, normalizarOferta, paraNumero,
  type ConexoesRequest, type ExplorarRequest,
} from "@/lib/api";

const req: ExplorarRequest = {
  origens: ["GRU"], regiao: "europa", data_ida: "2027-03-01", data_fim: "2027-03-31", cabine: "executiva", programas: [],
};

/** Oferta como o backend serializa: Decimal em texto. */
const ofertaBruta = {
  origem: "GRU", destino: "LIS", data_ida: "2027-03-02", data_volta: null, sentido: "ida",
  cia_aerea: "TP", cabine: "executiva", paradas: 0, duracao_minutos: 600, programa: "tap", milhas: 70000,
  taxas_moeda: "EUR", taxas_valor: "120.50", taxas_brl: "732.64", cotacao_milheiro_brl: "22.00",
  custo_total_brl: "1364.45", preco_cash_brl: null, preco_cash_moeda: null, valor_milha_brl: null,
  valor_milheiro_brl: null, economia_brl: null, economia_percentual: null, qualidade_resgate: null,
  link_reserva: null, fonte: "seats_aero", atualizado_em: "2027-02-01T10:00:00+00:00",
};

/** Como o fetch real: rejeita com AbortError quando o sinal é (ou já estava) abortado. */
function fetchQueSoTerminaAbortado(_url: string, init: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const abortar = () => reject(new DOMException("Aborted", "AbortError"));
    if (init.signal?.aborted) abortar();
    else init.signal?.addEventListener("abort", abortar);
  });
}

function resposta(status: number, corpo: unknown): Response {
  return new Response(typeof corpo === "string" ? corpo : JSON.stringify(corpo), {
    status, headers: { "Content-Type": "application/json" },
  });
}

describe("normalização de Decimal", () => {
  it('"1364.45" vira 1364.45 e null continua null', () => {
    expect(paraNumero("1364.45")).toBe(1364.45);
    expect(paraNumero(null)).toBeNull();
    expect(paraNumero(undefined)).toBeNull();
    expect(paraNumero("abc")).toBeNull();
    const o = normalizarOferta(ofertaBruta);
    expect(o.custo_total_brl).toBe(1364.45);
    expect(o.taxas_valor).toBe(120.5);
    expect(o.taxas_brl).toBe(732.64);
    expect(o.cotacao_milheiro_brl).toBe(22);
    expect(o.preco_cash_brl).toBeNull();
    expect(o.economia_percentual).toBeNull();
    // campos que não são Decimal ficam como vieram
    expect(o.milhas).toBe(70000);
    expect(o.origem).toBe("GRU");
  });

  it("taxas_valor ausente vira 0 (não é opcional no backend)", () => {
    expect(normalizarOferta({ ...ofertaBruta, taxas_valor: null }).taxas_valor).toBe(0);
  });
});

describe("chamadas à API", () => {
  const fetchMock = vi.fn();
  beforeEach(() => { vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    fetchMock.mockReset();
    getSession.mockReset();
    getSession.mockImplementation(async () => ({ data: { session: { access_token: "tok-123" } } }));
  });

  it("buscarPassagens normaliza os Decimal das ofertas", async () => {
    fetchMock.mockResolvedValue(resposta(200, { origem: "GRU", destino: "LIS", total: 1, ofertas: [ofertaBruta] }));
    const r = await buscarPassagens({ origem: "GRU", destino: "LIS", data_ida: "2027-03-02", cabine: "executiva" });
    expect(r.ofertas[0].custo_total_brl).toBe(1364.45);
    expect(r.ofertas[0].preco_cash_brl).toBeNull();
  });

  describe("explorar()", () => {
    it("faz POST com JSON e Bearer da sessão", async () => {
      fetchMock.mockResolvedValue(resposta(200, { destinos: [] }));
      await explorar(req);
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toMatch(/\/api\/explorar$/);
      expect(init.method).toBe("POST");
      expect(init.headers.Authorization).toBe("Bearer tok-123");
      expect(JSON.parse(init.body)).toEqual(req);
    });

    it("normaliza melhor e por_data", async () => {
      fetchMock.mockResolvedValue(resposta(200, {
        destinos: [{ destino: "LIS", melhor: ofertaBruta, por_data: [{ data: "2027-03-02", melhor: ofertaBruta }] }],
      }));
      const r = await explorar(req);
      expect(r.destinos[0].melhor?.custo_total_brl).toBe(1364.45);
      expect(r.destinos[0].por_data[0].melhor.taxas_brl).toBe(732.64);
    });

    it("429 vira ErroApi com a mensagem do backend", async () => {
      const detail = "Cota diária da fonte quase no fim; a exploração fica bloqueada para preservar as cotações. Tente após 21h (horário de Brasília).";
      fetchMock.mockResolvedValue(resposta(429, { detail }));
      const err = await explorar(req).catch((e) => e);
      expect(err).toBeInstanceOf(ErroApi);
      expect(err.status).toBe(429);
      expect(err.message).toBe(detail);
    });

    it("422 com lista de erros do FastAPI vira texto legível", async () => {
      fetchMock.mockResolvedValue(resposta(422, { detail: [{ msg: "região desconhecida" }] }));
      await expect(explorar(req)).rejects.toThrow("região desconhecida");
    });

    it("passa de 60 s: aborta e devolve mensagem legível", async () => {
      vi.useFakeTimers();
      fetchMock.mockImplementation(fetchQueSoTerminaAbortado);
      const p = explorar(req).catch((e) => e);
      await vi.advanceTimersByTimeAsync(EXPLORAR_TIMEOUT_MS + 10);
      const err = await p;
      expect(err).toBeInstanceOf(ErroApi);
      expect(err.message).toMatch(/60 s/);
    });

    it("o prazo de 60 s também vale para obter a sessão", async () => {
      vi.useFakeTimers();
      getSession.mockImplementation(() => new Promise(() => {})); // renovação de token que nunca responde
      const p = explorar(req).catch((e) => e);
      await vi.advanceTimersByTimeAsync(EXPLORAR_TIMEOUT_MS + 10);
      const err = await p;
      expect(err).toBeInstanceOf(ErroApi);
      expect(err.message).toMatch(/60 s/);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("cancelar enquanto obtém a sessão propaga AbortError e não chama a API", async () => {
      getSession.mockImplementation(() => new Promise(() => {}));
      const controller = new AbortController();
      const p = explorar(req, controller.signal).catch((e) => e);
      controller.abort();
      const err = await p;
      expect(err.name).toBe("AbortError");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("cancelamento pela tela durante a requisição propaga AbortError", async () => {
      fetchMock.mockImplementation(fetchQueSoTerminaAbortado);
      const controller = new AbortController();
      const p = explorar(req, controller.signal).catch((e) => e);
      await Promise.resolve();
      controller.abort();
      const err = await p;
      expect(err.name).toBe("AbortError");
    });
  });

  describe("buscarConexoes()", () => {
    const reqConexoes: ConexoesRequest = {
      origens: ["GRU"], destino: "LAX", data_ida: "2027-02-10", cabine: "economica", programas: [], hubs: [], dias_conexao: 1,
    };

    it("faz POST em /api/conexoes com JSON e Bearer da sessão", async () => {
      fetchMock.mockResolvedValue(resposta(200, { combinacoes: [] }));
      await buscarConexoes(reqConexoes);
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toMatch(/\/api\/conexoes$/);
      expect(init.method).toBe("POST");
      expect(init.headers.Authorization).toBe("Bearer tok-123");
      expect(JSON.parse(init.body)).toEqual(reqConexoes);
    });

    it("normaliza ofertas e Decimal das combinações; truncado ausente vira false", async () => {
      fetchMock.mockResolvedValue(resposta(200, {
        origens: ["GRU"], destino: "LAX", hubs: [{ iata: "DFW", cidade: "Dallas", pais: "Estados Unidos" }],
        direto_por_data: [ofertaBruta], melhor_direto: ofertaBruta,
        combinacoes: [{
          hub: "DFW", data_ida: "2027-02-10", dias_conexao: 1, trecho1: ofertaBruta, trecho2: ofertaBruta,
          custo_total_brl: "2350.00", taxas_informadas: true, direto_mesmo_dia_brl: "4100.00",
          economia_brl: "1750.00", economia_percentual: 42.7,
        }],
        fontes_com_falha: [], cache_hit: false, cota_restante: 950,
      }));
      const r = await buscarConexoes(reqConexoes);
      expect(r.melhor_direto?.custo_total_brl).toBe(1364.45);
      expect(r.direto_por_data[0].taxas_brl).toBe(732.64);
      const c = r.combinacoes[0];
      expect(c.trecho1.custo_total_brl).toBe(1364.45);
      expect(c.trecho2.taxas_valor).toBe(120.5);
      expect(c.custo_total_brl).toBe(2350);
      expect(c.direto_mesmo_dia_brl).toBe(4100);
      expect(c.economia_brl).toBe(1750);
      expect(c.economia_percentual).toBe(42.7);
      expect(r.truncado).toBe(false);
      expect(r.hubs[0].cidade).toBe("Dallas");
    });

    it("truncado true e listas ausentes viram listas vazias", async () => {
      fetchMock.mockResolvedValue(resposta(200, { truncado: true, melhor_direto: null }));
      const r = await buscarConexoes(reqConexoes);
      expect(r.truncado).toBe(true);
      expect(r.combinacoes).toEqual([]);
      expect(r.direto_por_data).toEqual([]);
      expect(r.melhor_direto).toBeNull();
    });

    it("429 vira ErroApi com a mensagem do backend", async () => {
      const detail = "Cota diária da fonte quase no fim. Tente após 21h (horário de Brasília).";
      fetchMock.mockResolvedValue(resposta(429, { detail }));
      const err = await buscarConexoes(reqConexoes).catch((e) => e);
      expect(err).toBeInstanceOf(ErroApi);
      expect(err.status).toBe(429);
      expect(err.message).toBe(detail);
    });

    it("422 mantém a mensagem do backend (ex.: destino sem região curada)", async () => {
      fetchMock.mockResolvedValue(resposta(422, { detail: "Destino fora das regiões curadas: informe os hubs." }));
      const err = await buscarConexoes(reqConexoes).catch((e) => e);
      expect(err.status).toBe(422);
      expect(err.message).toMatch(/informe os hubs/);
    });

    it("passa de 60 s: mensagem própria da comparação", async () => {
      vi.useFakeTimers();
      fetchMock.mockImplementation(fetchQueSoTerminaAbortado);
      const p = buscarConexoes(reqConexoes).catch((e) => e);
      await vi.advanceTimersByTimeAsync(EXPLORAR_TIMEOUT_MS + 10);
      const err = await p;
      expect(err).toBeInstanceOf(ErroApi);
      expect(err.message).toMatch(/comparação passou de 60 s/);
    });
  });
});
