const { z } = require('zod');
const service = require('./dfcPlanoContas.service');
const excel = require('./dfcPlanoContas.excel');
const pool = require('../../config/db');
const { carimbar, mudancas, sn, rotulo, rotuloConta, rotuloCentro, nomeMascara } = require('../dfc-versoes/carimbo');

// Versões da DFC: a classificação da conta antes da alteração (Global, do plano próprio do centro ou do
// agrupador), no public.
async function classificacaoAntes(empresaId, siengeId, { centroId, grupoId }) {
  const { rows } = grupoId
    ? await pool.base.query(
        'SELECT mascara_id, origem_projecao, projeta_dfc FROM dfc_plano_contas_grupo_contas WHERE empresa_id = $1 AND grupo_id = $2 AND sienge_id = $3',
        [empresaId, grupoId, siengeId]
      )
    : centroId
    ? await pool.base.query(
        'SELECT mascara_id, origem_projecao, projeta_dfc FROM dfc_plano_contas_centro WHERE empresa_id = $1 AND centro_id = $2 AND sienge_id = $3',
        [empresaId, centroId, siengeId]
      )
    : await pool.base.query('SELECT mascara_id, origem_projecao, projeta_dfc FROM dfc_plano_contas WHERE empresa_id = $1 AND sienge_id = $2', [
        empresaId,
        siengeId,
      ]);
  return rows[0] || { mascara_id: null, origem_projecao: null, projeta_dfc: true };
}

// Opções fixas da "Origem Projeção" (pedido do usuário) — mesma lista do CHECK da tabela e de
// frontend/src/pages/Operacoes/DfcConstrutoras/DfcPlanoContasTab.jsx (ORIGENS_PROJECAO).
const ORIGENS = [
  'CEF_NOVO_REGISTRO',
  'CEF_MEDICAO',
  'CEF_CREDITO_PJ',
  'CEF_JUROS',
  'CEF_AMORTIZACAO',
  'SIENGE_ORCAMENTO_EMPRESARIAL',
  'SIENGE_AGING',
  'HORIZON_ORCAMENTO_INFORMADO',
];

const empresaIdSchema = z.coerce.number().int().positive('Empresa inválida.');
const siengeIdSchema = z.coerce.number().int().positive('Conta inválida.');
const emptyToNull = (v) => (v === '' || v === undefined ? null : v);

// Os campos sempre juntos (a linha inteira vem do estado da tela).
const updateSchema = z.object({
  mascara_id: z.preprocess(emptyToNull, z.coerce.number().int().positive().nullable()),
  origem_projecao: z.preprocess(
    emptyToNull,
    z.enum(ORIGENS, { errorMap: () => ({ message: 'Origem da projeção inválida.' }) }).nullable()
  ),
  // "Projeta DFC": desmarcada, a conta some do Orçamento dos centros que usam o plano.
  projeta_dfc: z.boolean().optional().default(true),
  // true = a origem CEF já estava em outra conta e o usuário confirmou transferir pra esta.
  transferir: z.boolean().optional().default(false),
});

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// `centro` (query ou corpo): versão própria do centro de custo; sem ele, o plano Global.
const centroSchema = z.preprocess(
  (v) => (v === '' || v === undefined || v === null ? null : v),
  z.coerce.number().int().positive('Centro de custo inválido.').nullable()
);

// `grupo` (query ou corpo): um plano agrupador; vence o `centro`.
const grupoSchema = z.preprocess(
  (v) => (v === '' || v === undefined || v === null ? null : v),
  z.coerce.number().int().positive('Plano agrupador inválido.').nullable()
);
const planoDe = (fonte) => {
  const grupoId = grupoSchema.parse(fonte?.grupo);
  return grupoId ? { grupoId } : { centroId: centroSchema.parse(fonte?.centro) };
};

