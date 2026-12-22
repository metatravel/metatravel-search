import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Sessao = { user: { id: string; app_metadata: Record<string, unknown> } } | null;

// O mock guarda o callback para o teste emitir eventos de sessão em sequência.
const m = vi.hoisted(() => ({
  callback: null as null | ((evento: string, sessao: Sessao) => void),
  cancelado: 0,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: (evento: string, sessao: Sessao) => void) => {
        m.callback = cb;
        return { data: { subscription: { unsubscribe: () => { m.cancelado += 1; } } } };
      },
    },
  },
}));

import RequireAuth from "@/components/RequireAuth";

function emitir(evento: string, sessao: Sessao) {
  act(() => m.callback?.(evento, sessao));
}

const conta = (id: string, role?: string): Sessao => ({ user: { id, app_metadata: role ? { role } : {} } });

function montar(cotacao: boolean, rota = "/busca", filho = <p>tela de cotação</p>) {
  return render(
    <MemoryRouter initialEntries={[rota]}>
      <Routes>
        <Route path="/login" element={<p>tela de login</p>} />
        <Route path="*" element={<RequireAuth cotacao={cotacao}>{filho}</RequireAuth>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("RequireAuth com cotacao", () => {
  beforeEach(() => {
    m.callback = null;
    m.cancelado = 0;
    localStorage.clear();
    sessionStorage.clear();
  });

  it("antes do primeiro evento de sessão não mostra nem a tela nem o aviso", () => {
    montar(true);
    expect(screen.getByLabelText("Verificando sessão")).toBeInTheDocument();
    expect(screen.queryByText("tela de cotação")).not.toBeInTheDocument();
    expect(screen.queryByText("Cotações em breve")).not.toBeInTheDocument();
  });

  it("conta sem papel vê o aviso de em breve, não a tela", () => {
    montar(true, "/conexoes");
    emitir("INITIAL_SESSION", conta("a"));
    expect(screen.getByRole("heading", { level: 1, name: "Cotações em breve" })).toBeInTheDocument();
    expect(document.querySelector(".eyebrow")).toHaveTextContent("Conexões");
    expect(screen.queryByText("tela de cotação")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Falar com a MetaTravel/ })).toHaveAttribute(
      "href",
      expect.stringMatching(/^mailto:contato@metatravel\.com\.br\?subject=/),
    );
    expect(screen.getByRole("link", { name: /Ver cotações do milheiro/ })).toHaveAttribute("href", "/cotacoes");
  });

  it("cotador e admin veem a tela normalmente", () => {
    montar(true);
    emitir("INITIAL_SESSION", conta("a", "cotador"));
    expect(screen.getByText("tela de cotação")).toBeInTheDocument();
    expect(screen.queryByText("Cotações em breve")).not.toBeInTheDocument();
    emitir("TOKEN_REFRESHED", conta("a", "admin"));
    expect(screen.getByText("tela de cotação")).toBeInTheDocument();
  });

  it("papel liberado durante a sessão: a tela aparece quando o token é renovado", () => {
    montar(true);
    emitir("INITIAL_SESSION", conta("a"));
    expect(screen.getByText("Cotações em breve")).toBeInTheDocument();
    emitir("TOKEN_REFRESHED", conta("a", "cotador"));
    expect(screen.getByText("tela de cotação")).toBeInTheDocument();
    expect(screen.queryByText("Cotações em breve")).not.toBeInTheDocument();
  });

  it("papel retirado durante a sessão: a tela some no token seguinte", () => {
    montar(true);
    emitir("INITIAL_SESSION", conta("a", "cotador"));
    emitir("TOKEN_REFRESHED", conta("a"));
    expect(screen.queryByText("tela de cotação")).not.toBeInTheDocument();
    expect(screen.getByText("Cotações em breve")).toBeInTheDocument();
  });

  it("ao sair, vai para o login e nada da tela fica à vista", () => {
    montar(true);
    emitir("INITIAL_SESSION", conta("a", "cotador"));
    emitir("SIGNED_OUT", null);
    expect(screen.getByText("tela de login")).toBeInTheDocument();
    expect(screen.queryByText("tela de cotação")).not.toBeInTheDocument();
  });

  it("cancela a assinatura dos eventos ao desmontar", () => {
    const { unmount } = montar(true);
    unmount();
    expect(m.cancelado).toBe(1);
  });

  it("o formulário guardado por outra conta é apagado antes de a tela ler", () => {
    localStorage.setItem("mt_dono", "conta-anterior");
    localStorage.setItem("mt_conexoes_form", '{"origens":["GRU","VCP","REC"]}');
    function LeForm() {
      return <p>form: {localStorage.getItem("mt_conexoes_form") ?? "vazio"}</p>;
    }
    montar(true, "/conexoes", <LeForm />);
    emitir("INITIAL_SESSION", conta("conta-nova", "cotador"));
    expect(screen.getByText("form: vazio")).toBeInTheDocument();
    expect(localStorage.getItem("mt_dono")).toBe("conta-nova");
  });

  it("outra conta entrando com a tela aberta: a tela é recriada e o formulário da anterior some", () => {
    // Imita o Conexões: lê o formulário guardado na montagem e grava a cada mudança.
    function Form() {
      const [origem, setOrigem] = useState(() => localStorage.getItem("mt_conexoes_form") ?? "");
      return (
        <input
          aria-label="origem"
          value={origem}
          onChange={(e) => {
            setOrigem(e.target.value);
            localStorage.setItem("mt_conexoes_form", e.target.value);
          }}
        />
      );
    }
    montar(true, "/conexoes", <Form />);
    emitir("INITIAL_SESSION", conta("a", "cotador"));
    fireEvent.change(screen.getByLabelText("origem"), { target: { value: "GRU,VCP,REC" } });
    expect(localStorage.getItem("mt_conexoes_form")).toBe("GRU,VCP,REC");

    emitir("SIGNED_IN", conta("b", "cotador"));
    expect(screen.getByLabelText("origem")).toHaveValue("");
    expect(localStorage.getItem("mt_conexoes_form")).toBeNull();

    fireEvent.change(screen.getByLabelText("origem"), { target: { value: "CGH" } });
    expect(localStorage.getItem("mt_conexoes_form")).toBe("CGH");
    expect(localStorage.getItem("mt_dono")).toBe("b");
  });

  it("corrida entre abas: o que esta aba gravou depois de a outra marcar a conta nova também é apagado", () => {
    montar(true, "/conexoes");
    emitir("INITIAL_SESSION", conta("a", "cotador"));
    // A outra aba entrou como B e marcou o dono; esta aba (ainda A) grava em seguida.
    localStorage.setItem("mt_dono", "b");
    localStorage.setItem("mt_conexoes_form", "rota da conta A");
    emitir("SIGNED_IN", conta("b", "cotador"));
    expect(localStorage.getItem("mt_conexoes_form")).toBeNull();
    expect(localStorage.getItem("mt_dono")).toBe("b");
  });

  it("outra conta entrando na mesma aba também limpa o que a anterior guardou", () => {
    function LeForm() {
      return <p>form: {localStorage.getItem("mt_conexoes_form") ?? "vazio"}</p>;
    }
    montar(true, "/conexoes", <LeForm />);
    emitir("INITIAL_SESSION", conta("a", "cotador"));
    act(() => localStorage.setItem("mt_conexoes_form", '{"origens":["GRU"]}'));
    emitir("SIGNED_IN", conta("b", "cotador"));
    expect(localStorage.getItem("mt_conexoes_form")).toBeNull();
    expect(localStorage.getItem("mt_dono")).toBe("b");
  });

  it("sem cotacao, qualquer conta logada passa (ex.: Minhas Buscas)", () => {
    montar(false, "/historico");
    emitir("INITIAL_SESSION", conta("a"));
    expect(screen.getByText("tela de cotação")).toBeInTheDocument();
  });
});
