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
 * `selecao`: null = todos os programas; lista = só esses.
 * "Todos os programas" é uma opção própria no topo; as caixas dos programas começam
 * desmarcadas. Clicar num programa com "Todos" ativo passa a ser "só esse programa"
 * (antes, com todas as caixas marcadas, o clique DESmarcava e virava "todos menos esse").
 * Desmarcar o último programa volta para "Todos".
 *
 * Teclado: Enter/Espaço abre; o foco entra no painel; Tab percorre ações e caixas, ↑/↓ andam
 * entre as caixas, Espaço marca; Esc fecha e devolve o foco ao botão. Sair do painel com Tab
 * ou clicar fora também fecha.
 */
export function ProgramasSelect({
  id, label, opcoes, carregando, erro, onTentarNovamente, selecao, onChange, className, acao = "Explorar",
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
  /** Botão que aplica a escolha, citado na dica do painel ("A escolha vale ao clicar em …"). */
  acao?: string;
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
  const marcado = (slug: string) => selecao !== null && selecao.includes(slug);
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
    const base = selecao ?? [];
    const proxima = base.includes(slug) ? base.filter((s) => s !== slug) : [...base, slug];
    const tudo = todos.length > 0 && todos.every((s) => proxima.includes(s));
    onChange(proxima.length === 0 || tudo ? null : proxima);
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
      className={cn("relative", className)}
      onBlur={(e) => {
        // Tab para fora do seletor fecha o painel.
        if (aberto && !raizRef.current?.contains(e.relatedTarget as Node | null)) setAberto(false);
      }}
    >
      <span id={rotuloId} className="rotulo">{label}</span>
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
          "campo flex cursor-pointer items-center gap-2 text-left",
          filtrando && "border-marca-viva/45 font-semibold text-marca",
        )}
      >
        <SlidersHorizontal className={cn("h-4 w-4 shrink-0", filtrando ? "text-marca-viva" : "text-muted-foreground")} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{texto}</span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", aberto && "rotate-180")} aria-hidden="true" />
      </button>

      {aberto && (
        <div
          ref={painelRef}
          id={painelId}
          role="dialog"
          aria-label="Escolher programas"
          onKeyDown={aoTeclarNoPainel}
          className="absolute left-0 right-0 top-full z-50 mt-1.5 max-w-[calc(100vw-2rem)] rounded-2xl bg-card p-3 shadow-relevo-alto sm:right-auto sm:w-72 lg:left-auto lg:right-0"
        >
          <div className="mb-2 px-1">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-marca-viva">Programas</span>
            <p className="mt-0.5 text-xs text-muted-foreground">Marque um ou mais. A escolha vale ao clicar em {acao}.</p>
          </div>

          {erro && !opcoes.length ? (
            <p className="px-1 py-1 text-xs text-destructive">
              {erro}{" "}
              <button type="button" onClick={onTentarNovamente} className="font-semibold underline hover:no-underline">Tentar novamente</button>
            </p>
          ) : (
            <div role="group" aria-labelledby={rotuloId} className="-mx-1 max-h-64 space-y-0.5 overflow-y-auto px-1">
              <label className="mb-1 flex cursor-pointer items-center gap-2.5 rounded-xl border-b border-border/70 px-2 py-1.5 pb-2 text-sm font-semibold text-noite hover:bg-lavanda focus-within:bg-lavanda">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 accent-[hsl(var(--marca-viva-hsl))]"
                  checked={selecao === null}
                  onChange={() => onChange(null)}
                />
                <span className="h-7 w-7 shrink-0" aria-hidden="true" />
                <span>Todos os programas</span>
              </label>
              {opcoes.map((o) => (
                <label key={o.slug} className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-sm text-foreground hover:bg-lavanda focus-within:bg-lavanda">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 accent-[hsl(var(--marca-viva-hsl))]"
                    checked={marcado(o.slug)}
                    onChange={() => alternar(o.slug)}
                  />
                  <span
                    className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-lg bg-white shadow-[0_0_0_1px_oklch(0.384_0.192_297.1/10%),0_4px_8px_-6px_oklch(0.277_0.124_298.4/45%)] [&_img]:h-5 [&_img]:w-5"
                    aria-hidden="true"
                  >
                    <AirlineLogo programa={o.slug} />
                  </span>
                  <span className="truncate">{o.nome}</span>
                </label>
              ))}
            </div>
          )}

        </div>
      )}
    </div>
  );
}

export default ProgramasSelect;
