import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Cotacoes } from "@/lib/cotacoes";
import { descricaoTotal, detalharTotal, formatBRL, type ValorInfo } from "@/lib/valor";

/**
 * Total em R$ em verde, com a decomposição (taxa original, taxa em R$, passagem) no tooltip.
 * Quem chama confere antes se `custo_total_brl` não é nulo.
 *
 * Com taxa, o gatilho do tooltip é focável pelo teclado e o nome acessível já traz a decomposição.
 * Dentro de outro elemento interativo (botão, link) use `interativo={false}`: vira texto simples,
 * com a decomposição no `title`, para não aninhar controles.
 */
export function TotalBrl({ info, cotacoes, interativo = true }: {
  info: ValorInfo;
  cotacoes: Cotacoes | null;
  interativo?: boolean;
}) {
  const { milhasBrl, taxasValor, taxasBrl, total, isEstrangeira, isAproximado, hasTaxa } = detalharTotal(info, cotacoes);
  const aproximado = isAproximado && <span className="text-[10px] opacity-60 font-normal" aria-hidden="true">≈</span>;

  // Fonte não informa a taxa (ex.: Livelo): o valor é só a passagem; avisa sem inventar número.
  if (info.taxas_informadas === false) {
    const desc = descricaoTotal(info, cotacoes);
    return (
      <span className="inline-flex items-baseline gap-1 font-bold text-green-600 dark:text-green-400" title={desc}>
        {formatBRL(milhasBrl)}
        <span className="text-[10px] font-medium text-muted-foreground" aria-hidden="true">+ taxas</span>
        <span className="sr-only">{desc}</span>
      </span>
    );
  }

  if (!interativo) {
    return (
      <span className="inline-flex items-center gap-0.5 font-bold text-green-600 dark:text-green-400" title={descricaoTotal(info, cotacoes)}>
        {formatBRL(total)}
        {aproximado}
        {isAproximado && <span className="sr-only">, aproximado</span>}
      </span>
    );
  }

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
          <span
            tabIndex={0}
            role="button"
            aria-label={descricaoTotal(info, cotacoes)}
            className="cursor-help inline-flex items-center gap-0.5 font-bold text-green-600 dark:text-green-400 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
          >
            {formatBRL(total)}
            {aproximado}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{tooltipContent}</TooltipContent>
      </Tooltip>
    );
  }
  return <span className="font-bold text-green-600 dark:text-green-400">{formatBRL(total)}</span>;
}

export default TotalBrl;
