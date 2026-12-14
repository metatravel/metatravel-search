import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, Clock, Compass, Filter, Info, RefreshCw, Search, SearchX, X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Estado as EstadoVazio, PageHeading } from "@/components/mt/pecas";
import AeroportosInput from "@/components/AeroportosInput";
import ProgramasSelect, { type OpcaoPrograma } from "@/components/ProgramasSelect";
import AirlineLogo from "@/components/AirlineLogo";
import CalendarioPrecos from "@/components/CalendarioPrecos";
import TotalBrl from "@/components/TotalBrl";
import AvisoEstimativa from "@/components/AvisoEstimativa";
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

/** Fundo lavanda do painel de datas aberto (mesmo tom do protótipo aprovado). */
const FUNDO_PAINEL = "bg-[oklch(0.966_0.017_308.3)]";
/** Cabeçalho roxo da tabela, repetido no esqueleto de carregamento. */
const FUNDO_CABECALHO = "bg-[linear-gradient(100deg,oklch(0.26_0.117_294.3),oklch(0.371_0.178_296.3))]";

// ─── Peças do resultado ──────────────────────────────────────────────────────

function BadgeMilhas({ oferta }: { oferta: Oferta }) {
  return (
    <span className={cn("mt-pts", oferta.paradas === 0 ? "mt-pts--direto" : "mt-pts--conexao")}>
      {oferta.milhas.toLocaleString("pt-BR")} pts
    </span>
  );
}

