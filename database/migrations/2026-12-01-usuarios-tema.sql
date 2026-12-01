-- Aparência (pedido do usuário, 01/12/2026): cada usuário escolhe o modo (Claro, Escuro ou Alto contraste) e a cor
-- de destaque (Azul, Verde, Grafite, Roxo ou Laranja). Fica no usuário para valer em qualquer computador; o menu do
-- usuário na Topbar (Aparência) grava pelo PUT /api/me/tema.
-- Aplicar: psql -U postgres -d horizon_fin -v ON_ERROR_STOP=1 -f database/migrations/2026-12-01-usuarios-tema.sql

BEGIN;

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS tema_modo VARCHAR(20) NOT NULL DEFAULT 'claro'
  CHECK (tema_modo IN ('claro', 'escuro', 'contraste'));
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS tema_destaque VARCHAR(20) NOT NULL DEFAULT 'azul'
  CHECK (tema_destaque IN ('azul', 'verde', 'grafite', 'roxo', 'laranja'));

COMMIT;
