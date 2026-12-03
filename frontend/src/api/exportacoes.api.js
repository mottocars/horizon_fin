import http from './http';

// Exportações pesadas (backend exportacoes/fila.js): a rota da exportação só INICIA o trabalho — responde 202
// { exportacao: id } — e ele roda num processo separado, com prioridade baixa, uma por vez e sem tempo máximo.
// Aqui a tela acompanha (/api/exportacoes/:id a cada ~2 s) até ficar pronto e então baixa o arquivo — assim nenhum
// tempo limite do HTTP interfere, mesmo que demore. Se a tela parar de acompanhar (saiu da página), o servidor
// cancela sozinho depois de alguns minutos.

const INTERVALO_MS = 2000;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function nomeDoCabecalho(res, padrao) {
  const cab = res.headers['content-disposition'] || '';
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(cab);
  const simples = /filename="([^"]+)"/i.exec(cab);
  return utf8 ? decodeURIComponent(utf8[1]) : simples ? simples[1] : padrao;
}

function falha(situacao) {
  const e = new Error(situacao.erro?.message || 'Não foi possível gerar a exportação.');
  // Mesmo formato do erro do axios: as telas leem err.response.data.message.
  e.response = { status: situacao.erro?.status || 500, data: { message: e.message } };
  return e;
}

// Espera o trabalho `id` terminar. Devolve a situação final ({ arquivo } ou { resultado }).
// `aoMudar(situacao)` (opcional) recebe cada consulta — ex.: mostrar "na fila (2º)" / "gerando…".
async function aguardar(id, aoMudar) {
  for (;;) {
    const { data } = await http.get(`/exportacoes/${id}`);
    aoMudar?.(data);
    if (data.situacao === 'pronto') return data;
    if (data.situacao === 'erro' || data.situacao === 'cancelado') throw falha(data);
    await esperar(INTERVALO_MS);
  }
}

// Inicia (a `iniciar` é a chamada à rota da exportação), acompanha e baixa: devolve { blob, nome }.
export async function exportarArquivo(iniciar, nomePadrao = 'exportacao.xlsx', aoMudar) {
  const { data } = await iniciar();
  await aguardar(data.exportacao, aoMudar);
  const res = await http.get(`/exportacoes/${data.exportacao}/arquivo`, { responseType: 'blob' });
  return { blob: res.data, nome: nomeDoCabecalho(res, nomePadrao) };
}

// Para trabalhos que devolvem dados (ex.: prévia da importação da Planilha Orçamentária): devolve o resultado.
export async function executarTrabalho(iniciar, aoMudar) {
  const { data } = await iniciar();
  const fim = await aguardar(data.exportacao, aoMudar);
  return fim.resultado;
}
