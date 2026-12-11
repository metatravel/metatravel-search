import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: { access_token: "tok-123" } } })),
    },
  },
}));

import { ErroApi, EXPLORAR_TIMEOUT_MS, explorar, type ExplorarRequest } from "@/lib/api";

const req: ExplorarRequest = {
  origens: ["GRU"], regiao: "europa", data_ida: "2027-03-01", data_fim: "2027-03-31", cabine: "executiva", programas: [],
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

describe("explorar()", () => {
  const fetchMock = vi.fn();
  beforeEach(() => { vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); fetchMock.mockReset(); });

  it("faz POST com JSON e Bearer da sessão", async () => {
    fetchMock.mockResolvedValue(resposta(200, { destinos: [] }));
    await explorar(req);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/explorar$/);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer tok-123");
    expect(JSON.parse(init.body)).toEqual(req);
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

  it("cancelamento pela tela propaga AbortError", async () => {
    fetchMock.mockImplementation(fetchQueSoTerminaAbortado);
    const controller = new AbortController();
    const p = explorar(req, controller.signal).catch((e) => e);
    controller.abort();
    const err = await p;
    expect(err.name).toBe("AbortError");
  });
});