function ValorTotal({ item, cotacoes, interativo = true }: { item: DestinoRanking; cotacoes: Cotacoes | null; interativo?: boolean }) {
  if (item.oferta && item.total != null) return <TotalBrl info={item.oferta} cotacoes={cotacoes} interativo={interativo} />;
  return <span className="mt-indisp">sem valor em R$</span>;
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
    <div className="min-w-0">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-titulo text-base font-extrabold text-noite">
          Melhor valor por data · {cidade} <span className="mt-iata">{resumo.destino}</span>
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
    <span className="block whitespace-nowrap text-xs text-muted-foreground" title={outros.map(nomePrograma).join(", ")}>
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
    <div className="mt-tabela-caixa mt-rev hidden lg:block">
      <div className="mt-tabela-rolagem">
        <table className="mt-tabela min-w-[920px]">
          <thead>
            <tr>
              <th scope="col" className="w-12">#</th>
              <th scope="col">Destino</th>
              <th scope="col">Melhor total</th>
              <th scope="col">Milhas</th>
              <th scope="col">Programa</th>
              <th scope="col">Data do melhor</th>
              <th scope="col" className="!text-center" title="Dias do período com assento em milhas nesta cabine">Datas c/ assento</th>
              <th scope="col">Visto</th>
              <th scope="col"><span className="sr-only">Expandir</span></th>
            </tr>
          </thead>
          <tbody>
            {ranking.map((item) => {
              const { resumo, oferta } = item;
              const { cidade, pais } = nomeCidade(resumo, regiao);
              const aberto = expandidos.has(resumo.destino);
              const painelId = `datas-${resumo.destino}`;
              return (
                <Fragment key={resumo.destino}>
                  <tr
                    className={cn("linha cursor-pointer", aberto && "[&>td]:!bg-[oklch(0.946_0.03_309.1)]")}
                    onClick={() => alternar(resumo.destino)}
                  >
                    <td className="tabular-nums text-muted-foreground">{item.posicao}</td>
                    <td>
                      <span className="font-semibold text-noite">{cidade}</span>{" "}
                      <span className="mt-iata ml-1">{resumo.destino}</span>
                      {pais && <span className="block text-xs text-muted-foreground">{pais}</span>}
                    </td>
                    <td className="whitespace-nowrap"><ValorTotal item={item} cotacoes={cotacoes} /></td>
                    <td>{oferta && <BadgeMilhas oferta={oferta} />}</td>
                    <td>
                      {oferta && (
                        <span className="flex items-center gap-2.5">
                          <AirlineLogo programa={oferta.programa} moldura />
                          <span className="leading-tight">
                            <span className="block whitespace-nowrap font-semibold text-noite">{nomePrograma(oferta.programa)}</span>
                            <ProgramasExtras resumo={resumo} oferta={oferta} />
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap">
                      {oferta && (
                        <>
                          <span className="block text-foreground">{formatDataCurta(oferta.data_ida)}</span>
                          {variasOrigens && <span className="block text-xs text-muted-foreground">saindo de <span className="font-mono">{oferta.origem}</span></span>}
                        </>
                      )}
                    </td>
                    <td className="text-center font-semibold tabular-nums text-noite">
                      {resumo.datas_com_disponibilidade}
                      <span className="sr-only"> datas com assento</span>
                    </td>
                    <td className="whitespace-nowrap text-xs text-muted-foreground">
                      {oferta ? formatRelativeTime(oferta.atualizado_em) : ""}
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        aria-expanded={aberto}
                        aria-controls={painelId}
                        aria-label={`${aberto ? "Ocultar" : "Ver"} datas de ${cidade}`}
                        onClick={(e) => { e.stopPropagation(); alternar(resumo.destino); }}
                        className="botao botao--claro botao--icone"
                      >
                        <ChevronDown aria-hidden="true" className={cn("transition-transform", aberto && "rotate-180")} />
                      </button>
                    </td>
                  </tr>
                  {aberto && (
                    <tr id={painelId}>
                      <td colSpan={9} className="!bg-[oklch(0.966_0.017_308.3)] !p-5">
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
    </div>
  );
}

function CartoesRanking({ ranking, resultado, regiao, cotacoes, expandidos, alternar }: {
  ranking: ItemFiltrado[]; resultado: ExplorarResponse; regiao: Regiao | undefined;
  cotacoes: Cotacoes | null; expandidos: Set<string>; alternar: (iata: string) => void;
}) {
  return (
    <ol className="mt-rev flex flex-col gap-3 lg:hidden">
      {ranking.map((item) => {
        const { resumo, oferta } = item;
        const { cidade, pais } = nomeCidade(resumo, regiao);
        const aberto = expandidos.has(resumo.destino);
        const painelId = `datas-m-${resumo.destino}`;
        return (
          <li key={resumo.destino} className="superficie overflow-hidden">
            <button
              type="button"
              aria-expanded={aberto}
              aria-controls={painelId}
              onClick={() => alternar(resumo.destino)}
              className={cn(
                "flex w-full gap-3 p-4 text-left transition-colors hover:bg-[oklch(0.975_0.016_310.1)]",
                aberto && "bg-[oklch(0.975_0.016_310.1)]",
              )}
            >
              <span className="w-5 shrink-0 pt-0.5 text-sm font-bold tabular-nums text-muted-foreground">{item.posicao}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-noite">
                      {cidade} <span className="mt-iata ml-0.5">{resumo.destino}</span>
                    </p>
                    {pais && <p className="truncate text-xs text-muted-foreground">{pais}</p>}
                  </div>
                  <div className="shrink-0 space-y-1.5 text-right">
                    <div className="text-sm"><ValorTotal item={item} cotacoes={cotacoes} interativo={false} /></div>
                    {oferta && <BadgeMilhas oferta={oferta} />}
                  </div>
                </div>
                {oferta && (
                  <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
                    <span className="font-semibold text-noite">{nomePrograma(oferta.programa)}</span> · {formatDataCurta(oferta.data_ida)}
                    {resultado.origens.length > 1 && <> · de <span className="font-mono">{oferta.origem}</span></>}
                    {" "}· {resumo.datas_com_disponibilidade} data{resumo.datas_com_disponibilidade !== 1 ? "s" : ""} c/ assento · {vistoHa(oferta.atualizado_em)}
                  </p>
                )}
              </div>
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-white text-marca shadow-relevo" aria-hidden="true">
                <ChevronDown className={cn("h-4 w-4 transition-transform", aberto && "rotate-180")} />
              </span>
            </button>
            {aberto && (
              <div id={painelId} className={cn("border-t border-border p-3 sm:p-4", FUNDO_PAINEL)}>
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
    <div className="mt-tabela-caixa" aria-hidden="true">
      <div className={cn(FUNDO_CABECALHO, "px-5 py-4")}>
        <Skeleton className="h-3 w-48 max-w-full rounded-full opacity-40" />
      </div>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 border-t border-border px-5 py-4">
          <Skeleton className="h-5 w-5 rounded-full" />
          <div className="min-w-0 space-y-2">
            <Skeleton className="h-3.5 w-36 max-w-full rounded-full" />
            <Skeleton className="h-2.5 w-20 rounded-full" />
          </div>
          <div className="flex gap-4">
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
            <Skeleton className="hidden h-5 w-28 rounded-full lg:block" />
          </div>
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
    <>
      <PageHeading
        eyebrow="Explorar"
        titulo="Explorar destinos"
        descricao="Ranking de destinos pelo menor custo estimado em milhas no período."
      />

      {/* ── Formulário ── */}
      <section className="superficie mt-rev relative z-10 p-5">
        <form
          ref={formRef}
          onSubmit={onSubmit}
          className="grid grid-cols-[minmax(0,1fr)] items-end gap-4 md:grid-cols-2 lg:grid-cols-3 min-[1700px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1.5fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_minmax(0,0.75fr)_minmax(0,0.9fr)_auto]"
          aria-label="Explorar destinos"
        >
          <AeroportosInput
            label={`Origens (até ${MAX_ORIGENS})`}
            values={form.origens}
            onChange={(v) => atualizar({ origens: v })}
            placeholder="GRU"
            max={MAX_ORIGENS}
            className="min-w-0"
          />

          {/* Destino: região OU lista de aeroportos */}
          <div className="min-w-0">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="rotulo !mb-0" id="rotulo-destino">Destino</span>
              <div role="group" aria-labelledby="rotulo-destino" className="mt-seg !p-0.5">
                {([["regiao", "Região"], ["destinos", "Aeroportos"]] as [ModoDestino, string][]).map(([m, rotulo]) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={form.modo === m}
                    onClick={() => atualizar({ modo: m })}
                    className="!min-h-6 !px-2.5 !text-xs"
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
                className="campo"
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

          <div className="min-w-0">
            <label htmlFor="explorar-inicio" className="rotulo">Início</label>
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
              className="campo"
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="explorar-fim" className="rotulo">Fim <span className="font-medium opacity-70">(máx. {MAX_DIAS_PERIODO} dias)</span></label>
            <input
              id="explorar-fim"
              type="date"
              value={form.dataFim}
              min={form.dataInicio || hoje}
              max={form.dataInicio ? somarDias(form.dataInicio, MAX_DIAS_PERIODO - 1) : undefined}
              onChange={(e) => atualizar({ dataFim: e.target.value })}
              className="campo"
            />
          </div>

          <div className="min-w-0">
            <label htmlFor="explorar-cabine" className="rotulo">Cabine</label>
            <select
              id="explorar-cabine"
              value={form.cabine}
              onChange={(e) => atualizar({ cabine: e.target.value })}
              className="campo"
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
            className="min-w-0"
          />

          <button
            type="submit"
            disabled={!!problema || estado === "carregando"}
            title={problema?.mensagem}
            className="botao md:col-span-2 lg:col-span-3 min-[1700px]:col-span-1"
          >
            <Compass aria-hidden="true" />
            Explorar
          </button>
        </form>

        {/* Dicas e validação */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground empty:hidden">
          {form.modo === "regiao" && regiaoForm && (
            <span className="min-w-0" title={regiaoForm.aeroportos.map((a) => `${a.iata} – ${a.cidade}, ${a.pais}`).join("\n")}>
              {regiaoForm.nome}: <span className="font-mono">{regiaoForm.aeroportos.slice(0, 10).map((a) => a.iata).join(", ")}</span>
              {regiaoForm.aeroportos.length > 10 && ` +${regiaoForm.aeroportos.length - 10}`}
            </span>
          )}
          {form.modo === "regiao" && erroRegioes && (
            <span className="text-destructive">
              {erroRegioes}{" "}
              <button type="button" onClick={carregarListaRegioes} className="font-semibold underline hover:no-underline">Tentar novamente</button>
              {" "}ou informe os aeroportos.
            </span>
          )}
          {diasForm > 0 && nDestinosForm > 0 && !problema && (
            <span>
              {nDestinosForm} destino{nDestinosForm !== 1 ? "s" : ""} × {diasForm} dia{diasForm !== 1 ? "s" : ""} · ≈ {consultasForm} consulta{consultasForm !== 1 ? "s" : ""} à fonte
            </span>
          )}
          {problema?.tipo === "invalido" && (
            <span role="alert" className="font-semibold text-destructive">{problema.mensagem}</span>
          )}
        </div>
      </section>

      {/* ── Conteúdo ── */}
      <section ref={conteudoRef} className="flex min-w-0 flex-col gap-5 empty:hidden">
        {estado === "carregando" && (
          <div aria-busy="true" aria-live="polite" className="flex flex-col gap-5">
            <div className="superficie mt-rev p-5">
              <div className="flex flex-col gap-3 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                <div className="min-w-0">
                  <p className="font-titulo font-extrabold text-noite">
                    Explorando {nDestinosCarga > 0 ? `${nDestinosCarga} destino${nDestinosCarga !== 1 ? "s" : ""}` : "destinos"}
                    {diasCarga > 0 && ` em ${diasCarga} dia${diasCarga !== 1 ? "s" : ""}`}
                    {consultasCarga > 0 && ` (≈ ${consultasCarga} consulta${consultasCarga !== 1 ? "s" : ""} à fonte)`}…
                  </p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{fase}</p>
                </div>
                <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                  <span className="text-sm tabular-nums text-muted-foreground">{segundos} s</span>
                  <button type="button" className="botao botao--claro botao--p" onClick={cancelar}>
                    <X aria-hidden="true" /> Cancelar
                  </button>
                </div>
              </div>
              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-lavanda shadow-afundado">
                <div
                  className="h-full rounded-full bg-grad-laranja transition-all duration-1000 ease-linear"
                  style={{ width: `${Math.min(95, Math.round((segundos / 45) * 100))}%` }}
                />
              </div>
            </div>
            <SkeletonRanking />
          </div>
        )}

        {estado === "erro" && erro && (
          <EstadoVazio
            role="alert"
            tom="alerta"
            icone={erro.status === 429 ? <Clock /> : <AlertTriangle />}
            titulo={erro.status === 429 ? "Exploração bloqueada no momento" : "Não foi possível explorar os destinos"}
            acoes={(
              <>
                <button type="button" onClick={tentarNovamente} className="botao">
                  <RefreshCw aria-hidden="true" /> Tentar novamente
                </button>
                {erro.status === 429 && (
                  <Link to="/busca" className="botao botao--claro"><Search aria-hidden="true" /> Ir para a Busca</Link>
                )}
              </>
            )}
          >
            <p>{erro.mensagem}</p>
            {erro.status === 429 && (
              <p className="text-xs">A Busca de uma rota específica continua liberada.</p>
            )}
          </EstadoVazio>
        )}

        {estado === "resultado" && resultado && (
          <>
            {programasPendentes && (
              <div role="status" className="mt-aviso mt-rev flex-wrap items-center gap-x-3 gap-y-2.5">
                <Info className="mt-0.5 h-4 w-4 shrink-0 self-start text-marca-viva" aria-hidden="true" />
                <span className="min-w-0 flex-[1_1_15rem]">
                  Você mudou os programas para <strong className="text-noite">{form.programas.length ? resumoProgramas(form.programas, nomeDoPrograma) : "todos"}</strong>.
                  {" "}O ranking abaixo ainda é da consulta anterior.
                </span>
                <button type="button" disabled={!!problema} onClick={() => explorarComProgramas(form.programas)} className="botao botao--p">
                  <Compass aria-hidden="true" /> Explorar com essa escolha
                </button>
              </div>
            )}
            {/* Resumo */}
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="min-w-0 text-sm text-muted-foreground">
                <span className="text-base font-extrabold text-noite">
                  {resultado.destinos.length} de {resultado.destinos_consultados.length}
                </span>{" "}
                destinos com disponibilidade
                <span className="hidden sm:inline"> · </span>
                <span className="block sm:inline">
                  <span>{resultado.origens.join(", ")}</span> → {resultado.regiao ? (regiaoResultado?.nome ?? resultado.regiao) : <span className="font-mono">{resultado.destinos_consultados.join(", ")}</span>}
                  {" "}· {periodoResultado} · {rotuloCabine(resultado.cabine)}
                  {programasDoResultado.length > 0 && (
                    <span title={programasDoResultado.map(nomeDoPrograma).join(", ")}>
                      {" "}· {resumoProgramas(programasDoResultado, nomeDoPrograma)}
                    </span>
                  )}
                </span>
                {resultado.cache_hit && <span className="mt-indisp ml-1.5 !min-h-5 !px-2 align-middle !text-[11px]">cache</span>}
              </p>
              {resultado.cota_restante != null && (
                <span
                  className="text-xs tabular-nums text-muted-foreground"
                  title="Consultas restantes hoje na cota diária da fonte (renova às 21h, horário de Brasília)"
                >
                  Cota da fonte: {resultado.cota_restante.toLocaleString("pt-BR")}
                </span>
              )}
            </div>

            {/* Avisos */}
            <div className="mt-aviso">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-marca-viva" aria-hidden="true" />
              <p>
                <strong className="font-bold text-noite">Valores estimados:</strong> milhas × cotação do milheiro + taxas.
                Taxas em moeda estrangeira são convertidas pelo câmbio turismo da tela, e o ranking é ordenado por esse valor.
                A disponibilidade é a última vista pela fonte (coluna “Visto”) e pode ter mudado: confirme na Busca antes de cotar.
              </p>
            </div>
            {parcial && (
              <div className="mt-aviso mt-aviso--alerta">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p>Resultado parcial: parte das consultas à fonte falhou ou chegou ao limite. Destinos ou datas podem estar faltando.</p>
              </div>
            )}

            {ranking.length === 0 ? (
              <EstadoVazio
                icone={<SearchX />}
                titulo="Nenhum destino com disponibilidade"
                acoes={(
                  <>
                    {diasNoPeriodo(resultado.data_ida, resultado.data_fim) < MAX_DIAS_PERIODO && (
                      <button type="button" onClick={ampliarPeriodo} className="botao">
                        Ampliar para {MAX_DIAS_PERIODO} dias
                      </button>
                    )}
                    <button type="button" onClick={alterarBusca} className="botao botao--claro">Alterar busca</button>
                  </>
                )}
              >
                <p>
                  Nenhum dos {resultado.destinos_consultados.length} destinos consultados teve assento em milhas na
                  {" "}{rotuloCabine(resultado.cabine).toLowerCase()}
                  {programasDoResultado.length > 0 && ` (${resumoProgramas(programasDoResultado, nomeDoPrograma)})`}
                  {" "}entre {periodoResultado.replace(" a ", " e ")}.
                </p>
                <p>Tente ampliar o período, escolher outra região ou incluir mais destinos.</p>
              </EstadoVazio>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="campo flex w-full items-center gap-2 !py-0 sm:w-80">
                    <Filter className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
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
                      className="min-h-[44px] min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                    />
                    {filtro && (
                      <button
                        type="button"
                        onClick={() => setFiltro("")}
                        aria-label="Limpar filtro"
                        className="-mr-1 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-lavanda hover:text-marca"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground" aria-live="polite">
                    {filtro.trim()
                      ? `Mostrando ${rankingFiltrado.length} de ${ranking.length} destino${ranking.length !== 1 ? "s" : ""}`
                      : "Separe por vírgula para ver mais de um (ex.: LAX, MIA). Busca por IATA, cidade ou país."}
                  </p>
                </div>
                {programaDigitado && (
                  <div role="status" className="mt-aviso mt-rev flex-wrap items-center gap-x-3 gap-y-2.5">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 self-start text-marca-viva" aria-hidden="true" />
                    <span className="min-w-0 flex-[1_1_15rem]">
                      “{filtro.trim()}” parece o programa <strong className="text-noite">{programaDigitado.nome}</strong>.
                      {" "}Este campo filtra destinos; para ver só os preços desse programa, a consulta precisa ser refeita com ele.
                    </span>
                    <button type="button" className="botao botao--claro botao--p" onClick={() => { setFiltro(""); explorarComProgramas([programaDigitado.slug]); }}>
                      Explorar só com {programaDigitado.nome}
                    </button>
                  </div>
                )}
                {rankingFiltrado.length === 0 ? (
                  <EstadoVazio
                    icone={<SearchX />}
                    titulo={`Nenhum destino corresponde a “${filtro.trim()}”`}
                    acoes={<button type="button" className="botao botao--claro" onClick={() => setFiltro("")}>Limpar filtro</button>}
                  >
                    <p>O filtro procura no IATA, na cidade e no país dos {ranking.length} destinos com disponibilidade.</p>
                  </EstadoVazio>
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
                <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
                  <span className="flex items-center gap-2">
                    <span className="mt-pts mt-pts--direto !min-h-4 w-8 !p-0" aria-hidden="true" /> Voo direto
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="mt-pts mt-pts--conexao !min-h-4 w-8 !p-0" aria-hidden="true" /> Com conexão
                  </span>
                  <span>Expanda um destino para ver o melhor valor de cada data.</span>
                </p>
                <AvisoEstimativa />
              </>
            )}
          </>
        )}

        {estado === "inicial" && (
          <EstadoVazio icone={<Compass />} titulo="Para onde está mais barato voar com milhas?">
            <p>
              Informe a origem, uma região (ou uma lista de aeroportos), o período e a cabine.
              O ranking mostra o destino mais barato primeiro, com o melhor valor de cada data.
            </p>
            <p className="text-xs">Dica: comece com uma região e 30 a 60 dias.</p>
          </EstadoVazio>
        )}
      </section>
    </>
  );
};

export default Explorar;
