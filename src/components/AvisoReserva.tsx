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
        // compacto: linha discreta dentro de listas; completo: faixa de alerta do padrão vidro (.mt-aviso--alerta)
        compacto
          ? "mt-1 flex items-start gap-1.5 text-[11px] font-semibold leading-snug text-alerta"
          : "mt-aviso mt-aviso--alerta mt-3 !gap-2 !px-3.5 !py-2.5 text-[13px]",
        className,
      )}
    >
      <AlertTriangle className={cn("shrink-0", compacto ? "mt-px h-3 w-3" : "mt-0.5 h-4 w-4")} aria-hidden="true" />
      <span title={compacto ? avisoReserva(programa) ?? undefined : undefined}>{texto}</span>
    </p>
  );
}

export default AvisoReserva;
