const pool = require('../../config/db');
const dfcMascaras = require('../dfc-mascaras/dfcMascaras.service');
const { regrasParcela } = require('../dfc-mascaras/regrasParcela');

const ORIGEM = 'HORIZON_ORCAMENTO_INFORMADO';
const MAX_MESES = 240;
// Tipo de parcela (03/12/2026): '' = conta do plano de contas com Origem Projeção HORIZON - INFORMADO; preenchido =
// um tipo de parcela escolhido numa máscara (aba Máscaras) com Detalhamento "Tipo de parcela" — a conta é a que a
// máscara assume, e o valor digitado SUBSTITUI o da integração (Projeção CEF / Aging) naquele centro × conta × tipo
// × mês (dfc-orcamento). No tipo, 0 fica gravado (zerado); null limpa (volta ao valor da integração).
const tipoDe = (v) => String(v ?? '').trim();
const gravavel = (valor, tipo) => (tipo ? (valor === undefined ? null : valor) : valor === 0 ? null : valor);

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// 'AAAA-MM' de cada mês entre os dois, inclusive.
function mesesEntre(de, ate) {
  const meses = [];
  let [ano, mes] = de.split('-').map(Number);
  const [anoFim, mesFim] = ate.split('-').map(Number);
  while ((ano < anoFim || (ano === anoFim && mes <= mesFim)) && meses.length <= MAX_MESES) {
    meses.push(`${ano}-${String(mes).padStart(2, '0')}`);
    mes += 1;
    if (mes > 12) {
      mes = 1;
      ano += 1;
    }
  }
  return meses;
}

// Valores informados da empresa: [{ centro_id, sienge_id, tipo_parcela, mes: 'AAAA-MM', valor }]. Linha com valor
// NULL = valor limpo (fica guardada só pra o log saber quem limpou) — não entra.
async function list(empresaId) {
  const { rows } = await pool.query(
    `SELECT centro_id, sienge_id, tipo_parcela, to_char(mes, 'YYYY-MM') AS mes, valor
       FROM dfc_orcamento_informado WHERE empresa_id = $1 AND valor IS NOT NULL`,
    [empresaId]
  );
  return rows.map((r) => ({ ...r, valor: Number(r.valor) }));
}

// Só aceita valor em centro com "Projeta DFC" e: sem tipo de parcela, em conta com Origem Projeção "HORIZON -
// INFORMADO" (e "Projeta DFC" marcado) no plano que o centro usa — o próprio, se tiver, senão o Global — e que não
// seja assumida por máscaras por tipo de parcela; com tipo, num tipo escolhido numa máscara que assume a conta. `regras` (regrasParcela das máscaras) pode vir pronta, pra conferir vários de uma vez.
async function exigirContaInformada(empresaId, centroId, siengeId, tipo = '', regras = null) {
  const { rows: centro } = await pool.query(
    'SELECT projeta_dfc FROM centros_custo_sienge WHERE empresa_id = $1 AND sienge_id = $2',
    [empresaId, centroId]
  );
  if (!centro[0]) throw erro(404, 'Centro de custo não encontrado nesta empresa.');
  if (!centro[0].projeta_dfc) throw erro(400, 'Centro de custo sem "Projeta DFC" (aba Centros Custos).');

  const r = regras || regrasParcela(await dfcMascaras.list(empresaId));
  if (tipo) {
    if (!r.tipoEditavel(siengeId, tipo)) {
      throw erro(400, `O tipo de parcela ${tipo} não está escolhido em nenhuma máscara da conta ${siengeId} (aba Máscaras › Tipo parcelas).`);
    }
    return;
  }
  if (r.assumida(siengeId)) {
    throw erro(400, 'A conta é detalhada por tipo de parcela (aba Máscaras): informe o valor no tipo de parcela da máscara.');
  }

  const { rows: versao } = await pool.query(
    'SELECT 1 FROM dfc_plano_contas_versoes WHERE empresa_id = $1 AND centro_id = $2',
    [empresaId, centroId]
  );
  const { rows: conta } = versao[0]
    ? await pool.query(
        `SELECT origem_projecao, projeta_dfc FROM dfc_plano_contas_centro
          WHERE empresa_id = $1 AND centro_id = $2 AND sienge_id = $3`,
        [empresaId, centroId, siengeId]
      )
    : await pool.query('SELECT origem_projecao, projeta_dfc FROM dfc_plano_contas WHERE empresa_id = $1 AND sienge_id = $2', [
        empresaId,
        siengeId,
      ]);
  if (conta[0]?.origem_projecao !== ORIGEM || conta[0]?.projeta_dfc === false) {
    throw erro(400, 'Só dá pra informar valor em conta com Origem Projeção "HORIZON - INFORMADO" (aba Plano Contas).');
  }
}

