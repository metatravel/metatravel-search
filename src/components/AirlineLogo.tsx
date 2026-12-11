import { PROGRAM_IATA, nomePrograma, siglaPrograma } from "@/lib/programas";

/** Logo da companhia do programa (gstatic); some sozinho se a imagem não carregar. */
export function AirlineLogo({ programa, size = "sm" }: { programa: string; size?: "sm" | "lg" }) {
  const iata = PROGRAM_IATA[programa];
  if (!iata) {
    const box = size === "lg" ? "w-8 h-8 text-xs" : "w-6 h-6 text-[10px]";
    return (
      <span className={`${box} inline-flex items-center justify-center rounded bg-muted text-muted-foreground font-bold`}
        title={nomePrograma(programa)} aria-label={nomePrograma(programa)}>
        {siglaPrograma(programa)}
      </span>
    );
  }
  const cls = size === "lg" ? "w-8 h-8 object-contain" : "w-6 h-6 object-contain";
  return (
    <img src={`https://www.gstatic.com/flights/airline_logos/70px/${iata}.png`} alt={iata} className={cls}
      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
  );
}

export default AirlineLogo;
