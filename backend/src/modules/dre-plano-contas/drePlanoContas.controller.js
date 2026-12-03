const { z } = require('zod');
const pool = require('../../config/db');
const service = require('./drePlanoContas.service');
const excel = require('./drePlanoContas.excel');
const c = require('../dre-versoes/carimbo');

// Carimbo (aba Versões): qual plano (Global, o próprio do centro ou um agrupador) e a classificação da conta.
async function nomeGrupo(empresaId, grupoId) {
  const { rows } = await pool.base.query('SELECT nome FROM dre_plano_contas_grupos WHERE empresa_id = $1 AND id = $2', [empresaId, grupoId]);
  return `"${rows[0]?.nome || grupoId}"`;
}
const nomePlano = async (empresaId, { centroId, grupoId }) =>
  grupoId
    ? `Plano agrupador ${await nomeGrupo(empresaId, grupoId)}`
    : centroId
      ? `Plano próprio de ${await c.rotuloCentro(empresaId, centroId)}`
      : 'Plano Global';
const nomesCentros = async (empresaId, ids) => (ids.length ? (await Promise.all(ids.map((id) => c.rotuloCentro(empresaId, id)))).join(', ') : '(nenhum)');
function classificacao(linha, nomes) {
  if (!linha) return '(vazio)';
  if (linha.nao_entra) return 'NÃO ENTRA NA DRE';
  return linha.mascara_id ? c.txt(nomes.get(Number(linha.mascara_id))) : '(vazio)';
}

const empresaIdSchema = z.coerce.number().int().positive('Empresa inválida.');
const siengeIdSchema = z.coerce.number().int().positive('Conta inválida.');
const emptyToNull = (v) => (v === '' || v === undefined ? null : v);

// Corpo parcial: só o que vier muda. Máscara DRE — `nao_entra: true` = "NÃO ENTRA NA DRE" (a máscara é
// ignorada); sem ele, mascara_id null limpa. Origem Projeção — `origem_projecao` (null limpa).
const updateSchema = z.object({
  mascara_id: z.preprocess(emptyToNull, z.coerce.number().int().positive().nullable()).optional(),
  nao_entra: z.boolean().optional(),
  origem_projecao: z
    .preprocess(emptyToNull, z.enum(service.ORIGENS_PROJECAO, { errorMap: () => ({ message: 'Origem Projeção inválida.' }) }).nullable())
    .optional(),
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
  if (copiarDe.tipo === 'global') return 'copiando o Plano Global';
  if (copiarDe.tipo === 'branco') return 'em branco';
  if (copiarDe.tipo === 'grupo') return `copiando o plano agrupador ${await nomeGrupo(empresaId, copiarDe.id)}`;
  return `copiando o plano de ${await c.rotuloCentro(empresaId, copiarDe.id)}`;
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
    const corpo = req.body || {};
    const dados = updateSchema.parse(corpo);
    const patch = {};
    // Máscara DRE: muda se vier mascara_id ou nao_entra (os dois andam juntos).
    if ('mascara_id' in corpo || 'nao_entra' in corpo) {
      patch.mascaraId = dados.mascara_id ?? null;
      patch.naoEntra = dados.nao_entra ?? false;
    }
    if ('origem_projecao' in corpo) patch.origem = dados.origem_projecao ?? null;
    if (!Object.keys(patch).length) throw erro(400, 'Nada para alterar.');
    const plano = planoDe(corpo);
    const antes = (await service.list(empresaId, plano)).find((x) => String(x.sienge_id) === String(siengeId)) || null;
    const depois = await service.update(empresaId, siengeId, patch, plano);
    const nomes = await c.nomesMascaras([antes?.mascara_id, depois?.mascara_id]);
    const partes = [];
    if (classificacao(antes, nomes) !== classificacao(depois, nomes)) partes.push(`Máscara DRE ${classificacao(antes, nomes)} → ${classificacao(depois, nomes)}`);
    if ((antes?.origem_projecao || null) !== (depois?.origem_projecao || null)) {
      const o = c.rotulo('origemProjecao');
      partes.push(`Origem Projeção ${o(antes?.origem_projecao)} → ${o(depois?.origem_projecao)}`);
    }
    if (partes.length) {
      await c.carimbar(req, {
        descricao: `${await nomePlano(empresaId, plano)} › ${await c.rotuloConta(empresaId, siengeId)}: ${partes.join('; ')}.`,
        detalhes: { centro_id: plano.centroId ?? null, grupo_id: plano.grupoId ?? null, sienge_id: siengeId, antes, depois },
      });
    }
    res.json(depois);
  } catch (err) {
    tratar(err, next);
  }
}

