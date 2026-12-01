-- Operações › DRE Gerencial › Plano Contas e DFC Construtoras › Plano Contas: PLANO AGRUPADOR (pedido de 01/12/2026).
-- Além do Global e do plano próprio de um centro, um plano com nome (ex.: "Administrativo") seguido por vários
-- centros escolhidos numa multisseleção. Cada centro segue um plano só: o próprio, um agrupador ou o Global.
--
-- Como fica guardado (DRE e DFC iguais, independentes entre si):
--   *_plano_contas_grupos        — o agrupador (nome);
--   *_plano_contas_grupo_contas  — a classificação de cada conta no agrupador (a "fonte"; vale mesmo sem centros);
--   *_plano_contas_versoes.grupo_id — NULL = plano próprio do centro; preenchido = o centro segue o agrupador.
-- A classificação do agrupador é replicada em *_plano_contas_centro de cada centro dele (dre-plano-contas e
-- dfc-plano-contas services): o motor da DRE/DFC continua lendo o plano por centro, sem mudar. Excluir o
-- agrupador apaga as versões dos centros dele (CASCADE) e eles voltam ao Global.
--
-- As tabelas entram na cópia da configuração das versões (dre-versoes/tabelas.js e dfc-versoes/tabelas.js). As
-- versões salvas antes desta migration ganham as tabelas vazias e a coluna grupo_id (vazia): eram versões só com
-- planos próprios.
-- Aplicar: psql -U postgres -d horizon_fin -v ON_ERROR_STOP=1 -f database/migrations/2026-12-01-plano-contas-grupos.sql

BEGIN;

