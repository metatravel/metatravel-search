import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { mensagemErro, minhasBuscas, type BuscaLogItem as BuscaLog } from "@/lib/api";
import { toast } from "sonner";
import { formatDataBR } from "@/lib/datas";
import { RefreshCw, History, Search, FileClock } from "lucide-react";
import { Estado, PageHeading } from "@/components/mt/pecas";

const cabineLabel: Record<string, string> = {
  economica: "Econômica",
  premium_economica: "Premium Econômica",
  executiva: "Executiva",
  primeira: "Primeira",
};

const Historico = () => {
  const navigate = useNavigate();
  const [buscas, setBuscas] = useState<BuscaLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const check = async () => {
      try {
        const resp = await minhasBuscas(1, 30);
        setBuscas(resp.items);
      } catch (err: unknown) {
        toast.error(mensagemErro(err, "Erro ao carregar histórico."));
      }
      setLoading(false);
    };
    check();
  }, []);

  const refazer = (b: BuscaLog) => {
    const params = new URLSearchParams({
      origem: b.origem,
      destino: b.destino,
      dataIda: b.data_ida,
      cabine: b.cabine,
      ...(b.data_volta ? { dataVolta: b.data_volta } : {}),
    });
    navigate(`/busca?${params.toString()}`);
  };

  return (
    <>
      <PageHeading
        eyebrow="Histórico"
        titulo="Minhas Buscas"
        descricao="O resultado de cada busca fica guardado por 30 dias: abra em “Ver resultado” sem gastar consulta, ou use “Refazer” para dados atuais."
      />

      {loading ? (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3" aria-busy="true">
          <span className="sr-only" role="status">Carregando...</span>
          {[0, 1, 2].map((i) => (
            <div key={i} className="superficie grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-4" aria-hidden="true">
              <div className="space-y-2">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-4 w-56 max-w-full" />
                <Skeleton className="h-3 w-36" />
              </div>
              <Skeleton className="h-9 w-24" />
            </div>
          ))}
        </div>
      ) : buscas.length === 0 ? (
        <Estado
          icone={<History />}
          titulo="Você ainda não fez nenhuma busca."
          acoes={
            <Button onClick={() => navigate("/busca")}>
              <Search aria-hidden="true" /> Buscar agora
            </Button>
          }
        />
      ) : (
        <ul className="mx-auto flex w-full max-w-3xl flex-col gap-3">
          {buscas.map((b) => (
            <li
              key={b.id}
              className="superficie superficie--eleva mt-rev grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-4"
            >
              <div className="min-w-0">
                <p className="truncate font-titulo text-lg font-extrabold text-noite">
                  {b.origem} → {b.destino}
                </p>
                <p className="text-sm text-muted-foreground">
                  {formatDataBR(b.data_ida)}
                  {b.data_volta && ` — ${formatDataBR(b.data_volta)}`}
                  {" · "}
                  {cabineLabel[b.cabine] ?? b.cabine}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Buscado em {new Date(b.criado_em).toLocaleDateString("pt-BR")}
                </p>
              </div>
              <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                {b.tem_resultado && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigate(`/busca?salvo=${b.id}`)}
                    title="Abre o resultado guardado, sem consultar a fonte"
                  >
                    <FileClock className="h-4 w-4" /> Ver resultado
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => refazer(b)}>
                  <RefreshCw className="h-4 w-4" /> Refazer
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
};

export default Historico;
