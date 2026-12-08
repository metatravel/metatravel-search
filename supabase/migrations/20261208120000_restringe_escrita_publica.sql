-- Restringe escrita direta (PostgREST / supabase-js) nas tabelas de catálogo.
--
-- Toda escrita em programas_milhas e cotacoes_milheiro passa pela API
-- (FastAPI), que conecta via DATABASE_URL como dono das tabelas e não é
-- afetada por RLS. O painel admin da API agora exige usuário administrador.
-- buscas_log é gravada só pela API; o frontend apenas lê as próprias buscas.
--
-- Idempotente: pode ser executada mais de uma vez.

DROP POLICY IF EXISTS "Escrita autenticada programas" ON public.programas_milhas;
DROP POLICY IF EXISTS "Update autenticado programas"  ON public.programas_milhas;
DROP POLICY IF EXISTS "Delete autenticado programas"  ON public.programas_milhas;

DROP POLICY IF EXISTS "Escrita autenticada cotações" ON public.cotacoes_milheiro;
DROP POLICY IF EXISTS "Update autenticado cotações"  ON public.cotacoes_milheiro;
DROP POLICY IF EXISTS "Delete autenticado cotações"  ON public.cotacoes_milheiro;

DROP POLICY IF EXISTS "Qualquer um pode inserir busca" ON public.buscas_log;

-- Leitura continua como estava:
--   programas_milhas / cotacoes_milheiro: SELECT público
--   buscas_log: SELECT apenas das próprias linhas (auth.uid() = user_id)

-- Conferência pós-aplicação (deve listar só políticas de SELECT):
-- SELECT tablename, policyname, cmd, roles
--   FROM pg_policies
--  WHERE schemaname = 'public'
--    AND tablename IN ('programas_milhas', 'cotacoes_milheiro', 'buscas_log');
