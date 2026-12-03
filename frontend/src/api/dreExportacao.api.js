import http from './http';
import { exportarArquivo } from './exportacoes.api';

// Exportação de auditoria da DRE (backend dre-exportacao): o .xlsx com a DRE recalculada em fórmulas, a
// memória de cálculo, as POCs e as bases do que está filtrado na aba DRE — `de` / `ate` 'AAAA-MM-DD',
// `centros` ids (vazio = todos com "Realiza DRE"). `projecao`: { fonte: 'versao', versao } (número; sem
// ele, a última salva) ou { fonte: 'atual' } (rascunhos + última versão, só no Operações) — a projeção
// que entra no Excel (colunas Projetado / Desvio % e as abas da projeção). Gerado na fila das exportações (processo
// separado, prioridade baixa, sem tempo máximo — exportacoes.api.js). Devolve { blob, nome }.
export function exportarExcelDre(empresaId, { de, ate, centros = [], projecao = { fonte: 'versao' } }, aoMudar) {
  return exportarArquivo(
    () =>
      http.get(`/dre-exportacao/${empresaId}/excel`, {
        params: {
          de,
          ate,
          centros: centros.join(','),
          projecao: projecao.fonte === 'atual' ? 'atual' : 'versao',
          ...(projecao.fonte !== 'atual' && projecao.versao ? { versao: projecao.versao } : {}),
        },
      }),
    'dre-auditoria.xlsx',
    aoMudar
  );
}
