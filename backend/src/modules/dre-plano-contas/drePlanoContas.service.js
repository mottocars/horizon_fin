const pool = require('../../config/db');

// Operações > DRE Gerencial > Plano de Contas: mesmo esquema de dfc-plano-contas/dfcPlanoContas.service.js
// (plano Global + planos próprios por centro de custo + planos agrupadores): cada conta guarda a Máscara DRE
// (nível 2 de dre_mascaras) ou "NÃO ENTRA NA DRE" (nao_entra, sem máscara) e a Origem Projeção (de onde a aba
// Projeções tira os valores futuros — database/migrations/2026-11-05-dre-plano-contas-origem.sql).
// As duas são independentes; linha só existe pra conta com alguma delas — limpar as duas apaga.
//
// Plano agrupador (database/migrations/2026-12-01-plano-contas-grupos.sql): um plano com nome seguido por vários
// centros. A classificação dele fica em dre_plano_contas_grupo_contas e é REPLICADA na versão de cada centro dele
// (dre_plano_contas_versoes.grupo_id + dre_plano_contas_centro) — o motor da DRE continua lendo o plano por
// centro. Cada centro segue um plano só: o próprio, um agrupador ou o Global.

// Origens Projeção da DRE (mesma lista do CHECK da migration e das opções da tela).
const ORIGENS_PROJECAO = ['NAO_POSSUI', 'HORIZON_ORCAMENTO_INFORMADO', 'SIENGE_ORCAMENTO_EMPRESARIAL', 'SIENGE_AGING'];
const CAMPOS = 'mascara_id, nao_entra, origem_projecao';

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// Qual plano: `{ centroId }` = o próprio do centro; `{ grupoId }` = um agrupador; nenhum = o Global.
// `tabela`/`filtro`/`chave`: onde fica a classificação; `coluna` = a coluna extra da chave (ou null no Global).
function alvo({ centroId = null, grupoId = null } = {}) {
  if (grupoId) {
    return {
      tabela: 'dre_plano_contas_grupo_contas',
      coluna: 'grupo_id',
      filtro: (t = '') => `${t}empresa_id = $1 AND ${t}grupo_id = $2`,
      chave: (empresaId) => [empresaId, grupoId],
    };
  }
  if (centroId) {
    return {
      tabela: 'dre_plano_contas_centro',
      coluna: 'centro_id',
      filtro: (t = '') => `${t}empresa_id = $1 AND ${t}centro_id = $2`,
      chave: (empresaId) => [empresaId, centroId],
    };
  }
  return { tabela: 'dre_plano_contas', coluna: null, filtro: (t = '') => `${t}empresa_id = $1`, chave: (empresaId) => [empresaId] };
}

// O plano tem de existir. `escrita`: o plano de um centro que segue um agrupador só muda pelo agrupador.
async function exigirPlano(db, empresaId, { centroId = null, grupoId = null } = {}, { escrita = false } = {}) {
  if (grupoId) {
    const { rows } = await db.query('SELECT 1 FROM dre_plano_contas_grupos WHERE empresa_id = $1 AND id = $2', [empresaId, grupoId]);
    if (!rows[0]) throw erro(404, 'Este plano agrupador não existe mais.');
    return;
  }
  if (!centroId) return;
  const { rows } = await db.query(
    `SELECT v.grupo_id, g.nome FROM dre_plano_contas_versoes v
       LEFT JOIN dre_plano_contas_grupos g ON g.empresa_id = v.empresa_id AND g.id = v.grupo_id
      WHERE v.empresa_id = $1 AND v.centro_id = $2`,
    [empresaId, centroId]
  );
  if (!rows[0]) throw erro(404, 'Este centro de custo não tem versão própria do plano de contas.');
  if (escrita && rows[0].grupo_id) throw erro(409, `Este centro segue o plano agrupador "${rows[0].nome}" — altere pelo agrupador.`);
}

