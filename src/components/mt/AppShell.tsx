import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { Compass, History, Home, LogIn, LogOut, Pause, Play, Search, Settings2, UserPlus, type LucideIcon } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useCotacoes } from "@/lib/cotacoes";
import { LOGOTIPO, MARCA } from "./marca";

type ItemMenu = { to: string; rotulo: string; curto: string; icone: LucideIcon; exato?: boolean; quando: "sempre" | "logado" | "admin" };

// Mesmos destinos do menu anterior; "Administração" só para o papel admin (a tela segue protegida pela API).
const MENU: ItemMenu[] = [
  { to: "/", rotulo: "Início", curto: "Início", icone: Home, exato: true, quando: "sempre" },
  { to: "/busca", rotulo: "Buscar", curto: "Buscar", icone: Search, quando: "sempre" },
  { to: "/explorar", rotulo: "Explorar", curto: "Explorar", icone: Compass, quando: "logado" },
  { to: "/historico", rotulo: "Minhas Buscas", curto: "Buscas", icone: History, quando: "logado" },
  { to: "/admin", rotulo: "Administração", curto: "Admin", icone: Settings2, quando: "admin" },
];

const LEMAS: Record<string, string> = {
  "/": "Compare passagens em milhas.",
  "/busca": "Buscar passagens",
  "/explorar": "Explorar destinos",
  "/historico": "Minhas Buscas",
  "/admin": "Administração",
  "/login": "Entrar",
  "/cadastro": "Criar conta",
  "/definir-senha": "Definir senha",
};

const MOEDAS = [
  { code: "USD", symbol: "US$" },
  { code: "EUR", symbol: "€" },
  { code: "GBP", symbol: "£" },
  { code: "CAD", symbol: "C$" },
] as const;

/** Câmbio turismo real (mesma fonte da barra anterior: /api/cotacoes). */
function Cambio({ className = "" }: { className?: string }) {
  // Ao revalidar, os valores anteriores continuam visíveis; o indicador só aparece sem valor nenhum.
  const { cotacoes, loading } = useCotacoes();
  return (
    <div className={`mt-cambio ${className}`} aria-label="Câmbio turismo">
      <small>Turismo</small>
      {MOEDAS.map(({ code, symbol }) => {
        const val = cotacoes ? cotacoes[code] : null;
        return (
          <span key={code}>
            <b>{symbol}</b>{" "}
            {val == null ? (
              <i className="inline-block h-3 w-10 rounded bg-white/20 align-middle animate-pulse" aria-label={loading ? "carregando" : "indisponível"} />
            ) : (
              <>R$&nbsp;{val.toFixed(2).replace(".", ",")}</>
            )}
          </span>
        );
      })}
    </div>
  );
}

function useUsuario(): User | null {
  const [user, setUser] = useState<User | null>(null);
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);
  return user;
}

function lerMovimentoPausado(): boolean {
  try { return localStorage.getItem("mt-movimento") === "pausado"; } catch { return false; }
}

