import http from './http';
import { exportarArquivo } from './exportacoes.api';

// Exportação Excel da aba DFC (backend dfc-exportacao): o .xlsx do que está filtrado — `inicio` /
// `fim` 'AAAA-MM', `centros` ids (vazio = todos). Sem limite de período: gerado na fila das exportações (processo
// separado, prioridade baixa — exportacoes.api.js). Devolve { blob, nome }.
export function exportarExcelDfc(empresaId, { inicio, fim, centros = [], versao = null }, aoMudar) {
  return exportarArquivo(
    () => http.get(`/dfc-exportacao/${empresaId}/excel`, { params: { inicio, fim, centros: centros.join(','), ...(versao ? { versao } : {}) } }),
    'fluxo-de-caixa.xlsx',
    aoMudar
  );
}
