import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Sessao = { user: { id: string; app_metadata: Record<string, unknown> } } | null;
const m = vi.hoisted(() => ({ sessao: null as Sessao, signOut: vi.fn(async () => {}) }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: (evento: string, sessao: Sessao) => void) => {
        cb("INITIAL_SESSION", m.sessao);
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      signOut: m.signOut,
    },
  },
}));
vi.mock("@/lib/cotacoes", () => ({ useCotacoes: () => ({ cotacoes: null, loading: false }) }));

import AppShell from "@/components/mt/AppShell";

function montar(rota = "/") {
  // Como no index.html: a aplicação vive dentro de #root (o inert é aplicado aos filhos dele).
  const root = document.createElement("div"); root.id = "root"; document.body.appendChild(root);
  return render(
    <MemoryRouter initialEntries={[rota]}>
      <AppShell><p>conteúdo</p></AppShell>
    </MemoryRouter>,
    { container: root },
  );
}

describe("barra inferior e folha Mais (celular)", () => {
  beforeEach(() => {
    m.sessao = { user: { id: "a", app_metadata: { role: "admin" } } };
    m.signOut.mockClear();
    document.getElementById("root")?.remove();
  });

  it("a barra tem Início, Buscar, Explorar, Conexões e Mais; o resto fica na folha", () => {
    montar();
    const dock = screen.getByRole("navigation", { name: "Menu principal (celular)" });
    expect([...dock.querySelectorAll("a, button")].map((e) => e.textContent?.trim())).toEqual(["Início", "Buscar", "Explorar", "Conexões", "Mais"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Mais/ }));
    const folha = screen.getByRole("dialog", { name: "Mais opções" });
    expect(folha).toHaveTextContent("Minhas Buscas");
    expect(folha).toHaveTextContent("Cotações");
    expect(folha).toHaveTextContent("Administração");
    expect(folha).toHaveTextContent("Sair da conta");
    expect(screen.getByRole("navigation", { name: "Menu principal (celular)" })).toHaveAttribute("inert");
    expect(screen.getByRole("banner").closest("#root > *")).toHaveAttribute("inert");
    expect(folha.closest("#root > *")).not.toHaveAttribute("inert");
  });

  it("abre com o foco no primeiro item, prende o Tab e devolve o foco ao botão ao fechar", () => {
    montar();
    const botao = screen.getByRole("button", { name: /^Mais/ });
    fireEvent.click(botao);
    const folha = screen.getByRole("dialog");
    expect(document.activeElement).toBe(within(folha).getByRole("link", { name: "Minhas Buscas" }));
    const focaveis = [...folha.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')];
    const ultimo = focaveis[focaveis.length - 1];
    act(() => ultimo.focus());
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(focaveis[0]);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(ultimo);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(botao);
    expect(screen.getByRole("navigation", { name: "Menu principal (celular)" })).not.toHaveAttribute("inert");
    expect(document.body.style.overflow).toBe("");
  });

  it("navegar por um item fecha a folha; Sair limpa e chama o signOut", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: /^Mais/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: "Cotações" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Mais/ }));
    fireEvent.click(screen.getByRole("button", { name: "Sair da conta" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => {});
    expect(m.signOut).toHaveBeenCalledTimes(1);
  });

  it("deslogado: a folha oferece Entrar e Cadastrar, e Admin não aparece", () => {
    m.sessao = null;
    montar();
    fireEvent.click(screen.getByRole("button", { name: /^Mais/ }));
    const folha = screen.getByRole("dialog");
    expect(folha).toHaveTextContent("Entrar");
    expect(folha).toHaveTextContent("Cadastrar");
    expect(folha).not.toHaveTextContent("Administração");
    expect(folha).not.toHaveTextContent("Sair da conta");
  });
});