// Grava (ou limpa, com valor null / 0 — no tipo de parcela, 0 fica gravado como zerado) o valor de um mês. Limpar grava NULL com quem limpou e quando
// (pro log de alterações da versão). Data do relógio da aplicação (o do Postgres da VPS é deslocado).
// Só vale no Orçamento depois de "Salvar Versão" (dfc-orcamento).
async function salvar(empresaId, { centro_id: centroId, sienge_id: siengeId, tipo_parcela: tipoBruto, mes, valor }, usuarioId) {
  const tipo = tipoDe(tipoBruto);
  await exigirContaInformada(empresaId, centroId, siengeId, tipo);
  const gravado = gravavel(valor, tipo);
  await pool.query(
    `INSERT INTO dfc_orcamento_informado (empresa_id, centro_id, sienge_id, tipo_parcela, mes, valor, usuario_id, atualizado_em, via)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'TELA')
     ON CONFLICT (empresa_id, centro_id, sienge_id, tipo_parcela, mes)
     DO UPDATE SET valor = EXCLUDED.valor, usuario_id = EXCLUDED.usuario_id, atualizado_em = EXCLUDED.atualizado_em, via = 'TELA'`,
    [empresaId, centroId, siengeId, tipo, `${mes}-01`, gravado, usuarioId, new Date()]
  );
  return { centro_id: centroId, sienge_id: siengeId, tipo_parcela: tipo, mes, valor: gravado };
}

// "Replicar valor até": grava `valor` em cada mês de `de` até `ate` (inclusive), por cima do que
// houver. Devolve os meses gravados. `via`: TELA (aba Orçamentos) ou MCP (Claude).
async function replicar(empresaId, { centro_id: centroId, sienge_id: siengeId, tipo_parcela: tipoBruto, de, ate, valor }, usuarioId, via = 'TELA') {
  if (ate < de) throw erro(400, 'A data final precisa ser igual ou depois do mês de origem.');
  const meses = mesesEntre(de, ate);
  if (meses.length > MAX_MESES) throw erro(400, `Replique no máximo ${MAX_MESES} meses de uma vez.`);
  const tipo = tipoDe(tipoBruto);
  await exigirContaInformada(empresaId, centroId, siengeId, tipo);
  await pool.query(
    `INSERT INTO dfc_orcamento_informado (empresa_id, centro_id, sienge_id, tipo_parcela, mes, valor, usuario_id, atualizado_em, via)
     SELECT $1, $2, $3, $9, (m || '-01')::date, $5, $6, $7, $8 FROM unnest($4::text[]) AS m
     ON CONFLICT (empresa_id, centro_id, sienge_id, tipo_parcela, mes)
     DO UPDATE SET valor = EXCLUDED.valor, usuario_id = EXCLUDED.usuario_id, atualizado_em = EXCLUDED.atualizado_em, via = EXCLUDED.via`,
    [empresaId, centroId, siengeId, meses, valor, usuarioId, new Date(), via, tipo]
  );
  return { centro_id: centroId, sienge_id: siengeId, tipo_parcela: tipo, meses, valor };
}

// Contas onde dá pra informar valor (conector MCP "DFC CONSTRUTORAS (ALTERA ORÇAMENTO)" e Planilha Orçamentária):
// centros com "Projeta DFC" × contas com Origem Projeção "HORIZON - INFORMADO" e "Projeta DFC" no plano do centro
// (o próprio, se tiver versão, senão o Global) — `tipo_parcela` '' — e, em cada centro, os tipos de parcela escolhidos
// nas máscaras por tipo de parcela (conta assumida pela máscara; `mascara_id`, `tipo_nome`) — o digitado neles
// substitui o valor da integração. A conta assumida não entra pelo plano. `centroIds` vazio = todos os centros.
async function contasInformadas(empresaId, centroIds = []) {
  const regras = regrasParcela(await dfcMascaras.list(empresaId));
  const { rows: doPlano } = await pool.query(
    `WITH centros AS (
       SELECT c.sienge_id, c.name,
              EXISTS (SELECT 1 FROM dfc_plano_contas_versoes v WHERE v.empresa_id = c.empresa_id AND v.centro_id = c.sienge_id) AS proprio
         FROM centros_custo_sienge c
        WHERE c.empresa_id = $1 AND c.projeta_dfc AND (cardinality($2::int[]) = 0 OR c.sienge_id = ANY($2::int[]))
     )
     SELECT c.sienge_id AS centro_id, c.name AS centro, p.sienge_id, n.name AS natureza
       FROM centros c
       JOIN LATERAL (
         SELECT pc.sienge_id FROM dfc_plano_contas_centro pc
          WHERE c.proprio AND pc.empresa_id = $1 AND pc.centro_id = c.sienge_id AND pc.origem_projecao = $3 AND pc.projeta_dfc IS NOT FALSE
         UNION ALL
         SELECT pg.sienge_id FROM dfc_plano_contas pg
          WHERE NOT c.proprio AND pg.empresa_id = $1 AND pg.origem_projecao = $3 AND pg.projeta_dfc IS NOT FALSE
       ) p ON true
       LEFT JOIN planos_financeiros_sienge n ON n.empresa_id = $1 AND n.sienge_id = p.sienge_id
      ORDER BY c.name, p.sienge_id`,
    [empresaId, centroIds, ORIGEM]
  );
  const rows = doPlano.filter((r) => !regras.assumida(r.sienge_id)).map((r) => ({ ...r, tipo_parcela: '' }));
  const comTipos = regras.todas.filter((m) => m.tipos.length);
  if (!comTipos.length) return rows;

  const [{ rows: centros }, { rows: naturezas }, tipos] = await Promise.all([
    pool.query(
      `SELECT sienge_id, name FROM centros_custo_sienge
        WHERE empresa_id = $1 AND projeta_dfc AND (cardinality($2::int[]) = 0 OR sienge_id = ANY($2::int[]))`,
      [empresaId, centroIds]
    ),
    pool.query('SELECT sienge_id, name FROM planos_financeiros_sienge WHERE empresa_id = $1 AND sienge_id = ANY($2::int[])', [
      empresaId,
      comTipos.map((m) => m.conta),
    ]),
    dfcMascaras.tiposParcela(empresaId),
  ]);
  const natureza = new Map(naturezas.map((n) => [n.sienge_id, n.name]));
  const nomeTipo = new Map(tipos.map((t) => [t.sigla, t.nome]));
  centros.forEach((c) =>
    comTipos.forEach((m) =>
      m.tipos.forEach((tipo) =>
        rows.push({
          centro_id: c.sienge_id,
          centro: c.name,
          sienge_id: m.conta,
          natureza: natureza.get(m.conta) || null,
          tipo_parcela: tipo,
          tipo_nome: nomeTipo.get(tipo) || null,
          mascara_id: m.mascaraId,
        })
      )
    )
  );
  return rows.sort(
    (a, b) =>
      a.centro.localeCompare(b.centro, 'pt-BR') ||
      String(a.sienge_id).localeCompare(String(b.sienge_id)) ||
      a.tipo_parcela.localeCompare(b.tipo_parcela)
  );
}