// Copia a classificação do agrupador pras versões dos centros dele. `contas`: só essas contas (senão todas);
// `centros`: só esses centros (senão todos os do agrupador). Apaga e regrava — a versão do centro fica igual
// ao agrupador.
async function replicar(db, empresaId, grupoId, { contas = null, centros = null } = {}) {
  await db.query(
    `DELETE FROM dre_plano_contas_centro pc
      USING dre_plano_contas_versoes v
      WHERE v.empresa_id = $1 AND v.grupo_id = $2 AND pc.empresa_id = v.empresa_id AND pc.centro_id = v.centro_id
        AND ($3::int[] IS NULL OR pc.sienge_id = ANY($3::int[]))
        AND ($4::int[] IS NULL OR v.centro_id = ANY($4::int[]))`,
    [empresaId, grupoId, contas, centros]
  );
  await db.query(
    `INSERT INTO dre_plano_contas_centro (empresa_id, centro_id, sienge_id, ${CAMPOS})
     SELECT v.empresa_id, v.centro_id, g.sienge_id, g.mascara_id, g.nao_entra, g.origem_projecao
       FROM dre_plano_contas_versoes v
       JOIN dre_plano_contas_grupo_contas g ON g.empresa_id = v.empresa_id AND g.grupo_id = v.grupo_id
      WHERE v.empresa_id = $1 AND v.grupo_id = $2
        AND ($3::int[] IS NULL OR g.sienge_id = ANY($3::int[]))
        AND ($4::int[] IS NULL OR v.centro_id = ANY($4::int[]))`,
    [empresaId, grupoId, contas, centros]
  );
}

// De onde um plano novo começa (`copiarDe` já normalizado pelo controller): { tipo: 'global' | 'branco' |
// 'centro' | 'grupo', id }. Devolve o SELECT (sienge_id + CAMPOS) com o parâmetro da origem em $3, ou null
// (em branco). Recusa origem que não existe mais.
async function fonteCopia(db, empresaId, copiarDe) {
  if (copiarDe.tipo === 'branco') return null;
  if (copiarDe.tipo === 'global') return { sql: `SELECT sienge_id, ${CAMPOS} FROM dre_plano_contas WHERE empresa_id = $1`, params: [] };
  if (copiarDe.tipo === 'centro') {
    const { rows } = await db.query('SELECT 1 FROM dre_plano_contas_versoes WHERE empresa_id = $1 AND centro_id = $2', [empresaId, copiarDe.id]);
    if (!rows[0]) throw erro(400, 'O plano escolhido pra copiar não existe mais.');
    return { sql: `SELECT sienge_id, ${CAMPOS} FROM dre_plano_contas_centro WHERE empresa_id = $1 AND centro_id = $3`, params: [copiarDe.id] };
  }
  const { rows } = await db.query('SELECT 1 FROM dre_plano_contas_grupos WHERE empresa_id = $1 AND id = $2', [empresaId, copiarDe.id]);
  if (!rows[0]) throw erro(400, 'O plano escolhido pra copiar não existe mais.');
  return { sql: `SELECT sienge_id, ${CAMPOS} FROM dre_plano_contas_grupo_contas WHERE empresa_id = $1 AND grupo_id = $3`, params: [copiarDe.id] };
}

// Máscara DRE (ou nao_entra) e Origem Projeção das contas com alguma delas, no plano escolhido.
async function list(empresaId, plano = {}) {
  await exigirPlano(pool, empresaId, plano);
  const a = alvo(plano);
  const { rows } = await pool.query(`SELECT sienge_id, ${CAMPOS} FROM ${a.tabela} WHERE ${a.filtro()}`, a.chave(empresaId));
  return rows;
}