async function nomeGrupo(empresaId, grupoId) {
  const { rows } = await pool.base.query('SELECT nome FROM dfc_plano_contas_grupos WHERE empresa_id = $1 AND id = $2', [empresaId, grupoId]);
  return `"${rows[0]?.nome || grupoId}"`;
}
const nomesCentros = async (empresaId, ids) => (ids.length ? (await Promise.all(ids.map((id) => rotuloCentro(empresaId, id)))).join(', ') : '(nenhum)');

// De onde um plano novo começa: 'global', 'branco', o id de um centro (o plano próprio dele) ou 'g<id>' (um
// agrupador) → { tipo, id }.
const copiarDeSchema = z
  .union([z.enum(['global', 'branco']), z.string().regex(/^g\d+$/), z.coerce.number().int().positive()], {
    errorMap: () => ({ message: 'Escolha se o plano começa em branco ou copiando outro plano.' }),
  })
  .transform((v) =>
    v === 'global' || v === 'branco' ? { tipo: v } : typeof v === 'string' ? { tipo: 'grupo', id: Number(v.slice(1)) } : { tipo: 'centro', id: v }
  );
async function rotuloOrigem(empresaId, copiarDe) {
  if (copiarDe.tipo === 'global') return 'copiando o Global';
  if (copiarDe.tipo === 'branco') return 'em branco';
  if (copiarDe.tipo === 'grupo') return `copiando o plano agrupador ${await nomeGrupo(empresaId, copiarDe.id)}`;
  return `copiando o plano de ${await rotuloCentro(empresaId, copiarDe.id)}`;
}

const grupoCorpoSchema = z.object({
  nome: z.string({ required_error: 'Informe o nome do plano.' }).trim().min(1, 'Informe o nome do plano.').max(120, 'Nome muito longo (até 120 caracteres).'),
  centros: z.array(z.coerce.number().int().positive(), { required_error: 'Escolha os centros de custo.' }).transform((l) => [...new Set(l)]),
});

function tratar(err, next) {
  if (err.issues) return next(erro(400, err.issues[0].message));
  return next(err);
}

async function list(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    res.json(await service.list(empresaId, planoDe(req.query)));
  } catch (err) {
    tratar(err, next);
  }
}

async function update(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const siengeId = siengeIdSchema.parse(req.params.siengeId);
    const { transferir, ...dados } = updateSchema.parse(req.body);
    const plano = planoDe(req.body);
    const antes = await classificacaoAntes(empresaId, siengeId, plano);
    const salvo = await service.update(empresaId, siengeId, dados, { transferir, ...plano, usuarioId: req.user.id });
    const partes = mudancas(antes, salvo, { origem_projecao: ['Origem Projeção', rotulo('origemProjecao')], projeta_dfc: ['Projeta DFC', sn] });
    if (String(antes.mascara_id ?? '') !== String(salvo.mascara_id ?? '')) {
      partes.unshift(`Máscara DFC: ${await nomeMascara(antes.mascara_id)} → ${await nomeMascara(salvo.mascara_id)}`);
    }
    if (partes.length) {
      const nome = plano.grupoId
        ? `plano agrupador ${await nomeGrupo(empresaId, plano.grupoId)}`
        : plano.centroId
          ? `plano próprio de ${await rotuloCentro(empresaId, plano.centroId)}`
          : 'plano Global';
      await carimbar(req, {
        descricao: `Conta ${await rotuloConta(empresaId, siengeId)} (${nome}): ${partes.join('; ')}${
          salvo.origem_retirada_de ? `; a origem saiu da conta ${await rotuloConta(empresaId, salvo.origem_retirada_de)}` : ''
        }.`,
        detalhes: { sienge_id: siengeId, centro_id: plano.centroId ?? null, grupo_id: plano.grupoId ?? null, antes, depois: salvo },
        chave: `plano:${plano.grupoId ? `g${plano.grupoId}` : plano.centroId || 'global'}:${siengeId}`,
      });
    }
    res.json(salvo);
  } catch (err) {
    // Origem CEF em uso em outra conta: devolve qual é, pra tela perguntar se transfere.
    if (err.codigo === 'ORIGEM_CEF_EM_USO') {
      return res.status(409).json({ message: err.message, codigo: err.codigo, conta: err.conta });
    }
    tratar(err, next);
  }
}

