const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../../config/db');
const env = require('../../config/env');

async function login(username, senha) {
  const { rows } = await pool.query(
    `SELECT u.id, u.nome, u.email, u.username, u.senha_hash, u.avatar_url, u.ativo, u.permissao,
            u.telas_permitidas, u.telas_administrador, u.primeiro_acesso, u.tema_modo, u.tema_destaque, u.sessao_versao,
            COALESCE(array_agg(ue.empresa_id) FILTER (WHERE ue.empresa_id IS NOT NULL), '{}') AS empresa_ids
     FROM usuarios u
     LEFT JOIN usuarios_empresas ue ON ue.usuario_id = u.id
     WHERE u.username = $1
     GROUP BY u.id`,
    [username]
  );
  const usuario = rows[0];

  if (!usuario || !usuario.ativo) {
    const err = new Error('Usuário ou senha inválidos.');
    err.status = 401;
    err.expose = true;
    throw err;
  }

  const senhaValida = await bcrypt.compare(senha, usuario.senha_hash);
  if (!senhaValida) {
    const err = new Error('Usuário ou senha inválidos.');
    err.status = 401;
    err.expose = true;
    throw err;
  }

  const { token, refreshToken } = emitirTokens(usuario.id, usuario.sessao_versao);

  return {
    token,
    refreshToken,
    user: {
      id: usuario.id,
      nome: usuario.nome,
      email: usuario.email,
      username: usuario.username,
      avatar_url: usuario.avatar_url,
      permissao: usuario.permissao,
      empresa_ids: usuario.empresa_ids,
      telas_permitidas: usuario.telas_permitidas,
      telas_administrador: usuario.telas_administrador,
      primeiro_acesso: usuario.primeiro_acesso,
      tema_modo: usuario.tema_modo,
      tema_destaque: usuario.tema_destaque,
    },
  };
}

// sv = versão das sessões do usuário (usuarios.sessao_versao). Desativar o usuário ou "Encerrar sessões de
// todos" sobe a versão no banco, e todo token com a versão antiga deixa de valer — o de acesso (15 min) no
// auth.middleware e o de renovação (7 dias) aqui no refresh. Token sem sv (emitido antes de 07/12/2026) = 0.
function emitirTokens(usuarioId, sessaoVersao) {
  const dados = { sub: usuarioId, sv: Number(sessaoVersao) || 0 };
  return {
    token: jwt.sign(dados, env.jwt.secret, { expiresIn: env.jwt.expiresIn }),
    refreshToken: jwt.sign(dados, env.jwt.refreshSecret, { expiresIn: env.jwt.refreshExpiresIn }),
  };
}

function recusarRefresh() {
  const e = new Error('Refresh token inválido ou expirado.');
  e.status = 401;
  e.expose = true;
  return e;
}

// Antes era só a assinatura do JWT: um navegador com o token de renovação guardado continuava renovando por
// 7 dias mesmo com o usuário desativado e reativado. Agora confere no banco se o usuário está ativo e se a
// sessão é da versão atual.
async function refresh(refreshToken) {
  let payload;
  try {
    payload = jwt.verify(refreshToken, env.jwt.refreshSecret);
  } catch {
    throw recusarRefresh();
  }
  const { rows } = await pool.query('SELECT id, ativo, sessao_versao FROM usuarios WHERE id = $1', [Number(payload.sub)]);
  const usuario = rows[0];
  if (!usuario || !usuario.ativo || (Number(payload.sv) || 0) !== usuario.sessao_versao) {
    const e = recusarRefresh();
    e.sessaoEncerrada = true;
    throw e;
  }
  const token = jwt.sign({ sub: usuario.id, sv: usuario.sessao_versao }, env.jwt.secret, {
    expiresIn: env.jwt.expiresIn,
  });
  return { token };
}

module.exports = { login, refresh, emitirTokens };
