import type { BuscaResponse } from "@/lib/api";
import { dataLocalISO } from "@/lib/datas";

/** Campos do formulário da Busca que reproduzem a janela de datas de um resultado salvo. */
export interface CamposSalvos {
  origens: string[];
  destinos: string[];
  cabines: string[];
  dataIda: string;
  dataVolta: string;
  range: number;
}

function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  return dataLocalISO(new Date(a, m - 1, d + dias));
}

function diasEntre(inicio: string, fim: string): number {
  const [a1, m1, d1] = inicio.slice(0, 10).split("-").map(Number);
  const [a2, m2, d2] = fim.slice(0, 10).split("-").map(Number);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86_400_000);
}

/**
 * Converte a resposta salva (data_ida..data_fim) de volta para "data central ± intervalo",
 * o formato do formulário. Escolhe o menor intervalo disponível que cubra a janela salva e
 * mantém o mesmo último dia, para o botão "Atualizar" consultar o mesmo período.
 * A janela salva sempre veio de intervaloDatas (centro ± opção), então só difere de 2×opção
 * quando o início foi cortado em "hoje". Nesse caso o centro recalculado cai antes do início
 * salvo, e a nova busca corta de novo em "hoje" (que é ≥ o início salvo): nunca consulta dias
 * fora da janela original.
 */
export function camposDoSalvo(r: BuscaResponse, opcoesRange: readonly number[]): CamposSalvos {
  const base = {
    origens: r.origem.split(",").filter(Boolean),
    destinos: r.destino.split(",").filter(Boolean),
    cabines: [r.cabine],
  };
  if (!r.data_fim) {
    return { ...base, dataIda: r.data_ida, dataVolta: r.data_volta ?? "", range: 0 };
  }
  const meia = Math.ceil(diasEntre(r.data_ida, r.data_fim) / 2);
  const range = opcoesRange.find((o) => o >= meia) ?? opcoesRange[opcoesRange.length - 1];
  const dataIda = somarDias(r.data_fim, -range);
  const dataVolta = r.data_volta_fim ? somarDias(r.data_volta_fim, -range) : r.data_volta ?? "";
  return { ...base, dataIda, dataVolta, range };
}

/** "13/12/2026 às 14:30" no fuso de quem vê. */
export function quandoFoiSalvo(iso: string): string {
  const d = new Date(iso);
  const data = d.toLocaleDateString("pt-BR");
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `${data} às ${hora}`;
}
