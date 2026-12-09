const pool = require('../../config/db');
const desembolso = require('../dfc-desembolso/desembolso.service');
const agrupadores = require('../dfc-agrupadores/agrupadores.service');

// Operações > DFC Construtoras > Plano Contas: plano Global + planos próprios por centro de custo + planos
// agrupadores. Plano agrupador (database/migrations/2026-12-01-plano-contas-grupos.sql): um plano com nome
// seguido por vários centros. A classificação dele fica em dfc_plano_contas_grupo_contas e é REPLICADA na
// versão de cada centro dele (dfc_plano_contas_versoes.grupo_id + dfc_plano_contas_centro) — Orçamento,
// Projeção CEF, Aging, Empresarial etc. continuam lendo o plano por centro. Cada centro segue um plano só: o
// próprio, um agrupador ou o Global.

const CAMPOS = 'mascara_id, origem_projecao, projeta_dfc';

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// Onde fica a classificação: plano Global (dfc_plano_contas, vale pra todos os centros sem outro plano), a
// versão própria de um centro (`{ centroId }` — dfc_plano_contas_centro) ou um agrupador (`{ grupoId }` —
// dfc_plano_contas_grupo_contas). Os três têm os mesmos campos; `coluna` = a coluna extra da chave.
// `filtro(apelido)`: o WHERE do plano, com o apelido da tabela quando a consulta tem JOIN.
function alvo({ centroId = null, grupoId = null } = {}) {
  if (grupoId) {
    return {
      tabela: 'dfc_plano_contas_grupo_contas',
      coluna: 'grupo_id',
      filtro: (t = '') => `${t}empresa_id = $1 AND ${t}grupo_id = $2`,
      chave: (empresaId) => [empresaId, grupoId],
    };
  }
  if (centroId) {
    return {
      tabela: 'dfc_plano_contas_centro',
      coluna: 'centro_id',
      filtro: (t = '') => `${t}empresa_id = $1 AND ${t}centro_id = $2`,
      chave: (empresaId) => [empresaId, centroId],
    };
  }
  return { tabela: 'dfc_plano_contas', coluna: null, filtro: (t = '') => `${t}empresa_id = $1`, chave: (empresaId) => [empresaId] };
}

// O plano tem de existir. `escrita`: o plano de um centro que segue um agrupador só muda pelo agrupador.
async function exigirPlano(db, empresaId, { centroId = null, grupoId = null } = {}, { escrita = false } = {}) {
  if (grupoId) {
    const { rows } = await db.query('SELECT 1 FROM dfc_plano_contas_grupos WHERE empresa_id = $1 AND id = $2', [empresaId, grupoId]);
    if (!rows[0]) throw erro(404, 'Este plano agrupador não existe mais.');
    return;
  }
  if (!centroId) return;
  const { rows } = await db.query(
    `SELECT v.grupo_id, g.nome FROM dfc_plano_contas_versoes v
       LEFT JOIN dfc_plano_contas_grupos g ON g.empresa_id = v.empresa_id AND g.id = v.grupo_id
      WHERE v.empresa_id = $1 AND v.centro_id = $2`,
    [empresaId, centroId]
  );
  if (!rows[0]) throw erro(404, 'Este centro de custo não tem versão própria do plano de contas.');
  if (escrita && rows[0].grupo_id) throw erro(409, `Este centro segue o plano agrupador "${rows[0].nome}" — altere pelo agrupador.`);
}

