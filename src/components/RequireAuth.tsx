import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { Skeleton } from "@/components/ui/skeleton";
import { EmBreve } from "@/components/mt/EmBreve";
import { podeCotar } from "@/lib/permissao";
import { conferirDonoDosDados, limparDadosLocais } from "@/lib/dadosLocais";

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
 *
 * Isolamento entre contas no mesmo navegador: dados guardados por outra conta
 * são apagados antes de a tela ler, e a tela é recriada do zero quando a conta
 * muda com ela aberta (troca feita em outra aba), para não sobrar formulário ou
 * resultado da conta anterior na memória.
 */
const RequireAuth = ({ children, cotacao = false }: { children: ReactNode; cotacao?: boolean }) => {
  const [estado, setEstado] = useState<Estado>("verificando");
  const [usuario, setUsuario] = useState<User | null>(null);
  const idAnterior = useRef<string | null>(null);
  const location = useLocation();

  useEffect(() => {
    // Fonte única de verdade: onAuthStateChange emite INITIAL_SESSION com a sessão
    // persistida logo ao assinar, e depois cada mudança (login, logout, refresh).
    // Não combinamos com getSession() para não disputar o estado entre duas promessas.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const id = session?.user?.id ?? null;
      if (id) {
        // Esta aba tinha outra conta aberta: o que ela gravou, até no instante da
        // troca, é da conta anterior, mesmo que a marca de dono já seja a nova.
        if (idAnterior.current && idAnterior.current !== id) limparDadosLocais();
        // Antes de a tela protegida ler o navegador: dados de outra conta são apagados.
        conferirDonoDosDados(id);
      }
      idAnterior.current = id;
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

  // A chave pela conta recria a tela quando outra conta entra com ela aberta.
  return <Fragment key={usuario?.id ?? ""}>{children}</Fragment>;
};

export default RequireAuth;
