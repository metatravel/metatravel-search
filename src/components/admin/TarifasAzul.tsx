import { useEffect, useState, type KeyboardEvent } from "react";
import { Check, Pencil, Plane, Plus, RotateCw, Trash2, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import Modal from "@/components/Modal";
import { Estado } from "@/components/mt/pecas";
import { CIA_PARCEIRA } from "@/lib/azulPeloMundo";
import { idadeCotacao } from "@/lib/cotacao";
import { ehPais, lerDestino, lerPontos } from "@/lib/tarifasAzul";
import {
  adminListarTarifasAzul,
  adminRemoverTarifaAzul,
  adminSalvarTarifaAzul,
  mensagemErro,
  type TarifaAzul,
} from "@/lib/api";
import { cn } from "@/lib/utils";

const CIAS = ["UA", "CM"] as const;
const CABINES = [
  { valor: "economica", rotulo: "Econômica" },
  { valor: "executiva", rotulo: "Executiva" },
] as const;
const ROTULO_CABINE: Record<string, string> = { economica: "Econômica", executiva: "Executiva" };

function nomeCia(cia: string): string {
  return CIA_PARCEIRA[cia] ?? cia;
}

function formatPontos(n: number): string {
  return `${n.toLocaleString("pt-BR")} pts`;
}

/** Botões de escolha única (cia, cabine). */
function Opcoes<T extends string>({
  rotulo, opcoes, valor, onChange,
}: {
  rotulo: string;
  opcoes: readonly { valor: T; rotulo: string }[];
  valor: T;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={rotulo} className="grid grid-cols-2 gap-2">
      {opcoes.map((o) => {
        const ativo = o.valor === valor;
        return (
          <button
            key={o.valor}
            type="button"
            aria-pressed={ativo}
            onClick={() => onChange(o.valor)}
            className={cn(
              "flex min-h-[46px] items-center justify-center gap-2 rounded-[14px] bg-white px-3 text-sm font-bold transition-[box-shadow] duration-200",
              ativo
                ? "text-noite shadow-relevo ring-2 ring-marca-viva"
                : "text-muted-foreground shadow-relevo hover:text-noite",
            )}
          >
            {ativo && <Check className="h-4 w-4 text-marca-viva" aria-hidden="true" />}
            {o.rotulo}
          </button>
        );
      })}
    </div>
  );
}

function ModalTarifa({
  tarifa, onClose, onSaved,
}: {
  /** null = nova tarifa. Na edição, só os pontos mudam (cia, destino e cabine identificam a linha). */
  tarifa: TarifaAzul | null;
  onClose: () => void;
  onSaved: (t: TarifaAzul) => void;
}) {
  const editando = tarifa !== null;
  const [cia, setCia] = useState<string>(tarifa?.cia ?? "CM");
  const [cabine, setCabine] = useState<"economica" | "executiva">(tarifa?.cabine ?? "economica");
  const [destino, setDestino] = useState(tarifa?.destino ?? "");
  const [pontos, setPontos] = useState(tarifa ? tarifa.pontos.toLocaleString("pt-BR") : "");
  const [salvando, setSalvando] = useState(false);

  const salvar = async () => {
    if (salvando) return; // Enter repetido não pode gravar duas vezes
    const d = lerDestino(destino);
    if (!d) { toast.error("Destino: código do aeroporto (ex.: PTY) ou do país (ex.: US)."); return; }
    const p = lerPontos(pontos);
    if (p === null) { toast.error("Pontos: entre 1.000 e 2.000.000."); return; }
    setSalvando(true);
    try {
      const salva = await adminSalvarTarifaAzul({ cia, destino: d, cabine, pontos: p });
      toast.success(`${nomeCia(salva.cia)} ${salva.destino}: ${formatPontos(salva.pontos)}`);
      onSaved(salva);
      onClose();
    } catch (err: unknown) {
      toast.error(mensagemErro(err, "Erro ao salvar a tarifa"));
    } finally {
      setSalvando(false);
    }
  };

  const enter = (e: KeyboardEvent) => { if (e.key === "Enter") salvar(); };

  return (
    <Modal onClose={onClose} labelledBy="tarifa-titulo" className="max-w-md p-6">
      <button
        type="button"
        onClick={onClose}
        aria-label="Fechar"
        className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-marca"
      >
        <X className="h-4 w-4" />
      </button>
      <h2 id="tarifa-titulo" className="mb-5 pr-10 text-xl font-extrabold text-noite">
        {editando ? `${nomeCia(tarifa.cia)} · ${tarifa.destino}` : "Nova tarifa de parceiro"}
      </h2>

      <div className="space-y-5">
        {editando ? (
          <p className="text-sm text-muted-foreground">
            {ROTULO_CABINE[tarifa.cabine]} · {ehPais(tarifa.destino) ? "país inteiro" : "aeroporto"}.
            Para outro destino, cia ou cabine, crie uma tarifa nova.
          </p>
        ) : (
          <>
            <div>
              <p className="mb-1.5 text-sm font-medium">Cia parceira</p>
              <Opcoes rotulo="Cia parceira" valor={cia} onChange={setCia}
                opcoes={CIAS.map((c) => ({ valor: c, rotulo: nomeCia(c) }))} />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-medium">Cabine</p>
              <Opcoes<"economica" | "executiva"> rotulo="Cabine" valor={cabine} onChange={setCabine} opcoes={CABINES} />
            </div>
            <div>
              <Label htmlFor="tarifa-destino" className="mb-1.5 block">Destino</Label>
              <Input
                id="tarifa-destino"
                value={destino}
                onChange={(e) => setDestino(e.target.value.toUpperCase())}
                maxLength={3}
                autoCapitalize="characters"
                placeholder="PTY ou US"
                aria-describedby="tarifa-destino-ajuda"
                onKeyDown={enter}
              />
              <p id="tarifa-destino-ajuda" className="mt-1.5 text-xs text-muted-foreground">
                Aeroporto (3 letras, ex.: PTY) ou país inteiro (2 letras, ex.: US). O aeroporto vale antes do país.
              </p>
            </div>
          </>
        )}

        <div>
          <Label htmlFor="tarifa-pontos" className="mb-1.5 block">Pontos (só ida, 1 adulto)</Label>
          <Input
            id="tarifa-pontos"
            inputMode="numeric"
            value={pontos}
            onChange={(e) => setPontos(e.target.value)}
            placeholder="Ex.: 78.500"
            onKeyDown={enter}
            autoFocus={editando}
          />
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3">
        <Button variant="outline" className="min-w-0" onClick={onClose}>Cancelar</Button>
        <Button variant="gold" className="min-w-0" disabled={salvando} onClick={salvar}>
          <Check className="h-4 w-4" /> Salvar
        </Button>
      </div>
    </Modal>
  );
}

function ModalRemoverTarifa({
  tarifa, onConfirmar, onCancelar,
}: { tarifa: TarifaAzul; onConfirmar: () => void; onCancelar: () => void }) {
  return (
    <Modal onClose={onCancelar} labelledBy="remover-tarifa-titulo" className="max-w-lg p-6">
      <h2 id="remover-tarifa-titulo" className="text-lg font-extrabold text-noite">
        Remover {nomeCia(tarifa.cia)} · {tarifa.destino} ({ROTULO_CABINE[tarifa.cabine].toLowerCase()})?
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
        {ehPais(tarifa.destino)
          ? "A busca deixa de usar esta tarifa para o país. Aeroportos com tarifa própria continuam estimados."
          : "A busca deixa de usar esta tarifa. Se houver tarifa do país inteiro para a mesma cia e cabine, ela passa a valer para este destino."}
        {" "}O link de conferência continua no detalhe.
      </p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onCancelar}>Cancelar</Button>
        <button type="button" className="botao botao--perigo" onClick={onConfirmar}>
          <Trash2 aria-hidden="true" /> Remover
        </button>
      </div>
    </Modal>
  );
}

