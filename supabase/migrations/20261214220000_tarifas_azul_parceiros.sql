-- Pontos da tarifa de parceiro no Azul Pelo Mundo (United e Copa), editáveis na Administração.
-- A busca estima a linha "Azul Pelo Mundo · estimado" quando Aeroplan ou LifeMiles mostram vaga
-- saver na cia e cabine; o destino é um aeroporto (IATA) ou um país inteiro (ISO de 2 letras,
-- ex.: US). O aeroporto vale antes do país. Valores iniciais: calibração de 14/12/2026.

CREATE TABLE IF NOT EXISTS metatravel.tarifas_azul_parceiros (
  id BIGSERIAL PRIMARY KEY,
  cia TEXT NOT NULL CHECK (cia IN ('UA', 'CM')),
  destino TEXT NOT NULL CHECK (destino ~ '^[A-Z]{2,3}$'),
  cabine TEXT NOT NULL DEFAULT 'economica' CHECK (cabine IN ('economica', 'executiva')),
  pontos INTEGER NOT NULL CHECK (pontos BETWEEN 1000 AND 2000000),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tarifas_azul_parceiros_unica UNIQUE (cia, destino, cabine)
);

ALTER TABLE metatravel.tarifas_azul_parceiros ENABLE ROW LEVEL SECURITY;

-- Sem acesso público: leitura e escrita só pelo backend (admin verificado no FastAPI).
GRANT ALL ON metatravel.tarifas_azul_parceiros TO service_role;
GRANT USAGE, SELECT ON SEQUENCE metatravel.tarifas_azul_parceiros_id_seq TO service_role;

INSERT INTO metatravel.tarifas_azul_parceiros (cia, destino, cabine, pontos, atualizado_em) VALUES
  ('UA', 'US',  'economica', 99000, '2026-12-14T21:00:00Z'),
  ('CM', 'PTY', 'economica', 78500, '2026-12-14T21:00:00Z'),
  ('CM', 'SJO', 'economica', 68000, '2026-12-14T21:00:00Z'),
  ('CM', 'MIA', 'economica', 79500, '2026-12-14T21:00:00Z'),
  ('CM', 'IAD', 'economica', 79500, '2026-12-14T21:00:00Z'),
  ('CM', 'ORD', 'economica', 91000, '2026-12-14T21:00:00Z')
ON CONFLICT (cia, destino, cabine) DO NOTHING;
