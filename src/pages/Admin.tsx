import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Pencil, Trash2, Plus, Check, X, History } from "lucide-react";
import Modal from "@/components/Modal";
import { AirlineLogo as LogoPrograma } from "@/components/AirlineLogo";
import { PageHeading } from "@/components/mt/pecas";
import TarifasAzul from "@/components/admin/TarifasAzul";
import { idadeCotacao, rotuloFonte } from "@/lib/cotacao";
import {
  adminListarProgramas,
  adminCriarPrograma,
  adminAtualizarPrograma,
  adminDeletarPrograma,
  adminRegistrarCotacao,
  adminHistoricoCotacoes,
  mensagemErro,
  type ProgramaAdmin,
  type CotacaoHistorico,
} from "@/lib/api";
import { toast } from "sonner";

// Catálogo de programas conhecidos — usados no modal "Novo Programa"
const PROGRAMAS_CATALOGO = [
  { slug: "smiles",         nome: "Smiles",                  moeda: "BRL" },
  { slug: "latam_pass",     nome: "LATAM Pass",              moeda: "BRL" },
  { slug: "azul",           nome: "Azul Fidelidade",         moeda: "BRL" },
  { slug: "aeroplan",       nome: "Aeroplan",                moeda: "USD" },
  { slug: "aadvantage",     nome: "AAdvantage",              moeda: "USD" },
  { slug: "alaska",         nome: "Alaska Mileage Plan",     moeda: "USD" },
  { slug: "united",         nome: "United MileagePlus",      moeda: "USD" },
  { slug: "delta",          nome: "Delta SkyMiles",          moeda: "USD" },
  { slug: "avios_british",  nome: "British Airways Avios",   moeda: "GBP" },
  { slug: "avios_iberia",   nome: "Iberia Avios",            moeda: "EUR" },
  { slug: "avios_qatar",    nome: "Qatar Privilege Club",    moeda: "USD" },
  { slug: "flying_blue",    nome: "Flying Blue",             moeda: "EUR" },
  { slug: "emirates",       nome: "Emirates Skywards",       moeda: "USD" },
  { slug: "etihad",         nome: "Etihad Guest",            moeda: "USD" },
  { slug: "singapore",      nome: "KrisFlyer",               moeda: "USD" },
  { slug: "turkish",        nome: "Miles & Smiles",          moeda: "USD" },
  { slug: "lufthansa",      nome: "Miles & More",            moeda: "EUR" },
  { slug: "tap",            nome: "TAP Miles&Go",            moeda: "EUR" },
  { slug: "finnair_plus",   nome: "Finnair Plus",            moeda: "EUR" },
  { slug: "virgin_atlantic",nome: "Virgin Atlantic",         moeda: "GBP" },
  { slug: "qantas",         nome: "Qantas Frequent Flyer",  moeda: "USD" },
  { slug: "livelo",         nome: "Livelo",                  moeda: "BRL" },
  { slug: "aeromexico",     nome: "Aeromexico Rewards",      moeda: "USD" },
  { slug: "ethiopian",      nome: "Ethiopian ShebaMiles",    moeda: "USD" },
  { slug: "jetblue",        nome: "JetBlue TrueBlue",        moeda: "USD" },
  { slug: "lifemiles",      nome: "Avianca LifeMiles",       moeda: "USD" },
  { slug: "porter",         nome: "Porter VIPorter",         moeda: "CAD" },
  { slug: "velocity",       nome: "Virgin Australia Velocity", moeda: "USD" },
];

/** Logo do programa no selo branco em relevo (.mt-logo). */
function AirlineLogo({ slug }: { slug: string }) {
  return <LogoPrograma programa={slug} moldura />;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR");
}

/** Data da última cotação, há quanto tempo e de onde veio; acima de 30 dias fica em destaque. */
function CelulaAtualizacao({ iso, fonte }: { iso: string | null; fonte?: string | null }) {
  const idade = idadeCotacao(iso);
  if (!idade) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="min-w-0 max-w-[260px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="whitespace-nowrap font-semibold text-noite">{formatDate(iso)}</span>
        {idade.desatualizada ? (
          <span className="mt-aviso--alerta whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold">
            {idade.texto} · desatualizada
          </span>
        ) : (
          <span className="whitespace-nowrap text-xs text-muted-foreground">{idade.texto}</span>
        )}
      </div>
      <p className="mt-0.5 break-words text-xs text-muted-foreground">{rotuloFonte(fonte)}</p>
    </div>
  );
}