// Grava, no plano escolhido (Global, próprio do centro ou agrupador), o que vier em `patch` (o que não vier
// fica como está):
//   mascaraId / naoEntra — a Máscara DRE (só de nível 2 da mesma empresa), "NÃO ENTRA NA DRE" (naoEntra;
//                          a máscara é ignorada) ou limpa (mascaraId null sem naoEntra);
//   origem               — a Origem Projeção (ORIGENS_PROJECAO) ou null (limpa).
// Só conta analítica (tp_conta diferente de 'T'). Sem máscara, sem "não entra" e sem origem, a linha
// é apagada. No agrupador, a conta é replicada nos centros dele na mesma transação.
async function update(empresaId, siengeId, patch, plano = {}) {
  const { rows: conta } = await pool.query(
    'SELECT tp_conta FROM planos_financeiros_sienge WHERE empresa_id = $1 AND sienge_id = $2',
    [empresaId, siengeId]
  );
  if (!conta[0]) throw erro(404, 'Conta não encontrada no plano de contas desta empresa.');
  if (conta[0].tp_conta === 'T') throw erro(400, 'Conta totalizadora não recebe Máscara DRE nem Origem Projeção.');

  const mudaMascara = patch.mascaraId !== undefined || patch.naoEntra !== undefined;
  let mascaraId = patch.mascaraId ?? null;
  const naoEntra = Boolean(patch.naoEntra);
  if (patch.origem !== undefined && patch.origem !== null && !ORIGENS_PROJECAO.includes(patch.origem)) {
    throw erro(400, 'Origem Projeção inválida.');
  }
  if (naoEntra) mascaraId = null;
  else if (mudaMascara && mascaraId !== null) {
    const { rows: mascara } = await pool.query('SELECT parent_id FROM dre_mascaras WHERE id = $1 AND empresa_id = $2', [
      mascaraId,
      empresaId,
    ]);
    if (!mascara[0]) throw erro(400, 'Máscara DRE não encontrada nesta empresa.');
    if (mascara[0].parent_id === null) throw erro(400, 'Escolha uma máscara DRE de nível 2.');
  }

  const a = alvo(plano);
  const base = a.chave(empresaId); // [$1] ou [$1, $2]
  const n = base.length;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirPlano(client, empresaId, plano, { escrita: true });
    const { rows: atual } = await client.query(
      `SELECT ${CAMPOS} FROM ${a.tabela} WHERE ${a.filtro()} AND sienge_id = $${n + 1}`,
      [...base, siengeId]
    );
    const novo = {
      mascara_id: mudaMascara ? mascaraId : atual[0]?.mascara_id ?? null,
      nao_entra: mudaMascara ? naoEntra : atual[0]?.nao_entra ?? false,
      origem_projecao: patch.origem !== undefined ? patch.origem : atual[0]?.origem_projecao ?? null,
    };
    let salvo;
    if (novo.mascara_id === null && !novo.nao_entra && novo.origem_projecao === null) {
      await client.query(`DELETE FROM ${a.tabela} WHERE ${a.filtro()} AND sienge_id = $${n + 1}`, [...base, siengeId]);
      salvo = { sienge_id: siengeId, ...novo };
    } else {
      const colunas = a.coluna ? `empresa_id, ${a.coluna}, sienge_id` : 'empresa_id, sienge_id';
      const { rows } = await client.query(
        `INSERT INTO ${a.tabela} (${colunas}, ${CAMPOS})
         VALUES (${[...base.map((_, i) => `$${i + 1}`), `$${n + 1}`, `$${n + 2}`, `$${n + 3}`, `$${n + 4}`].join(', ')})
         ON CONFLICT (${colunas}) DO UPDATE
           SET mascara_id = EXCLUDED.mascara_id, nao_entra = EXCLUDED.nao_entra, origem_projecao = EXCLUDED.origem_projecao
         RETURNING sienge_id, ${CAMPOS}`,
        [...base, siengeId, novo.mascara_id, novo.nao_entra, novo.origem_projecao]
      );
      salvo = rows[0];
    }
    if (plano.grupoId) await replicar(client, empresaId, plano.grupoId, { contas: [siengeId] });
    await client.query('COMMIT');
    return salvo;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// DE-PARA (botão no topo do plano aberto, pedido de 03/12/2026 — o mesmo da DFC, dfcPlanoContas.service.js::
// dePara): troca em massa a Máscara DRE e/ou a Origem Projeção das contas do plano. `de` = { mascara, origem }
// — o critério: 'qualquer' (não filtra), 'vazio' (em branco), 'nao_entra' (só máscara: NÃO ENTRA NA DRE) ou o
// valor; as contas têm de bater nos dois. `para` = { mascara, origem }: 'manter', 'vazio' (limpa), 'nao_entra'
// (só máscara) ou o valor. Só contas analíticas; a que já está igual ao PARA fica de fora. Linha que volta ao
// padrão (sem máscara, sem "não entra" e sem origem) é apagada; no agrupador, replica nos centros na mesma
// transação. Devolve { alteradas: [{ sienge_id, antes, depois }] }.
async function dePara(empresaId, { de, para }, plano = {}) {
  if (de.mascara === 'qualquer' && de.origem === 'qualquer') throw erro(400, 'Escolha ao menos um DE (Máscara DRE ou Origem Projeção).');
  if (para.mascara === 'manter' && para.origem === 'manter') throw erro(400, 'Escolha ao menos um PARA (Máscara DRE ou Origem Projeção).');
  if (typeof para.mascara === 'number') {
    const { rows } = await pool.query('SELECT parent_id FROM dre_mascaras WHERE id = $1 AND empresa_id = $2', [para.mascara, empresaId]);
    if (!rows[0]) throw erro(400, 'Máscara DRE do PARA não encontrada nesta empresa.');
    if (rows[0].parent_id === null) throw erro(400, 'Escolha uma máscara DRE de nível 2 no PARA.');
  }

  const a = alvo(plano);
  const base = a.chave(empresaId); // [$1] ou [$1, $2]
  const n = base.length;
  // Critério do DE (conta sem linha = sem máscara, sem "não entra" e sem origem). Só o valor escolhido vira
  // parâmetro (o pg recusa parâmetro que não aparece na consulta).
  const params = [...base];
  let filtroMascara = 'TRUE';
  if (de.mascara === 'vazio') filtroMascara = 'd.mascara_id IS NULL AND NOT COALESCE(d.nao_entra, FALSE)';
  else if (de.mascara === 'nao_entra') filtroMascara = 'COALESCE(d.nao_entra, FALSE)';
  else if (de.mascara !== 'qualquer') {
    params.push(de.mascara);
    filtroMascara = `d.mascara_id = $${params.length} AND NOT COALESCE(d.nao_entra, FALSE)`;
  }
  let filtroOrigem = 'TRUE';
  if (de.origem === 'vazio') filtroOrigem = 'd.origem_projecao IS NULL';
  else if (de.origem !== 'qualquer') {
    params.push(de.origem);
    filtroOrigem = `d.origem_projecao = $${params.length}`;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirPlano(client, empresaId, plano, { escrita: true });
    const juncao = a.coluna ? `AND d.${a.coluna} = $2` : '';
    const { rows: candidatas } = await client.query(
      `SELECT p.sienge_id, d.mascara_id, COALESCE(d.nao_entra, FALSE) AS nao_entra, d.origem_projecao
         FROM planos_financeiros_sienge p
         LEFT JOIN ${a.tabela} d ON d.empresa_id = p.empresa_id AND d.sienge_id = p.sienge_id ${juncao}
        WHERE p.empresa_id = $1 AND p.tp_conta <> 'T' AND ${filtroMascara} AND ${filtroOrigem}
        ORDER BY p.sienge_id`,
      params
    );
    const novaMascara = (c) => {
      if (para.mascara === 'manter') return { mascara_id: c.mascara_id, nao_entra: c.nao_entra };
      if (para.mascara === 'vazio') return { mascara_id: null, nao_entra: false };
      if (para.mascara === 'nao_entra') return { mascara_id: null, nao_entra: true };
      return { mascara_id: para.mascara, nao_entra: false };
    };
    const novaOrigem = (c) => (para.origem === 'manter' ? c.origem_projecao : para.origem === 'vazio' ? null : para.origem);
    const alteradas = candidatas
      .map((c) => {
        const antes = { mascara_id: c.mascara_id, nao_entra: c.nao_entra, origem_projecao: c.origem_projecao };
        const depois = { ...novaMascara(c), origem_projecao: novaOrigem(c) };
        return { sienge_id: c.sienge_id, antes, depois };
      })
      .filter(
        (c) =>
          c.antes.mascara_id !== c.depois.mascara_id ||
          c.antes.nao_entra !== c.depois.nao_entra ||
          c.antes.origem_projecao !== c.depois.origem_projecao
      );

    if (alteradas.length) {
      const colunas = a.coluna ? `empresa_id, ${a.coluna}, sienge_id` : 'empresa_id, sienge_id';
      const ids = alteradas.map((c) => c.sienge_id);
      await client.query(
        `INSERT INTO ${a.tabela} (${colunas}, ${CAMPOS})
         SELECT ${base.map((_, i) => `$${i + 1}`).join(', ')}, x.sienge_id, x.mascara_id, x.nao_entra, x.origem_projecao
           FROM unnest($${n + 1}::int[], $${n + 2}::int[], $${n + 3}::boolean[], $${n + 4}::text[])
                AS x(sienge_id, mascara_id, nao_entra, origem_projecao)
         ON CONFLICT (${colunas}) DO UPDATE
           SET mascara_id = EXCLUDED.mascara_id, nao_entra = EXCLUDED.nao_entra, origem_projecao = EXCLUDED.origem_projecao`,
        [
          ...base,
          ids,
          alteradas.map((c) => c.depois.mascara_id),
          alteradas.map((c) => c.depois.nao_entra),
          alteradas.map((c) => c.depois.origem_projecao),
        ]
      );
      await client.query(
        `DELETE FROM ${a.tabela} WHERE ${a.filtro()} AND sienge_id = ANY($${n + 1}::int[])
            AND mascara_id IS NULL AND NOT nao_entra AND origem_projecao IS NULL`,
        [...base, ids]
      );
      if (plano.grupoId) await replicar(client, empresaId, plano.grupoId, { contas: ids });
    }
    await client.query('COMMIT');
    return { alteradas };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Centros que têm plano PRÓPRIO (os que seguem um agrupador ficam em listGrupos) — só os com "Realiza DRE"
// (aba Centros Custos): centro desmarcado some da tela (o plano dele fica guardado e volta se marcar de novo).
async function listVersoes(empresaId) {
  const { rows } = await pool.query(
    `SELECT v.centro_id, c.name, v.criado_em, u.nome AS criado_por
       FROM dre_plano_contas_versoes v
       JOIN centros_custo_sienge c ON c.empresa_id = v.empresa_id AND c.sienge_id = v.centro_id
       LEFT JOIN usuarios u ON u.id = v.usuario_id
      WHERE v.empresa_id = $1 AND c.realiza_dre AND v.grupo_id IS NULL
      ORDER BY c.name ASC`,
    [empresaId]
  );
  return rows;
}

// Exclui a versão do centro (as classificações dela vão junto, em cascata) — ele volta pro Global. Centro de
// agrupador sai pelo agrupador.
async function excluirVersao(empresaId, centroId) {
  await exigirPlano(pool, empresaId, { centroId }, { escrita: true });
  const { rowCount } = await pool.query(
    'DELETE FROM dre_plano_contas_versoes WHERE empresa_id = $1 AND centro_id = $2 AND grupo_id IS NULL',
    [empresaId, centroId]
  );
  if (!rowCount) throw erro(404, 'Este centro de custo não tem versão própria do plano de contas.');
  return { ok: true };
}

// ------------------------------------------------------------------------------------- planos agrupadores

// Os agrupadores com os centros de cada um: [{ id, nome, criado_em, criado_por, centros: [{ centro_id, name,
// realiza_dre }] }].
async function listGrupos(empresaId) {
  const { rows } = await pool.query(
    `SELECT g.id, g.nome, g.criado_em, u.nome AS criado_por,
            COALESCE(json_agg(json_build_object('centro_id', c.sienge_id, 'name', c.name, 'realiza_dre', c.realiza_dre)
                              ORDER BY c.name) FILTER (WHERE c.sienge_id IS NOT NULL), '[]') AS centros
       FROM dre_plano_contas_grupos g
       LEFT JOIN usuarios u ON u.id = g.usuario_id
       LEFT JOIN dre_plano_contas_versoes v ON v.empresa_id = g.empresa_id AND v.grupo_id = g.id
       LEFT JOIN centros_custo_sienge c ON c.empresa_id = v.empresa_id AND c.sienge_id = v.centro_id
      WHERE g.empresa_id = $1
      GROUP BY g.id, u.nome
      ORDER BY lower(g.nome)`,
    [empresaId]
  );
  return rows;
}

// Os centros que podem entrar no agrupador: existem, com "Realiza DRE", sem plano próprio e fora de outro
// agrupador (`grupoId` = o agrupador que está sendo editado — os centros dele valem).
async function validarCentros(db, empresaId, centros, grupoId = null) {
  if (!centros.length) return;
  const { rows: cad } = await db.query(
    'SELECT sienge_id, name, realiza_dre FROM centros_custo_sienge WHERE empresa_id = $1 AND sienge_id = ANY($2::int[])',
    [empresaId, centros]
  );
  const achados = new Map(cad.map((c) => [c.sienge_id, c]));
  const faltando = centros.filter((id) => !achados.has(id));
  if (faltando.length) throw erro(404, `Centro de custo não encontrado nesta empresa: ${faltando.join(', ')}.`);
  const semDre = cad.filter((c) => !c.realiza_dre);
  if (semDre.length) {
    throw erro(400, `Sem "Realiza DRE" marcado na aba Centros Custos: ${semDre.map((c) => c.name).join(', ')}.`);
  }
  const { rows: ocupados } = await db.query(
    `SELECT c.name, g.nome AS grupo FROM dre_plano_contas_versoes v
       JOIN centros_custo_sienge c ON c.empresa_id = v.empresa_id AND c.sienge_id = v.centro_id
       LEFT JOIN dre_plano_contas_grupos g ON g.empresa_id = v.empresa_id AND g.id = v.grupo_id
      WHERE v.empresa_id = $1 AND v.centro_id = ANY($2::int[]) AND v.grupo_id IS DISTINCT FROM $3::int`,
    [empresaId, centros, grupoId]
  );
  if (ocupados.length) {
    const lista = ocupados.map((o) => (o.grupo ? `${o.name} (no agrupador "${o.grupo}")` : `${o.name} (plano próprio)`));
    throw erro(409, `Estes centros já seguem outro plano: ${lista.join(', ')}.`);
  }
}

function erroNome(e, nome) {
  if (e.code === '23505' && /nome/.test(e.constraint || '')) return erro(409, `Já existe um plano agrupador chamado "${nome}".`);
  return e;
}

// Cria o agrupador com os centros escolhidos, começando de `copiarDe` (normalizado, como no plano próprio).
async function criarGrupo(empresaId, { nome, centros, copiarDe }, usuarioId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await validarCentros(client, empresaId, centros);
    const fonte = await fonteCopia(client, empresaId, copiarDe);
    const { rows } = await client.query(
      'INSERT INTO dre_plano_contas_grupos (empresa_id, nome, usuario_id) VALUES ($1, $2, $3) RETURNING id, nome',
      [empresaId, nome, usuarioId]
    );
    const grupo = rows[0];
    let rowCount = 0;
    if (fonte) {
      ({ rowCount } = await client.query(
        `INSERT INTO dre_plano_contas_grupo_contas (empresa_id, grupo_id, sienge_id, ${CAMPOS})
         SELECT $1, $2, sienge_id, ${CAMPOS} FROM (${fonte.sql}) f`,
        [empresaId, grupo.id, ...fonte.params]
      ));
    }
    if (centros.length) {
      await client.query(
        `INSERT INTO dre_plano_contas_versoes (empresa_id, centro_id, usuario_id, grupo_id)
         SELECT $1, unnest($2::int[]), $3, $4`,
        [empresaId, centros, usuarioId, grupo.id]
      );
      await replicar(client, empresaId, grupo.id);
    }
    await client.query('COMMIT');
    return { id: grupo.id, nome: grupo.nome, centros, contas_copiadas: rowCount };
  } catch (e) {
    await client.query('ROLLBACK');
    throw erroNome(e, nome);
  } finally {
    client.release();
  }
}

// Renomeia e troca os centros do agrupador: o centro que sai volta ao Global (a versão dele é apagada); o que
// entra recebe a classificação do agrupador. Devolve { antes, depois } (nome e centros) pro carimbo.
async function editarGrupo(empresaId, grupoId, { nome, centros }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: g } = await client.query('SELECT nome FROM dre_plano_contas_grupos WHERE empresa_id = $1 AND id = $2 FOR UPDATE', [
      empresaId,
      grupoId,
    ]);
    if (!g[0]) throw erro(404, 'Este plano agrupador não existe mais.');
    const { rows: atuais } = await client.query('SELECT centro_id FROM dre_plano_contas_versoes WHERE empresa_id = $1 AND grupo_id = $2', [
      empresaId,
      grupoId,
    ]);
    const antes = atuais.map((r) => r.centro_id);
    const sairam = antes.filter((id) => !centros.includes(id));
    const entraram = centros.filter((id) => !antes.includes(id));
    await validarCentros(client, empresaId, entraram, grupoId);
    if (nome !== g[0].nome) await client.query('UPDATE dre_plano_contas_grupos SET nome = $3 WHERE empresa_id = $1 AND id = $2', [empresaId, grupoId, nome]);
    if (sairam.length) {
      await client.query('DELETE FROM dre_plano_contas_versoes WHERE empresa_id = $1 AND grupo_id = $2 AND centro_id = ANY($3::int[])', [
        empresaId,
        grupoId,
        sairam,
      ]);
    }
    if (entraram.length) {
      const { rows: u } = await client.query('SELECT usuario_id FROM dre_plano_contas_grupos WHERE id = $1', [grupoId]);
      await client.query(
        `INSERT INTO dre_plano_contas_versoes (empresa_id, centro_id, usuario_id, grupo_id)
         SELECT $1, unnest($2::int[]), $3, $4`,
        [empresaId, entraram, u[0]?.usuario_id ?? null, grupoId]
      );
      await replicar(client, empresaId, grupoId, { centros: entraram });
    }
    await client.query('COMMIT');
    return { antes: { nome: g[0].nome, centros: antes }, depois: { nome, centros }, entraram, sairam };
  } catch (e) {
    await client.query('ROLLBACK');
    throw erroNome(e, nome);
  } finally {
    client.release();
  }
}

