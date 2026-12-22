import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import NumeroVoo from "./NumeroVoo";

function montar(numero: string, carriers?: Record<string, string>) {
  return render(
    <TooltipProvider>
      <p>
        <NumeroVoo numero={numero} carriers={carriers} />
      </p>
    </TooltipProvider>,
  );
}

describe("NumeroVoo", () => {
  it("o foco do teclado abre o balão \"Voando American Airlines\"", () => {
    montar("AA950");
    const botao = screen.getByRole("button", { name: /^AA950\s*, voando American Airlines$/ });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    act(() => botao.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent("Voando American Airlines");
  });

  it("um toque (clique) abre e outro fecha, como no celular", () => {
    montar("G31234");
    const botao = screen.getByRole("button", { name: /^G31234\s*, voando GOL$/ });
    fireEvent.click(botao);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Voando GOL");
    fireEvent.click(botao);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("usa o nome mandado pela fonte quando a cia não está na tabela", () => {
    montar("ZZ100", { ZZ: "Cia Nova" });
    expect(screen.getByRole("button", { name: /^ZZ100\s*, voando Cia Nova$/ })).toBeInTheDocument();
  });

  it("cia desconhecida fica só com o número, sem botão nem balão", () => {
    montar("ZZ100");
    expect(screen.getByText("ZZ100")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