// DE-PARA: cada lado do DE é 'qualquer' | 'vazio' | valor; cada lado do PARA é 'manter' | 'vazio' | valor.
const deParaLado = (coringa, rotuloCampo) => ({
  mascara: z.union([z.enum([coringa, 'vazio']), z.coerce.number().int().positive()], {
    errorMap: () => ({ message: `Máscara DFC do ${rotuloCampo} inválida.` }),
  }),
  origem: z.enum([coringa, 'vazio', ...ORIGENS], { errorMap: () => ({ message: `Origem Projeção do ${rotuloCampo} inválida.` }) }),
});
const deParaSchema = z.object({
  de: z.object(deParaLado('qualquer', 'DE'), { required_error: 'Informe o DE.' }),
  para: z.object(deParaLado('manter', 'PARA'), { required_error: 'Informe o PARA.' }),
  transferir: z.boolean().optional().default(false),
});

const ROTULO_ORIGEM_TXT = (v) => (v ? rotulo('origemProjecao')(v) : '(vazio)');
async function textoLado(valor, campo, coringa) {
  if (valor === coringa) return null;
  if (valor === 'vazio') return '(vazio)';
  return campo === 'mascara' ? nomeMascara(valor) : ROTULO_ORIGEM_TXT(valor);
}

// POST /:empresaId/de-para — troca em massa (service.dePara). Um carimbo só pra troca inteira, com as contas.
async function dePara(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const { de, para, transferir } = deParaSchema.parse(req.body || {});
    const plano = planoDe(req.body);
    const r = await service.dePara(empresaId, { de, para }, { transferir, ...plano, usuarioId: req.user.id });
    if (r.alteradas.length) {
      const nome = plano.grupoId
        ? `plano agrupador ${await nomeGrupo(empresaId, plano.grupoId)}`
        : plano.centroId
          ? `plano próprio de ${await rotuloCentro(empresaId, plano.centroId)}`
          : 'plano Global';
      const lados = [];
      for (const [campo, titulo] of [
        ['mascara', 'Máscara DFC'],
        ['origem', 'Origem Projeção'],
      ]) {
        const deTxt = await textoLado(de[campo], campo, 'qualquer');
        const paraTxt = await textoLado(para[campo], campo, 'manter');
        if (deTxt || paraTxt) lados.push(`${titulo} ${deTxt || '(qualquer)'} → ${paraTxt || '(mantida)'}`);
      }
      const contas = await Promise.all(r.alteradas.slice(0, 30).map((c) => rotuloConta(empresaId, c.sienge_id)));
      const resto = r.alteradas.length - contas.length;
      await carimbar(req, {
        descricao: `DE-PARA no ${nome}: ${lados.join('; ')} em ${r.alteradas.length} conta(s): ${contas.join(', ')}${
          resto > 0 ? ` e mais ${resto}` : ''
        }${r.origem_retirada_de ? `; a origem saiu da conta ${await rotuloConta(empresaId, r.origem_retirada_de)}` : ''}.`,
        detalhes: { centro_id: plano.centroId ?? null, grupo_id: plano.grupoId ?? null, de, para, alteradas: r.alteradas },
      });
    }
    res.json({ alteradas: r.alteradas.length, origem_retirada_de: r.origem_retirada_de });
  } catch (err) {
    if (err.codigo === 'ORIGEM_CEF_EM_USO') {
      return res.status(409).json({ message: err.message, codigo: err.codigo, conta: err.conta });
    }
    tratar(err, next);
  }
}

async function listVersoes(req, res, next) {
  try {
    res.json(await service.listVersoes(empresaIdSchema.parse(req.params.empresaId)));
  } catch (err) {
    tratar(err, next);
  }
}