// Exclui o agrupador: as versões dos centros dele vão junto (CASCADE) e eles voltam ao Global.
async function excluirGrupo(empresaId, grupoId) {
  const { rows } = await pool.query('DELETE FROM dre_plano_contas_grupos WHERE empresa_id = $1 AND id = $2 RETURNING nome', [
    empresaId,
    grupoId,
  ]);
  if (!rows[0]) throw erro(404, 'Este plano agrupador não existe mais.');
  return { ok: true, nome: rows[0].nome };
}

// Os centros de um card juntados pelos Agrupadores da aba Centros Custos (dre_agrupadores — uma obra só na DRE):
// [{ chave, nome, agrupador (bool), total (centros do agrupador), centros: [{ centro_id, name }] }], por nome. Centro
// fora de agrupador = uma unidade só com ele. `mapa`: centro → { id, nome, total } do agrupador.
async function mapaAgrupadores(empresaId) {
  const { rows } = await pool.query(
    `SELECT ac.centro_id, a.id, a.nome, count(*) OVER (PARTITION BY a.id)::int AS total
       FROM dre_agrupadores_centros ac JOIN dre_agrupadores a ON a.id = ac.agrupador_id
      WHERE ac.empresa_id = $1`,
    [empresaId]
  );
  return new Map(rows.map((r) => [r.centro_id, { id: r.id, nome: r.nome, total: r.total }]));
}
function unidadesDe(centros, mapa) {
  const lista = [];
  const porAgrupador = new Map();
  centros.forEach((c) => {
    const a = mapa.get(c.centro_id);
    if (!a) {
      lista.push({ chave: `c${c.centro_id}`, nome: c.name, agrupador: false, total: 1, centros: [c] });
      return;
    }
    if (!porAgrupador.has(a.id)) {
      const u = { chave: `a${a.id}`, nome: a.nome, agrupador: true, total: a.total, centros: [] };
      porAgrupador.set(a.id, u);
      lista.push(u);
    }
    porAgrupador.get(a.id).centros.push(c);
  });
  return lista.sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'));
}

