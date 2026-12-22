import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ sessao: null as null | { user: { id?: string; app_metadata: Record<string, unknown> } } }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: (evento: string, sessao: unknown) => void) => {
        cb("INITIAL_SESSION", m.sessao);
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
  },
}));

import RequireAuth from "@/components/RequireAuth";

function montar(cotacao: boolean, rota = "/busca") {
  return render(
    <MemoryRouter initialEntries={[rota]}>
      <RequireAuth cotacao={cotacao}>
        <p>tela de cotação</p>
      </RequireAuth>
    </MemoryRouter>,
  );
}

describe("RequireAuth com cotacao", () => {
  beforeEach(() => {
    m.sessao = null;
    localStorage.clear();
    sessionStorage.clear();
  });

  it("conta sem papel vê o aviso de em breve, não a tela", () => {
    m.sessao = { user: { app_metadata: {} } };
    montar(true, "/conexoes");
    expect(screen.getByRole("heading", { level: 1, name: "Cotações em breve" })).toBeInTheDocument();
    expect(document.querySelector(".eyebrow")).toHaveTextContent("Conexões");
    expect(screen.queryByText("tela de cotação")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Falar com a MetaTravel/ })).toHaveAttribute(
      "href",
      expect.stringMatching(/^mailto:contato@metatravel\.com\.br\?subject=/),
    );
  });

  it("cotador vê a tela normalmente", () => {
    m.sessao = { user: { app_metadata: { role: "cotador" } } };
    montar(true);
    expect(screen.getByText("tela de cotação")).toBeInTheDocument();
    expect(screen.queryByText("Cotações em breve")).not.toBeInTheDocument();
  });

  it("o formulário guardado por outra conta é apagado antes de a tela ler", () => {
    localStorage.setItem("mt_dono", "conta-anterior");
    localStorage.setItem("mt_conexoes_form", '{"origens":["GRU","VCP","REC"]}');
    m.sessao = { user: { id: "conta-nova", app_metadata: { role: "cotador" } } };
    function LeForm() {
      return <p>form: {localStorage.getItem("mt_conexoes_form") ?? "vazio"}</p>;
    }
    render(
      <MemoryRouter initialEntries={["/conexoes"]}>
        <RequireAuth cotacao>
          <LeForm />
        </RequireAuth>
      </MemoryRouter>,
    );
    expect(screen.getByText("form: vazio")).toBeInTheDocument();
    expect(localStorage.getItem("mt_dono")).toBe("conta-nova");
  });

  it("sem cotacao, qualquer conta logada passa (ex.: Minhas Buscas)", () => {
    m.sessao = { user: { app_metadata: {} } };
    montar(false, "/historico");
    expect(screen.getByText("tela de cotação")).toBeInTheDocument();
  });
});
