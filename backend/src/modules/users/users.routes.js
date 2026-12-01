const { Router } = require('express');
const authMiddleware = require('../../middlewares/auth.middleware');
const controller = require('./users.controller');

const router = Router();

router.get('/me', authMiddleware, controller.me);
router.put('/me', authMiddleware, controller.updateMe);
router.put('/me/tema', authMiddleware, controller.updateTema);
router.put('/me/primeiro-acesso', authMiddleware, controller.primeiroAcesso);
router.post('/me/primeiro-acesso/codigo', authMiddleware, controller.primeiroAcessoCodigo);
router.post('/me/primeiro-acesso/codigo/validar', authMiddleware, controller.primeiroAcessoValidarCodigo);

module.exports = router;