// Resumo pros cards da aba Plano de Contas: o Global, cada agrupador e cada plano próprio, com quantas contas
// analíticas estão classificadas (Máscara DRE ou NÃO ENTRA NA DRE — a linha só com a Origem Projeção não
// conta), quantas têm Origem Projeção (`com_origem`; NÃO POSSUI ORIGEM conta como informada) e os centros que
// seguem cada um (`centros`: [{ centro_id, name }]). No Global, os centros com "Realiza DRE" sem plano próprio
// nem agrupador (`centros_seguindo` = quantos). `unidades`: os mesmos centros juntados pelos Agrupadores da aba
// Centros Custos (unidadesDe) — é o que a tela mostra.
async function resumo(empresaId) {
  const mapa = await mapaAgrupadores(empresaId);
  const { rows: tot } = await pool.query(
    "SELECT count(*)::int AS analiticas FROM planos_financeiros_sienge WHERE empresa_id = $1 AND tp_conta <> 'T'",
    [empresaId]
  );
  const contagem = `count(*) FILTER (WHERE d.mascara_id IS NOT NULL OR d.nao_entra)::int AS com_mascara,
            count(*) FILTER (WHERE d.origem_projecao IS NOT NULL)::int AS com_origem, MAX(d.atualizado_em) AS atualizado_em`;
  const { rows: g } = await pool.query(`SELECT ${contagem} FROM dre_plano_contas d WHERE d.empresa_id = $1`, [empresaId]);
  const { rows: seguem } = await pool.query(
    `SELECT c.sienge_id AS centro_id, c.name FROM centros_custo_sienge c
      WHERE c.empresa_id = $1 AND c.realiza_dre
        AND NOT EXISTS (SELECT 1 FROM dre_plano_contas_versoes v WHERE v.empresa_id = c.empresa_id AND v.centro_id = c.sienge_id)
      ORDER BY c.name`,
    [empresaId]
  );
  const { rows: versoes } = await pool.query(
    `SELECT v.centro_id, c.name, c.natureza, v.criado_em, u.nome AS criado_por,
            count(d.sienge_id) FILTER (WHERE d.mascara_id IS NOT NULL OR d.nao_entra)::int AS com_mascara,
            count(d.sienge_id) FILTER (WHERE d.origem_projecao IS NOT NULL)::int AS com_origem,
            MAX(d.atualizado_em) AS atualizado_em
       FROM dre_plano_contas_versoes v
       JOIN centros_custo_sienge c ON c.empresa_id = v.empresa_id AND c.sienge_id = v.centro_id
       LEFT JOIN usuarios u ON u.id = v.usuario_id
       LEFT JOIN dre_plano_contas_centro d ON d.empresa_id = v.empresa_id AND d.centro_id = v.centro_id
      WHERE v.empresa_id = $1 AND c.realiza_dre AND v.grupo_id IS NULL
      GROUP BY v.centro_id, c.name, c.natureza, v.criado_em, u.nome
      ORDER BY c.name ASC`,
    [empresaId]
  );
  const [grupos, { rows: contas }] = await Promise.all([
    listGrupos(empresaId),
    pool.query(`SELECT d.grupo_id, ${contagem} FROM dre_plano_contas_grupo_contas d WHERE d.empresa_id = $1 GROUP BY d.grupo_id`, [empresaId]),
  ]);
  const porGrupo = new Map(contas.map((r) => [r.grupo_id, r]));
  return {
    analiticas: tot[0].analiticas,
    global: { ...g[0], centros_seguindo: seguem.length, centros: seguem, unidades: unidadesDe(seguem, mapa) },
    grupos: grupos.map((x) => ({
      ...x,
      unidades: unidadesDe(x.centros, mapa),
      com_mascara: porGrupo.get(x.id)?.com_mascara || 0,
      com_origem: porGrupo.get(x.id)?.com_origem || 0,
      atualizado_em: porGrupo.get(x.id)?.atualizado_em || null,
    })),
    versoes: versoes.map((v) => {
      const centros = [{ centro_id: v.centro_id, name: v.name }];
      return { ...v, centros, unidades: unidadesDe(centros, mapa) };
    }),
  };
}

