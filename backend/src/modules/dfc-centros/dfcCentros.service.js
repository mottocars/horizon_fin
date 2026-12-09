const pool = require('../../config/db');

const COLUNAS = `sienge_id, name, apelido, status, natureza, projeta_dfc, codigo_contrato_caixa, codigo_prevision,
  (SELECT ac.agrupador_id FROM dfc_agrupadores_centros ac
    WHERE ac.empresa_id = centros_custo_sienge.empresa_id AND ac.centro_id = centros_custo_sienge.sienge_id) AS agrupador_id`;

// Ordem da aba: a do usuário (dfc_ordem — arrastando, pedido de 09/12/2026); os nunca ordenados depois, pelo
// código como texto (a ordem de antes, a mesma de Cadastros > Centros de Custos).
const ORDEM = 'dfc_ordem ASC NULLS LAST, sienge_id::text ASC';

// Todos os centros de custo da empresa (ativos e inativos), na ordem da aba. `agrupador_id`: o agrupador da DFC
// em que o centro está (dfc-agrupadores) ou null.
async function list(empresaId) {
  const { rows } = await pool.query(`SELECT ${COLUNAS} FROM centros_custo_sienge WHERE empresa_id = $1 ORDER BY ${ORDEM}`, [empresaId]);
  return rows;
}

// `ordem`: os sienge_id na nova ordem (a lista inteira da aba, com os centros de cada agrupador juntos). Centro da
// empresa que não vier na lista volta a ficar sem ordem (depois dos ordenados). Devolve a lista na ordem nova.
async function reordenar(empresaId, ordem) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT sienge_id FROM centros_custo_sienge WHERE empresa_id = $1', [empresaId]);
    const existentes = new Set(rows.map((r) => Number(r.sienge_id)));
    const lista = [...new Set(ordem.map(Number))];
    if (lista.some((id) => !existentes.has(id))) {
      const e = new Error('Centro de custo não encontrado nesta empresa.');
      e.status = 400;
      e.expose = true;
      throw e;
    }
    await client.query('UPDATE centros_custo_sienge SET dfc_ordem = NULL WHERE empresa_id = $1 AND NOT (sienge_id = ANY($2::int[]))', [
      empresaId,
      lista,
    ]);
    await client.query(
      `UPDATE centros_custo_sienge c SET dfc_ordem = o.posicao - 1
         FROM unnest($2::int[]) WITH ORDINALITY AS o(sienge_id, posicao)
        WHERE c.empresa_id = $1 AND c.sienge_id = o.sienge_id AND c.dfc_ordem IS DISTINCT FROM o.posicao - 1`,
      [empresaId, lista]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return list(empresaId);
}

// Contratos de empreendimento importados no Portal das Construtoras (arquivo "extrato" — a aba
// Unidades traz o contrato do empreendimento; ver extrato.service.js), com o nome do
// empreendimento, pra combobox "Contrato Caixa".
async function listContratosCaixa(empresaId) {
  const { rows } = await pool.query(
    `SELECT contrato_empreendimento AS contrato, MAX(nome_empreendimento) AS nome
       FROM extrato_empreendimentos
      WHERE empresa_id = $1
      GROUP BY contrato_empreendimento
      ORDER BY contrato_empreendimento ASC`,
    [empresaId]
  );
  return rows;
}

async function update(
  empresaId,
  siengeId,
  { natureza, projeta_dfc: projetaDfc, codigo_contrato_caixa: contrato, codigo_prevision: prevision }
) {
  const { rows } = await pool.query(
    `UPDATE centros_custo_sienge
        SET natureza = $3, projeta_dfc = $4, codigo_contrato_caixa = $5, codigo_prevision = $6
      WHERE empresa_id = $1 AND sienge_id = $2
      RETURNING ${COLUNAS}`,
    [empresaId, siengeId, natureza, projetaDfc, contrato, prevision]
  );
  return rows[0] || null;
}

module.exports = { list, listContratosCaixa, update, reordenar, ORDEM };