// DE-PARA: cada lado do DE é 'qualquer' | 'vazio' | valor (+ 'nao_entra' na máscara); cada lado do PARA é
// 'manter' | 'vazio' | valor (+ 'nao_entra' na máscara).
const deParaLado = (coringa, rotuloCampo) => ({
  mascara: z.union([z.enum([coringa, 'vazio', 'nao_entra']), z.coerce.number().int().positive()], {
    errorMap: () => ({ message: `Máscara DRE do ${rotuloCampo} inválida.` }),
  }),
  origem: z.enum([coringa, 'vazio', ...service.ORIGENS_PROJECAO], {
    errorMap: () => ({ message: `Origem Projeção do ${rotuloCampo} inválida.` }),
  }),
});
const deParaSchema = z.object({
  de: z.object(deParaLado('qualquer', 'DE'), { required_error: 'Informe o DE.' }),
  para: z.object(deParaLado('manter', 'PARA'), { required_error: 'Informe o PARA.' }),
});

// POST /:empresaId/de-para — troca em massa (service.dePara). Um carimbo só pra troca inteira, com as contas.
async function dePara(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const { de, para } = deParaSchema.parse(req.body || {});
    const plano = planoDe(req.body);
    const r = await service.dePara(empresaId, { de, para }, plano);
    if (r.alteradas.length) {
      const nomes = await c.nomesMascaras([de.mascara, para.mascara].filter((v) => typeof v === 'number'));
      const o = c.rotulo('origemProjecao');
      const txtMascara = (v) => (v === 'vazio' ? '(vazio)' : v === 'nao_entra' ? 'NÃO ENTRA NA DRE' : c.txt(nomes.get(v)));
      const lados = [];
      if (de.mascara !== 'qualquer' || para.mascara !== 'manter') {
        lados.push(
          `Máscara DRE ${de.mascara === 'qualquer' ? '(qualquer)' : txtMascara(de.mascara)} → ${
            para.mascara === 'manter' ? '(mantida)' : txtMascara(para.mascara)
          }`
        );
      }
      if (de.origem !== 'qualquer' || para.origem !== 'manter') {
        const txtOrigem = (v) => (v === 'vazio' ? '(vazio)' : o(v));
        lados.push(
          `Origem Projeção ${de.origem === 'qualquer' ? '(qualquer)' : txtOrigem(de.origem)} → ${
            para.origem === 'manter' ? '(mantida)' : txtOrigem(para.origem)
          }`
        );
      }
      const contas = await Promise.all(r.alteradas.slice(0, 30).map((x) => c.rotuloConta(empresaId, x.sienge_id)));
      const resto = r.alteradas.length - contas.length;
      await c.carimbar(req, {
        descricao: `${await nomePlano(empresaId, plano)} › DE-PARA: ${lados.join('; ')} em ${r.alteradas.length} conta(s): ${contas.join(', ')}${
          resto > 0 ? ` e mais ${resto}` : ''
        }.`,
        detalhes: { centro_id: plano.centroId ?? null, grupo_id: plano.grupoId ?? null, de, para, alteradas: r.alteradas },
      });
    }
    res.json({ alteradas: r.alteradas.length });
  } catch (err) {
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
    await c.carimbar(req, {
      descricao: `Excluiu o plano próprio de ${await c.rotuloCentro(empresaId, centroId)} (o centro volta a seguir o Plano Global).`,
      detalhes: { centro_id: centroId },
    });
    res.json(r);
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
    await c.carimbar(req, {
      descricao: `Criou o plano agrupador "${nome}", ${await rotuloOrigem(empresaId, copiarDe)} (${r.contas_copiadas} contas), com os centros: ${await nomesCentros(
        empresaId,
        centros
      )}.`,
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
      await c.carimbar(req, {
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
    await c.carimbar(req, {
      descricao: `Excluiu o plano agrupador "${r.nome}" (os centros voltam a seguir o Plano Global: ${await nomesCentros(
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
    res.setHeader('Content-Disposition', `attachment; filename="plano-de-contas-dre.xlsx"; filename*=UTF-8''${encodeURIComponent(nome)}`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.end(buffer);
  } catch (err) {
    tratar(err, next);
  }
}

module.exports = { list, update, dePara, listVersoes, excluirVersao, listGrupos, criarGrupo, editarGrupo, excluirGrupo, resumo, exportarExcel };
