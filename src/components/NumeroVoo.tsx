import { useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { iataDoVoo, nomeCia } from "@/lib/cias";
import { cn } from "@/lib/utils";

/**
 * Número de voo (ex.: AA950) com o balão "Voando American Airlines".
 * Abre ao passar o mouse, com o foco do teclado e com um toque no celular,
 * onde não existe "passar o mouse". Sem nome conhecido, fica só o número.
 */
export function NumeroVoo({ numero, carriers, className }: {
  numero: string;
  carriers?: Record<string, string> | null;
  className?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const nome = nomeCia(iataDoVoo(numero), carriers);
  if (!nome) return <span className={cn("font-mono", className)}>{numero}</span>;
  const texto = `Voando ${nome}`;
  return (
    <Tooltip open={aberto} onOpenChange={setAberto} delayDuration={150}>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={(e) => {
            // O gatilho do Radix fecha o balão no clique; aqui o clique alterna (toque no celular).
            e.preventDefault();
            setAberto((v) => !v);
          }}
          className={cn(
            "inline cursor-help rounded-sm font-mono underline decoration-dotted decoration-from-font underline-offset-2",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
            className,
          )}
        >
          {numero}
          <span className="sr-only">, voando {nome}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" align="start" collisionPadding={8} className="px-2.5 py-1.5 text-xs font-semibold">
        {texto}
      </TooltipContent>
    </Tooltip>
  );
}

export default NumeroVoo;
