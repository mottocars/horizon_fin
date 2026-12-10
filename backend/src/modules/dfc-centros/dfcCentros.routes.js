const { Router } = require('express');
const authMiddleware = require('../../middlewares/auth.middleware');
const { paramEmpresa } = require('../../middlewares/acesso.middleware');
const { contextoDfc } = require('../dfc-versoes/contexto');
const controller = require('./dfcCentros.controller');

const router = Router();

router.use(authMiddleware);
router.param('empresaId', paramEmpresa);
// Versões da DFC (dfc-versoes/contexto.js): lê a versão aberta, a escolhida no Visualizar (X-Dfc-Versao) ou a
// publicada; gravar só com a versão aberta.
router.param('empresaId', contextoDfc('centros-custos'));
router.get('/:empresaId', controller.list);
// Exportar Excel da aba: agrupadores + centros, na ordem da aba (dfcCentros.excel.js, pedido de 10/12/2026).
router.get('/:empresaId/excel', controller.exportarExcel);
router.get('/:empresaId/contratos-caixa', controller.listContratosCaixa);
router.get('/:empresaId/projetos-prevision', controller.listProjetosPrevision);
// Agrupadores (pedido de 09/12/2026 — dfc-agrupadores) e as escolhas da janela do plano agrupador.
router.get('/:empresaId/agrupadores', controller.listAgrupadores);
router.get('/:empresaId/unidades', controller.unidades);
router.post('/:empresaId/agrupadores', controller.criarAgrupador);
router.put('/:empresaId/agrupadores/:agrupadorId', controller.atualizarAgrupador);
router.delete('/:empresaId/agrupadores/:agrupadorId', controller.excluirAgrupador);
router.put('/:empresaId/:siengeId/agrupador', controller.moverCentro);
// Ordem livre da aba (arrastando) — antes da rota do centro, senão "ordem" vira um :siengeId.
router.put('/:empresaId/ordem', controller.reordenar);
router.put('/:empresaId/:siengeId', controller.update);

module.exports = router;
