import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AvisoReserva, { AvisoLoginProgramas } from "./AvisoReserva";

const LINK_SMILES = "https://www.smiles.com.br/mfe/emissao-passagem/?originAirport=GRU&destinationAirport=JFK";

describe("AvisoReserva", () => {
  it("completo: pede login no programa, dá a dica da Smiles e a página de resgate", () => {
    render(<AvisoReserva programa="smiles" link={LINK_SMILES} />);
    const nota = screen.getByRole("note");
    expect(nota).toHaveTextContent("Entre antes na sua conta Smiles neste navegador.");
    expect(nota).toHaveTextContent("tela de entrada ou mostrar o preço em dinheiro no lugar das milhas");
    expect(nota).toHaveTextContent("aba \"Outras companhias\"");
    const resgate = screen.getByRole("link", { name: /página de resgate do Smiles/ });
    expect(resgate).toHaveAttribute("href", "https://www.smiles.com.br/mfe/emissao-passagem/");
    expect(resgate).toHaveAttribute("target", "_blank");
    expect(nota).not.toHaveClass("mt-aviso--alerta");
  });

  it("programa sem dica: só o login e o site do próprio link", () => {
    render(<AvisoReserva programa="emirates" link="https://www.emirates.com/booking/search-results/?searchRequest=abc" />);
    expect(screen.getByRole("note")).toHaveTextContent("Entre antes na sua conta Emirates");
    expect(screen.getByRole("link", { name: /página de resgate do Emirates/ })).toHaveAttribute("href", "https://www.emirates.com/");
  });

  it("Alaska vira alerta; sem link, não há página de resgate", () => {
    render(<AvisoReserva programa="alaska" />);
    expect(screen.getByRole("note")).toHaveClass("mt-aviso--alerta");
    expect(screen.getByRole("note")).toHaveTextContent("VPN com saída nos EUA");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("compacto: só a dica, sem pedir login; nada para programa sem dica", () => {
    const { rerender } = render(<AvisoReserva programa="smiles" compacto />);
    expect(screen.getByRole("note")).toHaveTextContent("Parceiras ficam na aba \"Outras companhias\".");
    expect(screen.getByRole("note")).not.toHaveTextContent("Entre antes");
    rerender(<AvisoReserva programa="united" compacto />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("linha geral para listas com vários programas pede login em cada um", () => {
    render(<AvisoLoginProgramas />);
    expect(screen.getByRole("note")).toHaveTextContent(
      "Os links abrem o site de cada programa. Entre antes na sua conta de cada um neste navegador: sem login, o site pode parar na tela de entrada.",
    );
  });
});
