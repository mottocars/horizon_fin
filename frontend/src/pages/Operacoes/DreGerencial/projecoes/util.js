// Auxiliares da aba Projeções da DRE (fora dos componentes por causa do fast refresh do Vite). Mesmas
// regras de digitação e formato do Orçamento da DFC (DfcConstrutoras/orcamentoValores.js — duplicadas
// de propósito: telas não importam umas das outras).

const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export const ORIGEM = {
  NAO_POSSUI: 'NAO_POSSUI',
  INFORMADO: 'HORIZON_ORCAMENTO_INFORMADO',
  EMPRESARIAL: 'SIENGE_ORCAMENTO_EMPRESARIAL',
  AGING: 'SIENGE_AGING',
};

export const ROTULO_ORIGEM = {
  [ORIGEM.INFORMADO]: 'INFORMADO',
  [ORIGEM.EMPRESARIAL]: 'EMPRESARIAL',
  [ORIGEM.AGING]: 'AGING',
};

// 'AAAA-MM' + k meses.
export function somarMeses(anoMes, k) {
  const [a, m] = anoMes.split('-').map(Number);
  const t = a * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

export function mesesEntre(de, ate) {
  const lista = [];
  for (let m = de; m <= ate && lista.length < 360; m = somarMeses(m, 1)) lista.push(m);
  return lista;
}

export function mesDeHoje() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// '2026-10' -> 'out/26'.
export function rotuloMes(anoMes) {
  if (!anoMes) return '';
  const [ano, mes] = anoMes.split('-');
  return `${MESES_CURTOS[Number(mes) - 1]}/${ano.slice(2)}`;
}

// '2026-10' -> 'out/2026'.
export function rotuloMesLongo(anoMes) {
  if (!anoMes) return '';
  const [ano, mes] = anoMes.split('-');
  return `${MESES_CURTOS[Number(mes) - 1]}/${ano}`;
}

export const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Percentual de uma fração (0,64 -> "64,00%"); `casas` padrão 2.
export function pct(fracao, casas = 2) {
  if (fracao === null || fracao === undefined) return '—';
  const x = Math.abs(fracao) < 0.5 * 10 ** -(casas + 2) ? 0 : fracao * 100;
  return `${x.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;
}

// Valor digitado em formato brasileiro -> número com 2 casas; '' -> null; inválido -> NaN.
export function interpretarValor(texto) {
  let t = String(texto ?? '').replace(/\s|R\$/g, '');
  if (t === '') return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return NaN;
  return Math.round(parseFloat(t) * 100) / 100;
}

// Mês e valor de venda de uma unidade — mesma regra do backend (dre-projecoes/calculo.js::
// vendaDaUnidade): o informado; sem nada informado, a venda registrada depois da trava; valor vazio = o
// da venda registrada, senão o ticket médio do tipo.
export function vendaDaUnidade(u, dados) {
  const e = dados?.unidades?.[u.chave];
  const mes = e ? e.mes || null : u.venda_registrada?.mes || null;
  const informado = e && e.valor !== null && e.valor !== undefined ? Number(e.valor) : null;
  return { mes, valor: informado ?? u.venda_registrada?.valor ?? u.ticket ?? 0, informado };
}

// Unidades cadastradas no assistente (obra sem unidade disponível no Sienge na trava) — mesma regra do backend
// (dre-projecoes/calculo.js::unidadesCadastradas): cada tipologia { id, nome, quantidade, preco, fracao } vira
// `quantidade` unidades com a chave `h{id}-{n}`, tipo = nome, ticket = preço médio, fração ideal por unidade.
export const FONTE_UNIDADES = { SIENGE: 'SIENGE', HORIZON: 'HORIZON' };
export const MAX_POR_TIPOLOGIA = 1000;
const MAX_CADASTRADAS = 5000;

export function unidadesCadastradas(dados) {
  const lista = [];
  (Array.isArray(dados?.tipologias) ? dados.tipologias : []).forEach((t) => {
    const nome = String(t?.nome ?? '').trim();
    const qtd = Number(t?.quantidade);
    const preco = t?.preco === null || t?.preco === undefined || t?.preco === '' ? null : Number(t.preco);
    const fracao = t?.fracao === null || t?.fracao === undefined || t?.fracao === '' ? null : Number(t.fracao);
    if (!nome || t?.id === null || t?.id === undefined || !Number.isInteger(qtd) || qtd < 1 || qtd > MAX_POR_TIPOLOGIA) return;
    if ((preco !== null && !(preco >= 0)) || (fracao !== null && !(fracao >= 0))) return;
    const digitos = Math.max(2, String(qtd).length);
    for (let n = 1; n <= qtd && lista.length < MAX_CADASTRADAS; n += 1) {
      lista.push({
        chave: `h${t.id}-${n}`,
        unit_id: null,
        unidade: `${nome} ${String(n).padStart(digitos, '0')}`,
        tipo: nome,
        fracao_ideal: fracao,
        ticket: preco === null ? null : Math.round(preco * 100) / 100,
        venda_registrada: null,
        cadastrada: true,
      });
    }
  });
  return lista;
}

export const usaCadastradas = (dados) => dados?.unidades_fonte === FONTE_UNIDADES.HORIZON;

// A lista que vale na etapa Vendas: as cadastradas (fonte HORIZON) ou as do Sienge disponíveis na trava.
export const unidadesAtivas = (sienge, dados) => (usaCadastradas(dados) ? unidadesCadastradas(dados) : sienge || []);

// Distribuir por mês e tipologia (etapa Vendas, pedido do usuário, 02/12/2026): cada linha { tipo, de, ate, n, valor }
// vende `n` unidades por mês da tipologia, de `de` a `ate` ('AAAA-MM'), pelo `valor` (null = mantém o valor da
// unidade: ticket / preço médio). Só ocupa as unidades SEM mês de venda (as que já têm mês, inclusive a venda
// registrada no Sienge depois da trava, ficam como estão), na ordem da tabela; linhas da mesma tipologia seguem na
// ordem em que foram lançadas. Devolve as alterações (pro `gravar` da etapa), o resumo por linha (pedidas,
// alocadas, VGV) e por tipologia (sem mês, alocadas, sobram).
export function planoPorTipologia(unidades, dados, linhas) {
  const fila = new Map();
  unidades.forEach((u) => {
    const v = vendaDaUnidade(u, dados);
    if (v.mes) return;
    const t = u.tipo || '—';
    if (!fila.has(t)) fila.set(t, []);
    fila.get(t).push({ u, valor: v.valor });
  });
  const usadas = new Map();
  const alteracoes = [];
  const porLinha = linhas.map((l) => {
    const lista = fila.get(l.tipo) || [];
    let i = usadas.get(l.tipo) || 0;
    const meses = mesesEntre(l.de, l.ate);
    let alocadas = 0;
    let vgv = 0;
    meses.forEach((mes) => {
      for (let k = 0; k < l.n && i < lista.length; k += 1, i += 1) {
        const { u, valor } = lista[i];
        alteracoes.push({ chave: u.chave, mes, ...(l.valor !== null && l.valor !== undefined ? { valor: l.valor } : {}) });
        vgv += l.valor ?? valor;
        alocadas += 1;
      }
    });
    usadas.set(l.tipo, i);
    return { id: l.id, pedidas: meses.length * l.n, alocadas, vgv };
  });
  const porTipo = [...fila.entries()].map(([t, lista]) => ({ tipo: t, sem_mes: lista.length, alocadas: usadas.get(t) || 0, sobram: lista.length - (usadas.get(t) || 0) }));
  return { alteracoes, porLinha, porTipo };
}

// Baixa um arquivo (blob) com o nome dado.
export function baixarArquivo(blob, nome) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

// Mensagem de erro de uma resposta em blob (download) ou JSON.
export async function mensagemDeErro(e, padrao) {
  const d = e?.response?.data;
  try {
    return (d instanceof Blob ? JSON.parse(await d.text()) : d)?.message || padrao;
  } catch {
    return padrao;
  }
}

// Cor do valor (negativo em vermelho, como na DRE).
export const corValor = (v) => (v < 0 ? 'text-red-600' : 'text-gray-900');
