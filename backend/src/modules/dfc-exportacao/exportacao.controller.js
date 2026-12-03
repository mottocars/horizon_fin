const { z } = require('zod');
const { iniciarExportacao } = require('../exportacoes/exportacoes.routes');

const empresaIdSchema = z.coerce.number().int().positive('Empresa inválida.');
const mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido.');
const filtroSchema = z.object({
  inicio: mes,
  fim: mes,
  centros: z
    .string()
    .regex(/^(\d+(,\d+)*)?$/, 'Centros inválidos.')
    .optional()
    .default(''),
  // Versão do Orçamento (filtro "Versão" da aba DFC); sem ela, a última.
  versao: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().int().positive('Versão inválida.').nullable()),
});

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// GET /:empresaId/excel?inicio=AAAA-MM&fim=AAAA-MM&centros=1,2&versao=N — o .xlsx do que está filtrado na aba DFC.
// Sem limite de período: roda na fila das exportações (processo separado, prioridade baixa) e responde 202
// { exportacao: id } — a tela acompanha em /api/exportacoes/:id.
async function excelDfc(req, res, next) {
  try {
    const empresaId = empresaIdSchema.parse(req.params.empresaId);
    const f = filtroSchema.parse(req.query);
    if (f.fim < f.inicio) throw erro(400, 'O mês final precisa ser igual ou depois do inicial.');
    const centros = f.centros ? f.centros.split(',').map(Number) : [];
    iniciarExportacao(
      req,
      res,
      { modulo: require.resolve('./exportacao.excel'), funcao: 'gerar', args: [empresaId, { inicio: f.inicio, fim: f.fim, centros, versao: f.versao }, req.user.id] },
      { rotulo: `Excel da DFC (empresa ${empresaId}, ${f.inicio} a ${f.fim})` }
    );
  } catch (err) {
    if (err.issues) return next(erro(400, err.issues[0].message));
    return next(err);
  }
}

module.exports = { excelDfc };
