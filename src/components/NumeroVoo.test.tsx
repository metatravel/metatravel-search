import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import NumeroVoo from "./NumeroVoo";

// O jsdom não tem PointerEvent: sem ele o pointerType (mouse/touch) não chega ao componente.
if (!("PointerEvent" in window)) {
  class PointerEventFalso extends MouseEvent {
    pointerType: string;
    constructor(tipo: string, init: PointerEventInit = {}) {
      super(tipo, init);
      this.pointerType = init.pointerType ?? "";
    }
  }
  Object.assign(window, { PointerEvent: PointerEventFalso });
}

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

  it("um toque abre e outro fecha, como no celular", () => {
    montar("G31234");
    const botao = screen.getByRole("button", { name: /^G31234\s*, voando GOL$/ });
    fireEvent.pointerDown(botao, { pointerType: "touch" });
    fireEvent.click(botao);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Voando GOL");
    fireEvent.pointerDown(botao, { pointerType: "touch" });
    fireEvent.click(botao);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("com mouse, clicar com o balão aberto não o fecha", () => {
    montar("AA950");
    const botao = screen.getByRole("button", { name: /voando American Airlines/ });
    fireEvent.pointerDown(botao, { pointerType: "mouse" });
    fireEvent.click(botao);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Voando American Airlines");
    fireEvent.pointerDown(botao, { pointerType: "mouse" });
    fireEvent.click(botao);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Voando American Airlines");
  });

  it("Escape fecha o balão aberto pelo teclado", () => {
    montar("AA950");
    const botao = screen.getByRole("button", { name: /voando American Airlines/ });
    act(() => botao.focus());
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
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
