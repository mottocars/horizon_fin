import http from './http';

// Valores informados à mão no Orçamento (contas com Origem Projeção "HORIZON - INFORMADO"):
// [{ centro_id, sienge_id, tipo_parcela, mes: 'AAAA-MM', valor }]. `tipo_parcela` '' = conta do plano de contas;
// preenchido = tipo de parcela de uma máscara por tipo de parcela com Tipo Projeção "HORIZON - INFORMADO".
export function listOrcamentoInformadoDfc(empresaId) {
  return http.get(`/dfc-orcamento-informado/${empresaId}`).then((res) => res.data);
}

// Grava o valor de um mês; `valor` null (ou 0) apaga.
export function salvarOrcamentoInformadoDfc(empresaId, { centroId, siengeId, tipoParcela = '', mes, valor }) {
  return http
    .put(`/dfc-orcamento-informado/${empresaId}`, { centro_id: centroId, sienge_id: siengeId, tipo_parcela: tipoParcela, mes, valor })
    .then((res) => res.data);
}

// "Replicar valor até": grava `valor` de `de` até `ate` ('AAAA-MM', inclusive). Devolve { meses }.
export function replicarOrcamentoInformadoDfc(empresaId, { centroId, siengeId, tipoParcela = '', de, ate, valor }) {
  return http
    .post(`/dfc-orcamento-informado/${empresaId}/replicar`, {
      centro_id: centroId,
      sienge_id: siengeId,
      tipo_parcela: tipoParcela,
      de,
      ate,
      valor,
    })
    .then((res) => res.data);
}
