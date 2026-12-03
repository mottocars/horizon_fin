-- Operações > DFC Construtoras: valores editáveis nos tipos de parcela (pedido de 03/12/2026).
--
-- Máscara de nível 2 com Detalhamento "Tipo de parcela" (aba Máscaras): a projeção de cada tipo vem das integrações
-- da máscara (Projeção CEF / Aging do Sienge). Agora dá pra alterar esse valor na aba Orçamentos (nova versão), no
-- "Replicar valor até", na Planilha Orçamentária e no conector MCP, como numa conta "HORIZON - INFORMADO": o valor
-- digitado SUBSTITUI o da integração naquele centro × conta × tipo × mês (0 = zerado); apagar volta ao da integração.
-- A máscara continua com as origens dela (nada muda no plano de contas).
--
-- dfc_orcamento_informado.tipo_parcela — '' = o de sempre (conta do plano de contas com Origem Projeção HORIZON -
--   INFORMADO); preenchido = o tipo de parcela (a conta é a que a máscara assume). Entra na chave primária. No tipo de
--   parcela, valor 0 fica gravado (zerado); NULL = limpo (volta ao da integração, guarda quem limpou).
-- Aplicar: psql -U postgres -d horizon_fin -v ON_ERROR_STOP=1 -f database/migrations/2026-12-03-dfc-informado-tipo-parcela.sql

BEGIN;

ALTER TABLE dfc_orcamento_informado ADD COLUMN IF NOT EXISTS tipo_parcela VARCHAR(20) NOT NULL DEFAULT '';
ALTER TABLE dfc_orcamento_informado DROP CONSTRAINT IF EXISTS dfc_orcamento_informado_pkey;
ALTER TABLE dfc_orcamento_informado ADD PRIMARY KEY (empresa_id, centro_id, sienge_id, tipo_parcela, mes);

-- Versões da DFC já salvas (cópia dfc_vc_<id>): a cópia de dfc_orcamento_informado ganha a coluna (vazia = o de
-- sempre) e a mesma chave — o restaurar (dfc-versoes/fotos.js) lê as colunas e a chave do public. O gatilho de
-- somente leitura é de comando (INSERT/UPDATE/DELETE/TRUNCATE), não bloqueia o ALTER.
DO $$
DECLARE s TEXT;
BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname ~ '^dfc_vc_[0-9]+$' LOOP
    IF to_regclass(format('%I.dfc_orcamento_informado', s)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.dfc_orcamento_informado ADD COLUMN IF NOT EXISTS tipo_parcela VARCHAR(20) NOT NULL DEFAULT ''''', s);
      EXECUTE format('ALTER TABLE %I.dfc_orcamento_informado DROP CONSTRAINT IF EXISTS dfc_orcamento_informado_pkey', s);
      EXECUTE format('ALTER TABLE %I.dfc_orcamento_informado ADD PRIMARY KEY (empresa_id, centro_id, sienge_id, tipo_parcela, mes)', s);
    END IF;
  END LOOP;
END $$;

-- Conector MCP (consulta SQL): a view passa a mostrar a coluna nova (ela entra no fim, como na tabela).
CREATE OR REPLACE VIEW mcp_dfc_orcamento_informado AS
    SELECT * FROM dfc_orcamento_informado WHERE empresa_id = current_setting('app.empresa_id', true)::int;

COMMIT;
