import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { autorizarOidc } from '../../api/parceiros.api';
import Carregamento from '../../components/Carregamento';

// Chave do sessionStorage com a página para voltar depois do login (lida em Login.jsx).
export const CHAVE_VOLTAR_LOGIN = 'horizon_voltar_apos_login';

// /oauth/authorize — authorization_endpoint do Login com Horizon (OIDC) dos parceiros (ver
// backend/src/modules/parceiros/oidc.js). O sistema do parceiro manda o navegador para cá; com o
// usuário logado, o backend gera o code e esta página devolve o usuário ao callback do parceiro na
// hora, sem pergunta nenhuma. Sem login: vai ao login do Horizon e volta para cá.
// Enquanto conecta (pedido do usuário, 02/12/2026): o Carregamento do sistema com a abertura (logo do
// Horizon → fumaça → anel) no lugar do card "Horizon / Conectando ao …" — e a volta ao parceiro espera a
// abertura terminar (~2,7 s), no máximo 3 s depois da resposta (trava por relógio — em iframe oculto o laço de
// desenho pausa); os quadros são pré-baixados em /aplicativos/:id (AplicativoPage) e esperados até 1,5 s.
const LIMITE_ESPERA = 3000; // ms, depois da resposta do servidor

export default function OAuthAutorizarPage() {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [erro, setErro] = useState('');
  const [aplicativo, setAplicativo] = useState('');
  const [destino, setDestino] = useState(null); // callback do parceiro, já com o code
  const [aberturaPronta, setAberturaPronta] = useState(false);
  const pedido = useRef(false);

  useEffect(() => {
    if (!destino) return undefined;
    if (aberturaPronta) {
      window.location.replace(destino);
      return undefined;
    }
    // trava: nunca segura a conexão mais que isto depois da resposta, aconteça o que acontecer com a animação
    const t = window.setTimeout(() => window.location.replace(destino), LIMITE_ESPERA);
    return () => window.clearTimeout(t);
  }, [destino, aberturaPronta]);

  useEffect(() => {
    if (pedido.current) return;
    pedido.current = true;
    const voltar = `${window.location.pathname}${window.location.search}`;
    // Guardado antes da chamada: se a sessão tiver expirado, o http.js manda para o login sozinho.
    try {
      sessionStorage.setItem(CHAVE_VOLTAR_LOGIN, voltar);
    } catch {
      /* sem sessionStorage: depois do login cai na Home */
    }
    if (!isAuthenticated) {
      navigate('/login', { replace: true });
      return;
    }
    autorizarOidc(Object.fromEntries(new URLSearchParams(window.location.search)))
      .then((r) => {
        try {
          sessionStorage.removeItem(CHAVE_VOLTAR_LOGIN);
        } catch {
          /* nada */
        }
        setAplicativo(r.aplicativo || '');
        setDestino(r.redirect);
      })
      .catch((e) => {
        try {
          sessionStorage.removeItem(CHAVE_VOLTAR_LOGIN);
        } catch {
          /* nada */
        }
        setErro(e.response?.data?.message || 'Não foi possível conectar ao aplicativo. Tente de novo pela Loja de aplicativos.');
      });
  }, [isAuthenticated, navigate]);

  if (!erro) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-app-bg p-4">
        <Carregamento
          abertura
          tamanho={120}
          esperarAbertura={1500}
          rotulo={aplicativo ? `Conectando ao ${aplicativo}…` : 'Conectando…'}
          aoTerminarAbertura={() => setAberturaPronta(true)}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-app-bg p-4">
      <div className="w-full max-w-sm rounded-card bg-white p-8 text-center shadow-card">
        <img src="/logomarca.svg" alt="Horizon" className="mx-auto mb-6 h-9 w-auto" />
        <span className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-amber-50 text-amber-600">
          <AlertTriangle size={20} />
        </span>
        <p className="text-sm font-semibold text-gray-900">Não foi possível conectar</p>
        <p className="mt-1 text-sm text-gray-500">{erro}</p>
        <button
          type="button"
          onClick={() => navigate('/loja-aplicativos', { replace: true })}
          className="mt-5 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-700"
        >
          Ir para a Loja de aplicativos
        </button>
      </div>
    </div>
  );
}