// Quais naturezas entram na DRE em cada centro de custo, e com qual Máscara DRE: centro com "Realiza
// DRE" (aba Centros Custos) × conta com Máscara DRE no plano que vale pro centro — o plano próprio
// dele (ou a réplica do agrupador que ele segue), se tiver (sem cair no Global), senão o Global. Conta sem
// máscara ou "NÃO ENTRA NA DRE" fica de fora. Subconsulta com as colunas centro_id (int), natureza_id
// (texto) e mascara_id; `p` = o parâmetro da empresa ('$1'). Usada pela DRE › Financeiro (listagem, cards,
// ajustes e lançamentos criados).
function sqlMapaDre(p = '$1') {
  return `
    SELECT c.sienge_id AS centro_id, pc.sienge_id::text AS natureza_id, pc.mascara_id
      FROM centros_custo_sienge c
      JOIN dre_plano_contas_versoes v ON v.empresa_id = c.empresa_id AND v.centro_id = c.sienge_id
      JOIN dre_plano_contas_centro pc ON pc.empresa_id = c.empresa_id AND pc.centro_id = c.sienge_id
     WHERE c.empresa_id = ${p} AND c.realiza_dre AND pc.mascara_id IS NOT NULL AND NOT pc.nao_entra
    UNION ALL
    SELECT c.sienge_id, pg.sienge_id::text, pg.mascara_id
      FROM centros_custo_sienge c
      JOIN dre_plano_contas pg ON pg.empresa_id = c.empresa_id
     WHERE c.empresa_id = ${p} AND c.realiza_dre AND pg.mascara_id IS NOT NULL AND NOT pg.nao_entra
       AND NOT EXISTS (SELECT 1 FROM dre_plano_contas_versoes v WHERE v.empresa_id = c.empresa_id AND v.centro_id = c.sienge_id)`;
}