// Grava vários valores de uma vez, tudo ou nada: confere cada centro × conta (× tipo de parcela) antes e devolve o
// valor anterior (digitado, ainda não salvo em versão) e o novo. Valor 0 ou null limpa (no tipo de parcela, 0 zera e
// null volta ao valor da integração). `via`: MCP (Claude) ou
// PLANILHA (Planilha Orçamentária).
async function gravarVarios(empresaId, itensBrutos, usuarioId, via = 'MCP') {
  const itens = itensBrutos.map((it) => ({ ...it, tipo_parcela: tipoDe(it.tipo_parcela) }));
  const regras = regrasParcela(await dfcMascaras.list(empresaId));
  const conferidos = new Set();
  for (const it of itens) {
    const k = `${it.centro_id}|${it.sienge_id}|${it.tipo_parcela}`;
    if (conferidos.has(k)) continue;
    await exigirContaInformada(empresaId, it.centro_id, it.sienge_id, it.tipo_parcela, regras);
    conferidos.add(k);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: antes } = await client.query(
      `SELECT i.centro_id, i.sienge_id, i.tipo_parcela, to_char(i.mes, 'YYYY-MM') AS mes, i.valor
         FROM dfc_orcamento_informado i
         JOIN json_to_recordset($2::json) AS x(centro_id int, sienge_id int, tipo_parcela text, mes text)
           ON i.centro_id = x.centro_id AND i.sienge_id = x.sienge_id AND i.tipo_parcela = x.tipo_parcela
          AND i.mes = (x.mes || '-01')::date
        WHERE i.empresa_id = $1`,
      [empresaId, JSON.stringify(itens)]
    );
    const chave = (r) => `${r.centro_id}|${r.sienge_id}|${r.tipo_parcela}|${r.mes}`;
    const anterior = new Map(antes.map((r) => [chave(r), r.valor === null ? null : Number(r.valor)]));
    const gravar = itens.map((it) => ({ ...it, valor: gravavel(it.valor, it.tipo_parcela) }));
    await client.query(
      `INSERT INTO dfc_orcamento_informado (empresa_id, centro_id, sienge_id, tipo_parcela, mes, valor, usuario_id, atualizado_em, via)
       SELECT $1, x.centro_id, x.sienge_id, x.tipo_parcela, (x.mes || '-01')::date, x.valor, $3, $4, $5
         FROM json_to_recordset($2::json) AS x(centro_id int, sienge_id int, tipo_parcela text, mes text, valor numeric)
       ON CONFLICT (empresa_id, centro_id, sienge_id, tipo_parcela, mes)
       DO UPDATE SET valor = EXCLUDED.valor, usuario_id = EXCLUDED.usuario_id, atualizado_em = EXCLUDED.atualizado_em, via = EXCLUDED.via`,
      [empresaId, JSON.stringify(gravar), usuarioId, new Date(), via]
    );
    await client.query('COMMIT');
    return gravar.map((it) => ({ ...it, anterior: anterior.get(chave(it)) ?? null }));
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { ORIGEM, list, salvar, replicar, contasInformadas, gravarVarios, mesesEntre };
