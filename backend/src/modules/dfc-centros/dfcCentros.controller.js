const { z } = require('zod');
const service = require('./dfcCentros.service');
const excel = require('./dfcCentros.excel');
const agrupadores = require('../dfc-agrupadores/agrupadores.service');
const previsionService = require('../prevision-dashboards/prevision.service');
const pool = require('../../config/db');
const { carimbar, mudancas, sn, txt, rotulo, rotuloCentro } = require('../dfc-versoes/carimbo');

const empresaIdSchema = z.coerce.number().int().positive('Empresa inválida.');
const siengeIdSchema = z.coerce.number().int().positive('Centro de custo inválido.');

const emptyToNull = (v) => (v === '' || v === undefined ? null : v);

// Os campos da aba, sempre juntos (a linha inteira vem do estado da tela). Contrato Caixa e
// Código Prevision são as MESMAS colunas do cadastro do centro de custo (Cadastros > Centros de
// Custos > Código Contrato Caixa / Código Prevision) — gravar aqui muda lá também.
const updateSchema = z.object({
  natureza: z.preprocess(
    emptyToNull,
    z.enum(['OBRA', 'ADMINISTRATIVO'], { errorMap: () => ({ message: 'Escolha Obra ou Administrativo.' }) }).nullable()
  ),
  projeta_dfc: z.boolean({ invalid_type_error: 'Projeta DFC inválido.' }).default(false),
  codigo_contrato_caixa: z.preprocess(emptyToNull, z.coerce.string().max(50).nullable()),
  codigo_prevision: z.preprocess(emptyToNull, z.coerce.string().max(50).nullable()),
});

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

function tratar(err, next) {
  if (err.issues) return next(erro(400, err.issues[0].message));
  return next(err);
}

async function list(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    res.json(await service.list(empresaId));
  } catch (err) {
    tratar(err, next);
  }
}

async function listContratosCaixa(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    res.json(await service.listContratosCaixa(empresaId));
  } catch (err) {
    tratar(err, next);
  }
}

// Mesma lista da combobox "Código Prevision" do cadastro do centro de custo (vem ao vivo da API
// do Prevision) — exposta aqui também pra quem só tem acesso à DFC.
async function listProjetosPrevision(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    res.json(await previsionService.listarProjetos(empresaId));
  } catch (err) {
    tratar(err, next);
  }
}

async function update(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const siengeId = siengeIdSchema.parse(req.params.siengeId);
    const dados = updateSchema.parse(req.body);
    // Versões da DFC: o carimbo (aba Versões › Centros Custos). O centro antes, no public.
    const { rows: antes } = await pool.base.query(
      `SELECT c.natureza, c.projeta_dfc, c.codigo_contrato_caixa, c.codigo_prevision, a.nome AS agrupador
         FROM centros_custo_sienge c
         LEFT JOIN dfc_agrupadores_centros ac ON ac.empresa_id = c.empresa_id AND ac.centro_id = c.sienge_id
         LEFT JOIN dfc_agrupadores a ON a.id = ac.agrupador_id
        WHERE c.empresa_id = $1 AND c.sienge_id = $2`,
      [empresaId, siengeId]
    );
    // Centro dentro de agrupador: o Projeta DFC é o do agrupador (decisão do usuário, 09/12/2026).
    if (antes[0]?.agrupador && Boolean(antes[0].projeta_dfc) !== Boolean(dados.projeta_dfc)) {
      throw erro(400, `Este centro está no agrupador "${antes[0].agrupador}": o Projeta DFC é o do agrupador.`);
    }
    const item = await service.update(empresaId, siengeId, dados);
    if (!item) throw erro(404, 'Centro de custo não encontrado.');
    const partes = mudancas(antes[0], item, {
      natureza: ['Tipo', rotulo('natureza')],
      projeta_dfc: ['Projeta DFC', sn],
      codigo_contrato_caixa: ['Contrato Caixa', txt],
      codigo_prevision: ['Prevision', txt],
    });
    if (partes.length) {
      const mudouNatureza = antes[0] && String(antes[0].natureza ?? '') !== String(item.natureza ?? '');
      await carimbar(req, {
        descricao: `${await rotuloCentro(empresaId, siengeId)}: ${partes.join('; ')}.`,
        // `natureza` nos detalhes: a natureza (Tipo) mudada pela DFC volta ao excluir a versão (dfc-versoes/fotos.js).
        detalhes: { centro_id: siengeId, antes: antes[0] || null, depois: item, ...(mudouNatureza ? { natureza: { antes: antes[0].natureza, depois: item.natureza } } : {}) },
        chave: `centro:${siengeId}`,
      });
    }
    res.json(item);
  } catch (err) {
    tratar(err, next);
  }
}

