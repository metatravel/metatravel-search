import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { ArrowUpRight, Coins, Compass, History, Home, LogIn, LogOut, MoreHorizontal, Route, Search, Settings2, UserPlus, X, type LucideIcon } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useCotacoes } from "@/lib/cotacoes";
import { limparDadosLocais } from "@/lib/dadosLocais";
import { ICONES_ECOSSISTEMA, LOGOTIPO, MARCA } from "./marca";

type ItemMenu = {
  to: string; rotulo: string; curto: string; icone: LucideIcon; exato?: boolean;
  quando: "sempre" | "logado" | "admin";
  /** false: no celular fica na folha "Mais" em vez da barra inferior (lá cabem 5 botões). */
  dock?: boolean;
};

// Mesmos destinos do menu anterior; "Administração" só para o papel admin (a tela segue protegida pela API).
// No celular a barra tem Início, Buscar, Explorar, Conexões e "Mais" (Minhas Buscas, Cotações, Admin, Sair).
const MENU: ItemMenu[] = [
  { to: "/", rotulo: "Início", curto: "Início", icone: Home, exato: true, quando: "sempre" },
  { to: "/busca", rotulo: "Buscar", curto: "Buscar", icone: Search, quando: "sempre" },
  { to: "/explorar", rotulo: "Explorar", curto: "Explorar", icone: Compass, quando: "logado" },
  { to: "/conexoes", rotulo: "Conexões", curto: "Conexões", icone: Route, quando: "logado" },
  { to: "/historico", rotulo: "Minhas Buscas", curto: "Buscas", icone: History, quando: "logado", dock: false },
  { to: "/cotacoes", rotulo: "Cotações", curto: "Cotações", icone: Coins, quando: "sempre", dock: false },
  { to: "/admin", rotulo: "Administração", curto: "Admin", icone: Settings2, quando: "admin", dock: false },
];

// Outros produtos MetaTravel; abrem em nova aba para não perder a busca em andamento.
const ECOSSISTEMA = [
  { nome: "MetaTravel Portal", curto: "Portal", url: "https://metatravel.com.br/", icone: ICONES_ECOSSISTEMA.portal },
  { nome: "MetaTravel Agência", curto: "Agência", url: "https://agency.metatravel.com.br/", icone: ICONES_ECOSSISTEMA.agencia },
  { nome: "MetaTravel Seguros", curto: "Seguros", url: "https://seguros.metatravel.com.br/", icone: ICONES_ECOSSISTEMA.seguros },
];