/** Botão "×" do canto dos diálogos. */
function BotaoFechar({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Fechar"
      className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-marca"
    >
      <X className="h-4 w-4" />
    </button>
  );
}

// ── Modais ────────────────────────────────────────────────────────────────────

function ModalCotacao({
  programa,
  onClose,
  onSaved,
}: {
  programa: ProgramaAdmin;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [valor, setValor] = useState(programa.cotacao_atual_brl?.toString() || "");
  const [fonte, setFonte] = useState("");
  const [loading, setLoading] = useState(false);
  const [historico, setHistorico] = useState<CotacaoHistorico[]>([]);

  useEffect(() => {
    adminHistoricoCotacoes(programa.id)
      .then(setHistorico)
      .catch(() => {});
  }, [programa.id]);

  const salvar = async () => {
    if (loading) return; // Enter repetido não pode registrar a mesma cotação duas vezes
    const v = parseFloat(valor.replace(",", "."));
    if (isNaN(v) || v <= 0) { toast.error("Valor inválido"); return; }
    setLoading(true);
    try {
      await adminRegistrarCotacao(programa.id, v, fonte);
      toast.success("Cotação atualizada!");
      onSaved();
      onClose();
    } catch {
      toast.error("Erro ao salvar cotação");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy="cotacao-titulo" className="max-w-md p-6">
      <BotaoFechar onClick={onClose} />
      <div className="mb-5 flex items-center gap-3 pr-10">
        <AirlineLogo slug={programa.slug} />
        <h2 id="cotacao-titulo" className="min-w-0 truncate text-xl font-extrabold text-noite">{programa.nome}</h2>
      </div>

      <div className="space-y-5">
        <div>
          <Label htmlFor="cotacao-valor" className="mb-1.5 block">Nova cotação (R$ / 1.000 milhas)</Label>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <Input
              id="cotacao-valor"
              inputMode="decimal"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              placeholder="Ex: 25,00"
              onKeyDown={(e) => e.key === "Enter" && salvar()}
            />
            <Button
              onClick={salvar}
              disabled={loading}
              variant="gold"
              size="icon"
              className="!h-[46px] !w-[46px] rounded-[14px]"
              aria-label="Salvar cotação"
              title="Salvar cotação"
            >
              <Check className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div>
          <Label htmlFor="cotacao-fonte" className="mb-1.5 block">Fonte (opcional)</Label>
          <Input
            id="cotacao-fonte"
            value={fonte}
            onChange={(e) => setFonte(e.target.value)}
            maxLength={120}
            placeholder="Ex: Balcão de Milhas"
            onKeyDown={(e) => e.key === "Enter" && salvar()}
          />
          <p className="mt-1.5 text-xs text-muted-foreground">A data da atualização é registrada sozinha. Sem fonte, fica como "manual".</p>
        </div>

        {historico.length > 0 && (
          <div>
            <p className="mb-2 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground">
              <History className="h-3.5 w-3.5" aria-hidden="true" /> Histórico
            </p>
            <ul className="max-h-48 overflow-y-auto rounded-2xl bg-white shadow-afundado">
              {historico.map((c) => (
                <li
                  key={c.id}
                  className="grid grid-cols-3 items-center gap-2 border-t border-border px-4 py-2 text-sm first:border-t-0"
                >
                  <span className="whitespace-nowrap font-mono font-semibold text-noite">R$ {Number(c.valor_brl).toFixed(2).replace(".", ",")}</span>
                  <span className="text-center text-muted-foreground">{formatDate(c.vigente_desde)}</span>
                  <span className="break-words text-right text-muted-foreground">{rotuloFonte(c.fonte)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}

function ModalNovoPrograma({
  onClose,
  onSaved,
  slugsExistentes,
}: {
  onClose: () => void;
  onSaved: () => void;
  slugsExistentes: string[];
}) {
  const [selecionado, setSelecionado] = useState<typeof PROGRAMAS_CATALOGO[0] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busca, setBusca] = useState("");

  const disponiveis = PROGRAMAS_CATALOGO.filter(
    (p) => !slugsExistentes.includes(p.slug) &&
      (busca === "" || p.nome.toLowerCase().includes(busca.toLowerCase()))
  );

  const salvar = async () => {
    if (!selecionado) { toast.error("Selecione um programa"); return; }
    setLoading(true);
    try {
      await adminCriarPrograma({
        slug: selecionado.slug,
        nome: selecionado.nome,
        moeda_taxas_default: selecionado.moeda,
      });
      toast.success(`${selecionado.nome} adicionado!`);
      onSaved();
      onClose();
    } catch {
      toast.error("Erro ao criar programa");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy="novo-programa-titulo" className="max-w-xl p-6">
      <BotaoFechar onClick={onClose} />
      <h2 id="novo-programa-titulo" className="mb-4 pr-10 text-xl font-extrabold text-noite">Adicionar Programa</h2>

      <Input
        placeholder="Buscar programa..."
        aria-label="Buscar programa"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        className="mb-4"
      />

      <div className="-mx-1 grid max-h-[52vh] gap-2 sm:max-h-80 overflow-y-auto px-1 py-1 sm:grid-cols-2">
        {disponiveis.length === 0 && (
          <p className="mt-aviso justify-center sm:col-span-2">
            {busca ? "Nenhum programa encontrado" : "Todos os programas já foram adicionados"}
          </p>
        )}
        {disponiveis.map((p) => {
          const isSel = selecionado?.slug === p.slug;
          return (
            <button
              key={p.slug}
              type="button"
              aria-pressed={isSel}
              onClick={() => setSelecionado(isSel ? null : p)}
              className={`flex min-w-0 items-center gap-3 rounded-[14px] bg-white p-3 text-left transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 ${
                isSel
                  ? "shadow-relevo ring-2 ring-marca-viva"
                  : "shadow-relevo hover:shadow-relevo-alto"
              }`}
            >
              <AirlineLogo slug={p.slug} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold text-noite">{p.nome}</span>
                <span className="text-xs text-muted-foreground">{p.moeda}</span>
              </span>
              {isSel && <Check className="ml-auto h-4 w-4 flex-shrink-0 text-marca-viva" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <Button variant="outline" className="min-w-0" onClick={onClose}>Cancelar</Button>
        <Button
          variant="gold"
          className="min-w-0"
          disabled={!selecionado || loading}
          onClick={salvar}
        >
          <Plus className="h-4 w-4" />
          <span className="truncate">{selecionado ? `Adicionar ${selecionado.nome}` : "Selecione um programa"}</span>
        </Button>
      </div>
    </Modal>
  );
}

/** Confirmação de remoção (mesmos botões "Confirmar" e "Cancelar" de antes, agora em diálogo). */
function ModalRemover({
  programa,
  onConfirmar,
  onCancelar,
}: {
  programa: ProgramaAdmin;
  onConfirmar: () => void;
  onCancelar: () => void;
}) {
  return (
    <Modal onClose={onCancelar} labelledBy="remover-titulo" className="max-w-lg p-6">
      <h2 id="remover-titulo" className="text-lg font-extrabold text-noite">Remover {programa.nome}?</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
        O programa deixa de aparecer nas buscas e na conversão para reais.
      </p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onCancelar}>Cancelar</Button>
        <button type="button" className="botao botao--perigo" onClick={onConfirmar}>
          <Trash2 aria-hidden="true" /> Confirmar
        </button>
      </div>
    </Modal>
  );
}

// ── Página principal ──────────────────────────────────────────────────────────

const Admin = () => {
  const navigate = useNavigate();
  const [programas, setProgramas] = useState<ProgramaAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalCotacao, setModalCotacao] = useState<ProgramaAdmin | null>(null);
  const [modalNovo, setModalNovo] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  const carregar = async () => {
    setLoading(true);
    try {
      setProgramas(await adminListarProgramas());
    } catch (err: unknown) {
      const msg = mensagemErro(err, "erro desconhecido");
      if (msg.startsWith("HTTP 403")) {
        toast.error("Acesso restrito a administradores");
        navigate("/");
        return;
      }
      toast.error(`Erro ao carregar programas: ${msg}`);
    } finally {
      setLoading(false);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- carrega uma vez ao montar
  useEffect(() => { carregar(); }, []);

  const toggleAtivo = async (p: ProgramaAdmin) => {
    try {
      const updated = await adminAtualizarPrograma(p.id, { ativo: !p.ativo });
      setProgramas((prev) => prev.map((x) => (x.id === p.id ? updated : x)));
      toast.success(updated.ativo ? "Programa ativado" : "Programa desativado");
    } catch {
      toast.error("Erro ao atualizar programa");
    }
  };

  const deletar = async (id: number) => {
    try {
      await adminDeletarPrograma(id);
      setProgramas((prev) => prev.filter((p) => p.id !== id));
      toast.success("Programa removido");
    } catch {
      toast.error("Erro ao remover programa");
    } finally {
      setConfirmDelete(null);
    }
  };

  const programaRemovendo = confirmDelete === null ? null : programas.find((p) => p.id === confirmDelete) ?? null;

  return (
    <>
      <PageHeading
        eyebrow="Administração"
        titulo="Administração"
        descricao="Cotação do milheiro por programa"
        acoes={
          <Button variant="gold" onClick={() => setModalNovo(true)}>
            <Plus className="h-4 w-4" /> Novo programa
          </Button>
        }
      />

      <div className="mt-tabela-caixa mt-tabela-caixa--larga mt-rev">
        <div className="mt-tabela-rolagem">
          <table className="mt-tabela min-w-[640px] md:min-w-[760px]" aria-busy={loading || undefined}>
            <thead>
              <tr>
                <th scope="col">Programa</th>
                <th scope="col" className="hidden md:table-cell">Slug</th>
                <th scope="col" className="!text-right">R$ / 1.000 pts</th>
                <th scope="col">Atualizado em</th>
                <th scope="col">Status</th>
                <th scope="col">Ações</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                [0, 1, 2, 3, 4].map((i) => (
                  <tr key={i} aria-hidden={i > 0 || undefined}>
                    <td>
                      {i === 0 && <span className="sr-only" role="status">Carregando...</span>}
                      <span className="flex items-center gap-3">
                        <Skeleton className="h-[34px] w-[34px] !rounded-[11px]" />
                        <Skeleton className="h-4 w-40" />
                      </span>
                    </td>
                    <td className="hidden md:table-cell"><Skeleton className="h-3.5 w-20" /></td>
                    <td><Skeleton className="ml-auto h-4 w-20" /></td>
                    <td><Skeleton className="h-3.5 w-20" /></td>
                    <td><Skeleton className="h-6 w-11" /></td>
                    <td>
                      <span className="flex gap-2">
                        <Skeleton className="h-[38px] w-[38px] !rounded-xl" />
                        <Skeleton className="h-[38px] w-[38px] !rounded-xl" />
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                programas.map((p) => {
                  const esmaecer = p.ativo ? "" : "opacity-50";
                  return (
                    <tr key={p.id} className="linha">
                      <td className={esmaecer}>
                        <span className="flex items-center gap-3 font-semibold text-noite">
                          <AirlineLogo slug={p.slug} />
                          {p.nome}
                        </span>
                      </td>
                      <td className={`hidden font-mono text-xs text-muted-foreground md:table-cell ${esmaecer}`}>{p.slug}</td>
                      <td className={`text-right ${esmaecer}`}>
                        {p.cotacao_atual_brl != null ? (
                          <span className="whitespace-nowrap font-titulo text-base font-extrabold text-noite">
                            R$ {Number(p.cotacao_atual_brl).toFixed(2).replace(".", ",")}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className={`text-sm ${esmaecer}`}>
                        <CelulaAtualizacao iso={p.cotacao_vigente_desde} fonte={p.cotacao_fonte} />
                      </td>
                      <td>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={p.ativo}
                          aria-label={`${p.nome}: ${p.ativo ? "ativo" : "inativo"}`}
                          title={p.ativo ? "Ativo" : "Inativo"}
                          onClick={() => toggleAtivo(p)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                            p.ativo ? "bg-ok" : "bg-[hsl(var(--border))] shadow-afundado"
                          }`}
                        >
                          <span
                            className={`block h-5 w-5 rounded-full bg-white shadow-[0_2px_4px_oklch(0.277_0.124_298.4/30%)] transition-transform ${
                              p.ativo ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </td>
                      <td>
                        <span className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setModalCotacao(p)}
                            className="botao botao--claro botao--icone"
                            title="Atualizar cotação"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(p.id)}
                            className="botao botao--claro botao--icone !text-destructive"
                            title="Remover programa"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <TarifasAzul />

      {modalCotacao && (
        <ModalCotacao
          programa={modalCotacao}
          onClose={() => setModalCotacao(null)}
          onSaved={carregar}
        />
      )}
      {modalNovo && (
        <ModalNovoPrograma
          onClose={() => setModalNovo(false)}
          onSaved={carregar}
          slugsExistentes={programas.map((p) => p.slug)}
        />
      )}
      {programaRemovendo && (
        <ModalRemover
          programa={programaRemovendo}
          onConfirmar={() => deletar(programaRemovendo.id)}
          onCancelar={() => setConfirmDelete(null)}
        />
      )}
    </>
  );
};

export default Admin;
