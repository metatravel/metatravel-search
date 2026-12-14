// Regras da tela de Administração para os pontos da tarifa de parceiro do Azul Pelo Mundo.
// O backend valida de novo (destino conhecido e fora do Brasil): aqui só o formato.

export const PONTOS_MIN = 1_000;
export const PONTOS_MAX = 2_000_000;

/** "78.500", "78500" ou "78 500" → 78500. Fora da faixa ou sem dígitos → null. */
export function lerPontos(texto: string): number | null {
  const digitos = texto.replace(/\D/g, "");
  if (!digitos) return null;
  const n = Number(digitos);
  return Number.isSafeInteger(n) && n >= PONTOS_MIN && n <= PONTOS_MAX ? n : null;
}

/** Aeroporto (3 letras) ou país (2 letras), já em maiúsculas; inválido → null. */
export function lerDestino(texto: string): string | null {
  const d = texto.trim().toUpperCase();
  return /^[A-Z]{2,3}$/.test(d) ? d : null;
}

/** País inteiro (2 letras) ou aeroporto (3 letras). */
export function ehPais(destino: string): boolean {
  return destino.length === 2;
}
