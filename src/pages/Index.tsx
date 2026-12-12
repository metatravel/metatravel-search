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
    {/* Herói */}
    <section className="mt-heading mt-rev min-h-[440px] lg:!grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:!px-14 lg:!py-14">
      <div className="min-w-0">
        <p className="mb-6 inline-flex items-center gap-2 rounded-full bg-card px-4 py-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-marca-viva shadow-relevo">
          <Plane className="h-3.5 w-3.5 text-laranja" aria-hidden="true" /> Comparador de milhas aéreas
        </p>
        <h1 className="!text-[clamp(38px,6vw,72px)] !leading-[0.98]">
          Encontre a passagem mais barata{" "}
          <span className="bg-grad-laranja bg-clip-text text-transparent">em milhas</span>
        </h1>
        <p className="desc !text-lg">
          Compare Smiles, Azul, LATAM Pass e mais. Descubra o custo real em reais e economize em cada viagem.
        </p>
        <div className="mt-8">
          <Link to="/busca" className="botao botao--laranja !min-h-14 !px-7 !text-base">
            <Search className="h-5 w-5" aria-hidden="true" /> Buscar passagens
          </Link>
        </div>
      </div>

      {/* Arte decorativa: M metálico em órbita e os programas citados no texto (sem valores de exemplo) */}
      <div className="relative mx-auto hidden h-[360px] w-full max-w-[440px] md:block md:w-[300px] lg:w-full" aria-hidden="true">
        <span className="absolute inset-x-4 inset-y-10 -rotate-12 rounded-[50%] border border-dashed border-marca/30" />
        {/* Centralizado por margem, não por transform: a animação mt-flutua usa transform e anularia o translate. */}
        <img
          src={MARCA.src}
          alt=""
          width={MARCA.largura}
          height={MARCA.altura}
          className="absolute inset-x-0 top-2 mx-auto w-[78%] animate-[mt-flutua_7s_ease-in-out_infinite] drop-shadow-[0_30px_30px_oklch(0.277_0.124_298.4/40%)]"
        />
        <span className="absolute left-2 top-6 grid h-12 w-12 animate-[mt-flutua_6s_ease-in-out_-1s_infinite] place-items-center rounded-2xl bg-grad-marca text-white shadow-relevo-alto">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <span className="absolute right-0 top-0 grid h-12 w-12 animate-[mt-flutua_6s_ease-in-out_-3s_infinite] place-items-center rounded-2xl bg-grad-laranja text-noite shadow-relevo-alto">
          <TrendingDown className="h-5 w-5" />
        </span>
        <div className="painel-escuro absolute bottom-0 right-0 w-[290px] max-w-full -rotate-3 px-5 py-4">
          <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-white/70">Programas de fidelidade</p>
          <div className="mt-3 flex items-center gap-2">
            {PROGRAMAS_DESTAQUE.map((slug) => (
              <AirlineLogo key={slug} programa={slug} moldura />
            ))}
            <span className="ml-1 text-sm font-semibold text-white/85">e mais</span>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-dashed border-white/25 pt-3">
            <span className="flex items-center gap-2 text-sm font-semibold">
              <TrendingDown className="h-4 w-4 text-laranja" /> Custo real
            </span>
            <span className="font-titulo text-lg font-extrabold text-[oklch(0.86_0.16_155)]">em reais</span>
          </div>
        </div>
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
