import { Link } from "react-router-dom";
import { Search, TrendingDown, ShieldCheck, Plane } from "lucide-react";
import { AirlineLogo } from "@/components/AirlineLogo";
import { TituloSecao } from "@/components/mt/pecas";
import { MARCA } from "@/components/mt/marca";

// Mesmos textos de antes; só ganhou o fundo do ícone em relevo de cada cartão.
const benefits = [
  {
    icon: Search,
    title: "Busca Inteligente",
    description: "Compare milhas de 6 programas de fidelidade em uma única pesquisa.",
    fundo: "bg-grad-marca text-white",
  },
  {
    icon: TrendingDown,
    title: "Menor Custo Real",
    description: "Calculamos o custo total em reais considerando a cotação atualizada do milheiro.",
    fundo: "bg-grad-laranja text-noite",
  },
  {
    icon: ShieldCheck,
    title: "Transparência Total",
    description: "Veja taxas, milhas e custo real lado a lado. Sem surpresas.",
    fundo: "bg-grad-painel text-white",
  },
];

// Programas citados no texto do herói (Smiles, Azul, LATAM Pass), só para ilustrar a arte.
const PROGRAMAS_DESTAQUE = ["smiles", "azul", "latam_pass"];

const Index = () => (
  <>
    {/* Herói compacto: o selo dos programas saiu de cima da arte e foi para o lado do botão. */}
    <section className="mt-heading mt-rev !gap-5 !px-5 !py-5 md:!px-8 md:!py-6 lg:!px-10">
      <div className="min-w-0">
        <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-card px-3 py-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-marca-viva shadow-relevo">
          <Plane className="h-3 w-3 text-laranja" aria-hidden="true" /> Comparador de milhas aéreas
        </p>
        <h1 className="!text-[clamp(24px,3.3vw,42px)] !leading-[1.05]">
          Encontre a passagem mais barata{" "}
          <span className="bg-grad-laranja bg-clip-text text-transparent">em milhas</span>
        </h1>
        <p className="desc !mt-2 max-sm:!text-sm">
          Compare Smiles, Azul, LATAM Pass e mais. Descubra o custo real em reais e economize em cada viagem.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Link to="/busca" className="botao botao--laranja">
            <Search aria-hidden="true" /> Buscar passagens
          </Link>
          {/* Ilustrativo (sem valores): os programas citados no texto. */}
          <div className="painel-escuro hidden min-h-[46px] items-center gap-2 !rounded-2xl py-1.5 pl-4 pr-3 sm:flex" aria-hidden="true">
            <span className="mr-1 text-[10px] font-extrabold uppercase leading-tight tracking-[0.14em] text-white/70">
              Programas de
              <br />
              fidelidade
            </span>
            {PROGRAMAS_DESTAQUE.map((slug) => (
              <AirlineLogo key={slug} programa={slug} moldura />
            ))}
            <span className="ml-1 text-sm font-semibold text-white/85">e mais</span>
          </div>
        </div>
      </div>

      {/* Arte decorativa: M metálico em órbita */}
      <div className="relative hidden h-[176px] w-[190px] md:block lg:h-[200px] lg:w-[230px]" aria-hidden="true">
        <span className="absolute inset-x-2 inset-y-6 -rotate-12 rounded-[50%] border border-dashed border-marca/30" />
        {/* Centralizado por margem, não por transform: a animação mt-flutua usa transform e anularia o translate. */}
        <img
          src={MARCA.src}
          alt=""
          width={MARCA.largura}
          height={MARCA.altura}
          className="absolute inset-x-0 top-1 mx-auto w-[82%] animate-[mt-flutua_7s_ease-in-out_infinite] drop-shadow-[0_18px_18px_oklch(0.277_0.124_298.4/40%)]"
        />
        <span className="absolute left-0 top-4 grid h-9 w-9 animate-[mt-flutua_6s_ease-in-out_-1s_infinite] place-items-center rounded-xl bg-grad-marca text-white shadow-relevo-alto">
          <ShieldCheck className="h-4 w-4" />
        </span>
        <span className="absolute bottom-3 right-0 grid h-9 w-9 animate-[mt-flutua_6s_ease-in-out_-3s_infinite] place-items-center rounded-xl bg-grad-laranja text-noite shadow-relevo-alto">
          <TrendingDown className="h-4 w-4" />
        </span>
      </div>
    </section>

    {/* Benefícios */}
    <section className="mt-4">
      <TituloSecao>
        Por que usar o <span className="text-laranja">MetaTravel</span>?
      </TituloSecao>
      <ul className="mt-5 grid gap-4 md:grid-cols-3">
        {benefits.map((b) => (
          <li key={b.title} className="superficie superficie--eleva px-6 py-7">
            <span className={`grid h-14 w-14 place-items-center rounded-2xl shadow-relevo-alto ${b.fundo}`} aria-hidden="true">
              <b.icon className="h-6 w-6" />
            </span>
            <h3 className="mt-5 text-lg font-extrabold text-noite">{b.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{b.description}</p>
          </li>
        ))}
      </ul>
    </section>
  </>
);

export default Index;
