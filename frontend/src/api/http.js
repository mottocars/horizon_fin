import axios from 'axios';

const http = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
});

http.interceptors.request.use((config) => {
  const token = localStorage.getItem('horizon_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  // Marca as chamadas feitas pelas telas do sistema — o backend alerta (Métricas de Uso +
  // WhatsApp) quando o token é usado sem ela (console, extensão, script). E avisa quando o
  // navegador está sendo controlado por Selenium/Playwright/Puppeteer (ver
  // backend/src/utils/clienteHttp.js).
  config.headers['X-Horizon-App'] = '1';
  if (navigator.webdriver) config.headers['X-Horizon-Webdriver'] = '1';
  // Versões da DRE (backend/src/modules/dre-versoes/contexto.js): os dashboards leem a DRE publicada (a última
  // versão salva); na DRE Construtoras, `?versao=N` na URL é o "visualizar" da aba Versões — a tela inteira
  // como era naquela versão. Sem o cabeçalho, o backend usa a versão aberta (ou a última salva).
  const caminho = window.location.pathname;
  if (caminho.startsWith('/dashboards')) {
    config.headers['X-Dre-Versao'] = 'publicada';
  } else if (caminho === '/operacoes/dre-gerencial') {
    const versao = new URLSearchParams(window.location.search).get('versao');
    if (versao && /^\d+$/.test(versao)) config.headers['X-Dre-Versao'] = versao;
  }
  // Versões da DFC (backend/src/modules/dfc-versoes/contexto.js): o dashboard Econômico Financeiro (Fluxo de Caixa)
  // lê a DFC publicada (a última versão aprovada); na DFC Construtoras, `?versao=N` é o "visualizar" da aba Versões.
  // Os outros dashboards (ex.: Obra 360º, que lê os Avanços da DFC) seguem sem o cabeçalho.
  if (caminho.startsWith('/dashboards/economico-financeiro')) {
    config.headers['X-Dfc-Versao'] = 'publicada';
  } else if (caminho === '/operacoes/dfc-construtoras') {
    const versao = new URLSearchParams(window.location.search).get('versao');
    if (versao && /^\d+$/.test(versao)) config.headers['X-Dfc-Versao'] = versao;
  }
  return config;
});

function limparSessaoEIrParaLogin() {
  localStorage.removeItem('horizon_token');
  localStorage.removeItem('horizon_refresh_token');
  localStorage.removeItem('horizon_user');
  if (window.location.pathname !== '/login') {
    window.location.href = '/login';
  }
}

let refreshEmAndamento = null;

function renovarToken() {
  if (!refreshEmAndamento) {
    const refreshToken = localStorage.getItem('horizon_refresh_token');
    if (!refreshToken) {
      refreshEmAndamento = Promise.reject(new Error('Sem refresh token.'));
    } else {
      refreshEmAndamento = http
        .post('/auth/refresh', { refreshToken })
        .then((res) => {
          localStorage.setItem('horizon_token', res.data.token);
          return res.data.token;
        });
    }
    refreshEmAndamento.finally(() => {
      refreshEmAndamento = null;
    });
  }
  return refreshEmAndamento;
}

http.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { config, response } = error;
    const isAuthEndpoint = config?.url?.includes('/auth/');

    // 413: o arquivo enviado passou do limite do Nginx (a resposta é HTML, sem mensagem) — as telas mostravam só
    // "Não foi possível…". Aqui vira uma mensagem que explica (lida em err.response.data.message).
    if (response?.status === 413) {
      response.data = { message: 'O arquivo é grande demais para o servidor aceitar. Avise o suporte para aumentar o limite de envio.' };
      return Promise.reject(error);
    }

    if (response?.status !== 401 || !config || config._retry || isAuthEndpoint) {
      if (response?.status === 401 && isAuthEndpoint) {
        limparSessaoEIrParaLogin();
      }
      return Promise.reject(error);
    }

    config._retry = true;
    try {
      const novoToken = await renovarToken();
      config.headers.Authorization = `Bearer ${novoToken}`;
      return http(config);
    } catch {
      limparSessaoEIrParaLogin();
      return Promise.reject(error);
    }
  }
);

export default http;