// O plano que vale pra um centro (o próprio ou o do agrupador — replicado na versão do centro —, se tiver,
// senão o Global), conta analítica a conta: [{ natureza_id (texto), nome, mascara_id, nao_entra,
// origem_projecao }] — conta sem linha vem com tudo nulo. Usado pela Projeção da DRE (dre-projecoes).
async function planoDoCentro(empresaId, centroId) {
  const { rows: v } = await pool.query('SELECT 1 FROM dre_plano_contas_versoes WHERE empresa_id = $1 AND centro_id = $2', [
    empresaId,
    centroId,
  ]);
  const proprio = Boolean(v[0]);
  const { rows } = await pool.query(
    `SELECT p.sienge_id::text AS natureza_id, p.name AS nome, x.mascara_id, COALESCE(x.nao_entra, FALSE) AS nao_entra,
            x.origem_projecao
       FROM planos_financeiros_sienge p
       LEFT JOIN ${proprio ? 'dre_plano_contas_centro' : 'dre_plano_contas'} x
         ON x.empresa_id = p.empresa_id AND x.sienge_id = p.sienge_id ${proprio ? 'AND x.centro_id = $2' : ''}
      WHERE p.empresa_id = $1 AND p.tp_conta <> 'T'
      ORDER BY p.sienge_id::text`,
    proprio ? [empresaId, centroId] : [empresaId]
  );
  return { proprio, contas: rows };
}

module.exports = {
  list,
  update,
  dePara,
  listVersoes,
  excluirVersao,
  listGrupos,
  criarGrupo,
  editarGrupo,
  excluirGrupo,
  resumo,
  sqlMapaDre,
  planoDoCentro,
  ORIGENS_PROJECAO,
};
