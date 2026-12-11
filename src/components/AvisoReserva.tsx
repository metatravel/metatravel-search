import { AlertTriangle } from "lucide-react";
import { avisoReserva } from "@/lib/programas";
import { cn } from "@/lib/utils";

/** Aviso sobre o site de reserva do programa (ex.: Alaska bloqueia acessos do Brasil). Nada se não houver aviso. */
export function AvisoReserva({ programa, compacto = false, className }: {
  programa: string | null | undefined;
  compacto?: boolean;
  className?: string;
}) {
  const texto = avisoReserva(programa, compacto);
  if (!texto) return null;
  return (
    <p
      role="note"
      className={cn(
        "flex items-start gap-1.5 text-amber-800 dark:text-amber-300",
        compacto ? "text-[11px] mt-0.5" : "text-xs mt-2 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-1.5",
        className,
      )}
    >
      <AlertTriangle className={cn("shrink-0", compacto ? "h-3 w-3 mt-px" : "h-3.5 w-3.5 mt-px")} aria-hidden="true" />
      <span title={compacto ? avisoReserva(programa) ?? undefined : undefined}>{texto}</span>
    </p>
  );
}

export default AvisoReserva;