/**
 * Estrutura comum de todas as telas: menu lateral (≥1280px), trilho de ícones (1024–1279px),
 * barra inferior (<1024px), topo com câmbio e acesso, e rodapé.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const user = useUsuario();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [pausado, setPausado] = useState(lerMovimentoPausado);

  useEffect(() => {
    document.documentElement.classList.toggle("movimento-pausado", pausado);
    try { localStorage.setItem("mt-movimento", pausado ? "pausado" : "normal"); } catch { /* sem armazenamento */ }
  }, [pausado]);

  const admin = user?.app_metadata?.role === "admin";
  const itens = MENU.filter((i) => i.quando === "sempre" || (i.quando === "logado" && user) || (i.quando === "admin" && admin));

  const sair = async () => {
    await supabase.auth.signOut();
    navigate("/");
  };

  return (
    <>
      <div className="mt-luzes" aria-hidden="true"><i /><i /><i /></div>
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-card focus:px-4 focus:py-2 focus:font-bold focus:text-marca"
      >
        Pular para o conteúdo
      </a>

      <aside className="mt-side" aria-label="Menu principal">
        <Link to="/" className="mt-brand" aria-label="MetaTravel — início">
          <img className="logo-cheia" src={LOGOTIPO.src} alt="MetaTravel Buscador" width={LOGOTIPO.largura} height={LOGOTIPO.altura} />
          <img className="logo-marca" src={MARCA.src} alt="" width={MARCA.largura} height={MARCA.altura} />
        </Link>
        <nav className="mt-4 flex flex-1 flex-col gap-1">
          {itens.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.exato} className="mt-item" title={item.rotulo}>
              <item.icone aria-hidden="true" />
              <span>{item.rotulo}</span>
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-border pt-2">
          <button
            type="button"
            className="mt-item text-sm"
            onClick={() => setPausado((p) => !p)}
            title={pausado ? "Retomar movimento" : "Pausar movimento"}
            aria-pressed={pausado}
          >
            {pausado ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            <span>{pausado ? "Retomar movimento" : "Pausar movimento"}</span>
          </button>
        </div>
      </aside>

      <div className="min-w-0 px-3 pb-28 pt-3 lg:pb-8 lg:pl-[116px] lg:pr-5 lg:pt-5 xl:pl-[304px]">
        <header className="mt-top">
          <Link to="/" className="shrink-0 rounded-xl bg-card px-2.5 py-1.5 lg:hidden" aria-label="MetaTravel — início">
            <img src={LOGOTIPO.src} alt="MetaTravel Buscador" width={LOGOTIPO.largura} height={LOGOTIPO.altura} className="h-7 w-auto" />
          </Link>
          <p className="hidden min-w-0 items-center gap-2.5 truncate font-titulo text-base font-extrabold lg:flex">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-laranja shadow-[0_0_0_4px_rgb(255_255_255/0.18)]" aria-hidden="true" />
            <span className="truncate">{LEMAS[pathname] ?? "MetaTravel"}</span>
          </p>
          {/* key = rota: remonta a cada navegação, como a barra antiga, para o useCotacoes revalidar o cache (15 min). */}
          <Cambio key={pathname} className="ml-auto hidden md:flex" />
          <div className="ml-auto flex shrink-0 items-center gap-2 md:ml-0">
            {user ? (
              <button type="button" className="mt-pill mt-pill--vidro" onClick={sair}>
                <LogOut aria-hidden="true" /> Sair
              </button>
            ) : (
              <>
                <Link to="/login" className="mt-pill mt-pill--vidro">
                  <LogIn aria-hidden="true" /> Entrar
                </Link>
                <Link to="/cadastro" className="mt-pill mt-pill--laranja" aria-label="Cadastrar">
                  <UserPlus aria-hidden="true" /> <span className="hidden sm:inline">Cadastrar</span>
                </Link>
              </>
            )}
          </div>
        </header>
        <div className="mt-3 md:hidden">
          <div className="rounded-2xl bg-grad-painel text-white">
            <Cambio key={pathname} />
          </div>
        </div>

        <main id="conteudo" className="mt-5 flex min-w-0 flex-col gap-5">
          {children}
        </main>

        <footer className="superficie mt-8 flex flex-col items-start gap-3 px-6 py-5 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <img src={MARCA.src} alt="" width={MARCA.largura} height={MARCA.altura} loading="lazy" className="h-10 w-auto shrink-0" />
            <img src={LOGOTIPO.src} alt="MetaTravel Buscador" width={LOGOTIPO.largura} height={LOGOTIPO.altura} loading="lazy" className="h-auto w-36 shrink-0 object-contain sm:w-40" />
          </div>
          <p className="text-xs text-muted-foreground sm:text-right sm:text-sm">
            © {new Date().getFullYear()} MetaTravel. Todos os direitos reservados.
          </p>
        </footer>
      </div>

      <nav className="mt-dock" aria-label="Menu principal (celular)">
        {itens.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.exato}>
            <span className="ic"><item.icone aria-hidden="true" /></span>
            {item.curto}
          </NavLink>
        ))}
      </nav>
    </>
  );
}

export default AppShell;
