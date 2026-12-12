import { useState } from "react";
import { PROGRAM_IATA, nomePrograma, siglaPrograma } from "@/lib/programas";
import { urlLogoIata } from "@/lib/logos";

/**
 * Logo da companhia do programa. Sem logo (ou se a imagem falhar), mostra a sigla.
 * `moldura` coloca o logo no selo branco em relevo do novo visual (.mt-logo).
 */
export function AirlineLogo({ programa, size = "sm", moldura = false }: { programa: string; size?: "sm" | "lg"; moldura?: boolean }) {
  const iata = PROGRAM_IATA[programa];
  const [falhou, setFalhou] = useState(false);
  const nome = nomePrograma(programa);

  const conteudo = !iata || falhou ? (
    moldura ? (
      <b>{siglaPrograma(programa)}</b>
    ) : (
      <span
        className={`${size === "lg" ? "w-8 h-8 text-xs" : "w-6 h-6 text-[10px]"} inline-flex items-center justify-center rounded-lg bg-lavanda text-marca font-extrabold`}
        title={nome}
        aria-label={nome}
      >
        {siglaPrograma(programa)}
      </span>
    )
  ) : (
    <img
      src={urlLogoIata(iata)}
      alt={moldura ? "" : iata}
      className={moldura ? undefined : size === "lg" ? "w-8 h-8 object-contain" : "w-6 h-6 object-contain"}
      loading="lazy"
      onError={() => setFalhou(true)}
    />
  );

  if (!moldura) return conteudo;
  return (
    <span className="mt-logo" title={nome} aria-hidden="true">
      {conteudo}
    </span>
  );
}

export default AirlineLogo;
