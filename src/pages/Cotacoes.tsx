import { useCallback, useEffect, useState } from "react";
import { Coins, Info, RefreshCw } from "lucide-react";
import { AirlineLogo } from "@/components/AirlineLogo";
import { Estado, PageHeading } from "@/components/mt/pecas";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchProgramas, type Programa } from "@/lib/api";
import { idadeCotacao } from "@/lib/cotacao";
import { formatBRL } from "@/lib/valor";

/** Linha da tela: só o que é público (sem a origem do valor). */
interface LinhaCotacao {
  slug: string;
  nome: string;
  valor: number | null;
  atualizadoEm: string | null;
}

function paraLinhas(programas: Programa[]): LinhaCotacao[] {
  return programas
    .filter((p) => p.ativo !== false)
    .map((p) => ({
      slug: p.slug,
      nome: p.nome,
      valor: p.cotacao_atual_brl != null && Number.isFinite(Number(p.cotacao_atual_brl)) ? Number(p.cotacao_atual_brl) : null,
      atualizadoEm: p.cotacao_vigente_desde ?? null,
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

function Atualizacao({ iso }: { iso: string | null }) {
  const idade = idadeCotacao(iso);
  if (!iso || !idade) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="whitespace-nowrap">
      <span className="font-semibold text-noite">{new Date(iso).toLocaleDateString("pt-BR")}</span>{" "}
      <span className="text-xs text-muted-foreground">· {idade.texto}</span>
    </span>
  );
}

function Valor({ valor }: { valor: number | null }) {
  return valor != null ? (
    <span className="font-titulo font-extrabold text-noite">{formatBRL(valor)}</span>
  ) : (
    <span className="mt-indisp">sem cotação</span>
  );
}

const Cotacoes = () => {
  const [linhas, setLinhas] = useState<LinhaCotacao[] | null>(null);
  const [erro, setErro] = useState(false);

  const carregar = useCallback(async () => {
    setErro(false);
    setLinhas(null);
    try {
      setLinhas(paraLinhas(await fetchProgramas()));
    } catch {
      setErro(true);
    }
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);

  return (
    <>
      <PageHeading
        eyebrow="Cotações"
        titulo="Cotação do milheiro"
        descricao="Quanto o Buscador usa, por programa, para converter milhas em reais."
      />

      <div className="mt-aviso mt-aviso--alerta mt-rev" role="note">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong>Os valores em reais são estimativas.</strong> O milheiro não tem preço fixo: muda com a oferta do
          mercado, as promoções e o canal de compra. Usamos uma média aproximada e atualizamos periodicamente.
          Confirme o custo das milhas antes de fechar a cotação com o cliente.
        </p>
      </div>

      {erro ? (
        <Estado
          icone={<Coins />}
          tom="alerta"
          role="alert"
          titulo="Não foi possível carregar as cotações."
          acoes={<Button onClick={() => void carregar()}><RefreshCw aria-hidden="true" /> Tentar novamente</Button>}
        >
          <p>Verifique a conexão e tente de novo.</p>
        </Estado>
      ) : linhas && linhas.length === 0 ? (
        <Estado icone={<Coins />} titulo="Nenhum programa ativo no momento.">
          <p>Quando houver programas ativos, as cotações aparecem aqui.</p>
        </Estado>
      ) : (
        <>
          {/* Computador e tablet: tabela */}
          <div className="mt-tabela-caixa mt-rev hidden sm:block">
            <table className="mt-tabela" aria-busy={!linhas || undefined}>
              <caption className="sr-only">Cotação do milheiro por programa</caption>
              <thead>
                <tr>
                  <th scope="col">Programa</th>
                  <th scope="col" className="!text-right">R$ / 1.000 milhas</th>
                  <th scope="col">Atualizado em</th>
                </tr>
              </thead>
              <tbody>
                {linhas
                  ? linhas.map((l) => (
                      <tr key={l.slug}>
                        <td>
                          <span className="flex items-center gap-3">
                            <AirlineLogo programa={l.slug} moldura />
                            <span className="font-semibold text-noite">{l.nome}</span>
                          </span>
                        </td>
                        <td className="text-right"><Valor valor={l.valor} /></td>
                        <td className="text-sm"><Atualizacao iso={l.atualizadoEm} /></td>
                      </tr>
                    ))
                  : [0, 1, 2, 3, 4].map((i) => (
                      <tr key={i} aria-hidden="true">
                        <td><Skeleton className="h-6 w-48" /></td>
                        <td><Skeleton className="ml-auto h-5 w-20" /></td>
                        <td><Skeleton className="h-5 w-32" /></td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>

          {/* Celular: lista */}
          <ul className="flex flex-col gap-2 sm:hidden" aria-busy={!linhas || undefined} aria-label="Cotação do milheiro por programa">
            {linhas
              ? linhas.map((l) => (
                  <li key={l.slug} className="superficie flex items-center gap-3 px-4 py-3">
                    <AirlineLogo programa={l.slug} moldura />
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-semibold leading-snug text-noite">{l.nome}</p>
                      <p className="text-xs"><span className="text-muted-foreground">Atualizado em </span><Atualizacao iso={l.atualizadoEm} /></p>
                    </div>
                    <div className="text-right">
                      <Valor valor={l.valor} />
                      <p className="text-[11px] text-muted-foreground">por 1.000</p>
                    </div>
                  </li>
                ))
              : [0, 1, 2, 3].map((i) => (
                  <li key={i} className="superficie flex items-center gap-3 px-4 py-3" aria-hidden="true">
                    <Skeleton className="h-10 w-10 rounded-xl" />
                    <div className="flex-1 space-y-2"><Skeleton className="h-4 w-36" /><Skeleton className="h-3 w-24" /></div>
                    <Skeleton className="h-5 w-16" />
                  </li>
                ))}
          </ul>
          {!linhas && <span className="sr-only" role="status">Carregando...</span>}

          <p className="text-xs leading-relaxed text-muted-foreground">
            O total em R$ das buscas soma as milhas convertidas por esta cotação e as taxas do programa convertidas pelo
            câmbio comercial do dia. Programas sem cotação aparecem nas buscas sem o total em reais.
          </p>
        </>
      )}
    </>
  );
};

export default Cotacoes;
