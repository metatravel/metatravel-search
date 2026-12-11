import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import AirlineLogo from "@/components/AirlineLogo";
import { rotuloProgramas } from "@/lib/explorar";
import { cn } from "@/lib/utils";

export interface OpcaoPrograma {
  slug: string;
  nome: string;
}

/**
 * Seletor de programas (multi-seleção) no visual do filtro "Programas" do /busca.
 *
 * `selecao`: null = todos (todas as caixas marcadas); [] = nenhum marcado (quem usa pede ao
 * menos um); lista = só esses. "Todos" volta para null; "Limpar" desmarca tudo para escolher
 * poucos. Marcar todos de novo também volta para null.
 *
 * Teclado: Enter/Espaço abre; o foco entra no painel; Tab percorre ações e caixas, ↑/↓ andam
 * entre as caixas, Espaço marca; Esc fecha e devolve o foco ao botão. Sair do painel com Tab
 * ou clicar fora também fecha.
 */
export function ProgramasSelect({
  id, label, opcoes, carregando, erro, onTentarNovamente, selecao, onChange, className,
}: {
  id: string;
  label: string;
  opcoes: OpcaoPrograma[];
  carregando: boolean;
  erro: string | null;
  onTentarNovamente: () => void;
  selecao: string[] | null;
  onChange: (selecao: string[] | null) => void;
  className?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const raizRef = useRef<HTMLDivElement>(null);
  const botaoRef = useRef<HTMLButtonElement>(null);
  const painelRef = useRef<HTMLDivElement>(null);
  const painelId = useId();
  const rotuloId = `${id}-rotulo`;

  const nomes = new Map(opcoes.map((o) => [o.slug, o.nome]));
  const nome = (slug: string) => nomes.get(slug) ?? slug;
  const todos = opcoes.map((o) => o.slug);
  const marcado = (slug: string) => selecao === null || selecao.includes(slug);
  const filtrando = selecao !== null;

  const fechar = (devolverFoco: boolean) => {
    setAberto(false);
    if (devolverFoco) botaoRef.current?.focus();
  };

  // Ao abrir, o foco entra no painel (primeira ação).
  useEffect(() => {
    if (!aberto) return;
    painelRef.current?.querySelector<HTMLElement>("button, input")?.focus();
  }, [aberto]);

  // Clique fora fecha sem roubar o foco.
  useEffect(() => {
    if (!aberto) return;
    const aoClicar = (e: MouseEvent) => {
      if (raizRef.current && !raizRef.current.contains(e.target as Node)) setAberto(false);
    };
    document.addEventListener("mousedown", aoClicar);
    return () => document.removeEventListener("mousedown", aoClicar);
  }, [aberto]);

  const alternar = (slug: string) => {
    const base = selecao ?? todos;
    const proxima = base.includes(slug) ? base.filter((s) => s !== slug) : [...base, slug];
    const tudo = todos.length > 0 && todos.every((s) => proxima.includes(s));
    onChange(tudo ? null : proxima);
  };

  const aoTeclarNoPainel = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      fechar(true);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const caixas = Array.from(painelRef.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? []);
    if (!caixas.length) return;
    e.preventDefault();
    const atual = caixas.indexOf(document.activeElement as HTMLInputElement);
    const proxima = atual < 0
      ? (e.key === "ArrowDown" ? 0 : caixas.length - 1)
      : (atual + (e.key === "ArrowDown" ? 1 : -1) + caixas.length) % caixas.length;
    caixas[proxima].focus();
  };

  const texto = carregando && !opcoes.length ? "Carregando..." : rotuloProgramas(selecao, nome);

  return (
    <div
      ref={raizRef}
      className={cn("space-y-1 relative", className)}
      onBlur={(e) => {
        // Tab para fora do seletor fecha o painel.
        if (aberto && !raizRef.current?.contains(e.relatedTarget as Node | null)) setAberto(false);
      }}
    >
      <span id={rotuloId} className="block text-xs font-medium text-muted-foreground">{label}</span>
      <button
        ref={botaoRef}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={aberto}
        aria-controls={aberto ? painelId : undefined}
        aria-labelledby={`${rotuloId} ${id}`}
        disabled={carregando && !opcoes.length && !erro}
        onClick={() => setAberto((v) => !v)}
        onKeyDown={(e) => { if (e.key === "Escape" && aberto) { e.preventDefault(); fechar(true); } }}
        className={cn(
          "w-full h-[38px] inline-flex items-center gap-1.5 px-3 rounded-lg border text-sm font-medium transition-colors",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60",
          filtrando
            ? "bg-primary/10 border-primary/30 text-primary"
            : "bg-background border-border text-foreground hover:bg-muted",
        )}
      >
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 opacity-70" />
        <span className="flex-1 min-w-0 truncate text-left">{texto}</span>
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 opacity-60 transition-transform", aberto && "rotate-180")} />
      </button>

      {aberto && (
        <div
          ref={painelRef}
          id={painelId}
          role="dialog"
          aria-label="Escolher programas"
          onKeyDown={aoTeclarNoPainel}
          className="absolute top-full mt-1 left-0 right-0 sm:right-auto lg:left-auto lg:right-0 z-50 bg-card border border-border rounded-xl shadow-lg p-3 sm:w-72 max-w-[calc(100vw-2rem)]"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Programas</span>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => onChange(null)} className="text-xs text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded">
                Todos
              </button>
              <button type="button" onClick={() => onChange([])} className="text-xs text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded">
                Limpar
              </button>
            </div>
          </div>

          {erro && !opcoes.length ? (
            <p className="text-xs text-destructive py-1">
              {erro}{" "}
              <button type="button" onClick={onTentarNovamente} className="underline hover:no-underline">Tentar novamente</button>
            </p>
          ) : (
            <div role="group" aria-labelledby={rotuloId} className="max-h-64 overflow-y-auto -mx-1 px-1 space-y-0.5">
              {opcoes.map((o) => (
                <label key={o.slug} className="flex items-center gap-2 px-1 py-1 rounded cursor-pointer text-sm hover:bg-muted focus-within:bg-muted">
                  <input
                    type="checkbox"
                    className="rounded accent-primary"
                    checked={marcado(o.slug)}
                    onChange={() => alternar(o.slug)}
                  />
                  <span className="w-6 h-6 shrink-0 flex items-center justify-center" aria-hidden="true">
                    <AirlineLogo programa={o.slug} />
                  </span>
                  <span className="truncate">{o.nome}</span>
                </label>
              ))}
            </div>
          )}

          {selecao !== null && selecao.length === 0 && (
            <p className="mt-2 text-xs text-muted-foreground" role="status">Marque ao menos um programa ou use “Todos”.</p>
          )}
        </div>
      )}
    </div>
  );
}

export default ProgramasSelect;