async function excluirVersao(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const centroId = z.coerce.number().int().positive('Centro de custo inválido.').parse(req.params.centroId);
    const r = await service.excluirVersao(empresaId, centroId);
    await carimbar(req, {
      descricao: `Excluiu o plano de contas próprio de ${await rotuloCentro(empresaId, centroId)} (o centro volta a usar o Global).`,
      detalhes: { centro_id: centroId },
    });
    res.json(r);
  } catch (err) {
    tratar(err, next);
  }
}

async function listTodas(req, res, next) {
  try {
    res.json(await service.listTodas(empresaIdSchema.parse(req.params.empresaId)));
  } catch (err) {
    tratar(err, next);
  }
}

async function listGrupos(req, res, next) {
  try {
    res.json(await service.listGrupos(empresaIdSchema.parse(req.params.empresaId)));
  } catch (err) {
    tratar(err, next);
  }
}

async function criarGrupo(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const { nome, centros } = grupoCorpoSchema.parse(req.body || {});
    const copiarDe = copiarDeSchema.parse(req.body?.copiar_de);
    const r = await service.criarGrupo(empresaId, { nome, centros, copiarDe }, req.user.id);
    await carimbar(req, {
      descricao: `Criou o plano agrupador "${nome}" (${await rotuloOrigem(empresaId, copiarDe)}), com os centros: ${await nomesCentros(empresaId, centros)}.`,
      detalhes: { grupo_id: r.id, nome, centros, copiar_de: req.body?.copiar_de },
    });
    res.status(201).json(r);
  } catch (err) {
    tratar(err, next);
  }
}

async function editarGrupo(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const grupoId = z.coerce.number().int().positive('Plano agrupador inválido.').parse(req.params.grupoId);
    const { nome, centros } = grupoCorpoSchema.parse(req.body || {});
    const r = await service.editarGrupo(empresaId, grupoId, { nome, centros });
    const partes = [];
    if (r.antes.nome !== nome) partes.push(`renomeado de "${r.antes.nome}" para "${nome}"`);
    if (r.entraram.length) partes.push(`entraram ${await nomesCentros(empresaId, r.entraram)}`);
    if (r.sairam.length) partes.push(`saíram (voltam ao Global) ${await nomesCentros(empresaId, r.sairam)}`);
    if (partes.length) {
      await carimbar(req, {
        descricao: `Plano agrupador "${nome}": ${partes.join('; ')}.`,
        detalhes: { grupo_id: grupoId, antes: r.antes, depois: r.depois },
      });
    }
    res.json({ id: grupoId, nome, centros });
  } catch (err) {
    tratar(err, next);
  }
}

async function excluirGrupo(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const grupoId = z.coerce.number().int().positive('Plano agrupador inválido.').parse(req.params.grupoId);
    const centros = (await service.listGrupos(empresaId)).find((g) => g.id === grupoId)?.centros || [];
    const r = await service.excluirGrupo(empresaId, grupoId);
    await carimbar(req, {
      descricao: `Excluiu o plano agrupador "${r.nome}" (os centros voltam a usar o Global: ${await nomesCentros(
        empresaId,
        centros.map((x) => x.centro_id)
      )}).`,
      detalhes: { grupo_id: grupoId, centros: centros.map((x) => x.centro_id) },
    });
    res.json({ ok: true });
  } catch (err) {
    tratar(err, next);
  }
}

async function resumo(req, res, next) {
  try {
    res.json(await service.resumo(empresaIdSchema.parse(req.params.empresaId)));
  } catch (err) {
    tratar(err, next);
  }
}

// GET /:empresaId/excel?centro=&grupo= — o .xlsx espelho da tabela do plano aberto (sem os dois = Global).
async function exportarExcel(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const { buffer, nome } = await excel.gerar(empresaId, planoDe(req.query), req.user.id);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="plano-de-contas-dfc.xlsx"; filename*=UTF-8''${encodeURIComponent(nome)}`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.end(buffer);
  } catch (err) {
    tratar(err, next);
  }
}

module.exports = {
  list,
  update,
  dePara,
  listVersoes,
  excluirVersao,
  listTodas,
  listGrupos,
  criarGrupo,
  editarGrupo,
  excluirGrupo,
  resumo,
  exportarExcel,
};
