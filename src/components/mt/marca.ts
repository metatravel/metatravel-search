// Logos do MetaTravel Buscador (pacote visual aprovado), em WebP com transparência.
import logotipo from "@/assets/brand/logotipo-buscador.webp";
import marca from "@/assets/brand/marca-buscador.webp";
import logoCompleta from "@/assets/brand/logo-buscador-completa.webp";
import ecoPortal from "@/assets/brand/eco-portal.webp";
import ecoAgencia from "@/assets/brand/eco-agencia.webp";
import ecoSeguros from "@/assets/brand/eco-seguros.webp";

/** Assinatura "MetaTravel BUSCADOR" (menu, topo, rodapé). Proporção 1004 × 261. */
export const LOGOTIPO = { src: logotipo, largura: 1004, altura: 261 };
/** M metálico com lupa/avião (trilho do menu, arte dos cabeçalhos). Proporção 749 × 643. */
export const MARCA = { src: marca, largura: 749, altura: 643 };
/** Assinatura completa (telas de acesso). Proporção 1004 × 942. */
export const LOGO_COMPLETA = { src: logoCompleta, largura: 1004, altura: 942 };

/** Símbolo "M" de cada produto do ecossistema (recortado das logos oficiais), 96 × 96. */
export const ICONES_ECOSSISTEMA = { portal: ecoPortal, agencia: ecoAgencia, seguros: ecoSeguros };