// Ordem livre da aba (arrastando centros e agrupadores — pedido de 09/12/2026): grava a lista inteira. O carimbo
// diz o que mudou de lugar; arrastes seguidos do mesmo usuário viram uma linha só (chave).
const ordemSchema = z.object({
  ordem: z.array(z.coerce.number().int().positive('Centro de custo inválido.')).max(5000),
  movido: z.string().max(200).optional(),
});

async function reordenar(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const { ordem, movido } = ordemSchema.parse(req.body || {});
    const antes = (await service.list(empresaId)).map((x) => Number(x.sienge_id));
    const depois = await service.reordenar(empresaId, ordem);
    if (antes.join(',') !== depois.map((x) => Number(x.sienge_id)).join(',')) {
      await carimbar(req, {
        descricao: movido ? `Mudou a ordem dos centros de custo (moveu ${movido}).` : 'Mudou a ordem dos centros de custo.',
        detalhes: { campo: 'ordem', antes, depois: depois.map((x) => Number(x.sienge_id)) },
      });
    }
    res.json(depois);
  } catch (err) {
    tratar(err, next);
  }
}

// ------------------------------------------------------------------------------------- agrupadores
// (dfc-agrupadores/agrupadores.service.js: um agrupador junta centros; o Projeta DFC é o dele.)

const agrupadorIdSchema = z.coerce.number().int().positive('Agrupador inválido.');
const agrupadorSchema = z.object({
  nome: z.string({ invalid_type_error: 'Nome inválido.' }).optional(),
  projeta_dfc: z.boolean({ invalid_type_error: 'Projeta DFC inválido.' }).optional(),
});
const moverSchema = z.object({
  agrupador_id: z.preprocess(emptyToNull, z.coerce.number().int().positive('Agrupador inválido.').nullable()),
});

const rotuloDe = (x) => `${x.sienge_id} - ${(x.apelido || '').trim() || x.name}`;

async function nomesDosCentros(empresaId, ids) {
  if (!ids || !ids.length) return '';
  const lista = await service.list(empresaId);
  return ids
    .map((id) => lista.find((x) => Number(x.sienge_id) === Number(id)))
    .filter(Boolean)
    .map(rotuloDe)
    .join(', ');
}

async function listAgrupadores(req, res, next) {
  try {
    res.json(await agrupadores.listarAgrupadores(empresaIdSchema.parse(req.params.empresaId)));
  } catch (err) {
    tratar(err, next);
  }
}

// As escolhas da janela do plano agrupador (aba Plano Contas): agrupadores e centros soltos com Projeta DFC.
async function unidades(req, res, next) {
  try {
    res.json(await agrupadores.unidades(empresaIdSchema.parse(req.params.empresaId)));
  } catch (err) {
    tratar(err, next);
  }
}

async function criarAgrupador(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const { nome } = agrupadorSchema.parse(req.body || {});
    const g = await agrupadores.criar(empresaId, { nome });
    await carimbar(req, { descricao: `Criou o agrupador "${g.nome}".`, detalhes: { agrupador_id: g.id, nome: g.nome } });
    res.status(201).json(g);
  } catch (err) {
    tratar(err, next);
  }
}

