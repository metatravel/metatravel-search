import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Cotacoes } from "@/lib/cotacoes";
import { detalharTotal, formatBRL, type ValorInfo } from "@/lib/valor";

/**
 * Total em R$ em verde, com a decomposição (taxa original, taxa em R$, passagem) no tooltip.
 * Quem chama confere antes se `custo_total_brl` não é nulo.
 */
export function TotalBrl({ info, cotacoes }: { info: ValorInfo; cotacoes: Cotacoes | null }) {
  const { milhasBrl, taxasValor, taxasBrl, total, isEstrangeira, isAproximado, hasTaxa } = detalharTotal(info, cotacoes);
  const tooltipContent = (
    <div className="space-y-1 text-xs">
      {isEstrangeira && (
        <div className="flex justify-between gap-4">
          <span className="text-muted-foreground">Taxa original:</span>
          <span className="font-medium">{info.taxas_moeda} {taxasValor.toFixed(2).replace(".", ",")}</span>
        </div>
      )}
      {hasTaxa && (
        <div className="flex justify-between gap-4">
          <span className="text-muted-foreground">Taxa em R$:</span>
          <span className="font-medium">{formatBRL(taxasBrl)}</span>
        </div>
      )}
      <div className="flex justify-between gap-4">
        <span className="text-muted-foreground">Passagem:</span>
        <span className="font-medium">{formatBRL(milhasBrl)}</span>
      </div>
      {isAproximado && (
        <p className="text-[10px] text-muted-foreground/60 pt-0.5 border-t border-border">valores aproximados</p>
      )}
    </div>
  );
  if (hasTaxa) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-help inline-flex items-center gap-0.5 font-bold text-green-600 dark:text-green-400">
            {formatBRL(total)}
            {isAproximado && <span className="text-[10px] opacity-60 font-normal">≈</span>}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{tooltipContent}</TooltipContent>
      </Tooltip>
    );
  }
  return <span className="font-bold text-green-600 dark:text-green-400">{formatBRL(total)}</span>;
}

export default TotalBrl;
