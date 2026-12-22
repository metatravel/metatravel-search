import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ sessao: null as null | { user: { app_metadata: Record<string, unknown> } } }));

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

  it("sem cotacao, qualquer conta logada passa (ex.: Minhas Buscas)", () => {
    m.sessao = { user: { app_metadata: {} } };
    montar(false, "/historico");
    expect(screen.getByText("tela de cotação")).toBeInTheDocument();
  });
});
