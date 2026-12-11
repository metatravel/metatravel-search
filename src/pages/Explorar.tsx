import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, Clock, Compass, Filter, Info, MapPinOff, RefreshCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import AeroportosInput from "@/components/AeroportosInput";
import ProgramasSelect, { type OpcaoPrograma } from "@/components/ProgramasSelect";
import AirlineLogo from "@/components/AirlineLogo";
import CalendarioPrecos from "@/components/CalendarioPrecos";
import TotalBrl from "@/components/TotalBrl";
import {
  ErroApi, explorar, mensagemErro, programasAtivos, regioes as carregarRegioes,
  type DestinoResumo, type ExplorarRequest, type ExplorarResponse, type Oferta, type Regiao,
} from "@/lib/api";
import { useCotacoes, type Cotacoes } from "@/lib/cotacoes";
import { formatDataBR, formatDataCurta, hojeISO, somarDias } from "@/lib/datas";
import {
  ESTADO_VEIO_DO_EXPLORAR, MAX_DESTINOS, MAX_DIAS_PERIODO, MAX_ORIGENS,
  correspondeFiltro, diasDoDestino, diasNoPeriodo, estimarConsultas, montarRequest, ordenarDestinos, urlBusca, validarExplorar,
  SLUG_PROGRAMA, normalizarBusca, resumoProgramas,
  type DestinoRanking, type FormExplorar, type ModoDestino,
} from "@/lib/explorar";
import { gravarAbertos, gravarSalvo, lerAbertos, restaurarSalvo, sessaoDaAba } from "@/lib/explorarSalvo";
import { formatRelativeTime, vistoHa } from "@/lib/formato";
import { CABINES_ORDER, PROGRAM_NAMES, nomePrograma, rotuloCabine } from "@/lib/programas";
import { cn } from "@/lib/utils";

// ─── Persistência leve (por aba) ─────────────────────────────────────────────
// Ao clicar numa data o cotador vai para /busca; ao voltar, o ranking (que levou até 45 s) continua
// na tela. A leitura valida versão, idade e formato (ver lib/explorarSalvo) e descarta o que não serve.

const FORM_VAZIO: FormExplorar = {
  origens: [], modo: "regiao", regiao: "", destinos: [], dataInicio: "", dataFim: "", cabine: "economica", programas: [],
};

const CAMPO = "border border-border rounded-lg px-3 text-sm bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring h-[38px]";
const ROTULO = "block text-xs font-medium text-muted-foreground";

// ─── Peças do resultado ──────────────────────────────────────────────────────

function BadgeMilhas({ oferta }: { oferta: Oferta }) {
  return (
    <span className={cn(
      "inline-block px-2.5 py-1 rounded text-xs font-bold text-white whitespace-nowrap",
      oferta.paradas === 0 ? "bg-green-600" : "bg-blue-600",
    )}>
      {oferta.milhas.toLocaleString("pt-BR")} pts
    </span>
  );
}

function ValorTotal({ item, cotacoes, interativo = true }: { item: DestinoRanking; cotacoes: Cotacoes | null; interativo?: boolean }) {
  if (item.oferta && item.total != null) return <TotalBrl info={item.oferta} cotacoes={cotacoes} interativo={interativo} />;
  return <span className="text-xs text-muted-foreground">sem valor em R$</span>;
}

/** Item do ranking com a posição no ranking completo (mantida quando o filtro esconde outros destinos). */
type ItemFiltrado = DestinoRanking & { posicao: number };

function nomeCidade(d: DestinoResumo, regiao: Regiao | undefined): { cidade: string; pais: string } {
  const daRegiao = regiao?.aeroportos.find((a) => a.iata === d.destino);
  return {
    cidade: d.cidade || daRegiao?.cidade || d.destino,
    pais: d.pais || daRegiao?.pais || "",
  };
}

function PainelDatas({ item, resultado, cotacoes, cidade }: {
  item: DestinoRanking; resultado: ExplorarResponse; cotacoes: Cotacoes | null; cidade: string;
}) {
  const navigate = useNavigate();
  const { resumo } = item;
  const dias = useMemo(
    () => diasDoDestino(resumo, { inicio: resultado.data_ida, fim: resultado.data_fim }, cotacoes),
    [resumo, resultado.data_ida, resultado.data_fim, cotacoes],
  );
  const porData = useMemo(() => new Map(resumo.por_data.map((p) => [p.data, p.melhor])), [resumo]);
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-3">
        <p className="text-sm font-semibold text-foreground">
          Melhor valor por data · {cidade} <span className="font-mono text-blue-500">{resumo.destino}</span>
        </p>
        <p className="text-xs text-muted-foreground">Clique numa data para abrir a Busca dessa rota e data.</p>
      </div>
      <CalendarioPrecos
        dias={dias}
        mostrarRota={resultado.origens.length > 1}
        acao="abrir na Busca"
        onSelecionar={(d) => {
          const oferta = porData.get(d.data);
          if (!oferta) return;
          navigate(urlBusca(oferta.origem, resumo.destino, d.data, resultado.cabine), { state: ESTADO_VEIO_DO_EXPLORAR });
        }}
      />
    </div>
  );
}

