import { PROGRAM_IATA } from "@/lib/programas";

/** Logo da companhia do programa (gstatic); some sozinho se a imagem não carregar. */
export function AirlineLogo({ programa, size = "sm" }: { programa: string; size?: "sm" | "lg" }) {
  const iata = PROGRAM_IATA[programa];
  if (!iata) return <span className="text-base">✈️</span>;
  const cls = size === "lg" ? "w-8 h-8 object-contain" : "w-6 h-6 object-contain";
  return (
    <img src={`https://www.gstatic.com/flights/airline_logos/70px/${iata}.png`} alt={iata} className={cls}
      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
  );
}

export default AirlineLogo;
