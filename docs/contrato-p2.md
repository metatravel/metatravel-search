# Contrato P2 — Melhor preço e Explorar destinos

Fonte da verdade entre backend (`api/`) e frontend (`src/`) para o lote P2.
Qualquer mudança aqui precisa ser combinada antes de implementar.

## Objetivo

1. **Melhor preço (rota única)** — só frontend. Na tela `/busca`, um toggle
   `Tabela | Melhor preço` reaproveita o resultado já carregado e mostra o menor
   total em R$ por data, destacando as datas mais baratas. Não chama a API de novo.
2. **Explorar destinos** — backend + frontend. Tela nova `/explorar`: o cotador
   informa origem(ns), uma região (ex.: Europa) ou lista de destinos, intervalo de
   datas e cabine; recebe um ranking de destinos pelo menor custo estimado no
   período, com o melhor valor por data de cada destino.

## Fato técnico que viabiliza

A Cached Search do seats.aero aceita listas separadas por vírgula em
`origin_airport` e `destination_airport` (docs: "Comma-delimited if multiple,
such as FRA,LHR"). Uma região inteira cabe em poucas chamadas.

## Backend

### GET `/api/regioes` (público, sem auth)

```json
[
  {
    "slug": "europa",
    "nome": "Europa",
    "aeroportos": [{ "iata": "LIS", "cidade": "Lisboa", "pais": "Portugal" }]
  }
]
```

Regiões curadas em `api/app/data/regioes.py`, só aeroportos com voo de longo
curso relevante a partir do Brasil (hubs e destinos turísticos), no máximo 30
por região. Slugs: `europa`, `eua`, `canada`, `mexico_caribe`, `america_do_sul`,
`oriente_medio`, `asia`, `africa`, `oceania`.

### POST `/api/explorar` (exige `require_cotador`)

Request:

```json
{
  "origens": ["GRU", "VCP"],          // 1 a 3 IATA, obrigatório
  "regiao": "europa",                 // OU "destinos"; exatamente um dos dois
  "destinos": ["LIS", "MAD"],         // 1 a 30 IATA
  "data_ida": "2027-03-01",           // não pode ser passado
  "data_fim": "2027-04-30",           // >= data_ida, máximo 121 dias
  "cabine": "executiva",
  "programas": []                     // vazio = todos
}
```

Validações: IATA = 3 letras A–Z (mesma regra de `BuscaRequest`), sem
duplicados, origem não pode estar na lista de destinos (remover silenciosamente
se vier via região; erro 422 se vier explícita), região desconhecida = 422.

Response:

```json
{
  "origens": ["GRU", "VCP"],
  "regiao": "europa",
  "destinos_consultados": ["LIS", "MAD", "..."],
  "data_ida": "2027-03-01",
  "data_fim": "2027-04-30",
  "cabine": "executiva",
  "cache_hit": false,
  "fontes_consultadas": ["seats_aero"],
  "fontes_com_falha": [],
  "fontes_truncadas": [],
  "cota_restante": 812,               // X-RateLimit-Remaining mais recente; null se desconhecido
  "destinos": [
    {
      "destino": "LIS",
      "cidade": "Lisboa",
      "pais": "Portugal",
      "melhor": { "...Oferta..." },   // oferta de menor custo_total_brl no período; null se nenhuma tem valor
      "datas_com_disponibilidade": 14,
      "programas": ["flying_blue", "tap"],
      "por_data": [                   // menor oferta de cada data, ordenado por data
        { "data": "2027-03-02", "melhor": { "...Oferta..." } }
      ]
    }
  ]
}
```

Regras:
- `destinos` ordenado por `melhor.custo_total_brl` crescente; destinos com
  `melhor = null` ou `custo_total_brl = null` vão para o fim, ordenados por
  menor `milhas`. Destino sem nenhuma oferta NÃO aparece em `destinos`.
- "Melhor" = menor `custo_total_brl`; empate ou sem valor → menor `milhas`.
- `Oferta` é exatamente o schema existente (`app/schemas/oferta.py`), já valorada
  por `valorar_ofertas`.
- Considera só o sentido ida (exploração não tem volta neste lote).

Execução:
- Destinos em grupos de até 15 aeroportos e datas em janelas de até 31 dias;
  cada par (grupo × janela) é uma chamada ao adapter com listas separadas por
  vírgula. Concorrência máxima 4. Orçamento total do endpoint ≤ 45 s (a função
  na Vercel tem `maxDuration` 60).
- Fonte que falhar em parte das chamadas entra em `fontes_com_falha`; truncada
  em qualquer chamada entra em `fontes_truncadas`. Resultado com falha não vai
  para o cache.
- Cache 15 min, chave versionada `explorar:v2:<sha>` com origens, destinos
  (ordenados), datas, cabine e programas.
- Cota: o adapter lê `X-RateLimit-Remaining` de toda resposta do seats.aero e
  grava em Redis (`seats_aero:cota_restante`, com timestamp). Se o último valor
  conhecido for menor que `EXPLORAR_COTA_MINIMA` (config, default 100), o
  `/api/explorar` responde 429 com detail
  "Cota diária da fonte quase no fim; a exploração fica bloqueada para preservar
  as cotações. Tente após 21h (horário de Brasília)." (reset é meia-noite UTC).
  `/api/busca` nunca é bloqueado por isso.
- Rate limit: balde próprio `explorar` em `_ROTAS_LIMITADAS`, limite 6/min por
  usuário autenticado.
- Log: grava uma linha em `buscas_log` com `origem` = origens unidas por vírgula
  e `destino` = slug da região ou destinos unidos por vírgula (colunas são TEXT).
- `/api/busca` não muda de contrato; os 76 testes atuais continuam passando.

## Frontend

### Toggle Melhor preço (`/busca`)
- Visível quando há resultado. Agrupa por data (e por sentido, se ida e volta),
  usando o total em R$ calculado pela MESMA função da tabela (`computeTotalBrl`,
  extrair para `src/lib/valor.ts` e usar nos dois lugares).
- Mostra: as 5 datas mais baratas em destaque (data, programa, milhas, total R$,
  "visto há X") e uma faixa/lista com todas as datas do intervalo; datas sem
  disponibilidade aparecem como "sem disponibilidade"; datas com oferta sem
  valor em R$ aparecem como "sem valor em R$" (nunca como zero).
- Respeita os filtros de cabine/programa já existentes. Clique numa data abre o
  mesmo modal de detalhe da tabela.

### Página `/explorar` (protegida por `RequireAuth`)
- Link "Explorar" na Navbar (desktop e mobile), entre "Buscar" e "Minhas Buscas".
- Formulário: origens (mesmo componente de aeroporto do `/busca`), região
  (select carregado de `GET /api/regioes`) OU destinos livres, data início, data
  fim (máx. 121 dias), cabine. Botão "Explorar".
- Resultado: ranking de destinos (cidade, país, IATA, melhor total R$, milhas,
  programa, data do melhor, nº de datas com disponibilidade). Expandir um
  destino mostra `por_data`. Clicar numa data navega para
  `/busca?origem=<origem da oferta>&destino=<IATA>&dataIda=<data>&cabine=<cabine>`
  (fluxo "Refazer" já existente).
- Avisos obrigatórios na tela: valor é estimativa (milhas × milheiro + taxas);
  disponibilidade "vista há X"; toasts para `fontes_com_falha`,
  `fontes_truncadas` e 429 de cota; `cota_restante` exibida discretamente.
- Estados: loading com Skeleton (a busca pode levar até ~45 s: mostrar texto de
  progresso), empty com explicação + sugestão de ampliar datas/região, error com
  "Tentar novamente".
- Tipos em `src/lib/api.ts` (`Regiao`, `ExplorarRequest`, `ExplorarResponse`,
  `DestinoResumo`), função `explorar()` com auth e abort de 60 s, `regioes()`.
- Seguir o design system existente da tela `/busca` (mesmas cores, tipografia,
  tabela, badges). Mobile < 640 px sem scroll horizontal na página.
