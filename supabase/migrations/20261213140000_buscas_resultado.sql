-- Resultado completo de cada busca (/api/busca), para reabrir em "Minhas Buscas" sem gastar cota.
-- 1:1 com metatravel.buscas_log. Guardado por 30 dias (limpeza no cron diário do backend,
-- /api/cron/atualizar-cotacoes); o histórico em buscas_log continua.

CREATE TABLE IF NOT EXISTS metatravel.buscas_resultado (
  busca_id BIGINT PRIMARY KEY REFERENCES metatravel.buscas_log(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  resposta JSONB NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS buscas_resultado_criado_idx ON metatravel.buscas_resultado (criado_em);
CREATE INDEX IF NOT EXISTS buscas_resultado_user_idx ON metatravel.buscas_resultado (user_id);

ALTER TABLE metatravel.buscas_resultado ENABLE ROW LEVEL SECURITY;

-- Mesmo padrão de buscas_log: cada usuário só lê o que é seu; escrita só pelo backend.
CREATE POLICY "usuario le proprios resultados" ON metatravel.buscas_resultado
  FOR SELECT USING (auth.uid() = user_id);

GRANT SELECT ON metatravel.buscas_resultado TO authenticated;
GRANT ALL ON metatravel.buscas_resultado TO service_role;