-- ─── DRE ───
CREATE TABLE IF NOT EXISTS dre_plano_contas_grupos (
  id          SERIAL PRIMARY KEY,
  empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  nome        VARCHAR(120) NOT NULL,
  usuario_id  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  criado_em   TIMESTAMP DEFAULT NOW(),
  UNIQUE (empresa_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dre_plano_contas_grupos_nome ON dre_plano_contas_grupos (empresa_id, lower(nome));

CREATE TABLE IF NOT EXISTS dre_plano_contas_grupo_contas (
  empresa_id       INTEGER NOT NULL,
  grupo_id         INTEGER NOT NULL,
  sienge_id        INTEGER NOT NULL,
  mascara_id       INTEGER REFERENCES dre_mascaras(id) ON DELETE SET NULL,
  nao_entra        BOOLEAN NOT NULL DEFAULT FALSE,
  origem_projecao  VARCHAR(40),
  atualizado_em    TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (empresa_id, grupo_id, sienge_id),
  CONSTRAINT dre_plano_contas_grupo_contas_mascara_ou_nao_entra CHECK (NOT (nao_entra AND mascara_id IS NOT NULL)),
  CONSTRAINT dre_plano_contas_grupo_contas_origem_projecao_valida
    CHECK (origem_projecao IN ('NAO_POSSUI', 'HORIZON_ORCAMENTO_INFORMADO', 'SIENGE_ORCAMENTO_EMPRESARIAL', 'SIENGE_AGING')),
  FOREIGN KEY (empresa_id, grupo_id) REFERENCES dre_plano_contas_grupos(empresa_id, id) ON DELETE CASCADE,
  FOREIGN KEY (sienge_id, empresa_id) REFERENCES planos_financeiros_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS trg_dre_plano_contas_grupo_contas_atualizado_em ON dre_plano_contas_grupo_contas;
CREATE TRIGGER trg_dre_plano_contas_grupo_contas_atualizado_em
  BEFORE UPDATE ON dre_plano_contas_grupo_contas
  FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

ALTER TABLE dre_plano_contas_versoes ADD COLUMN IF NOT EXISTS grupo_id INTEGER;
ALTER TABLE dre_plano_contas_versoes DROP CONSTRAINT IF EXISTS dre_plano_contas_versoes_grupo_fkey;
ALTER TABLE dre_plano_contas_versoes ADD CONSTRAINT dre_plano_contas_versoes_grupo_fkey
  FOREIGN KEY (empresa_id, grupo_id) REFERENCES dre_plano_contas_grupos(empresa_id, id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_dre_plano_contas_versoes_grupo ON dre_plano_contas_versoes (empresa_id, grupo_id);

-- ─── DFC ───
CREATE TABLE IF NOT EXISTS dfc_plano_contas_grupos (
  id          SERIAL PRIMARY KEY,
  empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  nome        VARCHAR(120) NOT NULL,
  usuario_id  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  criado_em   TIMESTAMP DEFAULT NOW(),
  UNIQUE (empresa_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dfc_plano_contas_grupos_nome ON dfc_plano_contas_grupos (empresa_id, lower(nome));

CREATE TABLE IF NOT EXISTS dfc_plano_contas_grupo_contas (
  empresa_id       INTEGER NOT NULL,
  grupo_id         INTEGER NOT NULL,
  sienge_id        INTEGER NOT NULL,
  projeta_dfc      BOOLEAN NOT NULL DEFAULT TRUE,
  mascara_id       INTEGER REFERENCES dfc_mascaras(id) ON DELETE SET NULL,
  origem_projecao  VARCHAR(40) CHECK (origem_projecao IN (
                     'CEF_NOVO_REGISTRO', 'CEF_MEDICAO', 'CEF_CREDITO_PJ', 'CEF_JUROS', 'CEF_AMORTIZACAO',
                     'SIENGE_ORCAMENTO_EMPRESARIAL', 'SIENGE_AGING', 'HORIZON_ORCAMENTO_INFORMADO')),
  atualizado_em    TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (empresa_id, grupo_id, sienge_id),
  FOREIGN KEY (empresa_id, grupo_id) REFERENCES dfc_plano_contas_grupos(empresa_id, id) ON DELETE CASCADE,
  FOREIGN KEY (sienge_id, empresa_id) REFERENCES planos_financeiros_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

-- Cada origem CEF_* só em uma conta, dentro de cada agrupador (como no Global e em cada plano próprio).
CREATE UNIQUE INDEX IF NOT EXISTS uq_dfc_plano_contas_grupo_contas_origem_cef
  ON dfc_plano_contas_grupo_contas (empresa_id, grupo_id, origem_projecao)
  WHERE origem_projecao LIKE 'CEF\_%';

DROP TRIGGER IF EXISTS trg_dfc_plano_contas_grupo_contas_atualizado_em ON dfc_plano_contas_grupo_contas;
CREATE TRIGGER trg_dfc_plano_contas_grupo_contas_atualizado_em
  BEFORE UPDATE ON dfc_plano_contas_grupo_contas
  FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

ALTER TABLE dfc_plano_contas_versoes ADD COLUMN IF NOT EXISTS grupo_id INTEGER;
ALTER TABLE dfc_plano_contas_versoes DROP CONSTRAINT IF EXISTS dfc_plano_contas_versoes_grupo_fkey;
ALTER TABLE dfc_plano_contas_versoes ADD CONSTRAINT dfc_plano_contas_versoes_grupo_fkey
  FOREIGN KEY (empresa_id, grupo_id) REFERENCES dfc_plano_contas_grupos(empresa_id, id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_dfc_plano_contas_versoes_grupo ON dfc_plano_contas_versoes (empresa_id, grupo_id);

-- ─── Versões já salvas ───
-- Cópia da configuração (dre_vc_<id> / dfc_vc_<id>): a coluna grupo_id na cópia das versões dos centros (o
-- restaurar lê as colunas do public) e as tabelas novas vazias e só leitura, com o mesmo dono do schema (na
-- VPS, o usuário da aplicação, que cria e apaga as cópias). A cópia da DRE também leva os planos da DFC, mas
-- só pra leitura (sem restaurar): lá não precisa de nada.
DO $$
DECLARE s TEXT; dono TEXT; pre TEXT; t TEXT;
BEGIN
  FOR s, dono IN SELECT nspname, nspowner::regrole::text FROM pg_namespace WHERE nspname ~ '^(dre|dfc)_vc_[0-9]+$' LOOP
    pre := substr(s, 1, 3); -- dre ou dfc
    IF to_regclass(format('%I.%I', s, pre || '_plano_contas_versoes')) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.%I ADD COLUMN IF NOT EXISTS grupo_id INTEGER', s, pre || '_plano_contas_versoes');
    END IF;
    FOREACH t IN ARRAY ARRAY[pre || '_plano_contas_grupos', pre || '_plano_contas_grupo_contas'] LOOP
      IF to_regclass(format('%I.%I', s, t)) IS NULL THEN
        EXECUTE format('CREATE TABLE %I.%I (LIKE public.%I INCLUDING ALL)', s, t, t);
        EXECUTE format('CREATE TRIGGER somente_leitura BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I.%I
                        FOR EACH STATEMENT EXECUTE FUNCTION public.%I()', s, t, pre || '_versao_somente_leitura');
        EXECUTE format('ALTER TABLE %I.%I OWNER TO %I', s, t, dono);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