async function atualizarAgrupador(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const id = agrupadorIdSchema.parse(req.params.agrupadorId);
    const patch = agrupadorSchema.parse(req.body || {});
    if (patch.nome === undefined && patch.projeta_dfc === undefined) throw erro(400, 'Nada para alterar.');
    const { antes, depois } = await agrupadores.atualizar(empresaId, id, patch);
    if (patch.nome !== undefined && antes.nome !== depois.nome) {
      await carimbar(req, {
        descricao: `Renomeou o agrupador "${antes.nome}" para "${depois.nome}".`,
        detalhes: { agrupador_id: id, antes: antes.nome, depois: depois.nome },
      });
    }
    if (patch.projeta_dfc !== undefined && Boolean(antes.projeta_dfc) !== Boolean(depois.projeta_dfc)) {
      const nomes = await nomesDosCentros(empresaId, depois.centros);
      await carimbar(req, {
        descricao: `Agrupador "${depois.nome}": Projeta DFC ${sn(antes.projeta_dfc)} → ${sn(depois.projeta_dfc)}${nomes ? ` (vale para ${nomes})` : ''}.`,
        detalhes: { agrupador_id: id, campo: 'projeta_dfc', antes: antes.projeta_dfc, depois: depois.projeta_dfc, centros: depois.centros },
      });
    }
    res.json(depois);
  } catch (err) {
    tratar(err, next);
  }
}

async function excluirAgrupador(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const id = agrupadorIdSchema.parse(req.params.agrupadorId);
    const g = await agrupadores.excluir(empresaId, id);
    const nomes = await nomesDosCentros(empresaId, g.centros);
    await carimbar(req, {
      descricao: `Excluiu o agrupador "${g.nome}"${
        nomes ? ` (${nomes} ${g.centros.length === 1 ? 'voltou a ser centro' : 'voltaram a ser centros'} fora de agrupador)` : ''
      }.`,
      detalhes: { agrupador_id: id, nome: g.nome, centros: g.centros },
    });
    res.json({ ok: true });
  } catch (err) {
    tratar(err, next);
  }
}

// Põe o centro num agrupador (ou tira, com agrupador_id null). Devolve os centros e os agrupadores atualizados.
async function moverCentro(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const siengeId = siengeIdSchema.parse(req.params.siengeId);
    const { agrupador_id: agrupadorId } = moverSchema.parse(req.body || {});
    const r = await agrupadores.mover(empresaId, siengeId, agrupadorId);
    const centros = await service.list(empresaId);
    if (r.de || r.para) {
      const rot = rotuloDe(r.centro);
      const partes = [];
      if (r.de && r.para) partes.push(`${rot} passou do agrupador "${r.de.nome}" para "${r.para.nome}"`);
      else if (r.para) partes.push(`${rot} entrou no agrupador "${r.para.nome}"`);
      else partes.push(`${rot} saiu do agrupador "${r.de.nome}"`);
      const depois = centros.find((x) => Number(x.sienge_id) === siengeId);
      if (depois && Boolean(r.centro.projeta_dfc) !== Boolean(depois.projeta_dfc)) {
        partes.push(`Projeta DFC ${sn(r.centro.projeta_dfc)} → ${sn(depois.projeta_dfc)} (o do agrupador)`);
      }
      await carimbar(req, {
        descricao: `${partes.join('; ')}.`,
        detalhes: { centro_id: siengeId, campo: 'agrupador', antes: r.de ? r.de.id : null, depois: r.para ? r.para.id : null },
      });
    }
    res.json({ centros, agrupadores: await agrupadores.listarAgrupadores(empresaId) });
  } catch (err) {
    tratar(err, next);
  }
}

// Exportar Excel da aba (pedido de 10/12/2026 — dfcCentros.excel.js): agrupadores + centros, na ordem da aba, na
// versão da DFC do pedido. Só leitura (vale também numa versão fechada).
async function exportarExcel(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const { buffer, nome } = await excel.gerar(empresaId, req.user.id);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="centros-de-custo-dfc.xlsx"; filename*=UTF-8''${encodeURIComponent(nome)}`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.end(buffer);
  } catch (err) {
    tratar(err, next);
  }
}

module.exports = {
  exportarExcel,
  list,
  listContratosCaixa,
  listProjetosPrevision,
  update,
  reordenar,
  listAgrupadores,
  unidades,
  criarAgrupador,
  atualizarAgrupador,
  excluirAgrupador,
  moverCentro,
};
