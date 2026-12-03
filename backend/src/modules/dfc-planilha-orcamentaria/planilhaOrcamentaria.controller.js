const { z } = require('zod');
const service = require('./planilhaOrcamentaria.service');
const { iniciarExportacao } = require('../exportacoes/exportacoes.routes');

// Layout e importação rodam na fila das exportações (exportacoes/fila.js: processo separado, prioridade baixa, uma por
// vez, sem limite de linhas nem de tempo) e respondem 202 { exportacao: id } — a tela acompanha em /api/exportacoes/:id.
const SERVICO = require.resolve('./planilhaOrcamentaria.service');

const empresaIdSchema = z.coerce.number().int().positive('Empresa inválida.');
// Data início / Data fim da aba Orçamentos ('AAAA-MM' ou 'AAAA-MM-DD'; opcionais).
const mesSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/, 'Mês inválido.')
  .transform((v) => v.slice(0, 7))
  .optional();
// Filtro "Centro de custo" da aba Orçamentos: ids separados por vírgula (vazio = todos).
const centrosSchema = z
  .string()
  .regex(/^(\d+(,\d+)*)?$/, 'Centros inválidos.')
  .optional()
  .transform((v) => (v ? v.split(',').map(Number) : []));

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// GET /:empresaId/layout — o Excel da Planilha Orçamentária (base empilhada, travada).
async function layout(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const periodo = {
      inicio: mesSchema.parse(req.query.inicio || undefined),
      fim: mesSchema.parse(req.query.fim || undefined),
      centros: centrosSchema.parse(req.query.centros || undefined),
    };
    iniciarExportacao(
      req,
      res,
      { modulo: SERVICO, funcao: 'layout', args: [empresaId, req.user.id, periodo] },
      {
        rotulo: `Planilha Orçamentária (empresa ${empresaId}, ${periodo.inicio || '?'} a ${periodo.fim || '?'}${
          periodo.centros.length ? `, ${periodo.centros.length} centro(s)` : ''
        })`,
      }
    );
  } catch (err) {
    if (err.issues) return next(erro(400, err.issues[0].message));
    next(err);
  }
}

// POST /:empresaId/importar[?aplicar=1] — arquivo no campo "arquivo". Sem aplicar: prévia. O resultado ({ resumo, erros,
// mudancas } / { aplicado }) vem em /api/exportacoes/:id quando ficar pronto.
async function importar(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    if (!req.file) throw erro(400, 'Envie o arquivo .xlsx da Planilha Orçamentária.');
    const aplicar = req.query.aplicar === '1' || req.query.aplicar === 'true';
    const arquivo = req.file.originalname;
    iniciarExportacao(
      req,
      res,
      { modulo: SERVICO, funcao: 'importar', args: [empresaId, { buffer: req.file.buffer, arquivo }, req.user.id, { aplicar }] },
      {
        rotulo: `Importação da Planilha Orçamentária (empresa ${empresaId}${aplicar ? ', gravar' : ', prévia'})`,
        // Versões da DFC: o carimbo (aba Versões › Projeções) — só quando gravou (a prévia não grava nada).
        aoConcluir: async (r) => {
          if (!aplicar || !r?.aplicado) return;
          const { carimbar } = require('../dfc-versoes/carimbo');
          await carimbar(req, { descricao: `Importou a Planilha Orçamentária "${arquivo}" (valores HORIZON - INFORMADO).`, detalhes: { arquivo } });
        },
      }
    );
  } catch (err) {
    if (err.issues) return next(erro(400, err.issues[0].message));
    next(err);
  }
}

async function situacao(req, res, next) {
  try {
    res.json(await service.situacao(empresaIdSchema.parse(req.params.empresaId)));
  } catch (err) {
    next(err);
  }
}

module.exports = { layout, importar, situacao };