function ProgramasExtras({ resumo, oferta }: { resumo: DestinoResumo; oferta: Oferta }) {
  const outros = resumo.programas.filter((p) => p !== oferta.programa);
  if (!outros.length) return null;
  return (
    <span className="text-[11px] text-muted-foreground" title={outros.map(nomePrograma).join(", ")}>
      +{outros.length} programa{outros.length > 1 ? "s" : ""}
    </span>
  );
}

function TabelaRanking({ ranking, resultado, regiao, cotacoes, expandidos, alternar }: {
  ranking: ItemFiltrado[]; resultado: ExplorarResponse; regiao: Regiao | undefined;
  cotacoes: Cotacoes | null; expandidos: Set<string>; alternar: (iata: string) => void;
}) {
  const variasOrigens = resultado.origens.length > 1;
  return (
    <div className="hidden lg:block bg-card border border-border rounded-xl overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/50 text-left">
            <th className="px-4 py-3 font-semibold text-foreground w-10">#</th>
            <th className="px-4 py-3 font-semibold text-foreground">Destino</th>
            <th className="px-4 py-3 font-semibold text-foreground">Melhor total</th>
            <th className="px-4 py-3 font-semibold text-foreground">Milhas</th>
            <th className="px-4 py-3 font-semibold text-foreground">Programa</th>
            <th className="px-4 py-3 font-semibold text-foreground">Data do melhor</th>
            <th className="px-4 py-3 font-semibold text-foreground text-center" title="Dias do período com assento em milhas nesta cabine">Datas c/ assento</th>
            <th className="px-4 py-3 font-semibold text-foreground">Visto</th>
            <th className="px-3 py-3"><span className="sr-only">Expandir</span></th>
          </tr>
        </thead>
        <tbody>
          {ranking.map((item, i) => {
            const { resumo, oferta } = item;
            const { cidade, pais } = nomeCidade(resumo, regiao);
            const aberto = expandidos.has(resumo.destino);
            const painelId = `datas-${resumo.destino}`;
            return (
              <Fragment key={resumo.destino}>
                <tr
                  className={cn("border-b border-border hover:bg-muted/30 transition-colors cursor-pointer", aberto && "bg-muted/30")}
                  onClick={() => alternar(resumo.destino)}
                >
                  <td className="px-4 py-3 text-muted-foreground tabular-nums">{item.posicao}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-baseline gap-2">
                      <span className="font-medium text-foreground">{cidade}</span>
                      <span className="font-mono font-semibold text-blue-500">{resumo.destino}</span>
                    </div>
                    {pais && <div className="text-xs text-muted-foreground">{pais}</div>}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap"><ValorTotal item={item} cotacoes={cotacoes} /></td>
                  <td className="px-4 py-3">{oferta && <BadgeMilhas oferta={oferta} />}</td>
                  <td className="px-4 py-3">
                    {oferta && (
                      <div className="flex items-center gap-2">
                        <AirlineLogo programa={oferta.programa} />
                        <div className="leading-tight">
                          <div className="font-medium text-foreground whitespace-nowrap">{nomePrograma(oferta.programa)}</div>
                          <ProgramasExtras resumo={resumo} oferta={oferta} />
                        </div>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {oferta && (
                      <>
                        <div className="text-foreground">{formatDataCurta(oferta.data_ida)}</div>
                        {variasOrigens && <div className="text-xs text-muted-foreground">saindo de <span className="font-mono">{oferta.origem}</span></div>}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 text-center tabular-nums text-foreground">
                    {resumo.datas_com_disponibilidade}
                    <span className="sr-only"> datas com assento</span>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                    {oferta ? formatRelativeTime(oferta.atualizado_em) : ""}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <button
                      type="button"
                      aria-expanded={aberto}
                      aria-controls={painelId}
                      aria-label={`${aberto ? "Ocultar" : "Ver"} datas de ${cidade}`}
                      onClick={(e) => { e.stopPropagation(); alternar(resumo.destino); }}
                      className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                    >
                      <ChevronDown className={cn("h-4 w-4 transition-transform", aberto && "rotate-180")} />
                    </button>
                  </td>
                </tr>
                {aberto && (
                  <tr id={painelId} className="border-b border-border">
                    <td colSpan={9} className="bg-muted/20 px-5 py-5">
                      <PainelDatas item={item} resultado={resultado} cotacoes={cotacoes} cidade={cidade} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CartoesRanking({ ranking, resultado, regiao, cotacoes, expandidos, alternar }: {
  ranking: ItemFiltrado[]; resultado: ExplorarResponse; regiao: Regiao | undefined;
  cotacoes: Cotacoes | null; expandidos: Set<string>; alternar: (iata: string) => void;
}) {
  return (
    <ol className="lg:hidden space-y-2">
      {ranking.map((item, i) => {
        const { resumo, oferta } = item;
        const { cidade, pais } = nomeCidade(resumo, regiao);
        const aberto = expandidos.has(resumo.destino);
        const painelId = `datas-m-${resumo.destino}`;
        return (
          <li key={resumo.destino} className="bg-card border border-border rounded-xl overflow-hidden">
            <button
              type="button"
              aria-expanded={aberto}
              aria-controls={painelId}
              onClick={() => alternar(resumo.destino)}
              className="w-full text-left p-3 sm:p-4 flex gap-3 hover:bg-muted/30 transition-colors"
            >
              <span className="text-sm text-muted-foreground tabular-nums w-5 shrink-0 pt-0.5">{item.posicao}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-foreground truncate">
                      {cidade} <span className="font-mono text-blue-500">{resumo.destino}</span>
                    </p>
                    {pais && <p className="text-xs text-muted-foreground truncate">{pais}</p>}
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <div className="text-sm"><ValorTotal item={item} cotacoes={cotacoes} interativo={false} /></div>
                    {oferta && <BadgeMilhas oferta={oferta} />}
                  </div>
                </div>
                {oferta && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {nomePrograma(oferta.programa)} · {formatDataCurta(oferta.data_ida)}
                    {resultado.origens.length > 1 && <> · de <span className="font-mono">{oferta.origem}</span></>}
                    {" "}· {resumo.datas_com_disponibilidade} data{resumo.datas_com_disponibilidade !== 1 ? "s" : ""} c/ assento · {vistoHa(oferta.atualizado_em)}
                  </p>
                )}
              </div>
              <ChevronDown className={cn("h-4 w-4 shrink-0 mt-1 text-muted-foreground transition-transform", aberto && "rotate-180")} />
            </button>
            {aberto && (
              <div id={painelId} className="border-t border-border bg-muted/20 p-3 sm:p-4">
                <PainelDatas item={item} resultado={resultado} cotacoes={cotacoes} cidade={cidade} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function SkeletonRanking() {
  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden" aria-hidden="true">
      <div className="border-b border-border bg-muted/50 px-4 py-3">
        <Skeleton className="h-4 w-48" />
      </div>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3.5 border-b border-border last:border-0">
          <Skeleton className="h-4 w-4 shrink-0" />
          <div className="flex-1 space-y-1.5 min-w-0">
            <Skeleton className="h-4 w-32 max-w-full" />
            <Skeleton className="h-3 w-20" />
          </div>
          <Skeleton className="h-5 w-24 shrink-0" />
          <Skeleton className="h-6 w-20 shrink-0 hidden sm:block" />
          <Skeleton className="h-4 w-28 shrink-0 hidden lg:block" />
          <Skeleton className="h-4 w-20 shrink-0 hidden lg:block" />
        </div>
      ))}
    </div>
  );
}

// ─── Página ──────────────────────────────────────────────────────────────────

type Estado = "inicial" | "carregando" | "resultado" | "erro";

const Explorar = () => {
  const salvoInicial = useMemo(() => restaurarSalvo(sessaoDaAba()), []);
  const [form, setForm] = useState<FormExplorar>(salvoInicial?.form ?? FORM_VAZIO);
  const [resultado, setResultado] = useState<ExplorarResponse | null>(salvoInicial?.resultado ?? null);
  const [estado, setEstado] = useState<Estado>(salvoInicial?.resultado ? "resultado" : "inicial");
  const [erro, setErro] = useState<{ mensagem: string; status: number } | null>(null);
  // Filtro local do ranking (não consulta a fonte de novo nem gasta cota).
  const [filtro, setFiltro] = useState("");
  const [expandidos, setExpandidos] = useState<Set<string>>(() => lerAbertos(sessaoDaAba(), salvoInicial?.resultado ?? null));
  // Ao voltar da Busca, rola até o destino que estava com o calendário aberto.
  const destinoParaRolarRef = useRef<string | null>([...expandidos][0] ?? null);
  // Programas: null = todos; [] = nenhum marcado (pede ao menos um); lista = só esses.
  const [selecaoProgramas, setSelecaoProgramas] = useState<string[] | null>(
    () => (salvoInicial?.form.programas.length ? salvoInicial.form.programas : null),
  );
  // Programas do resultado na tela (do formulário que o gerou), para o resumo.
  const [programasDoResultado, setProgramasDoResultado] = useState<string[]>(
    () => (salvoInicial?.resultado ? salvoInicial.form.programas : []),
  );
  const [listaProgramas, setListaProgramas] = useState<OpcaoPrograma[]>([]);
  const [carregandoProgramas, setCarregandoProgramas] = useState(true);
  const [erroProgramas, setErroProgramas] = useState<string | null>(null);
  const [listaRegioes, setListaRegioes] = useState<Regiao[] | null>(null);
  const [erroRegioes, setErroRegioes] = useState<string | null>(null);
  const [inicioCarga, setInicioCarga] = useState(0);
  const [agora, setAgora] = useState(() => Date.now());
  const abortRef = useRef<AbortController | null>(null);
  const ultimoRef = useRef<{ req: ExplorarRequest; form: FormExplorar } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const conteudoRef = useRef<HTMLElement>(null);
  // No celular o formulário ocupa a primeira tela: ao chegar a resposta, rola até ela.
  const rolarAteConteudoRef = useRef(false);
  const { cotacoes } = useCotacoes();

  useEffect(() => { gravarAbertos(sessaoDaAba(), expandidos); }, [expandidos]);

  useEffect(() => {
    const iata = destinoParaRolarRef.current;
    if (!iata) return;
    destinoParaRolarRef.current = null;
    // Tabela (desktop) e cartões (celular) coexistem no DOM; rola até o que está visível.
    const alvo = [`datas-${iata}`, `datas-m-${iata}`]
      .map((id) => document.getElementById(id))
      .find((el) => el && el.offsetParent !== null);
    alvo?.scrollIntoView({ block: "center" });
  }, []);

  const hoje = hojeISO();
  const problema = validarExplorar(form, hoje)
    ?? (selecaoProgramas !== null && selecaoProgramas.length === 0
      ? { mensagem: "Escolha ao menos um programa ou marque “Todos”.", tipo: "invalido" as const }
      : null);
  const nomeDoPrograma = (slug: string) => listaProgramas.find((p) => p.slug === slug)?.nome ?? nomePrograma(slug);
  // Programas escolhidos no formulário diferentes dos usados no resultado na tela: a escolha
  // só vale ao explorar de novo, então avisamos (antes a tela não dizia nada).
  const mesmoConjunto = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const programasPendentes = estado === "resultado" && !!resultado && !mesmoConjunto(form.programas, programasDoResultado);
  // Nome de programa digitado no filtro de destino → sugerir o campo Programas.
  const programaDigitado = (() => {
    const t = normalizarBusca(filtro);
    if (t.length < 3) return null;
    return listaProgramas.find((p) => normalizarBusca(p.nome).includes(t) || normalizarBusca(p.slug).includes(t)) ?? null;
  })();
  const regiaoForm = listaRegioes?.find((r) => r.slug === form.regiao);
  const nDestinosForm = form.modo === "regiao"
    ? (regiaoForm?.aeroportos.filter((a) => !form.origens.includes(a.iata)).length ?? 0)
    : form.destinos.length;
  const diasForm = diasNoPeriodo(form.dataInicio, form.dataFim);
  const consultasForm = estimarConsultas(nDestinosForm, form.dataInicio, form.dataFim);

  const carregarListaRegioes = useCallback(() => {
    setErroRegioes(null);
    carregarRegioes()
      .then(setListaRegioes)
      .catch((err: unknown) => setErroRegioes(mensagemErro(err, "Não foi possível carregar as regiões.")));
  }, []);
  useEffect(() => { carregarListaRegioes(); }, [carregarListaRegioes]);

  const carregarListaProgramas = useCallback(() => {
    setErroProgramas(null);
    setCarregandoProgramas(true);
    programasAtivos()
      .then((lista) => setListaProgramas(
        lista
          .filter((p) => SLUG_PROGRAMA.test(p.slug)) // mesmo formato que o backend aceita
          .map((p) => ({ slug: p.slug, nome: PROGRAM_NAMES[p.slug] || p.nome || p.slug }))
          .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
      ))
      .catch((err: unknown) => setErroProgramas(mensagemErro(err, "Não foi possível carregar os programas.")))
      .finally(() => setCarregandoProgramas(false));
  }, []);
  useEffect(() => { carregarListaProgramas(); }, [carregarListaProgramas]);

  // Cancela a consulta em andamento se o usuário sair da tela.
  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if ((estado !== "resultado" && estado !== "erro") || !rolarAteConteudoRef.current) return;
    rolarAteConteudoRef.current = false;
    const el = conteudoRef.current;
    if (el && el.getBoundingClientRect().top > window.innerHeight * 0.6) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [estado, resultado]);

  // Relógio do texto de progresso (a consulta pode levar até ~45 s).
  useEffect(() => {
    if (estado !== "carregando") return;
    const id = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(id);
  }, [estado]);

  const atualizar = (parcial: Partial<FormExplorar>) => setForm((f) => ({ ...f, ...parcial }));

  const executar = async (req: ExplorarRequest, formUsado: FormExplorar) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    ultimoRef.current = { req, form: formUsado };
    setErro(null);
    setExpandidos(new Set());
    setInicioCarga(Date.now());
    setAgora(Date.now());
    setEstado("carregando");
    try {
      const resp = await explorar(req, controller.signal);
      if (controller.signal.aborted) return;
      rolarAteConteudoRef.current = true;
      setResultado(resp);
      setProgramasDoResultado(formUsado.programas ?? []);
      setFiltro(""); // resultado novo: um filtro antigo esconderia destinos sem o usuário perceber
      // Um destino só: o ranking tem uma linha; o que interessa é o calendário, então já abre.
      if (resp.destinos.length === 1) setExpandidos(new Set([resp.destinos[0].destino]));
      setEstado("resultado");
      gravarSalvo(sessaoDaAba(), { form: formUsado, resultado: resp });
      if (resp.fontes_com_falha?.length) {
        toast.warning(`Fonte sem resposta em parte das consultas (${resp.fontes_com_falha.join(", ")}): o ranking pode estar incompleto.`);
      }
      if (resp.fontes_truncadas?.length) {
        toast.warning("A fonte chegou ao limite de resultados em parte das consultas: algumas datas podem faltar. Reduza o período ou o número de destinos.");
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return; // cancelado pelo usuário ou saída da tela
      const status = err instanceof ErroApi ? err.status : 0;
      const mensagem = mensagemErro(err, "Erro ao explorar destinos. Tente novamente.");
      rolarAteConteudoRef.current = true;
      setErro({ mensagem, status });
      setEstado("erro");
      if (status === 429) toast.error(mensagem);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (problema || estado === "carregando") return;
    executar(montarRequest(form), form);
  };

  /** Atalho: refaz a exploração só com estes programas (vindo do aviso do filtro de texto). */
  const explorarComProgramas = (slugs: string[]) => {
    if (estado === "carregando") return;
    const novo = { ...form, programas: slugs };
    setSelecaoProgramas(slugs.length ? slugs : null);
    setForm(novo);
    if (validarExplorar(novo, hojeISO())) return;
    executar(montarRequest(novo), novo);
  };

  const cancelar = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setEstado(resultado ? "resultado" : "inicial");
    toast("Exploração cancelada.");
  };

  const tentarNovamente = () => {
    const ultimo = ultimoRef.current;
    if (ultimo) executar(ultimo.req, ultimo.form);
  };

  const ampliarPeriodo = () => {
    if (!resultado) return;
    const base = ultimoRef.current;
    const fim = somarDias(resultado.data_ida, MAX_DIAS_PERIODO - 1);
    const novoForm: FormExplorar = { ...(base?.form ?? form), dataInicio: resultado.data_ida, dataFim: fim };
    setForm(novoForm);
    executar(montarRequest(novoForm), novoForm);
  };

  const alterarBusca = () => {
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    formRef.current?.querySelector<HTMLElement>("input, select")?.focus();
  };

  const alternar = (iata: string) => setExpandidos((prev) => {
    const next = new Set(prev);
    if (next.has(iata)) next.delete(iata); else next.add(iata);
    return next;
  });

  const ranking = useMemo(
    () => (resultado ? ordenarDestinos(resultado.destinos, cotacoes) : []),
    [resultado, cotacoes],
  );
  const regiaoResultado = listaRegioes?.find((r) => r.slug === resultado?.regiao);

  const rankingFiltrado = useMemo<ItemFiltrado[]>(
    () => ranking
      .map((item, i) => ({ ...item, posicao: i + 1 }))
      .filter((item) => {
        // Só destino: filtrar por programa aqui enganaria (o preço exibido é o melhor de
        // qualquer programa). Programa se escolhe no campo "Programas", que refaz a consulta.
        const { cidade, pais } = nomeCidade(item.resumo, regiaoResultado);
        return correspondeFiltro([item.resumo.destino, cidade, pais], filtro);
      }),
    [ranking, filtro, regiaoResultado],
  );

  // Texto de progresso da consulta em andamento
  const segundos = Math.max(0, Math.floor((agora - inicioCarga) / 1000));
  const carga = ultimoRef.current?.req;
  const nDestinosCarga = carga
    ? carga.destinos?.length ?? listaRegioes?.find((r) => r.slug === carga.regiao)?.aeroportos.filter((a) => !carga.origens.includes(a.iata)).length ?? 0
    : 0;
  const diasCarga = carga ? diasNoPeriodo(carga.data_ida, carga.data_fim) : 0;
  const consultasCarga = carga ? estimarConsultas(nDestinosCarga, carga.data_ida, carga.data_fim) : 0;
  const fase = segundos < 8
    ? "Buscando disponibilidade em todos os programas."
    : segundos < 25
      ? "Regiões grandes e períodos longos levam mais tempo: pode chegar a 45 s."
      : "Quase lá. Se passar de 60 s, a consulta é encerrada.";

  const periodoResultado = resultado ? `${formatDataBR(resultado.data_ida)} a ${formatDataBR(resultado.data_fim)}` : "";
  const parcial = !!resultado && ((resultado.fontes_com_falha?.length ?? 0) > 0 || (resultado.fontes_truncadas?.length ?? 0) > 0);

  return (
    <div className="min-h-screen flex flex-col bg-background pt-24">
      <Navbar />

      {/* ── Formulário ── */}
      <div className="bg-background border-b border-border shadow-sm">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center gap-2.5 mb-3">
            <Compass className="h-6 w-6 text-gold shrink-0" />
            <div className="min-w-0">
              <h1 className="text-xl font-bold text-foreground leading-tight">Explorar destinos</h1>
              <p className="text-xs text-muted-foreground">Ranking de destinos pelo menor custo estimado em milhas no período.</p>
            </div>
          </div>

          <form
            ref={formRef}
            onSubmit={onSubmit}
            className="grid grid-cols-1 sm:grid-cols-2 gap-3 lg:flex lg:flex-wrap lg:items-end lg:gap-2"
            aria-label="Explorar destinos"
          >
            <AeroportosInput
              label={`Origens (até ${MAX_ORIGENS})`}
              values={form.origens}
              onChange={(v) => atualizar({ origens: v })}
              placeholder="GRU"
              max={MAX_ORIGENS}
              className="lg:w-52 lg:shrink-0"
            />

            {/* Destino: região OU lista de aeroportos */}
            <div className="space-y-1 min-w-0 lg:flex-1 lg:basis-0 lg:min-w-[200px]">
              <div className="flex items-center justify-between gap-2">
                <span className={ROTULO} id="rotulo-destino">Destino</span>
                <div role="group" aria-labelledby="rotulo-destino" className="inline-flex rounded-md border border-border p-px">
                  {([["regiao", "Região"], ["destinos", "Aeroportos"]] as [ModoDestino, string][]).map(([m, rotulo]) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={form.modo === m}
                      onClick={() => atualizar({ modo: m })}
                      className={cn(
                        "px-2 rounded text-[11px] font-semibold leading-[18px] transition-colors",
                        form.modo === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {rotulo}
                    </button>
                  ))}
                </div>
              </div>
              {form.modo === "regiao" ? (
                <select
                  aria-label="Região"
                  value={form.regiao}
                  onChange={(e) => atualizar({ regiao: e.target.value })}
                  disabled={!listaRegioes}
                  className={cn(CAMPO, "w-full disabled:opacity-60")}
                >
                  <option value="">{listaRegioes ? "Selecione a região" : erroRegioes ? "Regiões indisponíveis" : "Carregando regiões..."}</option>
                  {listaRegioes?.map((r) => (
                    <option key={r.slug} value={r.slug}>{r.nome} ({r.aeroportos.length} aeroportos)</option>
                  ))}
                </select>
              ) : (
                <AeroportosInput
                  ariaLabel={`Destinos (até ${MAX_DESTINOS})`}
                  values={form.destinos}
                  onChange={(v) => atualizar({ destinos: v })}
                  placeholder="LIS, MAD, CDG..."
                  max={MAX_DESTINOS}
                />
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 lg:flex lg:gap-2 lg:shrink-0">
              <div className="space-y-1 min-w-0">
                <label htmlFor="explorar-inicio" className={ROTULO}>Início</label>
                <input
                  id="explorar-inicio"
                  type="date"
                  value={form.dataInicio}
                  min={hoje}
                  onChange={(e) => {
                    const inicio = e.target.value;
                    // Fim vazio ou antes do início: sugere 30 dias (uma janela da fonte).
                    const fim = !form.dataFim || (inicio && form.dataFim < inicio) ? (inicio ? somarDias(inicio, 30) : "") : form.dataFim;
                    atualizar({ dataInicio: inicio, dataFim: fim });
                  }}
                  className={cn(CAMPO, "w-full lg:w-[146px]")}
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label htmlFor="explorar-fim" className={ROTULO}>Fim <span className="font-normal">(máx. {MAX_DIAS_PERIODO} dias)</span></label>
                <input
                  id="explorar-fim"
                  type="date"
                  value={form.dataFim}
                  min={form.dataInicio || hoje}
                  max={form.dataInicio ? somarDias(form.dataInicio, MAX_DIAS_PERIODO - 1) : undefined}
                  onChange={(e) => atualizar({ dataFim: e.target.value })}
                  className={cn(CAMPO, "w-full lg:w-[146px]")}
                />
              </div>
            </div>

            <div className="space-y-1 lg:shrink-0">
              <label htmlFor="explorar-cabine" className={ROTULO}>Cabine</label>
              <select
                id="explorar-cabine"
                value={form.cabine}
                onChange={(e) => atualizar({ cabine: e.target.value })}
                className={cn(CAMPO, "w-full lg:w-[132px]")}
              >
                {CABINES_ORDER.map((c) => <option key={c} value={c}>{rotuloCabine(c)}</option>)}
              </select>
            </div>

            <ProgramasSelect
              id="explorar-programas"
              label="Programas"
              opcoes={listaProgramas}
              carregando={carregandoProgramas}
              erro={erroProgramas}
              onTentarNovamente={carregarListaProgramas}
              selecao={selecaoProgramas}
              onChange={(sel) => { setSelecaoProgramas(sel); atualizar({ programas: sel ?? [] }); }}
              className="lg:w-44 lg:shrink-0"
            />

            <Button
              type="submit"
              disabled={!!problema || estado === "carregando"}
              title={problema?.mensagem}
              className="h-[38px] bg-blue-600 hover:bg-blue-700 text-white gap-2 self-end lg:shrink-0"
            >
              <Compass className="h-4 w-4" />
              Explorar
            </Button>
          </form>

          {/* Dicas e validação */}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground min-h-[16px]">
            {form.modo === "regiao" && regiaoForm && (
              <span className="min-w-0" title={regiaoForm.aeroportos.map((a) => `${a.iata} – ${a.cidade}, ${a.pais}`).join("\n")}>
                {regiaoForm.nome}: <span className="font-mono">{regiaoForm.aeroportos.slice(0, 10).map((a) => a.iata).join(", ")}</span>
                {regiaoForm.aeroportos.length > 10 && ` +${regiaoForm.aeroportos.length - 10}`}
              </span>
            )}
            {form.modo === "regiao" && erroRegioes && (
              <span className="text-destructive">
                {erroRegioes}{" "}
                <button type="button" onClick={carregarListaRegioes} className="underline hover:no-underline">Tentar novamente</button>
                {" "}ou informe os aeroportos.
              </span>
            )}
            {diasForm > 0 && nDestinosForm > 0 && !problema && (
              <span>
                {nDestinosForm} destino{nDestinosForm !== 1 ? "s" : ""} × {diasForm} dia{diasForm !== 1 ? "s" : ""} · ≈ {consultasForm} consulta{consultasForm !== 1 ? "s" : ""} à fonte
              </span>
            )}
            {problema?.tipo === "invalido" && (
              <span role="alert" className="text-destructive font-medium">{problema.mensagem}</span>
            )}
          </div>
        </div>
      </div>

      {/* ── Conteúdo ── */}
      <main ref={conteudoRef} className="flex-1 container mx-auto px-4 py-5 scroll-mt-24">
        {estado === "carregando" && (
          <div aria-busy="true" aria-live="polite">
            <div className="bg-card border border-border rounded-xl p-4 mb-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    Explorando {nDestinosCarga > 0 ? `${nDestinosCarga} destino${nDestinosCarga !== 1 ? "s" : ""}` : "destinos"}
                    {diasCarga > 0 && ` em ${diasCarga} dia${diasCarga !== 1 ? "s" : ""}`}
                    {consultasCarga > 0 && ` (≈ ${consultasCarga} consulta${consultasCarga !== 1 ? "s" : ""} à fonte)`}…
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">{fase}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs tabular-nums text-muted-foreground">{segundos} s</span>
                  <Button type="button" variant="outline" size="sm" onClick={cancelar}>
                    <X className="h-4 w-4" /> Cancelar
                  </Button>
                </div>
              </div>
              <div className="mt-3 h-1.5 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-1000 ease-linear"
                  style={{ width: `${Math.min(95, Math.round((segundos / 45) * 100))}%` }}
                />
              </div>
            </div>
            <SkeletonRanking />
          </div>
        )}

        {estado === "erro" && erro && (
          <div className="bg-card border border-border rounded-xl p-8 sm:p-12 text-center" role="alert">
            {erro.status === 429
              ? <Clock className="h-10 w-10 text-amber-500 mx-auto mb-3" />
              : <AlertTriangle className="h-10 w-10 text-destructive mx-auto mb-3" />}
            <p className="text-foreground font-medium">
              {erro.status === 429 ? "Exploração bloqueada no momento" : "Não foi possível explorar os destinos"}
            </p>
            <p className="text-muted-foreground text-sm mt-1 max-w-lg mx-auto">{erro.mensagem}</p>
            {erro.status === 429 && (
              <p className="text-muted-foreground text-xs mt-2 max-w-lg mx-auto">
                A Busca de uma rota específica continua liberada.
              </p>
            )}
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <Button onClick={tentarNovamente} className="bg-blue-600 hover:bg-blue-700 text-white">
                <RefreshCw className="h-4 w-4" /> Tentar novamente
              </Button>
              {erro.status === 429 && (
                <Button variant="outline" asChild>
                  <Link to="/busca"><Search className="h-4 w-4" /> Ir para a Busca</Link>
                </Button>
              )}
            </div>
          </div>
        )}

        {estado === "resultado" && resultado && (
          <>
            {programasPendentes && (
              <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/30 px-3 py-2 text-sm text-blue-900 dark:text-blue-100 mb-3">
                <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="flex-1 min-w-0">
                  Você mudou os programas para <strong>{form.programas.length ? resumoProgramas(form.programas, nomeDoPrograma) : "todos"}</strong>.
                  {" "}O ranking abaixo ainda é da consulta anterior.
                </span>
                <Button type="button" size="sm" disabled={!!problema} onClick={() => explorarComProgramas(form.programas)}
                  className="bg-blue-600 hover:bg-blue-700 text-white gap-1.5">
                  <Compass className="h-3.5 w-3.5" /> Explorar com essa escolha
                </Button>
              </div>
            )}
            {/* Resumo */}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 mb-3">
              <p className="text-sm text-muted-foreground min-w-0">
                <span className="font-semibold text-foreground">
                  {resultado.destinos.length} de {resultado.destinos_consultados.length}
                </span>{" "}
                destinos com disponibilidade
                <span className="hidden sm:inline"> · </span>
                <span className="block sm:inline">
                  <span className="font-mono">{resultado.origens.join(", ")}</span> → {resultado.regiao ? (regiaoResultado?.nome ?? resultado.regiao) : <span className="font-mono">{resultado.destinos_consultados.join(", ")}</span>}
                  {" "}· {periodoResultado} · {rotuloCabine(resultado.cabine)}
                  {programasDoResultado.length > 0 && (
                    <span title={programasDoResultado.map(nomeDoPrograma).join(", ")}>
                      {" "}· {resumoProgramas(programasDoResultado, nomeDoPrograma)}
                    </span>
                  )}
                </span>
                {resultado.cache_hit && <span className="ml-1.5 text-xs bg-muted px-1.5 py-0.5 rounded">cache</span>}
              </p>
              {resultado.cota_restante != null && (
                <span
                  className="text-[11px] text-muted-foreground/80 tabular-nums"
                  title="Consultas restantes hoje na cota diária da fonte (renova às 21h, horário de Brasília)"
                >
                  Cota da fonte: {resultado.cota_restante.toLocaleString("pt-BR")}
                </span>
              )}
            </div>

            {/* Avisos */}
            <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground mb-4">
              <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <p>
                <strong className="font-semibold text-foreground">Valores estimados:</strong> milhas × cotação do milheiro + taxas.
                Taxas em moeda estrangeira são convertidas pelo câmbio turismo da tela, e o ranking é ordenado por esse valor.
                A disponibilidade é a última vista pela fonte (coluna “Visto”) e pode ter mudado: confirme na Busca antes de cotar.
              </p>
            </div>
            {parcial && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 mb-4">
                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <p>Resultado parcial: parte das consultas à fonte falhou ou chegou ao limite. Destinos ou datas podem estar faltando.</p>
              </div>
            )}

            {ranking.length === 0 ? (
              <div className="bg-card border border-border rounded-xl p-8 sm:p-12 text-center">
                <MapPinOff className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
                <p className="text-foreground font-medium">Nenhum destino com disponibilidade</p>
                <p className="text-muted-foreground text-sm mt-1 max-w-lg mx-auto">
                  Nenhum dos {resultado.destinos_consultados.length} destinos consultados teve assento em milhas na
                  {" "}{rotuloCabine(resultado.cabine).toLowerCase()}
                  {programasDoResultado.length > 0 && ` (${resumoProgramas(programasDoResultado, nomeDoPrograma)})`}
                  {" "}entre {periodoResultado.replace(" a ", " e ")}.
                </p>
                <p className="text-muted-foreground text-sm mt-1 max-w-lg mx-auto">
                  Tente ampliar o período, escolher outra região ou incluir mais destinos.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  {diasNoPeriodo(resultado.data_ida, resultado.data_fim) < MAX_DIAS_PERIODO && (
                    <Button onClick={ampliarPeriodo} className="bg-blue-600 hover:bg-blue-700 text-white">
                      Ampliar para {MAX_DIAS_PERIODO} dias
                    </Button>
                  )}
                  <Button variant="outline" onClick={alterarBusca}>Alterar busca</Button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
                  <div className="relative w-full sm:w-80">
                    <Filter className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                    <label htmlFor="explorar-filtro" className="sr-only">Filtrar destinos</label>
                    <input
                      id="explorar-filtro"
                      type="text"
                      role="searchbox"
                      enterKeyHint="search"
                      value={filtro}
                      onChange={(e) => setFiltro(e.target.value)}
                      placeholder="Filtrar destino: LAX, Miami, Itália…"
                      autoComplete="off"
                      className="w-full h-9 rounded-md border border-border bg-background pl-9 pr-9 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    {filtro && (
                      <button
                        type="button"
                        onClick={() => setFiltro("")}
                        aria-label="Limpar filtro"
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground" aria-live="polite">
                    {filtro.trim()
                      ? `Mostrando ${rankingFiltrado.length} de ${ranking.length} destino${ranking.length !== 1 ? "s" : ""}`
                      : "Separe por vírgula para ver mais de um (ex.: LAX, MIA). Busca por IATA, cidade ou país."}
                  </p>
                </div>
                {programaDigitado && (
                  <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground mb-3">
                    <span className="flex-1 min-w-0">
                      “{filtro.trim()}” parece o programa <strong className="text-foreground">{programaDigitado.nome}</strong>.
                      {" "}Este campo filtra destinos; para ver só os preços desse programa, a consulta precisa ser refeita com ele.
                    </span>
                    <Button type="button" size="sm" variant="outline" onClick={() => { setFiltro(""); explorarComProgramas([programaDigitado.slug]); }}>
                      Explorar só com {programaDigitado.nome}
                    </Button>
                  </div>
                )}
                {rankingFiltrado.length === 0 ? (
                  <div className="bg-card border border-border rounded-xl p-8 text-center">
                    <p className="text-foreground font-medium">Nenhum destino corresponde a “{filtro.trim()}”</p>
                    <p className="text-muted-foreground text-sm mt-1">
                      O filtro procura no IATA, na cidade e no país dos {ranking.length} destinos com disponibilidade.
                    </p>
                    <Button variant="outline" className="mt-4" onClick={() => setFiltro("")}>Limpar filtro</Button>
                  </div>
                ) : (
                  <>
                    <TabelaRanking
                      ranking={rankingFiltrado} resultado={resultado} regiao={regiaoResultado}
                      cotacoes={cotacoes} expandidos={expandidos} alternar={alternar}
                    />
                    <CartoesRanking
                      ranking={rankingFiltrado} resultado={resultado} regiao={regiaoResultado}
                      cotacoes={cotacoes} expandidos={expandidos} alternar={alternar}
                    />
                  </>
                )}
                <div className="flex items-center gap-3 mt-4 text-xs text-muted-foreground flex-wrap">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block w-8 h-5 rounded bg-green-600" /> Voo direto
                  </span>
                  <span>•</span>
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block w-8 h-5 rounded bg-blue-600" /> Com conexão
                  </span>
                  <span className="hidden sm:inline">•</span>
                  <span>Expanda um destino para ver o melhor valor de cada data.</span>
                </div>
              </>
            )}
          </>
        )}

        {estado === "inicial" && (
          <div className="flex flex-col items-center justify-center py-20 sm:py-28 text-center">
            <Compass className="h-14 w-14 text-muted-foreground/20 mb-5" />
            <p className="text-lg font-semibold text-foreground">Para onde está mais barato voar com milhas?</p>
            <p className="text-muted-foreground text-sm mt-1 max-w-md">
              Informe a origem, uma região (ou uma lista de aeroportos), o período e a cabine.
              O ranking mostra o destino mais barato primeiro, com o melhor valor de cada data.
            </p>
            <p className="text-muted-foreground/80 text-xs mt-3">Dica: comece com uma região e 30 a 60 dias.</p>
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default Explorar;