// Copia a classificação do agrupador pras versões dos centros dele. `contas`: só essas contas (senão todas);
// `centros`: só esses centros (senão todos os do agrupador). Apaga e regrava — a versão do centro fica igual
// ao agrupador (inclusive a origem CEF, única por versão: as contas envolvidas numa transferência vão juntas).
async function replicar(db, empresaId, grupoId, { contas = null, centros = null } = {}) {
  await db.query(
    `DELETE FROM dfc_plano_contas_centro pc
      USING dfc_plano_contas_versoes v
      WHERE v.empresa_id = $1 AND v.grupo_id = $2 AND pc.empresa_id = v.empresa_id AND pc.centro_id = v.centro_id
        AND ($3::int[] IS NULL OR pc.sienge_id = ANY($3::int[]))
        AND ($4::int[] IS NULL OR v.centro_id = ANY($4::int[]))`,
    [empresaId, grupoId, contas, centros]
  );
  await db.query(
    `INSERT INTO dfc_plano_contas_centro (empresa_id, centro_id, sienge_id, ${CAMPOS})
     SELECT v.empresa_id, v.centro_id, g.sienge_id, g.mascara_id, g.origem_projecao, g.projeta_dfc
       FROM dfc_plano_contas_versoes v
       JOIN dfc_plano_contas_grupo_contas g ON g.empresa_id = v.empresa_id AND g.grupo_id = v.grupo_id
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
  if (copiarDe.tipo === 'global') return { sql: `SELECT sienge_id, ${CAMPOS} FROM dfc_plano_contas WHERE empresa_id = $1`, params: [] };
  if (copiarDe.tipo === 'centro') {
    const { rows } = await db.query('SELECT 1 FROM dfc_plano_contas_versoes WHERE empresa_id = $1 AND centro_id = $2', [empresaId, copiarDe.id]);
    if (!rows[0]) throw erro(400, 'O plano escolhido pra copiar não existe mais.');
    return { sql: `SELECT sienge_id, ${CAMPOS} FROM dfc_plano_contas_centro WHERE empresa_id = $1 AND centro_id = $3`, params: [copiarDe.id] };
  }
  const { rows } = await db.query('SELECT 1 FROM dfc_plano_contas_grupos WHERE empresa_id = $1 AND id = $2', [empresaId, copiarDe.id]);
  if (!rows[0]) throw erro(400, 'O plano escolhido pra copiar não existe mais.');
  return { sql: `SELECT sienge_id, ${CAMPOS} FROM dfc_plano_contas_grupo_contas WHERE empresa_id = $1 AND grupo_id = $3`, params: [copiarDe.id] };
}

// Máscara DFC, Origem da Projeção e "Projeta DFC" das contas (só as que têm algo fora do padrão),
// no plano escolhido. Conta sem linha = sem máscara, sem origem e Projeta DFC marcado.
async function list(empresaId, plano = {}) {
  await exigirPlano(pool, empresaId, plano);
  const a = alvo(plano);
  const { rows } = await pool.query(`SELECT sienge_id, ${CAMPOS} FROM ${a.tabela} WHERE ${a.filtro()}`, a.chave(empresaId));
  return rows;
}

// Grava (ou limpa) os campos de uma conta, no plano escolhido (Global, próprio do centro ou agrupador). Só
// conta analítica (o último nível — tp_conta diferente de 'T') e só máscara de nível 2 da mesma empresa. Tudo
// no padrão (sem máscara, sem origem e Projeta DFC marcado) = apaga a linha. Projeta DFC desmarcado = a conta
// não aparece no Orçamento dos centros que usam este plano. Origem "CEF - ..." só pode estar em UMA conta de
// cada plano (a Projeção CEF lança nela): se já estiver em outra, recusa com 409 (`codigo: 'ORIGEM_CEF_EM_USO'`
// e a conta atual) — a tela avisa e, confirmando, manda `transferir: true`, que tira a origem da outra conta na
// mesma transação. No agrupador, as contas mexidas são replicadas nos centros dele na mesma transação.
async function update(
  empresaId,
  siengeId,
  { mascara_id: mascaraId, origem_projecao: origem, projeta_dfc: projeta = true },
  { transferir = false, centroId = null, grupoId = null, usuarioId = null } = {}
) {
  const { rows: conta } = await pool.query(
    'SELECT tp_conta FROM planos_financeiros_sienge WHERE empresa_id = $1 AND sienge_id = $2',
    [empresaId, siengeId]
  );
  if (!conta[0]) throw erro(404, 'Conta não encontrada no plano de contas desta empresa.');
  if (conta[0].tp_conta === 'T') throw erro(400, 'Conta totalizadora não recebe Máscara DFC nem Origem da Projeção.');
  // Conta assumida por uma máscara detalhada por tipo de parcela (aba Máscaras): travada aqui, em todas
  // as versões do plano — não tem mais papel próprio na DFC.
  const { rows: assumida } = await pool.query(
    `SELECT string_agg('"' || descricao || '"', ', ' ORDER BY ordem) AS mascaras FROM dfc_mascaras
      WHERE empresa_id = $1 AND parcela_conta_sienge_id = $2`,
    [empresaId, siengeId]
  );
  if (assumida[0].mascaras) {
    throw erro(409, `Esta conta é detalhada por tipo de parcela na(s) máscara(s) ${assumida[0].mascaras} (aba Máscaras).`);
  }

  if (mascaraId !== null) {
    const { rows: mascara } = await pool.query('SELECT parent_id FROM dfc_mascaras WHERE id = $1 AND empresa_id = $2', [
      mascaraId,
      empresaId,
    ]);
    if (!mascara[0]) throw erro(400, 'Máscara DFC não encontrada nesta empresa.');
    if (mascara[0].parent_id === null) throw erro(400, 'Escolha uma máscara DFC de nível 2.');
  }

  const plano = grupoId ? { grupoId } : { centroId };
  const a = alvo(plano);
  const base = a.chave(empresaId); // [$1] ou [$1, $2]
  const pConta = `$${base.length + 1}`;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirPlano(client, empresaId, plano, { escrita: true });
    let liberada = null; // conta de onde a origem CEF saiu (transferência)

    if (origem && origem.startsWith('CEF_')) {
      const { rows: outra } = await client.query(
        `SELECT d.sienge_id, p.name FROM ${a.tabela} d
           JOIN planos_financeiros_sienge p ON p.empresa_id = d.empresa_id AND p.sienge_id = d.sienge_id
          WHERE ${a.filtro('d.')}
            AND d.origem_projecao = ${pConta} AND d.sienge_id <> $${base.length + 2}
          FOR UPDATE OF d`,
        [...base, origem, siengeId]
      );
      if (outra[0] && !transferir) {
        const e = erro(409, `Essa origem já está na conta ${outra[0].sienge_id} - ${outra[0].name}.`);
        e.codigo = 'ORIGEM_CEF_EM_USO';
        e.conta = { sienge_id: outra[0].sienge_id, name: outra[0].name };
        throw e;
      }
      if (outra[0]) {
        await client.query(`UPDATE ${a.tabela} SET origem_projecao = NULL WHERE ${a.filtro()} AND sienge_id = ${pConta}`, [
          ...base,
          outra[0].sienge_id,
        ]);
        // Sem máscara e com Projeta DFC marcado, a linha volta ao padrão — apaga.
        await client.query(
          `DELETE FROM ${a.tabela} WHERE ${a.filtro()} AND sienge_id = ${pConta}
              AND mascara_id IS NULL AND origem_projecao IS NULL AND projeta_dfc`,
          [...base, outra[0].sienge_id]
        );
        liberada = outra[0].sienge_id;
      }
    }

    let salvo;
    if (mascaraId === null && origem === null && projeta) {
      await client.query(`DELETE FROM ${a.tabela} WHERE ${a.filtro()} AND sienge_id = ${pConta}`, [...base, siengeId]);
      salvo = { sienge_id: siengeId, mascara_id: null, origem_projecao: null, projeta_dfc: true };
    } else {
      const colunas = a.coluna ? `empresa_id, ${a.coluna}, sienge_id` : 'empresa_id, sienge_id';
      const n = base.length;
      const { rows } = await client.query(
        `INSERT INTO ${a.tabela} (${colunas}, ${CAMPOS})
         VALUES (${[...base.map((_, i) => `$${i + 1}`), `$${n + 1}`, `$${n + 2}`, `$${n + 3}`, `$${n + 4}`].join(', ')})
         ON CONFLICT (${colunas})
         DO UPDATE SET mascara_id = EXCLUDED.mascara_id, origem_projecao = EXCLUDED.origem_projecao,
                       projeta_dfc = EXCLUDED.projeta_dfc
         RETURNING sienge_id, ${CAMPOS}`,
        [...base, siengeId, mascaraId, origem, projeta]
      );
      salvo = rows[0];
    }
    if (grupoId) await replicar(client, empresaId, grupoId, { contas: liberada ? [siengeId, liberada] : [siengeId] });
    await client.query('COMMIT');
    // Conta virou "SIENGE - EMPRESARIAL DESEMBOLSO": já calcula e guarda a ficha de desembolso dela
    // (aba Plano Contas, coluna da calculadora). Falha aqui não desfaz a classificação.
    let prazoDesembolso;
    if (origem === desembolso.ORIGEM) {
      prazoDesembolso = await desembolso
        .gravar(empresaId, siengeId, usuarioId)
        .then((f) => ({ prazo_medio: f.prazo_medio, prazo_mediano: f.prazo_mediano, sem_historico: Boolean(f.sem_historico) }))
        .catch((e) => {
          console.error('[dfc-desembolso] ficha não calculada:', e.message);
          return null;
        });
    }
    return { ...salvo, origem_retirada_de: liberada, ...(prazoDesembolso !== undefined ? { desembolso: prazoDesembolso } : {}) };
  } catch (e) {
    await client.query('ROLLBACK');
    // Corrida entre duas gravações: o índice único segura e vira a mesma resposta de "em uso".
    if (e.code === '23505') throw erro(409, 'Essa origem CEF já está em outra conta. Recarregue a tela.');
    throw e;
  } finally {
    client.release();
  }
}

// DE-PARA (botão no topo do plano aberto, pedido de 03/12/2026): troca em massa a Máscara DFC e/ou a Origem
// Projeção das contas do plano. `de` = { mascara, origem } — o critério: 'qualquer' (não filtra), 'vazio' (em
// branco) ou o valor; as contas têm de bater nos dois. `para` = { mascara, origem }: 'manter', 'vazio' (limpa)
// ou o valor. Só contas analíticas e fora das máscaras por tipo de parcela (travadas, como no update); a que já
// está igual ao PARA fica de fora. Projeta DFC não muda. Origem "CEF - ..." continua única por plano: PARA CEF
// só com uma conta atingida, e se ela já estiver em outra conta vale a mesma pergunta de transferência do update
// (409 ORIGEM_CEF_EM_USO → `transferir`). No agrupador, replica nos centros na mesma transação. Devolve
// { alteradas: [{ sienge_id, antes, depois }], origem_retirada_de }.
async function dePara(empresaId, { de, para }, { transferir = false, centroId = null, grupoId = null, usuarioId = null } = {}) {
  if (de.mascara === 'qualquer' && de.origem === 'qualquer') throw erro(400, 'Escolha ao menos um DE (Máscara DFC ou Origem Projeção).');
  if (para.mascara === 'manter' && para.origem === 'manter') throw erro(400, 'Escolha ao menos um PARA (Máscara DFC ou Origem Projeção).');
  if (typeof para.mascara === 'number') {
    const { rows } = await pool.query('SELECT parent_id FROM dfc_mascaras WHERE id = $1 AND empresa_id = $2', [para.mascara, empresaId]);
    if (!rows[0]) throw erro(400, 'Máscara DFC do PARA não encontrada nesta empresa.');
    if (rows[0].parent_id === null) throw erro(400, 'Escolha uma máscara DFC de nível 2 no PARA.');
  }

  const plano = grupoId ? { grupoId } : { centroId };
  const a = alvo(plano);
  const base = a.chave(empresaId); // [$1] ou [$1, $2]
  const n = base.length;
  // Critério do DE sobre a linha do plano (conta sem linha = sem máscara e sem origem). Só o valor escolhido vira
  // parâmetro (o pg recusa parâmetro que não aparece na consulta).
  const params = [...base];
  const criterio = (valor, coluna) => {
    if (valor === 'qualquer') return 'TRUE';
    if (valor === 'vazio') return `d.${coluna} IS NULL`;
    params.push(valor);
    return `d.${coluna} = $${params.length}`;
  };
  const filtroMascara = criterio(de.mascara, 'mascara_id');
  const filtroOrigem = criterio(de.origem, 'origem_projecao');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirPlano(client, empresaId, plano, { escrita: true });
    const juncao = a.coluna ? `AND d.${a.coluna} = $2` : '';
    const { rows: candidatas } = await client.query(
      `SELECT p.sienge_id, d.mascara_id, d.origem_projecao, COALESCE(d.projeta_dfc, TRUE) AS projeta_dfc
         FROM planos_financeiros_sienge p
         LEFT JOIN ${a.tabela} d ON d.empresa_id = p.empresa_id AND d.sienge_id = p.sienge_id ${juncao}
        WHERE p.empresa_id = $1 AND p.tp_conta <> 'T'
          AND NOT EXISTS (SELECT 1 FROM dfc_mascaras m WHERE m.empresa_id = p.empresa_id AND m.parcela_conta_sienge_id = p.sienge_id)
          AND ${filtroMascara} AND ${filtroOrigem}
        ORDER BY p.sienge_id`,
      params
    );
    const novo = (atual, alvoValor) => (alvoValor === 'manter' ? atual : alvoValor === 'vazio' ? null : alvoValor);
    const alteradas = candidatas
      .map((c) => {
        const antes = { mascara_id: c.mascara_id, origem_projecao: c.origem_projecao, projeta_dfc: c.projeta_dfc };
        const depois = { ...antes, mascara_id: novo(c.mascara_id, para.mascara), origem_projecao: novo(c.origem_projecao, para.origem) };
        return { sienge_id: c.sienge_id, antes, depois };
      })
      .filter((c) => c.antes.mascara_id !== c.depois.mascara_id || c.antes.origem_projecao !== c.depois.origem_projecao);

    let liberada = null;
    const origemCef = typeof para.origem === 'string' && para.origem.startsWith('CEF_') ? para.origem : null;
    if (origemCef && alteradas.length > 1) {
      throw erro(400, `Cada origem CEF só pode estar em uma conta, e este DE-PARA levaria a origem para ${alteradas.length} contas. Refine o DE.`);
    }
    if (origemCef && alteradas.length === 1) {
      const { rows: outra } = await client.query(
        `SELECT d.sienge_id, p.name FROM ${a.tabela} d
           JOIN planos_financeiros_sienge p ON p.empresa_id = d.empresa_id AND p.sienge_id = d.sienge_id
          WHERE ${a.filtro('d.')} AND d.origem_projecao = $${n + 1} AND d.sienge_id <> $${n + 2}
          FOR UPDATE OF d`,
        [...base, origemCef, alteradas[0].sienge_id]
      );
      if (outra[0] && !transferir) {
        const e = erro(409, `Essa origem já está na conta ${outra[0].sienge_id} - ${outra[0].name}.`);
        e.codigo = 'ORIGEM_CEF_EM_USO';
        e.conta = { sienge_id: outra[0].sienge_id, name: outra[0].name };
        throw e;
      }
      if (outra[0]) {
        await client.query(`UPDATE ${a.tabela} SET origem_projecao = NULL WHERE ${a.filtro()} AND sienge_id = $${n + 1}`, [
          ...base,
          outra[0].sienge_id,
        ]);
        liberada = outra[0].sienge_id;
      }
    }

    if (alteradas.length) {
      const colunas = a.coluna ? `empresa_id, ${a.coluna}, sienge_id` : 'empresa_id, sienge_id';
      await client.query(
        `INSERT INTO ${a.tabela} (${colunas}, ${CAMPOS})
         SELECT ${base.map((_, i) => `$${i + 1}`).join(', ')}, x.sienge_id, x.mascara_id, x.origem_projecao, x.projeta_dfc
           FROM unnest($${n + 1}::int[], $${n + 2}::int[], $${n + 3}::text[], $${n + 4}::boolean[])
                AS x(sienge_id, mascara_id, origem_projecao, projeta_dfc)
         ON CONFLICT (${colunas})
         DO UPDATE SET mascara_id = EXCLUDED.mascara_id, origem_projecao = EXCLUDED.origem_projecao`,
        [
          ...base,
          alteradas.map((c) => c.sienge_id),
          alteradas.map((c) => c.depois.mascara_id),
          alteradas.map((c) => c.depois.origem_projecao),
          alteradas.map((c) => c.depois.projeta_dfc),
        ]
      );
    }
    // O que voltou ao padrão (sem máscara, sem origem e Projeta DFC marcado) sai do plano, como no update.
    const mexidas = [...alteradas.map((c) => c.sienge_id), ...(liberada ? [liberada] : [])];
    if (mexidas.length) {
      await client.query(
        `DELETE FROM ${a.tabela} WHERE ${a.filtro()} AND sienge_id = ANY($${n + 1}::int[])
            AND mascara_id IS NULL AND origem_projecao IS NULL AND projeta_dfc`,
        [...base, mexidas]
      );
      if (grupoId) await replicar(client, empresaId, grupoId, { contas: mexidas });
    }
    await client.query('COMMIT');

    // Contas que viraram "SIENGE - EMPRESARIAL DESEMBOLSO": calcula e guarda a ficha de cada uma (como no update).
    // Falha aqui não desfaz o DE-PARA.
    if (para.origem === desembolso.ORIGEM) {
      for (const c of alteradas) {
        if (c.antes.origem_projecao === desembolso.ORIGEM) continue;
        await desembolso.gravar(empresaId, c.sienge_id, usuarioId).catch((e) => console.error('[dfc-desembolso] ficha não calculada:', e.message));
      }
    }
    return { alteradas, origem_retirada_de: liberada };
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') throw erro(409, 'Essa origem CEF já está em outra conta. Recarregue a tela.');
    throw e;
  } finally {
    client.release();
  }
}

// Centros que têm plano PRÓPRIO (os que seguem um agrupador ficam em listGrupos).
async function listVersoes(empresaId) {
  const { rows } = await pool.query(
    `SELECT v.centro_id, COALESCE(NULLIF(TRIM(c.apelido), ''), c.name) AS name, v.criado_em, u.nome AS criado_por
       FROM dfc_plano_contas_versoes v
       JOIN centros_custo_sienge c ON c.empresa_id = v.empresa_id AND c.sienge_id = v.centro_id
       LEFT JOIN usuarios u ON u.id = v.usuario_id
      WHERE v.empresa_id = $1 AND v.grupo_id IS NULL
      ORDER BY 2 ASC`,
    [empresaId]
  );
  return rows;
}

// Exclui a versão do centro (as classificações dela vão junto, em cascata) — ele volta pro Global. Centro de
// agrupador sai pelo agrupador.
async function excluirVersao(empresaId, centroId) {
  await exigirPlano(pool, empresaId, { centroId }, { escrita: true });
  const { rowCount } = await pool.query(
    'DELETE FROM dfc_plano_contas_versoes WHERE empresa_id = $1 AND centro_id = $2 AND grupo_id IS NULL',
    [empresaId, centroId]
  );
  if (!rowCount) throw erro(404, 'Este centro de custo não tem versão própria do plano de contas.');
  return { ok: true };
}

// Tudo de uma vez, pro Orçamento: o Global e o plano de cada centro que tem um (o próprio ou a réplica do
// agrupador que ele segue).
async function listTodas(empresaId) {
  const { rows: global } = await pool.query(`SELECT sienge_id, ${CAMPOS} FROM dfc_plano_contas WHERE empresa_id = $1`, [empresaId]);
  const { rows: porCentro } = await pool.query(
    `SELECT centro_id, sienge_id, ${CAMPOS} FROM dfc_plano_contas_centro WHERE empresa_id = $1`,
    [empresaId]
  );
  const { rows: versoes } = await pool.query('SELECT centro_id FROM dfc_plano_contas_versoes WHERE empresa_id = $1', [empresaId]);
  const centros = Object.fromEntries(versoes.map((v) => [v.centro_id, []]));
  porCentro.forEach((r) => {
    centros[r.centro_id]?.push({
      sienge_id: r.sienge_id,
      mascara_id: r.mascara_id,
      origem_projecao: r.origem_projecao,
      projeta_dfc: r.projeta_dfc,
    });
  });
  return { global, centros };
}

// ------------------------------------------------------------------------------------- planos agrupadores

// Os agrupadores com os centros de cada um: [{ id, nome, criado_em, criado_por, centros: [{ centro_id, name,
// projeta_dfc }] }].
async function listGrupos(empresaId) {
  const { rows } = await pool.query(
    `SELECT g.id, g.nome, g.criado_em, u.nome AS criado_por,
            COALESCE(json_agg(json_build_object('centro_id', c.sienge_id, 'name', COALESCE(NULLIF(TRIM(c.apelido), ''), c.name), 'projeta_dfc', c.projeta_dfc)
                              ORDER BY COALESCE(NULLIF(TRIM(c.apelido), ''), c.name)) FILTER (WHERE c.sienge_id IS NOT NULL), '[]') AS centros
       FROM dfc_plano_contas_grupos g
       LEFT JOIN usuarios u ON u.id = g.usuario_id
       LEFT JOIN dfc_plano_contas_versoes v ON v.empresa_id = g.empresa_id AND v.grupo_id = g.id
       LEFT JOIN centros_custo_sienge c ON c.empresa_id = v.empresa_id AND c.sienge_id = v.centro_id
      WHERE g.empresa_id = $1
      GROUP BY g.id, u.nome
      ORDER BY lower(g.nome)`,
    [empresaId]
  );
  return rows;
}

// Os centros que podem entrar no agrupador: existem, sem plano próprio e fora de outro agrupador (`grupoId` =
// o agrupador que está sendo editado — os centros dele valem).
async function validarCentros(db, empresaId, centros, grupoId = null) {
  if (!centros.length) return;
  const { rows: cad } = await db.query('SELECT sienge_id FROM centros_custo_sienge WHERE empresa_id = $1 AND sienge_id = ANY($2::int[])', [
    empresaId,
    centros,
  ]);
  const achados = new Set(cad.map((c) => c.sienge_id));
  const faltando = centros.filter((id) => !achados.has(id));
  if (faltando.length) throw erro(404, `Centro de custo não encontrado nesta empresa: ${faltando.join(', ')}.`);
  const { rows: ocupados } = await db.query(
    `SELECT COALESCE(NULLIF(TRIM(c.apelido), ''), c.name) AS name, g.nome AS grupo FROM dfc_plano_contas_versoes v
       JOIN centros_custo_sienge c ON c.empresa_id = v.empresa_id AND c.sienge_id = v.centro_id
       LEFT JOIN dfc_plano_contas_grupos g ON g.empresa_id = v.empresa_id AND g.id = v.grupo_id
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
      'INSERT INTO dfc_plano_contas_grupos (empresa_id, nome, usuario_id) VALUES ($1, $2, $3) RETURNING id, nome',
      [empresaId, nome, usuarioId]
    );
    const grupo = rows[0];
    let rowCount = 0;
    if (fonte) {
      ({ rowCount } = await client.query(
        `INSERT INTO dfc_plano_contas_grupo_contas (empresa_id, grupo_id, sienge_id, ${CAMPOS})
         SELECT $1, $2, sienge_id, ${CAMPOS} FROM (${fonte.sql}) f`,
        [empresaId, grupo.id, ...fonte.params]
      ));
    }
    if (centros.length) {
      await client.query(
        `INSERT INTO dfc_plano_contas_versoes (empresa_id, centro_id, usuario_id, grupo_id)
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
// entra recebe a classificação do agrupador. Devolve { antes, depois, entraram, sairam } pro carimbo.
async function editarGrupo(empresaId, grupoId, { nome, centros }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: g } = await client.query(
      'SELECT nome, usuario_id FROM dfc_plano_contas_grupos WHERE empresa_id = $1 AND id = $2 FOR UPDATE',
      [empresaId, grupoId]
    );
    if (!g[0]) throw erro(404, 'Este plano agrupador não existe mais.');
    const { rows: atuais } = await client.query('SELECT centro_id FROM dfc_plano_contas_versoes WHERE empresa_id = $1 AND grupo_id = $2', [
      empresaId,
      grupoId,
    ]);
    const antes = atuais.map((r) => r.centro_id);
    const sairam = antes.filter((id) => !centros.includes(id));
    const entraram = centros.filter((id) => !antes.includes(id));
    await validarCentros(client, empresaId, entraram, grupoId);
    if (nome !== g[0].nome) await client.query('UPDATE dfc_plano_contas_grupos SET nome = $3 WHERE empresa_id = $1 AND id = $2', [empresaId, grupoId, nome]);
    if (sairam.length) {
      await client.query('DELETE FROM dfc_plano_contas_versoes WHERE empresa_id = $1 AND grupo_id = $2 AND centro_id = ANY($3::int[])', [
        empresaId,
        grupoId,
        sairam,
      ]);
    }
    if (entraram.length) {
      await client.query(
        `INSERT INTO dfc_plano_contas_versoes (empresa_id, centro_id, usuario_id, grupo_id)
         SELECT $1, unnest($2::int[]), $3, $4`,
        [empresaId, entraram, g[0].usuario_id, grupoId]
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
  const { rows } = await pool.query('DELETE FROM dfc_plano_contas_grupos WHERE empresa_id = $1 AND id = $2 RETURNING nome', [
    empresaId,
    grupoId,
  ]);
  if (!rows[0]) throw erro(404, 'Este plano agrupador não existe mais.');
  return { ok: true, nome: rows[0].nome };
}

// Resumo pros cards da aba Plano Contas: o Global, cada agrupador e cada plano próprio, com quantas contas
// analíticas têm Máscara DFC / Origem Projeção e os centros que seguem cada um (`centros`: [{ centro_id, name
// }]). No Global, os centros com "Projeta DFC" sem plano próprio nem agrupador (`centros_seguindo` = quantos).
// `unidades`: os mesmos centros juntados pelos Agrupadores da aba Centros Custos (dfc-agrupadores, pedido de
// 09/12/2026) — é o que a tela mostra.
async function resumo(empresaId) {
  const mapa = await agrupadores.mapaAgrupadores(empresaId);
  const unidadesDe = (centros) => agrupadores.unidadesDe(centros, mapa);
  const { rows: tot } = await pool.query(
    "SELECT count(*)::int AS analiticas FROM planos_financeiros_sienge WHERE empresa_id = $1 AND tp_conta <> 'T'",
    [empresaId]
  );
  const contagem = 'count(d.mascara_id)::int AS com_mascara, count(d.origem_projecao)::int AS com_origem, MAX(d.atualizado_em) AS atualizado_em';
  const { rows: g } = await pool.query(`SELECT ${contagem} FROM dfc_plano_contas d WHERE d.empresa_id = $1`, [empresaId]);
  const { rows: seguem } = await pool.query(
    `SELECT c.sienge_id AS centro_id, COALESCE(NULLIF(TRIM(c.apelido), ''), c.name) AS name FROM centros_custo_sienge c
      WHERE c.empresa_id = $1 AND c.projeta_dfc
        AND NOT EXISTS (SELECT 1 FROM dfc_plano_contas_versoes v WHERE v.empresa_id = c.empresa_id AND v.centro_id = c.sienge_id)
      ORDER BY 2`,
    [empresaId]
  );
  const { rows: versoes } = await pool.query(
    `SELECT v.centro_id, COALESCE(NULLIF(TRIM(c.apelido), ''), c.name) AS name, c.natureza, v.criado_em, u.nome AS criado_por, ${contagem}
       FROM dfc_plano_contas_versoes v
       JOIN centros_custo_sienge c ON c.empresa_id = v.empresa_id AND c.sienge_id = v.centro_id
       LEFT JOIN usuarios u ON u.id = v.usuario_id
       LEFT JOIN dfc_plano_contas_centro d ON d.empresa_id = v.empresa_id AND d.centro_id = v.centro_id
      WHERE v.empresa_id = $1 AND v.grupo_id IS NULL
      GROUP BY v.centro_id, c.name, c.apelido, c.natureza, v.criado_em, u.nome
      ORDER BY 2 ASC`,
    [empresaId]
  );
  const [grupos, { rows: contas }] = await Promise.all([
    listGrupos(empresaId),
    pool.query(`SELECT d.grupo_id, ${contagem} FROM dfc_plano_contas_grupo_contas d WHERE d.empresa_id = $1 GROUP BY d.grupo_id`, [empresaId]),
  ]);
  const porGrupo = new Map(contas.map((r) => [r.grupo_id, r]));
  return {
    analiticas: tot[0].analiticas,
    global: { ...g[0], centros_seguindo: seguem.length, centros: seguem, unidades: unidadesDe(seguem) },
    grupos: grupos.map((x) => ({
      ...x,
      unidades: unidadesDe(x.centros),
      com_mascara: porGrupo.get(x.id)?.com_mascara || 0,
      com_origem: porGrupo.get(x.id)?.com_origem || 0,
      atualizado_em: porGrupo.get(x.id)?.atualizado_em || null,
    })),
    versoes: versoes.map((v) => {
      const centros = [{ centro_id: v.centro_id, name: v.name }];
      return { ...v, centros, unidades: unidadesDe(centros) };
    }),
  };
}

module.exports = { list, update, dePara, listVersoes, excluirVersao, listTodas, listGrupos, criarGrupo, editarGrupo, excluirGrupo, resumo };
