import React, { useEffect, useId, useRef, useState } from "react";
import { buscarAeroportos, type Aeroporto } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * Campo de aeroportos com chips (multi-seleção) e autocomplete por IATA, cidade ou nome,
 * no padrão combobox + listbox:
 * - ↓/↑ movem a opção ativa (abre a lista se estiver fechada); Enter escolhe a opção ativa,
 *   ou a primeira se nenhuma estiver ativa, ou o IATA digitado (3 letras) se não houver sugestões;
 * - Esc fecha a lista; Backspace com o campo vazio remove o último chip.
 * Só a resposta da consulta mais recente vale: respostas atrasadas são descartadas.
 */
export function AeroportosInput({
  label, ariaLabel, values, onChange, placeholder = "Ex: GRU", max, className,
}: {
  /** Rótulo visível. Sem ele, use `ariaLabel` (o rótulo fica a cargo de quem envolve o campo). */
  label?: string;
  ariaLabel?: string;
  values: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  /** Limite de aeroportos; ao atingir, o campo não aceita novos. */
  max?: number;
  className?: string;
}) {
  const [inputVal, setInputVal] = useState("");
  const [results, setResults] = useState<Aeroporto[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ativo, setAtivo] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const inputId = `${baseId}-campo`;
  const listaId = `${baseId}-lista`;
  const opcaoId = (i: number) => `${baseId}-opcao-${i}`;
  const cheio = max != null && values.length >= max;

  // Autocomplete com debounce; cada consulta nova cancela a anterior e só a mais recente atualiza a tela.
  useEffect(() => {
    setResults([]);
    setAtivo(-1);
    const q = inputVal.trim();
    if (!q) { setLoading(false); return; }
    setLoading(true);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await buscarAeroportos(q, controller.signal);
        if (controller.signal.aborted) return;
        setResults(data);
        setShowDropdown(data.length > 0);
      } catch {
        if (controller.signal.aborted) return;
        setResults([]); // rede fora: o campo segue aceitando o IATA digitado
        setShowDropdown(false);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [inputVal]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Mantém a opção ativa visível na lista com rolagem.
  useEffect(() => {
    if (ativo < 0) return;
    document.getElementById(opcaoId(ativo))?.scrollIntoView?.({ block: "nearest" });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ativo]);

  const aberto = showDropdown && !cheio;
  const listaVisivel = aberto && !loading && results.length > 0;

  const addIata = (iata: string) => {
    const upper = iata.toUpperCase().trim();
    if (upper.length >= 3 && !values.includes(upper) && !cheio) {
      onChange([...values, upper]);
    }
    setInputVal("");
    setShowDropdown(false);
    setAtivo(-1);
    inputRef.current?.focus();
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!results.length || cheio) return;
      e.preventDefault();
      const n = results.length;
      if (!showDropdown) {
        setShowDropdown(true);
        setAtivo(e.key === "ArrowDown" ? 0 : n - 1);
        return;
      }
      setAtivo((a) => (e.key === "ArrowDown" ? (a + 1) % n : a <= 0 ? n - 1 : a - 1));
    } else if (e.key === "Enter" && inputVal.trim()) {
      e.preventDefault();
      if (results.length > 0) {
        addIata(results[ativo >= 0 && ativo < results.length ? ativo : 0].iata);
      } else if (inputVal.trim().length === 3) {
        addIata(inputVal.trim());
      }
    } else if (e.key === "Backspace" && !inputVal && values.length) {
      onChange(values.slice(0, -1));
    } else if (e.key === "Escape") {
      setShowDropdown(false);
      setAtivo(-1);
    }
  };

  return (
    <div className={cn("space-y-1 relative", className)} ref={containerRef}>
      {label && <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">{label}</label>}
      <div
        className="flex flex-wrap gap-1 items-center border border-border rounded-lg px-2 py-1 min-w-[180px] min-h-[38px] bg-background cursor-text focus-within:ring-1 focus-within:ring-ring"
        onClick={() => inputRef.current?.focus()}
      >
        {values.map((v) => (
          <span key={v} className="flex items-center gap-0.5 bg-primary/10 text-primary border border-primary/20 rounded px-1.5 py-0.5 text-xs font-mono font-semibold">
            {v}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onChange(values.filter((x) => x !== v)); }}
              className="ml-0.5 hover:text-destructive transition-colors leading-none"
              aria-label={`Remover ${v}`}
            >×</button>
          </span>
        ))}
        <input
          id={inputId}
          ref={inputRef}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listaVisivel}
          aria-controls={listaVisivel ? listaId : undefined}
          aria-activedescendant={listaVisivel && ativo >= 0 ? opcaoId(ativo) : undefined}
          value={inputVal}
          onChange={(e) => { setInputVal(e.target.value.toUpperCase()); setShowDropdown(true); }}
          onKeyDown={handleKey}
          onFocus={() => { if (results.length) setShowDropdown(true); }}
          placeholder={values.length === 0 ? placeholder : cheio ? `máx. ${max}` : ""}
          aria-label={label ? undefined : ariaLabel}
          autoComplete="off"
          className="outline-none bg-transparent text-sm min-w-[60px] flex-1 font-mono uppercase"
        />
      </div>
      {/* Autocomplete */}
      {aberto && (
        <div className="absolute top-full mt-1 left-0 z-50 bg-card border border-border rounded-xl shadow-lg w-80 max-w-[calc(100vw-2rem)] overflow-hidden">
          {loading ? (
            <div className="px-3 py-2 text-xs text-muted-foreground" role="status">Buscando...</div>
          ) : results.length === 0 ? (
            <div className="px-3 py-2 text-xs text-muted-foreground" role="status">Nenhum aeroporto encontrado.</div>
          ) : (
            <ul id={listaId} role="listbox" aria-label="Aeroportos sugeridos" className="max-h-52 overflow-y-auto">
              {results.map((a, i) => (
                <li
                  key={a.iata}
                  id={opcaoId(i)}
                  role="option"
                  aria-selected={i === ativo}
                  className={cn(
                    "flex items-center gap-2 px-3 py-2 cursor-pointer text-sm",
                    i === ativo ? "bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]" : "hover:bg-muted",
                  )}
                  onMouseEnter={() => setAtivo(i)}
                  onMouseDown={(e) => { e.preventDefault(); addIata(a.iata); }}
                >
                  <span className="font-mono font-bold text-primary w-10 shrink-0">{a.iata}</span>
                  <span className="truncate text-foreground">{a.name} — {a.city}, {a.country}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export default AeroportosInput;
