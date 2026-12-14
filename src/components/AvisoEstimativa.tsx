import { Info } from "lucide-react";
import { Link } from "react-router-dom";

/** Lembrete curto, perto de valores em R$, de que a conversão usa cotação estimada do milheiro. */
export default function AvisoEstimativa({ className = "" }: { className?: string }) {
  return (
    <p className={`flex items-start gap-2 text-xs leading-relaxed text-muted-foreground ${className}`}>
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        Valores em R$ são estimativas pela cotação média do milheiro e podem mudar.{" "}
        <Link to="/cotacoes" className="font-semibold text-marca underline-offset-2 hover:underline">
          Ver cotações usadas
        </Link>
      </span>
    </p>
  );
}