function CelulaData({ iso }: { iso: string }) {
  const idade = idadeCotacao(iso);
  if (!idade) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="whitespace-nowrap font-semibold text-noite">{new Date(iso).toLocaleDateString("pt-BR")}</span>
      {idade.desatualizada ? (
        <span className="mt-aviso--alerta whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold">
          {idade.texto} · conferir
        </span>
      ) : (
        <span className="whitespace-nowrap text-xs text-muted-foreground">{idade.texto}</span>
      )}
    </span>
  );
}

/** Seção da Administração: pontos da linha "Azul Pelo Mundo · estimado" da busca. */
export default function TarifasAzul() {
  const [tarifas, setTarifas] = useState<TarifaAzul[]>([]);
  const [estado, setEstado] = useState<"carregando" | "ok" | "erro">("carregando");
  const [erro, setErro] = useState("");
  const [modal, setModal] = useState<{ tarifa: TarifaAzul | null } | null>(null);
  const [removendo, setRemovendo] = useState<TarifaAzul | null>(null);

  const carregar = async () => {
    setEstado("carregando");
    try {
      setTarifas(await adminListarTarifasAzul());
      setEstado("ok");
    } catch (err: unknown) {
      setErro(mensagemErro(err, "erro desconhecido"));
      setEstado("erro");
    }
  };

  useEffect(() => { carregar(); }, []);

  const aoSalvar = (t: TarifaAzul) => {
    setTarifas((prev) => {
      const sem = prev.filter((x) => x.id !== t.id);
      return [...sem, t].sort((a, b) =>
        a.cia.localeCompare(b.cia) || a.cabine.localeCompare(b.cabine) || a.destino.localeCompare(b.destino));
    });
  };

  const remover = async (t: TarifaAzul) => {
    try {
      await adminRemoverTarifaAzul(t.id);
      setTarifas((prev) => prev.filter((x) => x.id !== t.id));
      toast.success("Tarifa removida");
    } catch (err: unknown) {
      toast.error(mensagemErro(err, "Erro ao remover a tarifa"));
    } finally {
      setRemovendo(null);
    }
  };

  const novaTarifa = (
    <Button variant="gold" onClick={() => setModal({ tarifa: null })}>
      <Plus className="h-4 w-4" /> Nova tarifa
    </Button>
  );

  return (
    <section className="mt-12" aria-labelledby="tarifas-azul-titulo">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 max-w-3xl">
          <h2 id="tarifas-azul-titulo" className="font-titulo text-xl font-extrabold text-noite sm:text-2xl">
            Azul Pelo Mundo: tarifa de parceiro
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            Pontos da linha estimada da busca, usada quando o Aeroplan ou o LifeMiles mostram vaga saver em voo
            United ou Copa saindo do Brasil. Sem tarifa para o destino, nada é estimado. A mudança vale para buscas
            novas em até 20 minutos.
          </p>
        </div>
        {estado === "ok" && tarifas.length > 0 && novaTarifa}
      </div>

      {estado === "erro" ? (
        <Estado icone={<TriangleAlert />} tom="alerta" role="alert" titulo="Não foi possível carregar as tarifas"
          acoes={<button type="button" className="botao botao--claro" onClick={carregar}><RotateCw aria-hidden="true" /> Tentar novamente</button>}>
          <p>{erro}</p>
        </Estado>
      ) : estado === "ok" && tarifas.length === 0 ? (
        <Estado icone={<Plane />} titulo="Nenhuma tarifa cadastrada" acoes={novaTarifa}>
          <p>Sem tarifa, a busca não mostra a linha estimada do Azul Pelo Mundo. O link de conferência continua no detalhe.</p>
        </Estado>
      ) : (
        <div className="mt-tabela-caixa mt-tabela-caixa--larga mt-rev">
          <div className="mt-tabela-rolagem">
            <table className="mt-tabela min-w-[680px]" aria-busy={estado === "carregando" || undefined}>
              <caption className="sr-only">Pontos da tarifa de parceiro por cia, destino e cabine</caption>
              <thead>
                <tr>
                  <th scope="col">Cia</th>
                  <th scope="col">Destino</th>
                  <th scope="col">Cabine</th>
                  <th scope="col" className="!text-right">Pontos</th>
                  <th scope="col">Atualizado em</th>
                  <th scope="col">Ações</th>
                </tr>
              </thead>
              <tbody>
                {estado === "carregando" ? (
                  [0, 1, 2].map((i) => (
                    <tr key={i} aria-hidden={i > 0 || undefined}>
                      <td>
                        {i === 0 && <span className="sr-only" role="status">Carregando...</span>}
                        <Skeleton className="h-4 w-24" />
                      </td>
                      <td><Skeleton className="h-4 w-14" /></td>
                      <td><Skeleton className="h-4 w-20" /></td>
                      <td><Skeleton className="ml-auto h-4 w-24" /></td>
                      <td><Skeleton className="h-4 w-28" /></td>
                      <td>
                        <span className="flex gap-2">
                          <Skeleton className="h-[38px] w-[38px] !rounded-xl" />
                          <Skeleton className="h-[38px] w-[38px] !rounded-xl" />
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  tarifas.map((t) => (
                    <tr key={t.id} className="linha">
                      <td className="whitespace-nowrap font-semibold text-noite">
                        {nomeCia(t.cia)} <span className="font-mono text-xs text-muted-foreground">{t.cia}</span>
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="mt-iata">{t.destino}</span>
                        {ehPais(t.destino) && <span className="ml-2 text-xs text-muted-foreground">país inteiro</span>}
                      </td>
                      <td className="whitespace-nowrap text-sm">{ROTULO_CABINE[t.cabine] ?? t.cabine}</td>
                      <td className="text-right">
                        <span className="whitespace-nowrap font-titulo text-base font-extrabold text-noite">
                          {formatPontos(t.pontos)}
                        </span>
                      </td>
                      <td className="text-sm"><CelulaData iso={t.atualizado_em} /></td>
                      <td>
                        <span className="flex items-center gap-2">
                          <button type="button" onClick={() => setModal({ tarifa: t })}
                            className="botao botao--claro botao--icone"
                            aria-label={`Editar pontos de ${nomeCia(t.cia)} ${t.destino}, ${(ROTULO_CABINE[t.cabine] ?? t.cabine).toLowerCase()}`} title="Editar pontos">
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button type="button" onClick={() => setRemovendo(t)}
                            className="botao botao--claro botao--icone !text-destructive"
                            aria-label={`Remover ${nomeCia(t.cia)} ${t.destino}, ${(ROTULO_CABINE[t.cabine] ?? t.cabine).toLowerCase()}`} title="Remover tarifa">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modal && <ModalTarifa tarifa={modal.tarifa} onClose={() => setModal(null)} onSaved={aoSalvar} />}
      {removendo && (
        <ModalRemoverTarifa tarifa={removendo} onConfirmar={() => remover(removendo)} onCancelar={() => setRemovendo(null)} />
      )}
    </section>
  );
}
