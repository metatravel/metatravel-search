# Contrato: Conexões (bilhete separado)

Menu novo **Conexões** (`/conexoes`). Pergunta que responde: "ir de GRU a LAX direto sai mais caro do que GRU→DFW num bilhete e DFW→LAX em outro?".

Só disponibilidade com milhas (seats.aero), sem custo novo. Preço em dinheiro do 2º trecho (Duffel) fica para depois.

## Fluxo (assistente em 3 passos)

1. **Rota**: origens (até 3), destino final (1 aeroporto), data de ida ou janela (até 7 dias), cabine, programas (opcional), conexão: o 2º trecho sai "no mesmo dia", "até 1 dia depois" (padrão; voo noturno chega de manhã e segue no dia da chegada) ou "até 2 dias depois" (pernoite no hub), contados da data de partida do 1º trecho; hubs automáticos ou escolhidos (até 30).
2. **Comparação**: melhor voo direto por data e lista de combinações trecho 1 + trecho 2, ordenadas pelo total em R$, com economia em relação ao direto do mesmo dia.
3. **Conferir horários** (ao escolher uma combinação): a tela busca os voos dos dois trechos (`GET /api/trips`, já existe) e mostra quais pares respeitam a conexão mínima. Cada `Segmento` do /api/trips traz, além de `partida`/`chegada` ("HH:MM"), `partida_data`/`chegada_data` ("AAAA-MM-DD", horário local do aeroporto, opcionais): voo noturno chega no dia seguinte, então a conta usa data + hora. Avisos fixos: bilhetes separados, sem proteção se o 1º atrasar, bagagem despachada de novo, imigração no primeiro aeroporto dos EUA.

## POST /api/conexoes

Requer `require_cotador` (igual ao /api/explorar). Mesmas regras de cota, prazo e falha parcial do explorar. Rate limit: 6 req/min por usuário, balde próprio (`conexoes`).

### Request `ConexoesRequest`
```json
{
  "origens": ["GRU"],            // 1 a 3 IATA, sem repetidos
  "destino": "LAX",              // 1 IATA, diferente das origens
  "data_ida": "2027-02-10",      // não pode ser passado
  "data_fim": "2027-02-12",      // opcional; padrão = data_ida; no máximo data_ida + 6 dias
  "cabine": "economica",
  "programas": [],               // slugs; vazio = todos (mesma validação do explorar)
  "hubs": [],                    // vazio = automático; até 30 IATA; sem destino nem origens
  "dias_conexao": 1              // 0, 1 (padrão) ou 2: o 2º trecho sai até N dias depois da partida do 1º
}
```

IATA de origens, destino e hubs: 3 letras e existente no airportsdata (senão 422).

Hubs automáticos: aeroportos curados da região do destino (`app/data/regioes.py`; se ele está em mais de uma, a primeira na ordem de `GET /api/regioes`), na ordem curada, sem o destino e sem as origens, no máximo 30. Destino fora de qualquer região curada: 422 pedindo hubs manuais (`detail` em texto).

### Consultas à fonte (via `buscar_varios`, como o explorar)
- direto: origens → [destino], `data_ida..data_fim`
- trecho 1: origens → hubs (grupos de até 15 destinos), `data_ida..data_fim`
- trecho 2: hubs (como origens, grupos de até 8) → [destino], `data_ida..data_fim + dias_conexao`

O trecho 2 usa grupos menores porque rotas domésticas dos EUA têm muitos programas: 15 hubs → LAX em 8 dias passou de 1000 itens numa página do seats.aero (o adapter pagina até 3 páginas e marca `truncado`). Grupos equilibrados (29 hubs → 15 + 14 no trecho 1; 8 + 8 + 8 + 5 no trecho 2).

Total típico: 3 a 7 chamadas (hubs automáticos de LAX: 1 + 2 + 4 = 7). Todas as ofertas são valoradas juntas (`valorar_ofertas`). Ofertas `estimada=True` são descartadas.

### Combinação
Para cada hub H, cada data d da janela e cada k em `0..dias_conexao`:
- trecho 1 = melhor oferta (critério `chave_valor`) com data d, origem em `origens`, destino H;
- trecho 2 = melhor oferta com data d+k, origem H (mesmo aeroporto), destino final.

Só entra quando os dois trechos existem. Total = soma de `custo_total_brl` (None se algum trecho não tiver valor). `taxas_informadas` = os dois informam taxa. Ordenação: totais completos primeiro (os dois trechos com taxa informada), depois totais com taxa não informada (ex.: Livelo, mesma regra do `chave_valor`: parcial nunca vence completo), depois sem total; dentro de cada faixa, menor total, depois menos dias de conexão. Máximo de 60 combinações.

`direto_mesmo_dia_brl` = `custo_total_brl` do melhor direto (`chave_valor`) da data d do 1º trecho; `economia_percentual` com uma casa decimal.

### Response `ConexoesResponse`
```json
{
  "origens": ["GRU"], "destino": "LAX", "data_ida": "...", "data_fim": "...", "cabine": "economica",
  "dias_conexao": 1,
  "hubs": [{"iata": "DFW", "cidade": "Dallas", "pais": "Estados Unidos"}],
  "direto_por_data": [Oferta],          // melhor direto de cada data com disponibilidade
  "melhor_direto": Oferta | null,       // melhor direto da janela
  "combinacoes": [{
    "hub": "DFW",
    "data_ida": "2027-02-10",
    "dias_conexao": 0,                  // 0 = 2º trecho no mesmo dia; 1 = no dia seguinte; 2 = dois dias depois
    "trecho1": Oferta,
    "trecho2": Oferta,
    "custo_total_brl": "2350.00" | null,
    "taxas_informadas": true,
    "direto_mesmo_dia_brl": "4100.00" | null,
    "economia_brl": "1750.00" | null,   // direto do mesmo dia − total; negativo = conexão mais cara
    "economia_percentual": 42.7 | null
  }],
  "fontes_com_falha": [],
  "truncado": false,                   // true: alguma chamada tinha mais resultados que o limite; pode faltar combinação
  "cache_hit": false,
  "cota_restante": 950 | null
}
```

Cache de 15 min (chave própria, `conexoes:v1:`). Resultado com fonte em `fontes_com_falha` ou com `truncado: true` não vai para o cache.

Erros: 422 validação; 429 cota baixa (mesma mensagem do explorar); 504 prazo; 503 sem fonte.

## Frontend

- Página `src/pages/Conexoes.tsx`, rota protegida `/conexoes`, item de menu "Conexões" (ícone `Route` do lucide) logo depois de "Explorar", fora do dock do celular.
- Lógica pura em `src/lib/conexoes.ts` com testes: tempo de conexão entre chegada do trecho 1 e partida do trecho 2 (horários locais do mesmo aeroporto), classificação `ok` (≥ 4 h), `apertada` (2–4 h), `inviavel` (< 2 h ou chegada depois da partida), e escolha dos pares viáveis.
- Estados obrigatórios: carregando (Skeleton), vazio com CTA, erro com "Tentar novamente", cota esgotada.
- Visual: mesmas classes do sistema (superficie, mt-tabela, mt-aviso, botao, mt-pts), português do Brasil, sem estouro horizontal em 390 px.
