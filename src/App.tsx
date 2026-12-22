import { Component, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect } from "react";
import { BrowserRouter, Route, Routes, useNavigate } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import Index from "./pages/Index";
import Busca from "./pages/Busca";
import Explorar from "./pages/Explorar";
import Conexoes from "./pages/Conexoes";
import Login from "./pages/Login";
import Cadastro from "./pages/Cadastro";
import Historico from "./pages/Historico";
import Admin from "./pages/Admin";
import Cotacoes from "./pages/Cotacoes";
import DefinirSenha from "./pages/DefinirSenha";
import NotFound from "./pages/NotFound";
import RequireAuth from "./components/RequireAuth";
import AppShell from "./components/mt/AppShell";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 32, fontFamily: "monospace", color: "red" }}>
          <h2>Erro na aplicação:</h2>
          <pre>{(this.state.error as Error).message}</pre>
          <pre>{(this.state.error as Error).stack}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

const queryClient = new QueryClient();

/**
 * Links de convite e de recuperação do Supabase chegam na raiz com
 * #access_token=...&type=invite|recovery. Levamos o usuário para a tela
 * de definir senha antes que o hash seja consumido.
 */
const RedirecionaLinksDeAuth = () => {
  const navigate = useNavigate();
  useEffect(() => {
    const hash = window.location.hash;
    if (/type=(invite|recovery)/.test(hash) && window.location.pathname !== "/definir-senha") {
      navigate(`/definir-senha${hash}`, { replace: true });
    }
  }, [navigate]);
  return null;
};

const App = () => (
  <ErrorBoundary>
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Sonner />
      <BrowserRouter>
        <RedirecionaLinksDeAuth />
        <AppShell>
        <Routes>
          <Route path="/" element={<Index />} />
          <Route path="/busca" element={<RequireAuth cotacao><Busca /></RequireAuth>} />
          <Route path="/explorar" element={<RequireAuth cotacao><Explorar /></RequireAuth>} />
          <Route path="/conexoes" element={<RequireAuth cotacao><Conexoes /></RequireAuth>} />
          <Route path="/login" element={<Login />} />
          <Route path="/cadastro" element={<Cadastro />} />
          <Route path="/definir-senha" element={<DefinirSenha />} />
          <Route path="/historico" element={<RequireAuth><Historico /></RequireAuth>} />
          <Route path="/admin" element={<RequireAuth><Admin /></RequireAuth>} />
          <Route path="/cotacoes" element={<Cotacoes />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </AppShell>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
  </ErrorBoundary>
);

export default App;
