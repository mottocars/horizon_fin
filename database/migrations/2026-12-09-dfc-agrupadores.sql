-- Operações › DFC Construtoras › Centros Custos: AGRUPADORES (pedido de 09/12/2026), como os da DRE Gerencial
-- (2026-11-23-dre-agrupadores.sql), mas PRÓPRIOS da DFC (decisão do usuário: independentes dos da DRE).
-- Um agrupador junta centros de custo (ex.: EASY = EASY 1 + EASY 2):
--   - "Projeta DFC" é do agrupador: todo centro dentro dele fica com o mesmo valor (gravado também no centro,
--     centros_custo_sienge.projeta_dfc — o motor da DFC e as outras abas seguem lendo de lá).
--   - Na aba Plano Contas, a janela do plano agrupador e os cards mostram os agrupadores, não centro a centro.
-- As duas tabelas entram na cópia da configuração de cada versão da DFC (dfc-versoes/tabelas.js) e voltam ao que
-- estavam quando a versão aberta é excluída. As versões salvas antes desta migration ganham as tabelas vazias.

BEGIN;

CREATE TABLE IF NOT EXISTS dfc_agrupadores (
  id            SERIAL PRIMARY KEY,
  empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  nome          VARCHAR(120) NOT NULL,
  projeta_dfc   BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dfc_agrupadores_empresa ON dfc_agrupadores (empresa_id);

CREATE TABLE IF NOT EXISTS dfc_agrupadores_centros (
  empresa_id   INTEGER NOT NULL,
  centro_id    INTEGER NOT NULL,
  agrupador_id INTEGER NOT NULL REFERENCES dfc_agrupadores(id) ON DELETE CASCADE,
  PRIMARY KEY (empresa_id, centro_id),
  FOREIGN KEY (centro_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_dfc_agrupadores_centros_agrupador ON dfc_agrupadores_centros (agrupador_id);

-- Versões já salvas: tabelas vazias e só leitura na cópia da configuração (dfc_vc_<id>), com o mesmo dono do
-- schema (na VPS, o usuário da aplicação, que cria e apaga as cópias).
DO $$
DECLARE s TEXT; dono TEXT; t TEXT;
BEGIN
  FOR s, dono IN SELECT nspname, nspowner::regrole::text FROM pg_namespace WHERE nspname ~ '^dfc_vc_[0-9]+$' LOOP
    FOREACH t IN ARRAY ARRAY['dfc_agrupadores', 'dfc_agrupadores_centros'] LOOP
      IF to_regclass(format('%I.%I', s, t)) IS NULL THEN
        EXECUTE format('CREATE TABLE %I.%I (LIKE public.%I INCLUDING ALL)', s, t, t);
        EXECUTE format('CREATE TRIGGER somente_leitura BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I.%I
                        FOR EACH STATEMENT EXECUTE FUNCTION public.dfc_versao_somente_leitura()', s, t);
        EXECUTE format('ALTER TABLE %I.%I OWNER TO %I', s, t, dono);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
