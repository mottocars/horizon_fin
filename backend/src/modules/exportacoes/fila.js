const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, fork } = require('child_process');
const pool = require('../../config/db');

// Fila das exportações pesadas (Excel da DFC, Planilha Orçamentária, Plano de Contas, auditoria e Financeiro da DRE)
// — pedido de 03/12/2026: SEM limite de período / linhas / tempo, mas sem disputar recursos com o sistema, mesmo que
// demore mais. Como:
//   - cada exportação roda num PROCESSO separado (processo.js), não na thread que atende o sistema: memória própria
//     (o que ela usa some quando termina) e, se estourar, só ela morre;
//   - prioridade mínima de CPU (nice 19 no Linux / BELOW_NORMAL no Windows): quando o sistema precisa do processador,
//     a exportação cede — ela só usa o que sobra;
//   - uma por vez (EXPORTACOES_SIMULTANEAS, padrão 1): as outras esperam na fila, sem teto de fila;
//   - sem tempo máximo. Quem desiste é atendido: a tela que parar de acompanhar por ABANDONO_MS (fechou a aba,
//     saiu da página) tem a exportação cancelada — sai da fila ou o processo é encerrado.
// O único teto que fica é o de memória do processo (EXPORTACAO_MEMORIA_MB, padrão 4096): a VPS não tem swap e o
// Postgres divide a mesma máquina — sem ele uma exportação gigante poderia derrubar tudo.
//
// Dois jeitos de usar:
//   - executar(tarefa, { sinal }) -> Promise do resultado (Workflows, que rodam em segundo plano);
//   - iniciar(tarefa, { usuarioId, rotulo, aoConcluir }) -> id do trabalho; a tela acompanha pelas rotas de
//     exportacoes.routes.js (situação, arquivo, cancelar) — assim nenhum tempo limite do HTTP/Nginx interfere.
// `tarefa` = { modulo: caminho absoluto, funcao: nome exportado, args: [...] }. A função roda no processo separado,
// dentro do mesmo contexto de versão (DRE/DFC) do pedido, e devolve { buffer, nome } (arquivo) ou um objeto (JSON).

const MEMORIA_MB = Number(process.env.EXPORTACAO_MEMORIA_MB) || 4096;
const SIMULTANEAS = Math.max(1, Number(process.env.EXPORTACOES_SIMULTANEAS) || 1);
const ABANDONO_MS = 3 * 60 * 1000; // a tela consulta a cada ~2 s; 3 min sem consultar = desistiu
const GUARDA_MS = 30 * 60 * 1000; // resultado pronto e não baixado: some depois disso
const PROCESSO = path.join(__dirname, 'processo.js');
// O `nice` do sistema (no contêiner node:alpine vem do busybox); sem ele, os.setPriority depois de abrir.
const NICE = process.platform === 'win32' ? null : ['/usr/bin/nice', '/bin/nice'].find((p) => fs.existsSync(p)) || null;

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// O contexto da versão (DRE/DFC) do pedido atravessa pro processo por cópia — só dados.
function contextoSerializavel() {
  const c = pool.contextoAtual();
  if (!c) return null;
  try {
    return structuredClone(c);
  } catch {
    return JSON.parse(JSON.stringify(c));
  }
}

// ─── Execução ───────────────────────────────────────────────────────────────────────────────────
let rodando = 0;
const fila = [];

function proximo() {
  while (rodando < SIMULTANEAS && fila.length) {
    const item = fila.shift();
    rodando += 1;
    rodar(item).finally(() => {
      rodando -= 1;
      proximo();
    });
  }
}

// Abre o processo com a menor prioridade de CPU. No Linux pelo `nice` (vale pra todas as threads do processo,
// inclusive as de coleta de lixo do V8); fora dele (dev no Windows), pelo os.setPriority logo depois de abrir.
function abrirProcesso() {
  const argsNode = [`--max-old-space-size=${MEMORIA_MB}`];
  const opcoes = {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    serialization: 'advanced',
    env: process.env,
  };
  if (NICE) {
    return spawn(NICE, ['-n', '19', process.execPath, ...argsNode, PROCESSO], opcoes);
  }
  const filho = fork(PROCESSO, [], { ...opcoes, execArgv: argsNode });
  try {
    os.setPriority(filho.pid, process.platform === 'win32' ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_LOW);
  } catch {
    // sem permissão pra mudar a prioridade: segue na normal
  }
  return filho;
}

function rodar(item) {
  return new Promise((fim) => {
    if (item.cancelado) {
      item.reject(erro(499, 'Exportação cancelada.'));
      return fim();
    }
    item.situacao = 'gerando';
    item.iniciadoEm = new Date();
    const filho = abrirProcesso();
    let terminou = false;
    const encerrar = (falha, resultado) => {
      if (terminou) return;
      terminou = true;
      item.parar = null;
      if (falha) {
        if (filho.exitCode === null) filho.kill('SIGKILL');
        item.reject(falha);
      } else {
        item.resolve(resultado);
      }
      fim();
    };
    item.parar = () => encerrar(erro(499, 'Exportação cancelada.'));

    filho.on('message', (m) => {
      if (m?.ok) {
        const r = m.resultado;
        // Buffer atravessa como Uint8Array: volta a Buffer sem copiar.
        if (r?.buffer instanceof Uint8Array && !Buffer.isBuffer(r.buffer))
          r.buffer = Buffer.from(r.buffer.buffer, r.buffer.byteOffset, r.buffer.byteLength);
        encerrar(null, r);
      } else if (m) {
        const e = new Error(m.erro?.message || 'Falha ao gerar a exportação.');
        e.status = m.erro?.status;
        e.expose = m.erro?.expose;
        encerrar(e);
      }
    });
    filho.on('error', (e) => encerrar(e));
    filho.on('exit', (codigo, sinal) => {
      if (terminou) return;
      // Sem resposta: quase sempre o teto de memória (o V8 aborta o processo).
      console.error(`[exportacoes] ${item.rotulo || item.tarefa.funcao} terminou sem resposta (código ${codigo}, sinal ${sinal}).`);
      encerrar(
        erro(
          422,
          `A exportação precisou de mais memória do que o servidor reserva para ela (${(MEMORIA_MB / 1024).toLocaleString('pt-BR')} GB) e foi interrompida. Filtre os centros ou divida o período.`
        )
      );
    });
    filho.send({ ...item.tarefa, contexto: item.contexto });
  });
}

