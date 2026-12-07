import http from './http';

export function listUsuarios({ page = 1, limit = 10, search = '', ativo, empresaId } = {}) {
  const params = { page, limit, search };
  if (ativo !== undefined) params.ativo = ativo;
  if (empresaId) params.empresaId = empresaId;
  return http.get('/usuarios', { params }).then((res) => res.data);
}

export function getUsuario(id) {
  return http.get(`/usuarios/${id}`).then((res) => res.data);
}

export function createUsuario(data) {
  return http.post('/usuarios', data).then((res) => res.data);
}

export function updateUsuario(id, data) {
  return http.put(`/usuarios/${id}`, data).then((res) => res.data);
}

export function setUsuarioStatus(id, ativo) {
  return http.patch(`/usuarios/${id}/status`, { ativo }).then((res) => res.data);
}

// Bloqueios temporários (senha errada, excesso de chamadas, código do primeiro acesso).
export function getBloqueiosUsuario(id) {
  return http.get(`/usuarios/${id}/bloqueios`).then((res) => res.data.bloqueios);
}

export function desbloquearUsuario(id) {
  return http.post(`/usuarios/${id}/desbloquear`).then((res) => res.data.bloqueios);
}

// Mapa de Acessos: todos os usuários visíveis com as telas de cada um.
export function getMapaAcessos() {
  return http.get('/usuarios/acessos').then((res) => res.data);
}

// alteracoes: [{ usuario_id, tela, acesso: boolean }] — devolve o mapa atualizado.
export function salvarAcessos(alteracoes) {
  return http.put('/usuarios/acessos', { alteracoes }).then((res) => res.data);
}

// Encerrar sessões de um usuário (sem desativar): derruba os logins abertos dele.
export function encerrarSessoesUsuario(id) {
  return http.post(`/usuarios/${id}/encerrar-sessoes`);
}

// Encerrar sessões de todos (só Master): derruba o login de todo mundo. Quem pediu recebe tokens novos e
// continua logado neste navegador.
export function encerrarSessoesDeTodos() {
  return http.post('/usuarios/encerrar-sessoes').then((res) => {
    localStorage.setItem('horizon_token', res.data.token);
    localStorage.setItem('horizon_refresh_token', res.data.refreshToken);
    return res.data;
  });
}
