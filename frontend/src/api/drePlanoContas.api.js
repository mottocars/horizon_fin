import http from './http';

// `plano`: { centroId } = o plano próprio do centro, { grupoId } = um plano agrupador (vários centros),
// {} ou null = o Global.
const paramsPlano = (plano) => (plano?.grupoId ? { grupo: plano.grupoId } : plano?.centroId ? { centro: plano.centroId } : {});

// Mesmo esquema de dfcPlanoContas.api.js. `centroId` (opcional) em todas: a versão própria do plano
// daquele centro de custo; sem ele, o plano Global (vale pra todos os centros sem versão própria).

// Máscara DRE e Origem Projeção das contas: [{ sienge_id, mascara_id, nao_entra, origem_projecao }]
// (nao_entra = "NÃO ENTRA NA DRE", com mascara_id null). Conta ausente = sem máscara e sem origem.
export function listClassificacoesPlanoDre(empresaId, plano = null) {
  return http
    .get(`/dre-plano-contas/${empresaId}`, { params: paramsPlano(plano) })
    .then((res) => res.data);
}

// `mascaraId` null limpa a classificação da conta; `naoEntra` grava "NÃO ENTRA NA DRE".
export function updateClassificacaoPlanoDre(empresaId, siengeId, mascaraId, { centroId = null, grupoId = null, naoEntra = false } = {}) {
  return http
    .put(`/dre-plano-contas/${empresaId}/${siengeId}`, { mascara_id: mascaraId, nao_entra: naoEntra, centro: centroId, grupo: grupoId })
    .then((res) => res.data);
}

// Origem Projeção da conta (`origem` null limpa) — não mexe na Máscara DRE.
export function updateOrigemPlanoDre(empresaId, siengeId, origem, { centroId = null, grupoId = null } = {}) {
  return http
    .put(`/dre-plano-contas/${empresaId}/${siengeId}`, { origem_projecao: origem, centro: centroId, grupo: grupoId })
    .then((res) => res.data);
}

// DE-PARA (troca em massa no plano aberto). `de`: { mascara, origem } com 'qualquer' | 'vazio' | valor (máscara
// também 'nao_entra'); `para`: { mascara, origem } com 'manter' | 'vazio' | valor (máscara também 'nao_entra').
// Devolve { alteradas }.
export function deParaPlanoDre(empresaId, { de, para }, { centroId = null, grupoId = null } = {}) {
  return http
    .post(`/dre-plano-contas/${empresaId}/de-para`, { de, para, centro: centroId, grupo: grupoId })
    .then((res) => res.data);
}

// Centros com versão própria do plano: [{ centro_id, name, criado_em, criado_por }].
export function listVersoesPlanoDre(empresaId) {
  return http.get(`/dre-plano-contas/${empresaId}/versoes`).then((res) => res.data);
}

// Exclui a versão do centro — ele volta a seguir o Global.
export function excluirVersaoPlanoDre(empresaId, centroId) {
  return http.delete(`/dre-plano-contas/${empresaId}/versoes/${centroId}`).then((res) => res.data);
}

// Exportar Excel: o .xlsx espelho da tabela do plano aberto (sem `centroId` = Global). Devolve
// { blob, nome } (nome do arquivo vindo do Content-Disposition).
export function exportarPlanoDreExcel(empresaId, plano = null) {
  return http
    .get(`/dre-plano-contas/${empresaId}/excel`, { params: paramsPlano(plano), responseType: 'blob' })
    .then((res) => {
      const cabecalho = res.headers['content-disposition'] || '';
      const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(cabecalho);
      return { blob: res.data, nome: utf8 ? decodeURIComponent(utf8[1]) : 'Plano de Contas DRE.xlsx' };
    });
}

// Resumo pros cards da aba Plano de Contas: { analiticas, global: { com_mascara, com_origem,
// centros_seguindo, atualizado_em }, versoes: [{ centro_id, name, natureza, criado_em, criado_por,
// com_mascara, com_origem, atualizado_em }] }.
export function resumoPlanosDre(empresaId) {
  return http.get(`/dre-plano-contas/${empresaId}/resumo`).then((res) => res.data);
}

// Planos agrupadores (vários centros num plano com nome): [{ id, nome, criado_em, criado_por, centros: [{ centro_id, name }] }].
export function listGruposPlanoDre(empresaId) {
  return http.get(`/dre-plano-contas/${empresaId}/grupos`).then((res) => res.data);
}

// Cria o agrupador. `copiarDe`: como no plano próprio ('global', 'branco', id do centro ou 'g<id>').
export function criarGrupoPlanoDre(empresaId, { nome, centros, copiarDe }) {
  return http
    .post(`/dre-plano-contas/${empresaId}/grupos`, { nome, centros, copiar_de: copiarDe })
    .then((res) => res.data);
}

// Renomeia e troca os centros (quem sai volta ao Global; quem entra recebe o plano do agrupador).
export function editarGrupoPlanoDre(empresaId, grupoId, { nome, centros }) {
  return http.put(`/dre-plano-contas/${empresaId}/grupos/${grupoId}`, { nome, centros }).then((res) => res.data);
}

// Exclui o agrupador — os centros dele voltam a seguir o Global.
export function excluirGrupoPlanoDre(empresaId, grupoId) {
  return http.delete(`/dre-plano-contas/${empresaId}/grupos/${grupoId}`).then((res) => res.data);
}
