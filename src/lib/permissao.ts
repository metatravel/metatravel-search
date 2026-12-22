import type { User } from "@supabase/supabase-js";

/**
 * Mesma regra do backend (api/app/auth.py, pode_cotar): cota quem tem
 * app_metadata.role "cotador" ou "admin". O app_metadata só muda com a chave de
 * serviço, o usuário não edita. Aqui a regra só decide o que a tela mostra;
 * quem barra de verdade é a API, que responde 403.
 *
 * Diferença conhecida: um admin listado apenas em ADMIN_USER_IDS, sem papel no
 * app_metadata, apareceria aqui como sem liberação. O admin atual tem o papel.
 */
const PAPEIS_COTACAO = new Set(["cotador", "admin"]);

export function podeCotar(user: Pick<User, "app_metadata"> | null | undefined): boolean {
  const papel = user?.app_metadata?.role;
  return typeof papel === "string" && PAPEIS_COTACAO.has(papel.toLowerCase());
}
