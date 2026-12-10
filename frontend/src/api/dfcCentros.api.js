import http from './http';

export function listCentrosCustoDfc(empresaId) {
  return http.get(`/dfc-centros/${empresaId}`).then((res) => res.data);
}

// Contratos de empreendimento do extrato (Portal das Construtoras): [{ contrato, nome }].
export function listContratosCaixaDfc(empresaId) {
  return http.get(`/dfc-centros/${empresaId}/contratos-caixa`).then((res) => res.data);
}

// Projetos do Prevision (ao vivo da API do Prevision): [{ codigo, nome }].
export function listProjetosPrevisionDfc(empresaId) {
  return http.get(`/dfc-centros/${empresaId}/projetos-prevision`).then((res) => res.data);
}

// Exportar Excel da aba: agrupadores + centros (todas as situações), na ordem da aba. Devolve { blob, nome }.
export function exportarCentrosDfcExcel(empresaId) {
  return http.get(`/dfc-centros/${empresaId}/excel`, { responseType: 'blob' }).then((res) => {
    const cabecalho = res.headers['content-disposition'] || '';
    const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(cabecalho);
    return { blob: res.data, nome: utf8 ? decodeURIComponent(utf8[1]) : 'Centros de Custo DFC.xlsx' };
  });
}

export function updateCentroCustoDfc(empresaId, siengeId, { natureza, projeta_dfc, codigo_contrato_caixa, codigo_prevision }) {
  return http
    .put(`/dfc-centros/${empresaId}/${siengeId}`, { natureza, projeta_dfc, codigo_contrato_caixa, codigo_prevision })
    .then((res) => res.data);
}

// Agrupadores da DFC (próprios da DFC, independentes dos da DRE): [{ id, nome, projeta_dfc, centros: [ids] }].
export function listAgrupadoresDfc(empresaId) {
  return http.get(`/dfc-centros/${empresaId}/agrupadores`).then((res) => res.data);
}

export function criarAgrupadorDfc(empresaId, nome) {
  return http.post(`/dfc-centros/${empresaId}/agrupadores`, { nome }).then((res) => res.data);
}

// `patch`: { nome?, projeta_dfc? } — o Projeta DFC vale pra todos os centros dele.
export function atualizarAgrupadorDfc(empresaId, agrupadorId, patch) {
  return http.put(`/dfc-centros/${empresaId}/agrupadores/${agrupadorId}`, patch).then((res) => res.data);
}

export function excluirAgrupadorDfc(empresaId, agrupadorId) {
  return http.delete(`/dfc-centros/${empresaId}/agrupadores/${agrupadorId}`).then((res) => res.data);
}

// Põe o centro no agrupador (null = tira). Devolve { centros, agrupadores }.
export function moverCentroDfc(empresaId, siengeId, agrupadorId) {
  return http.put(`/dfc-centros/${empresaId}/${siengeId}/agrupador`, { agrupador_id: agrupadorId }).then((res) => res.data);
}

// Escolhas da janela do plano agrupador (aba Plano Contas): cada agrupador e cada centro solto com Projeta DFC —
// [{ chave, name, agrupador (nome ou null), centros: [ids], membros: [{ id, nome, rotulo }] }].
export function listUnidadesDfc(empresaId) {
  return http.get(`/dfc-centros/${empresaId}/unidades`).then((res) => res.data);
}

// Ordem livre da aba Centros Custos (arrastando centros e agrupadores): `ordem` = todos os sienge_id na ordem da
// tela; `movido` = o que foi arrastado (só pro carimbo da versão). Devolve os centros na ordem nova.
export function reordenarCentrosCustoDfc(empresaId, ordem, movido) {
  return http.put(`/dfc-centros/${empresaId}/ordem`, { ordem, movido }).then((res) => res.data);
}
