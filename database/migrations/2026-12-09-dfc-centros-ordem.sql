-- Operações › DFC Construtoras › Centros Custos: ORDEM LIVRE (pedido de 09/12/2026 — "arrastar também os
-- agrupadores para movimentar"), como na DRE Gerencial (2026-10-30-dre-centros-ordem.sql), mas própria da DFC.
-- centros_custo_sienge.dfc_ordem — posição do centro na aba (0, 1, 2…). Null = nunca ordenado: fica depois, pelo
-- código (como texto, a ordem de antes). Cada agrupador fica na posição do primeiro centro dele; arrastar o
-- agrupador move o bloco inteiro (dfc-centros reordenar grava a lista inteira).
-- Versões da DFC: a cópia do cadastro (dfc_vc_<id>.centros_custo_sienge) ganha a coluna (as salvas antes ficam
-- com null) e a ordem volta junto com as outras colunas da DFC ao excluir a versão aberta (dfc-versoes/fotos.js).

BEGIN;

ALTER TABLE centros_custo_sienge ADD COLUMN IF NOT EXISTS dfc_ordem INTEGER;

DO $$
DECLARE s TEXT;
BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname ~ '^dfc_vc_[0-9]+$' LOOP
    IF to_regclass(format('%I.centros_custo_sienge', s)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.centros_custo_sienge ADD COLUMN IF NOT EXISTS dfc_ordem INTEGER', s);
    END IF;
  END LOOP;
END $$;

COMMIT;
