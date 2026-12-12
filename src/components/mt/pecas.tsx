import type { ReactNode } from "react";
import { LOGO_COMPLETA, MARCA } from "./marca";

/** Cabeçalho editorial das telas internas (título, descrição e arte do M metálico). */
export function PageHeading({
  eyebrow,
  titulo,
  descricao,
  acoes,
}: {
  eyebrow?: string;
  titulo: ReactNode;
  descricao?: ReactNode;
  acoes?: ReactNode;
}) {
  return (
    <header className="mt-heading mt-rev">
      <div className="min-w-0">
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h1>{titulo}</h1>
        {descricao ? <p className="desc">{descricao}</p> : null}
        {acoes ? <div className="mt-5 flex flex-wrap gap-3">{acoes}</div> : null}
      </div>
      <div className="mt-heading-art" aria-hidden="true">
        <span className="orbita" />
        <img src={MARCA.src} alt="" width={MARCA.largura} height={MARCA.altura} />
        <i />
        <i />
      </div>
    </header>
  );
}

/** Estado vazio, de erro ou de convite: superfície com ícone em relevo. */
export function Estado({
  icone,
  titulo,
  children,
  tom = "marca",
  acoes,
  role,
}: {
  icone: ReactNode;
  titulo: string;
  children?: ReactNode;
  tom?: "marca" | "alerta";
  acoes?: ReactNode;
  role?: "alert" | "status";
}) {
  return (
    <section className="superficie mt-rev flex flex-col items-center px-6 py-14 text-center" role={role}>
      <span
        className={`grid h-16 w-16 place-items-center rounded-3xl text-white shadow-relevo [&_svg]:h-7 [&_svg]:w-7 ${tom === "alerta" ? "bg-grad-laranja" : "bg-grad-marca"}`}
        aria-hidden="true"
      >
        {icone}
      </span>
      <h2 className="mt-5 text-xl font-extrabold text-noite">{titulo}</h2>
      {children ? <div className="mt-2 max-w-xl space-y-1 text-sm leading-relaxed text-muted-foreground">{children}</div> : null}
      {acoes ? <div className="mt-6 flex flex-wrap justify-center gap-3">{acoes}</div> : null}
    </section>
  );
}

/** Cartão central das telas de acesso (entrar, cadastro, definir senha). */
export function CartaoAcesso({ titulo, children, rodape }: { titulo: string; children: ReactNode; rodape?: ReactNode }) {
  return (
    <section className="mt-rev mx-auto w-full max-w-md py-6 md:py-12">
      <div className="mt-heading !block !px-7 !py-9 text-center">
        <img
          src={LOGO_COMPLETA.src}
          alt="MetaTravel Buscador"
          width={LOGO_COMPLETA.largura}
          height={LOGO_COMPLETA.altura}
          className="mx-auto h-32 w-auto animate-[mt-flutua_7s_ease-in-out_infinite] drop-shadow-[0_14px_14px_oklch(0.277_0.124_298.4/35%)]"
        />
        <h1 className="mt-4 !text-2xl">{titulo}</h1>
        <div className="mt-6 text-left">{children}</div>
        {rodape ? <div className="mt-6 space-y-2 text-sm text-muted-foreground">{rodape}</div> : null}
      </div>
    </section>
  );
}

/** Título de seção com o traço laranja→roxo. */
export function TituloSecao({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <h2 className={`mt-titulo-secao ${className}`}>{children}</h2>;
}
