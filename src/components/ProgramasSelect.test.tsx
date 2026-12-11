import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ProgramasSelect, { type OpcaoPrograma } from "@/components/ProgramasSelect";

const OPCOES: OpcaoPrograma[] = [
  { slug: "azul", nome: "Azul" },
  { slug: "latam_pass", nome: "LATAM Pass" },
  { slug: "smiles", nome: "Smiles" },
];

function Campo({ aoMudar, inicial = null }: { aoMudar?: (s: string[] | null) => void; inicial?: string[] | null }) {
  const [sel, setSel] = useState<string[] | null>(inicial);
  return (
    <ProgramasSelect
      id="programas" label="Programas" opcoes={OPCOES} carregando={false} erro={null} onTentarNovamente={() => {}}
      selecao={sel} onChange={(s) => { setSel(s); aoMudar?.(s); }}
    />
  );
}

const botao = () => screen.getByRole("button", { name: /Programas/ });
const caixa = (nome: string) => screen.getByRole("checkbox", { name: nome });

describe("ProgramasSelect", () => {
  it("começa em 'Todos os programas', com os programas desmarcados", () => {
    render(<Campo />);
    expect(botao()).toHaveTextContent("Todos");
    expect(botao()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(botao());
    expect(botao()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog", { name: "Escolher programas" })).toBeInTheDocument();
    expect((caixa("Todos os programas") as HTMLInputElement).checked).toBe(true);
    expect(OPCOES.some((o) => (caixa(o.nome) as HTMLInputElement).checked)).toBe(false);
  });

  it("com 'Todos', clicar num programa vira 'só esse programa' (bug: antes virava 'todos menos esse')", () => {
    const aoMudar = vi.fn();
    render(<Campo aoMudar={aoMudar} />);
    fireEvent.click(botao());
    fireEvent.click(caixa("Smiles"));
    expect(aoMudar).toHaveBeenLastCalledWith(["smiles"]);
    expect(botao()).toHaveTextContent("Smiles");
    expect((caixa("Todos os programas") as HTMLInputElement).checked).toBe(false);
  });

  it("teclado: foco entra no painel, ↓/↑ andam, marca Smiles e LATAM, Esc fecha e devolve o foco", () => {
    const aoMudar = vi.fn();
    render(<Campo aoMudar={aoMudar} />);
    fireEvent.click(botao());
    expect(document.activeElement).toBe(caixa("Todos os programas")); // primeiro controle do painel
    const painel = () => screen.getByRole("dialog");
    fireEvent.keyDown(painel(), { key: "ArrowDown" });
    expect(document.activeElement).toBe(caixa("Azul"));
    fireEvent.keyDown(painel(), { key: "ArrowDown" });
    fireEvent.keyDown(painel(), { key: "ArrowDown" });
    expect(document.activeElement).toBe(caixa("Smiles"));
    fireEvent.click(caixa("Smiles"));
    fireEvent.keyDown(painel(), { key: "ArrowUp" });
    expect(document.activeElement).toBe(caixa("LATAM Pass"));
    fireEvent.click(caixa("LATAM Pass"));
    expect(aoMudar).toHaveBeenLastCalledWith(["smiles", "latam_pass"]);
    expect(botao()).toHaveTextContent("2 programas");

    fireEvent.keyDown(painel(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(botao());
  });

  it("desmarcar o último volta para 'Todos'; 'Todos os programas' limpa a escolha; marcar todos = 'Todos'", () => {
    const aoMudar = vi.fn();
    render(<Campo aoMudar={aoMudar} inicial={["smiles"]} />);
    expect(botao()).toHaveTextContent("Smiles");
    fireEvent.click(botao());
    fireEvent.click(caixa("Smiles"));
    expect(aoMudar).toHaveBeenLastCalledWith(null);
    expect(botao()).toHaveTextContent("Todos");

    fireEvent.click(caixa("Azul"));
    fireEvent.click(caixa("LATAM Pass"));
    expect(aoMudar).toHaveBeenLastCalledWith(["azul", "latam_pass"]);
    fireEvent.click(caixa("Todos os programas"));
    expect(aoMudar).toHaveBeenLastCalledWith(null);

    fireEvent.click(caixa("Azul"));
    fireEvent.click(caixa("LATAM Pass"));
    fireEvent.click(caixa("Smiles"));
    expect(aoMudar).toHaveBeenLastCalledWith(null); // os três = todos
  });

  it("clique fora fecha sem roubar o foco", () => {
    render(<div><Campo /><button type="button">fora</button></div>);
    fireEvent.click(botao());
    fireEvent.mouseDown(screen.getByRole("button", { name: "fora" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("erro ao carregar: mostra a mensagem e 'Tentar novamente'", () => {
    const tentar = vi.fn();
    render(
      <ProgramasSelect id="p" label="Programas" opcoes={[]} carregando={false} erro="Falhou." onTentarNovamente={tentar}
        selecao={null} onChange={() => {}} />,
    );
    fireEvent.click(botao());
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(tentar).toHaveBeenCalled();
  });
});
