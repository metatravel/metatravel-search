import { Link, useLocation } from "react-router-dom";
import { Coins, Compass, Mail, Route, Search } from "lucide-react";
import { PageHeading, TituloSecao } from "./pecas";

const SECOES: Record<string, string> = {
  "/busca": "Buscar",
  "/explorar": "Explorar",
  "/conexoes": "Conexões",
};

const RECURSOS = [
  {
    icone: Search,
    titulo: "Buscar",
    texto: "Disponibilidade em milhas de vários programas, com o custo total convertido em reais.",
    fundo: "bg-grad-marca text-white",
  },
  {
    icone: Compass,
    titulo: "Explorar",
    texto: "O dia mais barato de uma rota ao longo do mês, sem testar data por data.",
    fundo: "bg-grad-laranja text-noite",
  },
  {
    icone: Route,
    titulo: "Conexões",
    texto: "O voo direto comparado com a mesma viagem em dois bilhetes, trocando de avião num hub.",
    fundo: "bg-grad-painel text-white",
  },
];

const CONTATO =
  "mailto:contato@metatravel.com.br?subject=" + encodeURIComponent("Acesso ao Buscador MetaTravel");

/**
 * Mostrada no lugar das telas de cotação para quem está logado mas ainda não
 * tem papel de cotador. A API já recusa essas contas (403); aqui a pessoa só
 * fica sabendo antes de preencher o formulário.
 */
export function EmBreve() {
  const { pathname } = useLocation();
  return (
    <>
      <PageHeading
        eyebrow={SECOES[pathname] ?? "Buscador"}
        titulo="Cotações em breve"
        descricao="Sua conta já está criada. Estamos finalizando a liberação do Buscador e, quando as cotações abrirem para a sua conta, elas aparecem aqui mesmo, com o mesmo e-mail e senha."
        acoes={
          <>
            <Link to="/cotacoes" className="botao">
              <Coins aria-hidden="true" /> Ver cotações do milheiro
            </Link>
            <a href={CONTATO} className="botao botao--claro">
              <Mail aria-hidden="true" /> Falar com a MetaTravel
            </a>
          </>
        }
      />

      <section className="mt-4">
        <TituloSecao>O que vem aí</TituloSecao>
        <ul className="mt-5 grid gap-4 md:grid-cols-3">
          {RECURSOS.map((r) => (
            <li key={r.titulo} className="superficie px-6 py-7">
              <span className={`grid h-12 w-12 place-items-center rounded-2xl shadow-relevo ${r.fundo}`} aria-hidden="true">
                <r.icone className="h-5 w-5" />
              </span>
              <h3 className="mt-4 text-lg font-extrabold text-noite">{r.titulo}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{r.texto}</p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
