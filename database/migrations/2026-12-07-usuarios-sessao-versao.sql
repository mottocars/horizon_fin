-- Encerrar sessões (pedido do usuário, 07/12/2026, depois do alerta de acesso do exterior do guilherme.branco):
-- o token de renovação (7 dias) não era conferido no banco — desativar o usuário barrava as chamadas, mas ao
-- reativar a sessão antiga (de outro navegador) voltava a valer. Agora cada token leva a versão das sessões do
-- usuário (sv); desativar sobe a versão (e revoga as conexões de IA), e o botão "Encerrar sessões de todos"
-- (Cadastros › Usuários, só Master) sobe a de todo mundo. Tokens antigos, sem sv, valem como versão 0 — o deploy
-- não derruba ninguém.
-- Aplicar: psql -U postgres -d horizon_fin -v ON_ERROR_STOP=1 -f database/migrations/2026-12-07-usuarios-sessao-versao.sql

BEGIN;

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS sessao_versao INTEGER NOT NULL DEFAULT 0;

COMMIT;
