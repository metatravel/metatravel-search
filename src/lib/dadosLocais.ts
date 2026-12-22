/**
 * Tudo o que o Buscador guarda no navegador usa o prefixo "mt_": formulário do
 * Conexões, buscas recentes da Busca e último ranking do Explorar. Esses dados
 * são da conta que estava logada. Sem cuidado, quem entra depois no mesmo
 * navegador vê a rota e os resultados da conta anterior.
 *
 * A sessão do Supabase usa outra chave ("sb-..."), que não é tocada aqui.
 */
const PREFIXO = "mt_";
export const CHAVE_DONO = "mt_dono";

function armazenamentos(): Storage[] {
  const lista: Storage[] = [];
  // Acessar o storage pode lançar (aba privada, dados do site bloqueados).
  try { lista.push(window.localStorage); } catch { /* sem localStorage */ }
  try { lista.push(window.sessionStorage); } catch { /* sem sessionStorage */ }
  return lista;
}

/** Apaga as chaves do Buscador de um storage. Devolve false se alguma ficou. */
function limpar(s: Storage): boolean {
  try {
    const chaves: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k && k.startsWith(PREFIXO)) chaves.push(k);
    }
    chaves.forEach((k) => s.removeItem(k));
    return chaves.every((k) => s.getItem(k) === null);
  } catch {
    return false;
  }
}

/** Apaga todos os dados do Buscador guardados neste navegador (ao sair). */
export function limparDadosLocais(): void {
  armazenamentos().forEach(limpar);
}

/**
 * Garante que os dados guardados são da conta que está entrando. Cada storage
 * tem a sua marca de dono: o sessionStorage é por aba, então uma aba antiga
 * pode guardar dados de outra conta mesmo quando o localStorage já foi trocado.
 * Dono diferente ou desconhecido: apaga aquele storage antes de a tela ler.
 */
export function conferirDonoDosDados(idUsuario: string): void {
  for (const s of armazenamentos()) {
    try {
      if (s.getItem(CHAVE_DONO) === idUsuario) continue;
      // Só marca a nova conta como dona se os dados da anterior saíram mesmo;
      // sem a marca, a próxima conferência tenta limpar de novo.
      if (limpar(s)) s.setItem(CHAVE_DONO, idUsuario);
    } catch {
      /* storage indisponível */
    }
  }
}
