import React, { useEffect, useId, useRef, useState } from "react";
import { buscarAeroportos, type Aeroporto } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * Campo de aeroportos com chips (multi-seleção) e autocomplete por IATA, cidade ou nome.
 * Enter adiciona o primeiro resultado (ou o IATA digitado, se tiver 3 letras);
 * Backspace com o campo vazio remove o último chip; Esc fecha a lista.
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
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputId = useId();
  const cheio = max != null && values.length >= max;

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!inputVal.trim()) { setResults([]); setLoading(false); return; }
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      const data = await buscarAeroportos(inputVal);
      setResults(data);
      setLoading(false);
      setShowDropdown(data.length > 0);
    }, 200);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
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

  const addIata = (iata: string) => {
    const upper = iata.toUpperCase().trim();
    if (upper.length >= 3 && !values.includes(upper) && !cheio) {
      onChange([...values, upper]);
    }
    setInputVal("");
    setShowDropdown(false);
    inputRef.current?.focus();
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && inputVal.trim()) {
      e.preventDefault();
      if (results.length > 0) {
        addIata(results[0].iata);
      } else if (inputVal.trim().length === 3) {
        addIata(inputVal.trim());
      }
    } else if (e.key === "Backspace" && !inputVal && values.length) {
      onChange(values.slice(0, -1));
    } else if (e.key === "Escape") {
      setShowDropdown(false);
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
      {/* Autocomplete dropdown */}
      {showDropdown && !cheio && (
        <div className="absolute top-full mt-1 left-0 z-50 bg-card border border-border rounded-xl shadow-lg w-80 max-w-[calc(100vw-2rem)] overflow-hidden">
          {loading ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">Buscando...</div>
          ) : results.length === 0 ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">Nenhum aeroporto encontrado.</div>
          ) : (
            <ul className="max-h-52 overflow-y-auto">
              {results.map((a) => (
                <li
                  key={a.iata}
                  className="flex items-center gap-2 px-3 py-2 hover:bg-muted cursor-pointer text-sm"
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
