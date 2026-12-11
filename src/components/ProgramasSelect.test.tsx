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
  it("começa em 'Todos', com todas as caixas marcadas", () => {
    render(<Campo />);
    expect(botao()).toHaveTextContent("Todos");
    expect(botao()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(botao());
    expect(botao()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog", { name: "Escolher programas" })).toBeInTheDocument();
    expect(OPCOES.every((o) => (caixa(o.nome) as HTMLInputElement).checked)).toBe(true);
  });

  it("teclado: abre com foco no painel, Limpar, escolhe Smiles e LATAM, Esc fecha e devolve o foco", () => {
    const aoMudar = vi.fn();
    render(<Campo aoMudar={aoMudar} />);
    fireEvent.click(botao());
    expect(document.activeElement).toHaveTextContent("Todos"); // primeira ação do painel
    fireEvent.click(screen.getByRole("button", { name: "Limpar" }));
    expect(aoMudar).toHaveBeenLastCalledWith([]);
    expect(botao()).toHaveTextContent("Nenhum");
    expect(screen.getByRole("status")).toHaveTextContent("Marque ao menos um programa");

    // ↓ leva às caixas; Espaço/clique marca
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(caixa("Azul"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(caixa("Smiles"));
    fireEvent.click(caixa("Smiles"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(caixa("LATAM Pass"));
    fireEvent.click(caixa("LATAM Pass"));
    expect(aoMudar).toHaveBeenLastCalledWith(["smiles", "latam_pass"]);
    expect(botao()).toHaveTextContent("2 programas");

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(botao());
  });

  it("'Todos' limpa a seleção; marcar todos de novo também volta para 'Todos'", () => {
    const aoMudar = vi.fn();
    render(<Campo aoMudar={aoMudar} inicial={["smiles"]} />);
    expect(botao()).toHaveTextContent("Smiles");
    fireEvent.click(botao());
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    expect(aoMudar).toHaveBeenLastCalledWith(null);
    expect(botao()).toHaveTextContent("Todos");

    // a partir de "Todos", desmarcar um deixa os outros; remarcar volta a null
    fireEvent.click(caixa("Azul"));
    expect(aoMudar).toHaveBeenLastCalledWith(["latam_pass", "smiles"]);
    fireEvent.click(caixa("Azul"));
    expect(aoMudar).toHaveBeenLastCalledWith(null);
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
