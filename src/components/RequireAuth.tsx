import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { Skeleton } from "@/components/ui/skeleton";
import { EmBreve } from "@/components/mt/EmBreve";
import { podeCotar } from "@/lib/permissao";
import { conferirDonoDosDados } from "@/lib/dadosLocais";

type Estado = "verificando" | "autenticado" | "anonimo";

/**
 * Protege uma rota: só renderiza o conteúdo depois de confirmar que há sessão.
 * Sem sessão, redireciona para /login guardando a rota de origem (com query string),
 * para que o login volte para onde o usuário queria ir.
 * Se a sessão cair enquanto a tela está aberta (logout em outra aba, token expirado),
 * o usuário é mandado para o login também.
 *
 * Com `cotacao`, a rota também exige o papel de cotador (ou admin); quem está
 * logado sem ele vê o aviso de "em breve" no lugar da tela. Quando o papel muda
 * e o token é renovado, a tela aparece sem precisar sair e entrar de novo.
 */
const RequireAuth = ({ children, cotacao = false }: { children: ReactNode; cotacao?: boolean }) => {
  const [estado, setEstado] = useState<Estado>("verificando");
  const [usuario, setUsuario] = useState<User | null>(null);
  const location = useLocation();

  useEffect(() => {
    // Fonte única de verdade: onAuthStateChange emite INITIAL_SESSION com a sessão
    // persistida logo ao assinar, e depois cada mudança (login, logout, refresh).
    // Não combinamos com getSession() para não disputar o estado entre duas promessas.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      // Antes de a tela protegida ler o navegador: dados de outra conta são apagados.
      if (session?.user) conferirDonoDosDados(session.user.id);
      setUsuario(session?.user ?? null);
      setEstado(session ? "autenticado" : "anonimo");
    });
    return () => subscription.unsubscribe();
  }, []);

  if (estado === "verificando") {
    return (
      <section className="flex flex-col gap-5" aria-busy="true" aria-label="Verificando sessão">
        <div className="superficie px-6 py-8">
          <Skeleton className="h-4 w-24 mb-4" />
          <Skeleton className="h-8 w-72 max-w-full mb-3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
        <div className="superficie px-6 py-6">
          <Skeleton className="h-28 w-full" />
        </div>
      </section>
    );
  }

  if (estado === "anonimo") {
    const from = `${location.pathname}${location.search}`;
    return <Navigate to="/login" replace state={{ from }} />;
  }

  if (cotacao && !podeCotar(usuario)) return <EmBreve />;

  return <>{children}</>;
};

export default RequireAuth;
