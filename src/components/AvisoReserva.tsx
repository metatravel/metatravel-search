import { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, LogIn } from "lucide-react";
import { avisoReserva, avisoReservaEhAlerta, nomePrograma, paginaResgate } from "@/lib/programas";
import { cn } from "@/lib/utils";

/**
 * Fica junto dos links "Reservar via…", que já abrem o site do programa com rota e data.
 *
 * Completo: pede para entrar antes na conta do programa (sem login, vários sites param
 * na tela de entrada ou mostram preço em dinheiro), dá a dica do programa quando há
 * (ex.: aba "Outras companhias" da Smiles, bloqueio da Alaska) e oferece a página de
 * resgate para quando o link não abrir a busca.
 *
 * Compacto: só a dica do programa, numa linha, para listas com vários programas.
 */
/** true a partir de 640px (sm): ali o aviso fica sempre aberto. */
function useTelaLarga(): boolean {
  const [larga, setLarga] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 640px)");
    const f = () => setLarga(mq.matches);
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  return larga;
}

export function AvisoReserva({ programa, link, compacto = false, className }: {
  programa: string | null | undefined;
  /** Link de reserva mostrado ao lado; usado para a página de resgate. */
  link?: string | null;
  compacto?: boolean;
  className?: string;
}) {
  const dica = avisoReserva(programa, compacto);
  const alerta = avisoReservaEhAlerta(programa);
  const larga = useTelaLarga();
  const [aberto, setAberto] = useState(false);

  if (compacto) {
    if (!dica) return null;
    return (
      <p role="note" className={cn("mt-1 flex items-start gap-1.5 text-[11px] font-semibold leading-snug", alerta ? "text-alerta" : "text-muted-foreground", className)}>
        <AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
        <span title={avisoReserva(programa) ?? undefined}>{dica}</span>
      </p>
    );
  }

  if (!programa) return null;
  const nome = nomePrograma(programa);
  const resgate = paginaResgate(programa, link);
  // No celular só a primeira linha fica à vista e o resto abre em "mais"; no desktop (sm+) fica sempre aberto.
  const detalhes = (
    <>
      {dica && (
        <p className="mt-1.5 flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{dica}</span>
        </p>
      )}
      {resgate && (
        <p className="mt-1.5 pl-6">
          Se o link não abrir a busca:{" "}
          <a href={resgate} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 hover:text-marca-viva">
            página de resgate do {nome}
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only"> (abre em nova aba)</span>
          </a>
        </p>
      )}
    </>
  );
  return (
    <div role="note" className={cn("mt-aviso mt-3 !block !px-3.5 !py-2.5 text-[13px]", alerta && "mt-aviso--alerta", className)}>
      {/* Desktop: conteúdo fixo. Celular: <details> dobrável. Só um dos dois existe por vez. */}
      {larga ? (
        <div>
          <p className="flex items-start gap-2">
            <LogIn className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span><strong className="font-bold">Entre antes na sua conta {nome}</strong> neste navegador. Sem login, o site pode parar na tela de entrada ou mostrar o preço em dinheiro no lugar das milhas.</span>
          </p>
          {detalhes}
        </div>
      ) : (
      <details className="group" open={aberto} onToggle={(e) => setAberto((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="flex cursor-pointer items-start gap-2 [&::-webkit-details-marker]:hidden">
          <LogIn className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1"><strong className="font-bold">Entre antes na sua conta {nome}</strong> neste navegador.</span>
          <span className="shrink-0 text-xs font-semibold underline underline-offset-2 group-open:hidden">{alerta || dica ? "atenção" : "mais"}</span>
        </summary>
        <p className="mt-1.5 pl-6">Sem login, o site pode parar na tela de entrada ou mostrar o preço em dinheiro no lugar das milhas.</p>
        {detalhes}
      </details>
      )}
    </div>
  );
}


/**
 * Linha única para listas com links de vários programas (tabela de resultados,
 * "Opções de reserva"): cada link abre o site do programa, e o login é na conta dele.
 */
export function AvisoLoginProgramas({ className }: { className?: string }) {
  return (
    <p role="note" className={cn("flex items-start gap-1.5 text-xs leading-snug text-muted-foreground", className)}>
      <LogIn className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        Os links abrem o site de cada programa. <strong className="font-semibold text-noite">Entre antes na sua conta de cada um</strong> neste
        navegador: sem login, o site pode parar na tela de entrada.
      </span>
    </p>
  );
}

export default AvisoReserva;
