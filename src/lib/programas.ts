// Cabines e programas de fidelidade: rótulos usados nas telas de busca e exploração.

export const CABINES_ORDER = ["economica", "premium_economica", "executiva", "primeira"] as const;
export type Cabine = typeof CABINES_ORDER[number];

export const CABINE_LABELS: Record<Cabine, string> = {
  economica: "Econômica",
  premium_economica: "Premium",
  executiva: "Executiva",
  primeira: "Primeira",
};

export const PROGRAM_NAMES: Record<string, string> = {
  aeroplan: "Aeroplan", aadvantage: "American", alaska: "Alaska", smiles: "Smiles",
  azul: "Azul", latam_pass: "LATAM Pass", united: "United", delta: "Delta SkyMiles",
  emirates: "Emirates", avios_british: "British Airways", avios_qatar: "Qatar Airways",
  avios_iberia: "Iberia", flying_blue: "Flying Blue", singapore: "Singapore",
  turkish: "Turkish", lufthansa: "Lufthansa", tap: "TAP", finnair_plus: "Finnair",
  virgin_atlantic: "Virgin Atlantic", etihad: "Etihad", qantas: "Qantas",
  livelo: "Livelo",
  // Programas que o seats.aero passou a devolver (vistos em 2026-12-11)
  aeromexico: "Aeromexico", ethiopian: "Ethiopian", jetblue: "JetBlue",
  lifemiles: "LifeMiles", porter: "Porter", velocity: "Velocity", copa: "Copa ConnectMiles",
};

/** Programas sem companhia aérea própria (sem logo IATA): sigla exibida no lugar do logo. */
export const PROGRAM_SIGLA: Record<string, string> = {
  livelo: "LV",
};

/** Sigla de 2 letras para programa sem logo: a cadastrada ou as iniciais do nome. */
export function siglaPrograma(slug: string): string {
  if (PROGRAM_SIGLA[slug]) return PROGRAM_SIGLA[slug];
  const nome = PROGRAM_NAMES[slug] || slug;
  return nome.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase() || "?";
}

export const PROGRAM_IATA: Record<string, string> = {
  aeroplan: "AC", aadvantage: "AA", alaska: "AS", smiles: "G3", azul: "AD",
  latam_pass: "LA", united: "UA", delta: "DL", emirates: "EK", avios_british: "BA",
  avios_qatar: "QR", avios_iberia: "IB", flying_blue: "AF", singapore: "SQ",
  turkish: "TK", lufthansa: "LH", tap: "TP", finnair_plus: "AY",
  virgin_atlantic: "VS", etihad: "EY", qantas: "QF",
  aeromexico: "AM", ethiopian: "ET", jetblue: "B6", lifemiles: "AV", porter: "PD", velocity: "VA", copa: "CM",
};

/** Nome amigável do programa; cai no próprio slug quando não há rótulo. */
export function nomePrograma(slug: string): string {
  return PROGRAM_NAMES[slug] || slug;
}

export function rotuloCabine(cabine: string): string {
  return CABINE_LABELS[cabine as Cabine] ?? cabine;
}

/**
 * Avisos sobre o site de reserva do programa, mostrados junto dos links "Reservar via…".
 * Alaska (Atmos Rewards): o alaskaair.com bloqueia acessos de fora dos EUA (HTTP 406,
 * página "Looks like we hit some turbulence"), inclusive a home; verificado em 2026-12-11.
 * Smiles: o link abre em "GOL e Avianca"; voo de parceira (American, Delta…) fica na aba
 * "Outras companhias". Conferido no navegador em 2026-12-22 (GRU→JFK, AA 23h00 só nessa aba).
 */
export const AVISO_RESERVA: Record<string, { completo: string; curto: string; alerta?: boolean }> = {
  alaska: {
    completo: "O site da Alaska costuma bloquear acessos do Brasil (erro \"turbulence\"). Use VPN com saída nos EUA para abrir a reserva.",
    curto: "Site bloqueia o Brasil: use VPN dos EUA.",
    alerta: true,
  },
  smiles: {
    completo: "A Smiles abre na aba \"GOL e Avianca\". Voo de parceira (American, Delta, Air France…) fica na aba \"Outras companhias\".",
    curto: "Parceiras ficam na aba \"Outras companhias\".",
  },
};

export function avisoReserva(slug: string | null | undefined, curto = false): string | null {
  const aviso = slug ? AVISO_RESERVA[slug] : undefined;
  if (!aviso) return null;
  return curto ? aviso.curto : aviso.completo;
}

/** O aviso do programa é um alerta (site bloqueado), não só uma dica. */
export function avisoReservaEhAlerta(slug: string | null | undefined): boolean {
  return !!(slug && AVISO_RESERVA[slug]?.alerta);
}

/**
 * Página do programa para resgatar à mão quando o link preenchido não abre a busca.
 * Mesmas páginas do portal (lib/caminho/dados/links.json, fallback_url). Programas fora
 * desta lista usam o endereço do próprio site do link.
 */
export const PAGINA_RESGATE: Record<string, string> = {
  smiles: "https://www.smiles.com.br/mfe/emissao-passagem/",
  latam_pass: "https://www.latamairlines.com/br/pt",
  azul: "https://www.voeazul.com.br/br/pt/home",
  tap: "https://www.flytap.com/pt-br/",
  aeroplan: "https://www.aircanada.com/ca/en/aco/home.html",
  united: "https://www.united.com/pt/br/",
  aadvantage: "https://www.aa.com/homePage.do?locale=pt_BR",
  flying_blue: "https://www.flyingblue.com/en/spend/flights",
  avios_qatar: "https://www.qatarairways.com/pt-br/homepage.html",
  avios_iberia: "https://www.iberia.com/br/",
  avios_british: "https://www.britishairways.com/travel/redeem/execclub/_gf/en_gb?eId=106019&tab_selected=redeem&redemption_type=STD_RED",
  lifemiles: "https://www.lifemiles.com/fly/find",
};

/**
 * Endereço para resgatar à mão. Null quando não há link de reserva ou quando a página
 * seria o próprio link (programas cujo link já é a página inicial, ex.: Singapore).
 */
export function paginaResgate(slug: string | null | undefined, link: string | null | undefined): string | null {
  if (!link) return null;
  let pagina = slug ? PAGINA_RESGATE[slug] : undefined;
  if (!pagina) {
    try {
      pagina = `${new URL(link).origin}/`;
    } catch {
      return null;
    }
  }
  // O link já é essa página e não leva busca nenhuma (ex.: home da Singapore):
  // não há alternativa a oferecer. Se o link leva a busca nos parâmetros, a mesma
  // página sem eles (formulário vazio) é o plano B (ex.: Smiles).
  try {
    const a = new URL(pagina);
    const b = new URL(link);
    const caminho = (u: URL) => u.pathname.replace(/\/+$/, "");
    if (a.origin === b.origin && caminho(a) === caminho(b) && !b.search) return null;
  } catch {
    return null;
  }
  return pagina;
}