function enfileirar(tarefa, extras = {}) {
  return new Promise((resolve, reject) => {
    const item = {
      tarefa,
      contexto: contextoSerializavel(),
      situacao: 'fila',
      resolve,
      reject,
      cancelado: false,
      parar: null,
      ...extras,
    };
    fila.push(item);
    item.cancelar = () => {
      if (item.cancelado) return;
      item.cancelado = true;
      const i = fila.indexOf(item);
      if (i >= 0) {
        fila.splice(i, 1);
        reject(erro(499, 'Exportação cancelada.'));
      } else if (item.parar) {
        item.parar();
      }
    };
    if (extras.aoEnfileirar) extras.aoEnfileirar(item);
    proximo();
  });
}

// Resultado direto (quem chama espera) — ex.: anexo dos Workflows. `sinal` (AbortSignal) cancela.
function executar(tarefa, { sinal, rotulo } = {}) {
  let item = null;
  const promessa = enfileirar(tarefa, {
    rotulo,
    aoEnfileirar: (i) => (item = i),
  });
  if (sinal) {
    if (sinal.aborted) item.cancelar();
    else sinal.addEventListener('abort', () => item.cancelar(), { once: true });
  }
  return promessa;
}

// ─── Trabalhos acompanhados pela tela ───────────────────────────────────────────────────────────
const trabalhos = new Map();

// Inicia e devolve o id. `aoConcluir(resultado)` roda aqui no processo do sistema antes de liberar o resultado
// (ex.: o carimbo da importação na aba Versões).
function iniciar(tarefa, { usuarioId, rotulo, aoConcluir } = {}) {
  const id = crypto.randomUUID();
  const t = {
    id,
    usuarioId,
    rotulo,
    criadoEm: new Date(),
    visto: Date.now(),
    situacao: 'fila',
    item: null,
    resultado: null,
    erro: null,
  };
  trabalhos.set(id, t);
  enfileirar(tarefa, { rotulo, aoEnfileirar: (i) => (t.item = i) })
    .then(async (r) => {
      if (aoConcluir) await aoConcluir(r);
      t.resultado = r;
      t.situacao = 'pronto';
    })
    .catch((e) => {
      t.situacao = e.status === 499 ? 'cancelado' : 'erro';
      t.erro = {
        status: e.status && e.status < 500 ? e.status : 500,
        message: e.expose ? e.message : 'Não foi possível gerar a exportação.',
      };
      if (!e.expose && e.status !== 499) console.error(`[exportacoes] ${rotulo || tarefa.funcao}:`, e);
    })
    .finally(() => {
      t.concluidoEm = Date.now();
      t.item = null;
    });
  return id;
}

function trabalhoDo(id, usuarioId) {
  const t = trabalhos.get(id);
  if (!t || t.usuarioId !== usuarioId) throw erro(404, 'Exportação não encontrada (ela expira 30 minutos depois de pronta).');
  return t;
}

function situacao(id, usuarioId) {
  const t = trabalhoDo(id, usuarioId);
  t.visto = Date.now();
  const r = { id: t.id, situacao: t.item ? t.item.situacao : t.situacao };
  if (r.situacao === 'fila') r.posicao = fila.indexOf(t.item) + 1;
  if (t.situacao === 'pronto') {
    if (t.resultado?.buffer) r.arquivo = { nome: t.resultado.nome, bytes: t.resultado.buffer.length };
    else r.resultado = t.resultado;
  }
  if (t.erro) r.erro = t.erro;
  return r;
}

// O arquivo pronto; depois de baixado o trabalho é apagado (libera a memória).
function arquivo(id, usuarioId) {
  const t = trabalhoDo(id, usuarioId);
  if (t.situacao !== 'pronto' || !t.resultado?.buffer) throw erro(409, 'A exportação ainda não está pronta.');
  trabalhos.delete(id);
  return t.resultado;
}

function cancelar(id, usuarioId) {
  const t = trabalhoDo(id, usuarioId);
  if (t.item) t.item.cancelar();
  trabalhos.delete(id);
}

// Faxina: quem parou de acompanhar é cancelado; resultado velho é apagado.
setInterval(() => {
  const agora = Date.now();
  trabalhos.forEach((t, id) => {
    if (t.item && agora - t.visto > ABANDONO_MS) {
      t.item.cancelar();
      trabalhos.delete(id);
    } else if (!t.item && t.concluidoEm && agora - t.concluidoEm > GUARDA_MS) {
      trabalhos.delete(id);
    }
  });
}, 30 * 1000).unref();

module.exports = { executar, iniciar, situacao, arquivo, cancelar };
