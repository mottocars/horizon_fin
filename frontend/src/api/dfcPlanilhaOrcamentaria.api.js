import http from './http';
import { exportarArquivo, executarTrabalho } from './exportacoes.api';

// Planilha Orçamentária do DFC Construtoras (aba Orçamentos): layout para baixar e importação na
// Nova versão (backend dfc-planilha-orcamentaria).

// Layout (.xlsx travado) -> { blob, nome }. `periodo` = { inicio, fim } ('AAAA-MM'): Data início / Data fim da aba
// Orçamentos — os meses da planilha, em todos os centros. Sem limite de linhas: gerado na fila das exportações
// (processo separado, prioridade baixa — exportacoes.api.js).
export function baixarLayoutOrcamento(empresaId, periodo = {}, aoMudar) {
  return exportarArquivo(
    () => http.get(`/dfc-planilha-orcamentaria/${empresaId}/layout`, { params: periodo }),
    'Planilha Orçamentária.xlsx',
    aoMudar
  );
}

// Importa o arquivo: sem `aplicar`, só a prévia ({ resumo, erros, mudancas }); com `aplicar`, grava. Também na fila
// das exportações (lê todas as linhas, de todas as abas "Orçamento").
export function importarPlanilhaOrcamentaria(empresaId, arquivo, aplicar = false, aoMudar) {
  const formData = new FormData();
  formData.append('arquivo', arquivo);
  return executarTrabalho(
    () =>
      http.post(`/dfc-planilha-orcamentaria/${empresaId}/importar`, formData, {
        params: aplicar ? { aplicar: 1 } : undefined,
        headers: { 'Content-Type': 'multipart/form-data' },
      }),
    aoMudar
  );
}

// Última importação (situação da base na janela Nova versão).
export function getSituacaoPlanilhaOrcamentaria(empresaId) {
  return http.get(`/dfc-planilha-orcamentaria/${empresaId}/situacao`).then((res) => res.data);
}
