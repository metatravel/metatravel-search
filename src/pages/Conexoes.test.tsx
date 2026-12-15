import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Combinacao, ConexoesResponse, Oferta, Trip } from "@/lib/api";
import { CHAVE_FORM_CONEXOES, FORM_CONEXOES_VAZIO } from "@/lib/conexoes";
import { hojeISO, somarDias } from "@/lib/datas";

const m = vi.hoisted(() => ({ buscarConexoes: vi.fn(), fetchTrips: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...real,
    buscarConexoes: (...a: unknown[]) => m.buscarConexoes(...a),
    fetchTrips: (...a: unknown[]) => m.fetchTrips(...a),
    programasAtivos: async () => [],
    buscarAeroportos: async () => [],
  };
});

import Conexoes from "@/pages/Conexoes";

const IDA = somarDias(hojeISO(), 30);
const DIA_SEGUINTE = somarDias(IDA, 1);

function oferta(p: Partial<Oferta>): Oferta {
  return {
    origem: "GRU", destino: "LAX", data_ida: IDA, data_volta: null, cia_aerea: "LA", cabine: "economica", paradas: 0,
    duracao_minutos: null, programa: "latam_pass", milhas: 80000, taxas_moeda: "BRL", taxas_informadas: true,
    taxas_valor: 300, taxas_brl: 300, cotacao_milheiro_brl: 25, custo_total_brl: 4100, link_reserva: "https://exemplo.test/reserva",
    fonte: "seats_aero", sentido: "ida", atualizado_em: new Date().toISOString(), preco_cash_brl: null, preco_cash_moeda: null,
    valor_milha_brl: null, valor_milheiro_brl: null, economia_brl: null, economia_percentual: null, qualidade_resgate: null,
    ...p,
  };
}

const COMBINACAO: Combinacao = {
  hub: "DFW", data_ida: IDA, dias_conexao: 1,
  trecho1: oferta({ destino: "DFW", custo_total_brl: 1500, milhas: 35000 }),
  trecho2: oferta({ origem: "DFW", data_ida: DIA_SEGUINTE, programa: "aadvantage", custo_total_brl: 850, milhas: 12500 }),
  custo_total_brl: 2350, taxas_informadas: true, direto_mesmo_dia_brl: 4100, economia_brl: 1750, economia_percentual: 42.7,
};

// Mesma ida do COMBINACAO, com o 2º voo no mesmo dia (mais barato, mas o 1º chega de madrugada do dia seguinte).
const MESMO_DIA: Combinacao = {
  ...COMBINACAO, dias_conexao: 0, trecho2: { ...COMBINACAO.trecho2, data_ida: IDA }, custo_total_brl: 2300,
  economia_brl: 1800, economia_percentual: 43.9,
};

function resposta(p: Partial<ConexoesResponse> = {}): ConexoesResponse {
  return {
    origens: ["GRU"], destino: "LAX", data_ida: IDA, data_fim: IDA, cabine: "economica", dias_conexao: 1,
    hubs: [{ iata: "DFW", cidade: "Dallas", pais: "Estados Unidos" }],
    direto_por_data: [oferta({})], melhor_direto: oferta({}), combinacoes: [COMBINACAO],
    fontes_com_falha: [], cache_hit: false, cota_restante: 900, truncado: false, antigas_descartadas: 0, ...p,
  };
}

function voo(id: string, origem: string, destino: string, partida: [string, string], chegada: [string, string], milhas = 35000): Trip {
  return {
    id, origem, destino, data: partida[0], cabine: "economica", milhas, taxas_valor: 0, taxas_moeda: "BRL", paradas: 0,
    duracao_minutos: null, link_reserva: null,
    segmentos: [{
      origem, destino, numero_voo: id, duracao_minutos: null, escala: false,
      partida_data: partida[0], partida: partida[1], chegada_data: chegada[0], chegada: chegada[1],
    }],
  };
}

function abrir() {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <Conexoes />
      </TooltipProvider>
    </MemoryRouter>,
  );
}

const passoAtual = () => screen.getByRole("navigation", { name: "Etapas" }).querySelector('[aria-current="step"]');