const LEMAS: Record<string, string> = {
  "/": "Compare passagens em milhas.",
  "/busca": "Buscar passagens",
  "/explorar": "Explorar destinos",
  "/conexoes": "Direto ou em dois bilhetes",
  "/historico": "Minhas Buscas",
  "/admin": "Administração",
  "/cotacoes": "Cotação do milheiro",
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
    <div className={`mt-cambio ${className}`} aria-label="Câmbio turismo" tabIndex={0}>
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

/**
 * Folha "Mais" da barra inferior do celular: os destinos que não cabem na barra,
 * o ecossistema e o botão de sair. Fecha com Escape, toque fora ou ao navegar.
 */
const FOCAVEIS = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';

function FolhaMais({ itens, aberta, fechar, user, sair, devolverFoco }: {
  itens: ItemMenu[]; aberta: boolean; fechar: () => void; user: User | null; sair: () => void;
  /** Elemento que recebe o foco de volta quando a folha fecha (o botão "Mais"). */
  devolverFoco: RefObject<HTMLElement | null>;
}) {
  const primeiro = useRef<HTMLAnchorElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberta) return;
    primeiro.current?.focus();
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") { fechar(); return; }
      // Tab preso dentro da folha: o resto da página fica inerte enquanto ela está aberta.
      if (e.key === "Tab" && caixa.current) {
        const f = [...caixa.current.querySelectorAll<HTMLElement>(FOCAVEIS)];
        if (!f.length) return;
        const a = f[0], z = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      }
    };
    document.addEventListener("keydown", tecla);
    const antes = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Modal de verdade: tudo fora da folha (cabeçalho, conteúdo, rodapé, barra) fica inerte.
    const fora = [...document.querySelectorAll<HTMLElement>("body > #root > *:not(.mt-folha-fundo)")];
    fora.forEach((el) => el.setAttribute("inert", ""));
    const gatilho = devolverFoco.current;
    return () => {
      document.removeEventListener("keydown", tecla);
      document.body.style.overflow = antes;
      fora.forEach((el) => el.removeAttribute("inert"));
      // Devolve o foco ao botão só se ele estiver visível (no desktop a barra some).
      if (gatilho && getComputedStyle(gatilho).display !== "none" && getComputedStyle(gatilho.parentElement as Element).display !== "none") gatilho.focus();
    };
  }, [aberta, fechar, devolverFoco]);
  if (!aberta) return null;
  return (
    <div className="mt-folha-fundo lg:hidden" onClick={fechar}>
      <div ref={caixa} className="mt-folha" role="dialog" aria-modal="true" aria-label="Mais opções" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-border" aria-hidden="true" />
        <div className="flex items-center justify-between">
          <p className="font-titulo text-lg font-extrabold text-noite">Mais</p>
          <button type="button" onClick={fechar} className="grid h-10 w-10 place-items-center rounded-xl bg-[oklch(0.975_0.016_310.1)] text-noite" aria-label="Fechar">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <nav className="mt-3 grid gap-2" aria-label="Outras telas">
          {itens.map((item, i) => (
            <NavLink key={item.to} to={item.to} end={item.exato} onClick={fechar} ref={i === 0 ? primeiro : undefined} className="mt-folha-item">
              <span className="ic"><item.icone aria-hidden="true" /></span>
              <span>{item.rotulo}</span>
            </NavLink>
          ))}
        </nav>
        <nav className="mt-4 border-t border-border pt-3" aria-label="Ecossistema MetaTravel">
          <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground" aria-hidden="true">Ecossistema</p>
          <ul className="mt-2 grid grid-cols-3 gap-2">
            {ECOSSISTEMA.map((p) => (
              <li key={p.url}>
                <a href={p.url} target="_blank" rel="noopener noreferrer" aria-label={`${p.nome} (abre em nova aba)`}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[oklch(0.975_0.016_310.1)] px-2 text-sm font-semibold text-noite">
                  <img src={p.icone} alt="" width={20} height={20} className="h-5 w-5 shrink-0 object-contain" />
                  {p.curto}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        {user ? (
          <button type="button" onClick={() => { fechar(); sair(); }} className="mt-folha-item mt-4 w-full">
            <span className="ic"><LogOut aria-hidden="true" /></span>
            <span>Sair da conta</span>
          </button>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Link to="/login" onClick={fechar} className="botao botao--claro justify-center"><LogIn aria-hidden="true" /> Entrar</Link>
            <Link to="/cadastro" onClick={fechar} className="botao justify-center"><UserPlus aria-hidden="true" /> Cadastrar</Link>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Estrutura comum de todas as telas: menu lateral (≥1280px), trilho de ícones (1024–1279px),
 * barra inferior (<1024px), topo com câmbio e acesso, e rodapé.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const user = useUsuario();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const admin = user?.app_metadata?.role === "admin";
  const itens = MENU.filter((i) => i.quando === "sempre" || (i.quando === "logado" && user) || (i.quando === "admin" && admin));
  const noDock = itens.filter((i) => i.dock !== false);
  const naFolha = itens.filter((i) => i.dock === false);
  const [maisAberto, setMaisAberto] = useState(false);
  const botaoMais = useRef<HTMLButtonElement>(null);
  const fecharMais = useCallback(() => setMaisAberto(false), []);
  // Navegou (por qualquer caminho): a folha fecha.
  useEffect(() => { setMaisAberto(false); }, [pathname]);
  // Tela cresceu até o desktop (onde a barra some): a folha fecha para não travar a rolagem.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const f = () => { if (mq.matches) setMaisAberto(false); };
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  const folhaAtiva = naFolha.some((i) => (i.exato ? pathname === i.to : pathname.startsWith(i.to)));

  const sair = async () => {
    // Formulários e resultados guardados são da conta que está saindo.
    limparDadosLocais();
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
        <nav className="mt-3 border-t border-border pt-3" aria-label="Ecossistema MetaTravel">
          <p className="mb-1 hidden px-3.5 text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground xl:block" aria-hidden="true">
            Ecossistema
          </p>
          <ul className="flex flex-col gap-0.5">
            {ECOSSISTEMA.map((p) => (
              <li key={p.url}>
                <a
                  href={p.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-item mt-item--eco"
                  title={p.nome}
                  aria-label={`${p.nome} (abre em nova aba)`}
                >
                  <img src={p.icone} alt="" width={24} height={24} className="h-6 w-6 shrink-0 object-contain" />
                  <span className="min-w-0 flex-1 truncate">{p.nome}</span>
                  <ArrowUpRight aria-hidden="true" className="mt-eco-seta hidden xl:block" />
                </a>
              </li>
            ))}
          </ul>
        </nav>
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

        <footer className="superficie mt-8 flex items-center gap-3 px-4 py-3 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-4 sm:px-6 sm:py-5">
          <div className="flex min-w-0 items-center gap-3">
            <img src={MARCA.src} alt="" width={MARCA.largura} height={MARCA.altura} loading="lazy" className="h-8 w-auto shrink-0 sm:h-10" />
            <img src={LOGOTIPO.src} alt="MetaTravel Buscador" width={LOGOTIPO.largura} height={LOGOTIPO.altura} loading="lazy" className="hidden h-auto w-36 shrink-0 object-contain sm:block sm:w-40" />
          </div>
          <div className="flex min-w-0 flex-col gap-0.5 sm:items-end">
            <p className="text-[11px] leading-snug text-muted-foreground sm:text-right sm:text-sm">
              © {new Date().getFullYear()} MetaTravel. Todos os direitos reservados.
            </p>
            <Link to="/cotacoes" className="text-[11px] font-semibold text-marca underline-offset-2 hover:underline sm:text-sm">
              Cotações do milheiro (valores estimados)
            </Link>
          </div>
          {/* Entre 640 e 1024px não há menu lateral nem folha "Mais": o ecossistema aparece aqui. */}
          <nav className="hidden w-full border-t border-border pt-3 sm:col-span-2 sm:block lg:hidden" aria-label="Ecossistema MetaTravel (tablet)">
            <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground" aria-hidden="true">Ecossistema</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {ECOSSISTEMA.map((p) => (
                <li key={p.url}>
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-noite shadow-relevo transition-colors hover:text-marca"
                    aria-label={`${p.nome} (abre em nova aba)`}
                  >
                    <img src={p.icone} alt="" width={20} height={20} className="h-5 w-5 shrink-0 object-contain" />
                    {p.curto}
                    <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5 opacity-50" />
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </footer>
      </div>

      <nav className="mt-dock" aria-label="Menu principal (celular)">
        {noDock.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.exato}>
            <span className="ic"><item.icone aria-hidden="true" /></span>
            {item.curto}
          </NavLink>
        ))}
        <button ref={botaoMais} type="button" onClick={() => setMaisAberto((v) => !v)} aria-expanded={maisAberto} aria-haspopup="dialog" aria-current={folhaAtiva && !maisAberto ? "page" : undefined}>
          <span className="ic"><MoreHorizontal aria-hidden="true" /></span>
          Mais{folhaAtiva && <span className="sr-only"> (a tela atual está aqui)</span>}
        </button>
      </nav>
      <FolhaMais itens={naFolha} aberta={maisAberto} fechar={fecharMais} user={user} sair={sair} devolverFoco={botaoMais} />
    </>
  );
}

export default AppShell;
