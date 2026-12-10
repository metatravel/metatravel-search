import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import Navbar from "@/components/Navbar";
import { Skeleton } from "@/components/ui/skeleton";

type Estado = "verificando" | "autenticado" | "anonimo";

/**
 * Protege uma rota: só renderiza o conteúdo depois de confirmar que há sessão.
 * Sem sessão, redireciona para /login guardando a rota de origem (com query string),
 * para que o login volte para onde o usuário queria ir.
 * Se a sessão cair enquanto a tela está aberta (logout em outra aba, token expirado),
 * o usuário é mandado para o login também.
 */
const RequireAuth = ({ children }: { children: ReactNode }) => {
  const [estado, setEstado] = useState<Estado>("verificando");
  const location = useLocation();

  useEffect(() => {
    let ativo = true;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (ativo) setEstado(session ? "autenticado" : "anonimo");
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (ativo) setEstado(session ? "autenticado" : "anonimo");
    });
    return () => {
      ativo = false;
      subscription.unsubscribe();
    };
  }, []);

  if (estado === "verificando") {
    return (
      <div className="min-h-screen flex flex-col">
        <Navbar />
        <main className="flex-1 container mx-auto px-4 pt-32 pb-12" aria-busy="true" aria-label="Verificando sessão">
          <Skeleton className="h-8 w-64 mb-6" />
          <Skeleton className="h-40 w-full mb-4" />
          <Skeleton className="h-6 w-1/2" />
        </main>
      </div>
    );
  }

  if (estado === "anonimo") {
    const from = `${location.pathname}${location.search}`;
    return <Navigate to="/login" replace state={{ from }} />;
  }

  return <>{children}</>;
};

export default RequireAuth;
