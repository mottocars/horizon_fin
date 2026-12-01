import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { login as loginApi, fetchMe, updateTema } from '../api/auth.api';
import { aplicarTema } from '../tema/tema';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem('horizon_user');
    return raw ? JSON.parse(raw) : null;
  });
  const [token, setToken] = useState(() => localStorage.getItem('horizon_token'));

  const login = useCallback(async (username, senha) => {
    const result = await loginApi(username, senha);
    localStorage.setItem('horizon_token', result.token);
    localStorage.setItem('horizon_refresh_token', result.refreshToken);
    localStorage.setItem('horizon_user', JSON.stringify(result.user));
    // Pesquisas privadas adiadas ("Responder depois") voltam a aparecer a cada entrada no sistema.
    sessionStorage.removeItem('horizon_formularios_dispensados');
    setToken(result.token);
    setUser(result.user);
    return result;
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('horizon_token');
    localStorage.removeItem('horizon_refresh_token');
    localStorage.removeItem('horizon_user');
    sessionStorage.removeItem('horizon_formularios_dispensados');
    setToken(null);
    setUser(null);
  }, []);

  // Usado após salvar "Meu perfil" — atualiza o usuário em memória e no
  // localStorage sem precisar de um novo login (nome/foto na Topbar, etc.).
  const updateUser = useCallback((dadosAtualizados) => {
    setUser((prev) => {
      const proximo = { ...prev, ...dadosAtualizados };
      localStorage.setItem('horizon_user', JSON.stringify(proximo));
      return proximo;
    });
  }, []);

  // Aparência: aplica o tema do usuário no <html> (sem usuário = Claro/Azul, como a tela de login).
  useEffect(() => {
    aplicarTema(token ? user : null);
  }, [token, user]);

  // Sessão já aberta antes do tema existir (ou trocado em outro computador): busca o tema gravado no usuário.
  useEffect(() => {
    if (!token) return;
    fetchMe()
      .then((me) => {
        if (!me?.tema_modo) return;
        updateUser({ tema_modo: me.tema_modo, tema_destaque: me.tema_destaque });
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Troca do tema no menu Aparência: aplica na hora e grava no usuário.
  const atualizarTema = useCallback(
    async (tema) => {
      updateUser(tema);
      const salvo = await updateTema(tema);
      updateUser(salvo);
    },
    [updateUser]
  );

  return (
    <AuthContext.Provider
      value={{ user, token, login, logout, updateUser, atualizarTema, isAuthenticated: Boolean(token) }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}
