// Processo separado de uma exportação pesada (ver fila.js): aberto com prioridade mínima de CPU, faz UMA tarefa e
// sai. Recebe { modulo, funcao, args, contexto } e devolve { ok: true, resultado } ou { ok: false, erro }.
// `contexto`: o da versão da DRE/DFC do pedido (config/db.js usa o searchPath dele), reaplicado aqui dentro.
const os = require('os');

// Reforço da prioridade mínima (fila.js já abre o processo com `nice 19`): se o `nice` não existir, vale isto.
try {
  os.setPriority(os.constants.priority.PRIORITY_LOW);
} catch {
  // sem permissão: segue como veio
}

const pool = require('../../config/db');

process.once('message', async ({ modulo, funcao, args = [], contexto }) => {
  let resposta;
  try {
    const fn = require(modulo)[funcao];
    if (typeof fn !== 'function') throw new Error(`Exportação desconhecida: ${funcao}.`);
    const rodar = () => fn(...args);
    const resultado = contexto ? await pool.comContexto(contexto, rodar) : await rodar();
    resposta = { ok: true, resultado };
  } catch (err) {
    resposta = {
      ok: false,
      erro: { message: err.message, status: err.status, expose: err.expose },
    };
    if (!err.expose) console.error('[exportacoes] processo:', err);
  }
  process.send(resposta, () => {
    pool
      .end()
      .catch(() => {})
      .finally(() => process.exit(0));
  });
});

// O processo do sistema caiu: este não tem mais pra quem responder.
process.on('disconnect', () => process.exit(0));
