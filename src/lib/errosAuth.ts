/**
 * Traduz os erros do Supabase Auth mostrados no cadastro, no login e na
 * recuperação de senha. Usa o código do erro quando existe e cai no texto
 * original (em inglês) só quando não reconhece nenhum dos dois.
 */
type ErroAuth = { code?: string | null; message?: string | null; status?: number | null };

const POR_CODIGO: Record<string, string> = {
  invalid_credentials: "E-mail ou senha incorretos.",
  email_not_confirmed: "Confirme seu e-mail antes de entrar. O link está na mensagem que enviamos (veja também o spam).",
  user_already_exists: "Este e-mail já tem conta. Entre ou use \"Esqueci minha senha\".",
  email_exists: "Este e-mail já tem conta. Entre ou use \"Esqueci minha senha\".",
  weak_password: "Senha fraca. Escolha uma senha mais longa e difícil de adivinhar.",
  email_address_invalid: "E-mail inválido. Confira o endereço digitado.",
  over_email_send_rate_limit: "Muitos e-mails enviados em pouco tempo. Aguarde alguns minutos e tente de novo.",
  over_request_rate_limit: "Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.",
  signup_disabled: "Novos cadastros estão fechados no momento.",
  email_address_not_authorized: "Não conseguimos enviar o e-mail para este endereço agora. Tente mais tarde.",
};

const POR_TEXTO: Array<[RegExp, string]> = [
  [/invalid login credentials/i, POR_CODIGO.invalid_credentials],
  [/email not confirmed/i, POR_CODIGO.email_not_confirmed],
  [/already registered/i, POR_CODIGO.user_already_exists],
  [/error sending .*email/i, "Não conseguimos enviar o e-mail agora. Tente de novo em alguns minutos."],
  [/rate limit/i, POR_CODIGO.over_request_rate_limit],
];

export function traduzirErroAuth(erro: ErroAuth | null | undefined): string {
  if (!erro) return "Algo deu errado. Tente de novo.";
  const texto = erro.message ?? "";
  // O mínimo de caracteres vem do servidor; repetimos o número que ele mandou.
  const minimo = texto.match(/password should be at least (\d+) characters/i);
  if (minimo) return `A senha precisa ter pelo menos ${minimo[1]} caracteres.`;
  if (erro.code && POR_CODIGO[erro.code]) return POR_CODIGO[erro.code];
  for (const [padrao, traducao] of POR_TEXTO) {
    if (padrao.test(texto)) return traducao;
  }
  return texto || "Algo deu errado. Tente de novo.";
}