describe("Conexoes (página)", () => {
  beforeEach(() => {
    localStorage.setItem(CHAVE_FORM_CONEXOES, JSON.stringify({
      v: 1, form: { ...FORM_CONEXOES_VAZIO, origens: ["GRU"], destino: "LAX", dataIda: IDA },
    }));
  });
  afterEach(() => {
    localStorage.clear();
    m.buscarConexoes.mockReset();
    m.fetchTrips.mockReset();
  });

  it("fluxo completo: rota → comparação → horários, com os dois trechos buscados em paralelo", async () => {
    m.buscarConexoes.mockResolvedValue(resposta({ truncado: true }));
    m.fetchTrips.mockImplementation(async (origem: string) => (origem === "GRU"
      ? [voo("AA962", "GRU", "DFW", [IDA, "22:05"], [DIA_SEGUINTE, "06:10"])]
      : [voo("AA2401", "DFW", "LAX", [DIA_SEGUINTE, "11:00"], [DIA_SEGUINTE, "12:20"], 12500), voo("AA2399", "DFW", "LAX", [DIA_SEGUINTE, "07:00"], [DIA_SEGUINTE, "08:20"], 12500)]));
    abrir();

    // Formulário restaurado do localStorage
    expect(passoAtual()).toHaveTextContent("Rota");
    fireEvent.click(screen.getByRole("button", { name: /Comparar/ }));
    expect(m.buscarConexoes).toHaveBeenCalledWith(
      { origens: ["GRU"], destino: "LAX", data_ida: IDA, cabine: "economica", programas: [], hubs: [], dias_conexao: 1 },
      expect.any(AbortSignal),
    );

    expect(await screen.findByText(/Economia de R\$ 1750,00 \(42,7%\)/)).toBeInTheDocument();
    expect(passoAtual()).toHaveTextContent("Comparação");
    expect(screen.getAllByText(/Bilhetes separados/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Reduza a janela de datas ou a lista de hubs/)).toBeInTheDocument();
    // Data do 2º trecho aparece por ser no dia seguinte
    expect(screen.getAllByText(/\+1 dia/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByRole("button", { name: /Conferir horários/ })[0]);
    expect(passoAtual()).toHaveTextContent("Horários");
    expect(m.fetchTrips).toHaveBeenCalledTimes(2);
    expect(m.fetchTrips).toHaveBeenCalledWith("GRU", "DFW", IDA, "economica", "latam_pass", expect.any(AbortSignal));
    expect(m.fetchTrips).toHaveBeenCalledWith("DFW", "LAX", DIA_SEGUINTE, "economica", "aadvantage", expect.any(AbortSignal));

    expect(await screen.findByText("4h 50min de espera")).toBeInTheDocument();
    expect(screen.getByText("Boa")).toBeInTheDocument();
    // O par inviável (sai 07:00, chegada 06:10) fica escondido até pedir
    expect(screen.queryByText("50min de espera")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Mostrar 1 inviável/ }));
    expect(screen.getByText("50min de espera")).toBeInTheDocument();

    expect(screen.getByRole("link", { name: /Reservar trecho 1 via LATAM Pass/ })).toHaveAttribute("href", "https://exemplo.test/reserva");
    const abrirNaBusca = screen.getAllByRole("link", { name: /Abrir na Busca/ });
    expect(abrirNaBusca[0].getAttribute("href")).toBe(`/busca?origem=GRU&destino=DFW&dataIda=${IDA}&cabine=economica`);

    fireEvent.click(screen.getByRole("button", { name: /^Voltar$/ }));
    expect(passoAtual()).toHaveTextContent("Comparação");
  });

  it("nenhuma combinação mais barata: diz isso claramente", async () => {
    m.buscarConexoes.mockResolvedValue(resposta({
      combinacoes: [{ ...COMBINACAO, custo_total_brl: 4400, economia_brl: -300, economia_percentual: -7.3 }],
    }));
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Comparar/ }));
    expect(await screen.findByText("Neste dia, o direto sai mais barato.")).toBeInTheDocument();
    expect(screen.getByText(/A combinação custa R\$ 300,00 a mais/)).toBeInTheDocument();
    expect(screen.getAllByText("R$ 300,00 mais cara").length).toBeGreaterThan(0);
  });

  it("vazio: CTA volta para a rota", async () => {
    m.buscarConexoes.mockResolvedValue(resposta({ combinacoes: [] }));
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Comparar/ }));
    expect(await screen.findByText("Nenhuma combinação encontrada")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ajustar datas e hubs/ }));
    expect(passoAtual()).toHaveTextContent("Rota");
  });

  it("avisa quantas ofertas antigas ficaram fora da comparação", async () => {
    m.buscarConexoes.mockResolvedValue(resposta({ antigas_descartadas: 3 }));
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Comparar/ }));
    const aviso = await screen.findByText(/3 ofertas sem confirmação recente da fonte/);
    expect(aviso).toHaveTextContent("(não vistas nos últimos 14 dias ou sem data)");
    expect(aviso).toHaveTextContent("ficaram fora da comparação");
  });

  it("passo 3: trecho sem voo pelo preço da combinação não vira conexão boa", async () => {
    m.buscarConexoes.mockResolvedValue(resposta());
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Comparar/ }));
    m.fetchTrips.mockImplementation(async (origem: string) => (origem === "GRU"
      ? [voo("LA1", "GRU", "DFW", [IDA, "22:00"], [DIA_SEGUINTE, "05:00"])]
      : [voo("AA9", "DFW", "LAX", [DIA_SEGUINTE, "11:00"], [DIA_SEGUINTE, "12:20"], 60000)]));
    fireEvent.click((await screen.findAllByRole("button", { name: /Conferir horários/ }))[0]);
    expect(await screen.findByText(/Um dos trechos não tem mais voo pelo preço desta combinação/)).toBeInTheDocument();
    expect(screen.getByText(/Nenhum voo pelo preço da combinação/)).toBeInTheDocument();
    expect(screen.queryByText("Boa")).not.toBeInTheDocument();
  });

  it("passo 3: sem par viável no mesmo dia, oferece a mesma ida com o 2º voo no dia seguinte", async () => {
    m.buscarConexoes.mockResolvedValue(resposta({ combinacoes: [MESMO_DIA, COMBINACAO] }));
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Comparar/ }));
    m.fetchTrips.mockImplementation(async (origem: string, _d: string, data: string) => (origem === "GRU"
      ? [voo("LA1", "GRU", "DFW", [IDA, "22:00"], [DIA_SEGUINTE, "05:00"])]
      : [voo("AA9", "DFW", "LAX", [data, "11:00"], [data, "12:20"], 12500)]));
    fireEvent.click((await screen.findAllByRole("button", { name: /Conferir horários/ }))[0]);
    const botao = await screen.findByRole("button", { name: /Conferir com o 2º voo em/ });
    expect(screen.queryByText("Boa")).not.toBeInTheDocument();
    fireEvent.click(botao);
    expect(await screen.findByText("6h de espera")).toBeInTheDocument();
    expect(m.fetchTrips).toHaveBeenCalledWith("DFW", "LAX", DIA_SEGUINTE, "economica", "aadvantage", expect.any(AbortSignal));
    expect(screen.queryByRole("button", { name: /Conferir com o 2º voo em/ })).not.toBeInTheDocument();
  });

  it("cota esgotada (429): mostra a mensagem do backend e permite tentar de novo", async () => {
    const { ErroApi } = await import("@/lib/api");
    m.buscarConexoes.mockRejectedValueOnce(new ErroApi("Cota diária da fonte quase no fim. Tente após 21h.", 429, 7200));
    m.buscarConexoes.mockResolvedValueOnce(resposta());
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Comparar/ }));
    const alerta = await screen.findByRole("alert");
    expect(within(alerta).getByText("Cota de consultas esgotada")).toBeInTheDocument();
    expect(within(alerta).getByText(/Tente após 21h/)).toBeInTheDocument();
    fireEvent.click(within(alerta).getByRole("button", { name: /Tentar novamente/ }));
    expect(await screen.findByText(/Economia de R\$ 1750,00/)).toBeInTheDocument();
    expect(m.buscarConexoes).toHaveBeenCalledTimes(2);
  });

  it("limite por minuto (429 sem Retry-After) não é apresentado como cota esgotada", async () => {
    const { ErroApi } = await import("@/lib/api");
    m.buscarConexoes.mockRejectedValueOnce(new ErroApi("Muitas buscas. Aguarde 1 minuto e tente novamente.", 429));
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Comparar/ }));
    const alerta = await screen.findByRole("alert");
    expect(within(alerta).getByText("Muitas comparações seguidas")).toBeInTheDocument();
    expect(within(alerta).queryByText("Cota de consultas esgotada")).not.toBeInTheDocument();
    expect(within(alerta).queryByRole("link", { name: /Ir para a Busca/ })).not.toBeInTheDocument();
  });

  it("janela maior que 7 dias bloqueia o Comparar", async () => {
    localStorage.setItem(CHAVE_FORM_CONEXOES, JSON.stringify({
      v: 1, form: { ...FORM_CONEXOES_VAZIO, origens: ["GRU"], destino: "LAX", dataIda: IDA, dataFim: somarDias(IDA, 7) },
    }));
    abrir();
    await waitFor(() => expect(screen.getByRole("button", { name: /Programas/ })).toBeEnabled());
    expect(screen.getByRole("button", { name: /Comparar/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(/no máximo 7 dias/);
  });
});
