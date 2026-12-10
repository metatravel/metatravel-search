-- Buscador de milhas (metatravel-search) movido para o projeto Supabase
-- "metatravel-portal", em schema próprio `metatravel`.
-- Aplicada em 10/12/2026 pelo conector. Registro para reconstrução.
--
-- Diferenças em relação às migrations antigas (schema public):
--   * tabelas qualificadas com `metatravel.`;
--   * só políticas de SELECT (toda escrita passa pela API, que conecta como postgres);
--   * schema NÃO exposto no PostgREST: o frontend lê histórico via GET /api/buscas/minhas;
--   * seed com os 20 programas de app/data/cotacoes_referencia.py.

CREATE SCHEMA IF NOT EXISTS metatravel;

CREATE TABLE metatravel.programas_milhas (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  nome TEXT NOT NULL,
  moeda_taxas_default TEXT NOT NULL DEFAULT 'BRL',
  ativo BOOLEAN NOT NULL DEFAULT true,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE metatravel.cotacoes_milheiro (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  programa_id BIGINT NOT NULL REFERENCES metatravel.programas_milhas(id) ON DELETE CASCADE,
  valor_brl NUMERIC(10,2) NOT NULL,
  vigente_desde TIMESTAMPTZ NOT NULL DEFAULT now(),
  fonte TEXT NOT NULL DEFAULT 'manual'
);
CREATE INDEX cotacoes_milheiro_programa_vigente_idx
  ON metatravel.cotacoes_milheiro (programa_id, vigente_desde DESC);

CREATE TABLE metatravel.buscas_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  origem TEXT NOT NULL,
  destino TEXT NOT NULL,
  data_ida DATE NOT NULL,
  data_volta DATE,
  cabine TEXT NOT NULL,
  total_ofertas INT NOT NULL DEFAULT 0,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX buscas_log_user_criado_idx ON metatravel.buscas_log (user_id, criado_em DESC);

ALTER TABLE metatravel.programas_milhas ENABLE ROW LEVEL SECURITY;
ALTER TABLE metatravel.cotacoes_milheiro ENABLE ROW LEVEL SECURITY;
ALTER TABLE metatravel.buscas_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "leitura publica programas" ON metatravel.programas_milhas FOR SELECT USING (true);
CREATE POLICY "leitura publica cotacoes" ON metatravel.cotacoes_milheiro FOR SELECT USING (true);
CREATE POLICY "usuario le proprias buscas" ON metatravel.buscas_log FOR SELECT USING (auth.uid() = user_id);

GRANT USAGE ON SCHEMA metatravel TO authenticated, service_role;
GRANT SELECT ON metatravel.programas_milhas, metatravel.cotacoes_milheiro, metatravel.buscas_log TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA metatravel TO service_role;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA metatravel TO service_role;

INSERT INTO metatravel.programas_milhas (slug, nome, moeda_taxas_default) VALUES
  ('smiles',          'Smiles',                        'BRL'),
  ('azul',            'Azul Fidelidade',               'BRL'),
  ('latam_pass',      'LATAM Pass',                    'BRL'),
  ('aadvantage',      'American AAdvantage',           'USD'),
  ('aeroplan',        'Aeroplan',                      'CAD'),
  ('alaska',          'Alaska Mileage Plan',           'USD'),
  ('avios_british',   'British Airways Avios',         'GBP'),
  ('avios_iberia',    'Iberia Plus (Avios)',           'EUR'),
  ('avios_qatar',     'Qatar Privilege Club (Avios)',  'USD'),
  ('emirates',        'Emirates Skywards',             'USD'),
  ('etihad',          'Etihad Guest',                  'USD'),
  ('finnair_plus',    'Finnair Plus',                  'EUR'),
  ('flying_blue',     'Air France/KLM Flying Blue',    'EUR'),
  ('lufthansa',       'Miles & More (Lufthansa)',      'EUR'),
  ('qantas',          'Qantas Frequent Flyer',         'AUD'),
  ('singapore',       'Singapore KrisFlyer',           'USD'),
  ('tap',             'TAP Miles&Go',                  'EUR'),
  ('turkish',         'Turkish Miles & Smiles',        'USD'),
  ('united',          'United MileagePlus',            'USD'),
  ('virgin_atlantic', 'Virgin Atlantic Flying Club',   'GBP');

INSERT INTO metatravel.cotacoes_milheiro (programa_id, valor_brl, fonte)
SELECT p.id, v.valor, 'seed'
FROM (VALUES
  ('smiles',16.00),('azul',15.00),('latam_pass',25.00),('aadvantage',48.00),
  ('aeroplan',45.00),('alaska',45.00),('avios_british',58.00),('avios_iberia',56.00),
  ('avios_qatar',56.00),('emirates',55.00),('etihad',52.00),('finnair_plus',52.00),
  ('flying_blue',50.00),('lufthansa',55.00),('qantas',50.00),('singapore',65.00),
  ('tap',40.00),('turkish',45.00),('united',48.00),('virgin_atlantic',48.00)
) AS v(slug, valor)
JOIN metatravel.programas_milhas p ON p.slug = v.slug;

-- 10/12/2026: programa delta (aparece no seats.aero e não estava no seed)
INSERT INTO metatravel.programas_milhas (slug, nome, moeda_taxas_default)
VALUES ('delta', 'Delta SkyMiles', 'USD') ON CONFLICT (slug) DO NOTHING;
INSERT INTO metatravel.cotacoes_milheiro (programa_id, valor_brl, fonte)
SELECT id, 45.00, 'seed' FROM metatravel.programas_milhas p
WHERE p.slug = 'delta' AND NOT EXISTS (SELECT 1 FROM metatravel.cotacoes_milheiro c WHERE c.programa_id = p.id);
