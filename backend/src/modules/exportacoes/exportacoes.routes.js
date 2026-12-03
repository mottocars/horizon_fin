const { Router } = require('express');
const authMiddleware = require('../../middlewares/auth.middleware');
const fila = require('./fila');

// Acompanhamento das exportações pesadas (fila.js). A rota de cada exportação (ex.: GET /api/dfc-exportacao/:id/excel)
// só INICIA o trabalho e responde 202 { exportacao: id }; a tela consulta aqui até ficar pronto e baixa o arquivo.
// Cada trabalho só é visto por quem o pediu.
//   GET    /:id          -> { id, situacao: 'fila'|'gerando'|'pronto'|'erro'|'cancelado', posicao?, arquivo?, resultado?, erro? }
//   GET    /:id/arquivo  -> o .xlsx (uma vez: depois de baixado, o trabalho some)
//   DELETE /:id          -> cancela (sai da fila ou o processo é encerrado)

const router = Router();
router.use(authMiddleware);

router.get('/:id', (req, res, next) => {
  try {
    res.json(fila.situacao(req.params.id, req.user.id));
  } catch (err) {
    next(err);
  }
});

router.get('/:id/arquivo', (req, res, next) => {
  try {
    const { buffer, nome, tipo } = fila.arquivo(req.params.id, req.user.id);
    res.setHeader('Content-Type', tipo || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="exportacao.xlsx"; filename*=UTF-8''${encodeURIComponent(nome || 'exportacao.xlsx')}`
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.end(buffer);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', (req, res, next) => {
  try {
    fila.cancelar(req.params.id, req.user.id);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// Usado pelas rotas das exportações: inicia o trabalho e responde 202 { exportacao: id }.
function iniciarExportacao(req, res, tarefa, opcoes = {}) {
  const id = fila.iniciar(tarefa, { usuarioId: req.user.id, ...opcoes });
  res.status(202).json({ exportacao: id });
}

module.exports = router;
module.exports.iniciarExportacao = iniciarExportacao;
