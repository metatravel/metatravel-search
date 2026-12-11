import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ buscarAeroportos: vi.fn() }));

import { buscarAeroportos, type Aeroporto } from "@/lib/api";
import AeroportosInput from "@/components/AeroportosInput";

const buscar = vi.mocked(buscarAeroportos);

const ap = (iata: string, city: string): Aeroporto => ({ iata, name: `${city} Intl`, city, country: "XX" });
const GRU = ap("GRU", "São Paulo");
const CDG = ap("CDG", "Paris");

function Campo({ aoMudar }: { aoMudar?: (v: string[]) => void }) {
  const [v, setV] = useState<string[]>([]);
  return <AeroportosInput label="Origens" values={v} onChange={(x) => { setV(x); aoMudar?.(x); }} />;
}

const esperarDebounce = () => act(() => new Promise((r) => setTimeout(r, 260)));

function adiado<T>() {
  let resolver!: (v: T) => void;
  const promessa = new Promise<T>((r) => { resolver = r; });
  return { promessa, resolver };
}

describe("AeroportosInput", () => {
  beforeEach(() => { buscar.mockReset(); });

  it("combobox: setas movem a opção ativa e Enter escolhe a ativa", async () => {
    buscar.mockResolvedValue([GRU, CDG]);
    const aoMudar = vi.fn();
    render(<Campo aoMudar={aoMudar} />);
    const campo = screen.getByRole("combobox", { name: "Origens" });
    expect(campo).toHaveAttribute("aria-expanded", "false");

    fireEvent.change(campo, { target: { value: "pa" } });
    const opcoes = await screen.findAllByRole("option");
    expect(opcoes).toHaveLength(2);
    expect(campo).toHaveAttribute("aria-expanded", "true");
    expect(campo).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);
    expect(campo).not.toHaveAttribute("aria-activedescendant");

    fireEvent.keyDown(campo, { key: "ArrowDown" });
    expect(campo).toHaveAttribute("aria-activedescendant", opcoes[0].id);
    fireEvent.keyDown(campo, { key: "ArrowDown" });
    expect(campo).toHaveAttribute("aria-activedescendant", opcoes[1].id);
    expect(opcoes[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(campo, { key: "ArrowDown" }); // volta ao início
    expect(campo).toHaveAttribute("aria-activedescendant", opcoes[0].id);
    fireEvent.keyDown(campo, { key: "ArrowUp" }); // e ao fim
    expect(campo).toHaveAttribute("aria-activedescendant", opcoes[1].id);

    fireEvent.keyDown(campo, { key: "Enter" });
    expect(aoMudar).toHaveBeenLastCalledWith(["CDG"]);
    expect(screen.getByRole("button", { name: "Remover CDG" })).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(campo).toHaveValue("");
  });

  it("Enter sem opção ativa escolhe a primeira; Esc fecha a lista", async () => {
    buscar.mockResolvedValue([GRU, CDG]);
    const aoMudar = vi.fn();
    render(<Campo aoMudar={aoMudar} />);
    const campo = screen.getByRole("combobox");

    fireEvent.change(campo, { target: { value: "pa" } });
    await screen.findAllByRole("option");
    fireEvent.keyDown(campo, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(campo).toHaveAttribute("aria-expanded", "false");

    // seta reabre a lista já carregada
    fireEvent.keyDown(campo, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(campo, { key: "Escape" });

    fireEvent.keyDown(campo, { key: "Enter" });
    expect(aoMudar).toHaveBeenLastCalledWith(["GRU"]);
  });

  it("resposta atrasada de uma consulta antiga não sobrescreve a atual", async () => {
    const antiga = adiado<Aeroporto[]>();
    const atual = adiado<Aeroporto[]>();
    buscar.mockImplementation((q: string) => (q === "L" ? antiga.promessa : atual.promessa));
    const aoMudar = vi.fn();
    render(<Campo aoMudar={aoMudar} />);
    const campo = screen.getByRole("combobox");

    fireEvent.change(campo, { target: { value: "l" } });
    await esperarDebounce(); // consulta "L" em andamento
    fireEvent.change(campo, { target: { value: "lis" } });
    await esperarDebounce(); // consulta "LIS" em andamento

    await act(async () => { atual.resolver([ap("LIS", "Lisboa")]); });
    await act(async () => { antiga.resolver([ap("LAX", "Los Angeles")]); });

    const opcoes = screen.getAllByRole("option");
    expect(opcoes.map((o) => o.textContent)).toEqual([expect.stringContaining("LIS")]);
    fireEvent.keyDown(campo, { key: "Enter" });
    expect(aoMudar).toHaveBeenLastCalledWith(["LIS"]);
  });

  it("falha de rede não deixa o carregamento preso e o IATA digitado continua valendo", async () => {
    buscar.mockRejectedValue(new TypeError("Failed to fetch"));
    const aoMudar = vi.fn();
    render(<Campo aoMudar={aoMudar} />);
    const campo = screen.getByRole("combobox");

    fireEvent.change(campo, { target: { value: "opo" } });
    await esperarDebounce();
    await waitFor(() => expect(screen.queryByText("Buscando...")).not.toBeInTheDocument());
    expect(campo).toHaveAttribute("aria-expanded", "false");

    fireEvent.keyDown(campo, { key: "Enter" });
    expect(aoMudar).toHaveBeenLastCalledWith(["OPO"]);
  });
});
