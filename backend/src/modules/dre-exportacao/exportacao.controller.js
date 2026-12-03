const { z } = require('zod');
// Na fila das exportações (processo separado, prioridade baixa, uma por vez, sem tempo máximo) — um período longo
// não trava o sistema pra todos.
const { iniciarExportacao } = require('../exportacoes/exportacoes.routes');
const { ehAdministradorDaTela } = require('../../middlewares/acesso.middleware');
const T = require('../../config/telas');

const empresaIdSchema = z.coerce.number().int().positive('Empresa inválida.');
const data = (rotulo) => z.string({ required_error: `Informe a ${rotulo}.` }).regex(/^\d{4}-\d{2}-\d{2}$/, `${rotulo} inválida.`);
const filtroSchema = z
  .object({
    de: data('data início'),
    ate: data('data fim'),
    centros: z
      .string()
      .regex(/^(\d+(,\d+)*)?$/, 'Centros inválidos.')
      .optional()
      .default(''),
    // A projeção das colunas Projetado / Desvio % e das abas da projeção: 'versao' (uma versão salva —
    // `versao` = número; sem ele, a última) ou 'atual' (rascunhos + última versão, o Operações).
    projecao: z.enum(['versao', 'atual']).optional().default('versao'),
    versao: z.coerce.number().int().positive('Versão inválida.').optional(),
  })
  .refine((q) => q.de <= q.ate, { message: 'A data início não pode ser depois da data fim.' });

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// GET /:empresaId/excel?de=AAAA-MM-DD&ate=AAAA-MM-DD&centros=1,2 — o .xlsx de auditoria da DRE do que
// está filtrado na aba DRE (sem centros = todos com "Realiza DRE"). Responde 202 { exportacao: id }; a tela
// acompanha em /api/exportacoes/:id (quem para de acompanhar tem a geração cancelada).
async function excelDre(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const f = filtroSchema.parse(req.query);
    const centros = f.centros ? f.centros.split(',').map(Number) : [];
    // Rascunho da projeção só pra quem tem a tela DRE Construtoras (o dashboard só vê versão salva).
    const fonte = f.projecao === 'atual' && ehAdministradorDaTela(req.user, T.DRE) ? 'atual' : 'versao';
    iniciarExportacao(
      req,
      res,
      {
        modulo: require.resolve('./exportacao.excel'),
        funcao: 'gerar',
        args: [empresaId, { de: f.de, ate: f.ate, centros, projecao: { fonte, numero: fonte === 'versao' ? f.versao ?? null : null } }, req.user.id],
      },
      { rotulo: `Excel de auditoria da DRE (empresa ${empresaId}, ${f.de} a ${f.ate})` }
    );
  } catch (err) {
    if (err.issues) return next(erro(400, err.issues[0].message));
    return next(err);
  }
}

module.exports = { excelDre };
