const pool = require('../../config/db');

// Agrupadores da DFC (Operações › DFC Construtoras › Centros Custos — pedido de 09/12/2026): como os da DRE
// (dre-agrupadores), mas PRÓPRIOS da DFC (decisão do usuário) — database/migrations/2026-12-09-dfc-agrupadores.sql.
// Um agrupador junta centros de custo (ex.: EASY = EASY 1 + EASY 2):
//   - "Projeta DFC" é do agrupador: todo centro dentro dele tem o mesmo valor (gravado também em
//     centros_custo_sienge.projeta_dfc — o motor da DFC e as outras abas seguem lendo de lá);
//   - na aba Plano Contas, a janela do plano agrupador e os cards mostram os agrupadores (`unidades`,
//     `unidadesDe`), não centro a centro.
// Não mexe nos cálculos da DFC: o Fluxo, o Orçamento e as outras abas continuam por centro.

const ROTULO = "COALESCE(NULLIF(TRIM(c.apelido), ''), c.name)";

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

async function transacao(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

// Os agrupadores da empresa, com os centros de cada um (na ordem da aba): [{ id, nome, projeta_dfc, centros: [ids] }].
async function listarAgrupadores(empresaId, db = pool) {
  const [{ rows: grupos }, { rows: membros }] = await Promise.all([
    db.query('SELECT id, nome, projeta_dfc FROM dfc_agrupadores WHERE empresa_id = $1 ORDER BY lower(nome), id', [empresaId]),
    db.query(
      `SELECT ac.agrupador_id, ac.centro_id
         FROM dfc_agrupadores_centros ac JOIN centros_custo_sienge c ON c.empresa_id = ac.empresa_id AND c.sienge_id = ac.centro_id
        WHERE ac.empresa_id = $1 ORDER BY c.dfc_ordem ASC NULLS LAST, c.sienge_id::text`,
      [empresaId]
    ),
  ]);
  return grupos.map((g) => ({
    id: g.id,
    nome: g.nome,
    projeta_dfc: g.projeta_dfc,
    centros: membros.filter((m) => m.agrupador_id === g.id).map((m) => m.centro_id),
  }));
}

function nomeValido(nome) {
  const n = String(nome || '').trim().replace(/\s+/g, ' ');
  if (!n) throw erro(400, 'Informe o nome do agrupador.');
  if (n.length > 120) throw erro(400, 'O nome do agrupador pode ter no máximo 120 caracteres.');
  return n;
}

async function nomeLivre(db, empresaId, nome, ignorarId = null) {
  const { rows } = await db.query(
    'SELECT 1 FROM dfc_agrupadores WHERE empresa_id = $1 AND lower(nome) = lower($2) AND id IS DISTINCT FROM $3',
    [empresaId, nome, ignorarId]
  );
  if (rows[0]) throw erro(400, `Já existe um agrupador "${nome}".`);
}

async function obterAgrupador(db, empresaId, id) {
  const { rows } = await db.query('SELECT id, nome, projeta_dfc FROM dfc_agrupadores WHERE empresa_id = $1 AND id = $2', [empresaId, id]);
  if (!rows[0]) throw erro(404, 'Agrupador não encontrado.');
  return rows[0];
}

async function criar(empresaId, { nome }) {
  const n = nomeValido(nome);
  return transacao(async (db) => {
    await nomeLivre(db, empresaId, n);
    const { rows } = await db.query('INSERT INTO dfc_agrupadores (empresa_id, nome) VALUES ($1, $2) RETURNING id', [empresaId, n]);
    return (await listarAgrupadores(empresaId, db)).find((g) => g.id === rows[0].id);
  });
}

// `patch`: { nome?, projeta_dfc? }. O Projeta DFC vale pra todos os centros dentro dele.
async function atualizar(empresaId, id, patch) {
  return transacao(async (db) => {
    const antes = { ...(await obterAgrupador(db, empresaId, id)) };
    antes.centros = (await listarAgrupadores(empresaId, db)).find((g) => g.id === id)?.centros || [];
    if (patch.nome !== undefined) {
      const n = nomeValido(patch.nome);
      await nomeLivre(db, empresaId, n, id);
      await db.query('UPDATE dfc_agrupadores SET nome = $3, atualizado_em = now() WHERE empresa_id = $1 AND id = $2', [empresaId, id, n]);
    }
    if (patch.projeta_dfc !== undefined) {
      const valor = Boolean(patch.projeta_dfc);
      await db.query('UPDATE dfc_agrupadores SET projeta_dfc = $3, atualizado_em = now() WHERE empresa_id = $1 AND id = $2', [empresaId, id, valor]);
      await db.query(
        `UPDATE centros_custo_sienge c SET projeta_dfc = $3
           FROM dfc_agrupadores_centros ac
          WHERE ac.empresa_id = $1 AND ac.agrupador_id = $2 AND c.empresa_id = ac.empresa_id AND c.sienge_id = ac.centro_id`,
        [empresaId, id, valor]
      );
    }
    const depois = (await listarAgrupadores(empresaId, db)).find((g) => g.id === id);
    return { antes, depois };
  });
}

// Exclui o agrupador: os centros voltam a ser centros soltos, com o Projeta DFC que tinham nele.
async function excluir(empresaId, id) {
  return transacao(async (db) => {
    const antes = (await listarAgrupadores(empresaId, db)).find((g) => g.id === id);
    if (!antes) throw erro(404, 'Agrupador não encontrado.');
    await db.query('DELETE FROM dfc_agrupadores WHERE empresa_id = $1 AND id = $2', [empresaId, id]);
    return antes;
  });
}

// Põe o centro no agrupador (`agrupadorId` null = tira). Ao entrar, o centro fica com o Projeta DFC do agrupador.
// Devolve { centro: { sienge_id, name, apelido }, de, para } (de/para = { id, nome } ou null).
async function mover(empresaId, centroId, agrupadorId) {
  return transacao(async (db) => {
    const { rows: cs } = await db.query(
      `SELECT c.sienge_id, c.name, c.apelido, c.projeta_dfc, ac.agrupador_id, a.nome AS agrupador
         FROM centros_custo_sienge c
         LEFT JOIN dfc_agrupadores_centros ac ON ac.empresa_id = c.empresa_id AND ac.centro_id = c.sienge_id
         LEFT JOIN dfc_agrupadores a ON a.id = ac.agrupador_id
        WHERE c.empresa_id = $1 AND c.sienge_id = $2
        FOR UPDATE OF c`,
      [empresaId, centroId]
    );
    const centro = cs[0];
    if (!centro) throw erro(404, 'Centro de custo não encontrado.');
    const de = centro.agrupador_id ? { id: centro.agrupador_id, nome: centro.agrupador } : null;
    if ((de?.id ?? null) === (agrupadorId ?? null)) return { centro, de: null, para: null };
    let para = null;
    if (agrupadorId) {
      const g = await obterAgrupador(db, empresaId, agrupadorId);
      para = { id: g.id, nome: g.nome };
      await db.query(
        `INSERT INTO dfc_agrupadores_centros (empresa_id, centro_id, agrupador_id) VALUES ($1, $2, $3)
         ON CONFLICT (empresa_id, centro_id) DO UPDATE SET agrupador_id = EXCLUDED.agrupador_id`,
        [empresaId, centroId, g.id]
      );
      await db.query('UPDATE centros_custo_sienge SET projeta_dfc = $3 WHERE empresa_id = $1 AND sienge_id = $2', [
        empresaId,
        centroId,
        g.projeta_dfc,
      ]);
    } else {
      await db.query('DELETE FROM dfc_agrupadores_centros WHERE empresa_id = $1 AND centro_id = $2', [empresaId, centroId]);
    }
    return { centro, de, para };
  });
}

// ------------------------------------------------------------------------------------- aba Plano Contas

// As escolhas da janela do plano agrupador: cada agrupador (com os centros dele que têm Projeta DFC) e cada
// centro com Projeta DFC fora de agrupador, por nome —
// [{ chave, name, agrupador (nome ou null), centros: [ids], membros: [{ id, nome, rotulo }] }].
async function unidades(empresaId) {
  const { rows } = await pool.query(
    `SELECT c.sienge_id::int AS id, c.name AS nome, ${ROTULO} AS rotulo, a.id AS agrupador_id, a.nome AS agrupador
       FROM centros_custo_sienge c
       LEFT JOIN dfc_agrupadores_centros ac ON ac.empresa_id = c.empresa_id AND ac.centro_id = c.sienge_id
       LEFT JOIN dfc_agrupadores a ON a.id = ac.agrupador_id
      WHERE c.empresa_id = $1 AND c.projeta_dfc
      ORDER BY c.sienge_id::text`,
    [empresaId]
  );
  const lista = [];
  const doGrupo = new Map();
  rows.forEach((r) => {
    const membro = { id: r.id, nome: r.nome, rotulo: r.rotulo };
    if (r.agrupador_id === null) {
      lista.push({ chave: `c${r.id}`, name: r.rotulo, agrupador: null, centros: [r.id], membros: [membro] });
      return;
    }
    if (!doGrupo.has(r.agrupador_id)) {
      const u = { chave: `a${r.agrupador_id}`, name: r.agrupador, agrupador: r.agrupador, centros: [], membros: [] };
      doGrupo.set(r.agrupador_id, u);
      lista.push(u);
    }
    const u = doGrupo.get(r.agrupador_id);
    u.centros.push(r.id);
    u.membros.push(membro);
  });
  return lista.sort((x, y) => x.name.localeCompare(y.name, 'pt-BR'));
}

// Centro → { id, nome, total } do agrupador dele (total = centros do agrupador), pros cards do Plano Contas.
async function mapaAgrupadores(empresaId) {
  const { rows } = await pool.query(
    `SELECT ac.centro_id, a.id, a.nome, count(*) OVER (PARTITION BY a.id)::int AS total
       FROM dfc_agrupadores_centros ac JOIN dfc_agrupadores a ON a.id = ac.agrupador_id
      WHERE ac.empresa_id = $1`,
    [empresaId]
  );
  return new Map(rows.map((r) => [r.centro_id, { id: r.id, nome: r.nome, total: r.total }]));
}

// Os centros de um card juntados pelos agrupadores (mesmo formato do drePlanoContas.service unidadesDe):
// [{ chave, nome, agrupador (bool), total, centros: [{ centro_id, name }] }], por nome.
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

module.exports = { listarAgrupadores, criar, atualizar, excluir, mover, unidades, mapaAgrupadores, unidadesDe };
