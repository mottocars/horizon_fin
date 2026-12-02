import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, TriangleAlert, CircleCheck } from 'lucide-react';
import Modal from '../../../../components/Modal';
import Button from '../../../../components/Button';
import CelulaValor from './CelulaValor';
import { MAX_POR_TIPOLOGIA, moeda, pct, unidadesCadastradas } from './util';

const MAX_UNIDADES = 5000;
// Diferença aceita entre a fração cadastrada e a que falta vender na trava (0,01 ponto percentual).
const TOLERANCIA_FRACAO = 0.0001;

const CAMPO =
  'h-7 w-full rounded-md border px-1.5 text-xs outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100';
const TH = 'sticky top-0 z-10 border-b-2 border-blue-500 bg-blue-50 px-2 py-2 font-medium';

// '1,25' -> 1.25; '' -> null; inválido -> NaN (percentual com até 6 casas).
function lerPercentual(texto) {
  const t = String(texto ?? '').replace(/\s|%/g, '').replace(',', '.');
  if (t === '') return null;
  return /^\d*\.?\d+$|^\d+\.$/.test(t) ? Number(t) : NaN;
}
const mostrarPercentual = (fracao) =>
  fracao === null || fracao === undefined || fracao === '' ? '' : (Number(fracao) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 6, useGrouping: false });

// Cadastro das unidades por tipologia (etapa Vendas, obra sem unidade disponível no Sienge na trava): nome,
// quantidade, preço médio e fração ideal POR UNIDADE (pedido do usuário, 02/12/2026). Salvar gera as unidades
// (util.js::unidadesCadastradas) e passa a usá-las no orçamento. Avisa — sem bloquear — quando a fração
// cadastrada não fecha a que falta vender na trava, e quando unidades com mês de venda vão deixar de existir.
// Renderizado no body (createPortal): a janela do assistente anima com transform.
export default function TipologiasModal({ open, onClose, dados, fracaoRestante, onSalvar }) {
  if (!open) return null;
  return createPortal(
    <Modal open title="Cadastrar unidades por tipologia" onClose={onClose} maxWidthClass="max-w-5xl">
      <Formulario dados={dados} fracaoRestante={fracaoRestante} onClose={onClose} onSalvar={onSalvar} />
    </Modal>,
    document.body
  );
}

function Formulario({ dados, fracaoRestante, onClose, onSalvar }) {
  const iniciais = Array.isArray(dados?.tipologias) ? dados.tipologias : [];
  // Próximo id: maior que o de toda tipologia e de toda chave h… que ainda tenha mês/valor guardado — uma
  // tipologia nova nunca herda os meses de uma excluída.
  const proximo = useRef(
    Math.max(
      0,
      ...iniciais.map((t) => Number(t.id) || 0),
      ...Object.keys(dados?.unidades || {})
        .filter((k) => /^h\d+-\d+$/.test(k))
        .map((k) => Number(k.slice(1).split('-')[0]))
    ) + 1
  );
  const novaLinha = () => ({ id: proximo.current++, nome: '', quantidade: '', preco: null, fracao: '' });
  const [linhas, setLinhas] = useState(() =>
    iniciais.length
      ? iniciais.map((t) => ({ id: t.id, nome: t.nome ?? '', quantidade: String(t.quantidade ?? ''), preco: t.preco ?? null, fracao: mostrarPercentual(t.fracao) }))
      : [novaLinha()]
  );
  const [tentou, setTentou] = useState(false);

  const mudar = (id, campo, valor) => setLinhas((ls) => ls.map((l) => (l.id === id ? { ...l, [campo]: valor } : l)));
  const remover = (id) => setLinhas((ls) => ls.filter((l) => l.id !== id));

  // Leitura e validação de cada linha.
  const lidas = useMemo(() => {
    const nomes = new Map();
    linhas.forEach((l) => {
      const k = l.nome.trim().toLocaleLowerCase('pt-BR');
      if (k) nomes.set(k, (nomes.get(k) || 0) + 1);
    });
    return linhas.map((l) => {
      const nome = l.nome.trim();
      const qtd = l.quantidade === '' ? null : Number(l.quantidade);
      const fracaoPct = lerPercentual(l.fracao);
      const fracao = fracaoPct === null || Number.isNaN(fracaoPct) ? null : Math.round((fracaoPct / 100) * 1e10) / 1e10;
      const erros = {
        nome: !nome ? 'Informe o nome da tipologia.' : nomes.get(nome.toLocaleLowerCase('pt-BR')) > 1 ? 'Nome repetido.' : null,
        quantidade:
          qtd === null || !Number.isInteger(qtd) || qtd < 1 || qtd > MAX_POR_TIPOLOGIA ? `Quantidade inteira de 1 a ${MAX_POR_TIPOLOGIA}.` : null,
        preco: !(Number(l.preco) > 0) ? 'Informe o preço médio.' : null,
        fracao: Number.isNaN(fracaoPct) ? 'Fração inválida.' : !(fracao > 0) ? 'Informe a fração ideal por unidade.' : null,
      };
      const ok = Object.values(erros).every((e) => !e);
      return { l, nome, qtd, preco: Number(l.preco) || 0, fracao, erros, ok };
    });
  }, [linhas]);

  const validas = lidas.filter((x) => x.ok);
  const totalUnidades = lidas.reduce((t, x) => t + (Number.isInteger(x.qtd) && x.qtd > 0 ? x.qtd : 0), 0);
  const vgv = lidas.reduce((t, x) => t + (Number.isInteger(x.qtd) ? x.qtd * x.preco : 0), 0);
  const fracaoTotal = lidas.reduce((t, x) => t + (Number.isInteger(x.qtd) && x.fracao ? x.qtd * x.fracao : 0), 0);
  const restante = fracaoRestante ?? 1;
  const fecha = Math.abs(fracaoTotal - restante) <= TOLERANCIA_FRACAO;

  const novas = validas.map((x) => ({ id: x.l.id, nome: x.nome, quantidade: x.qtd, preco: Math.round(x.preco * 100) / 100, fracao: x.fracao }));
  const chavesNovas = new Set(unidadesCadastradas({ tipologias: novas }).map((u) => u.chave));
  // Unidades com mês de venda que deixam de existir (quantidade menor ou tipologia excluída).
  const perdidas = Object.entries(dados?.unidades || {}).filter(([k, v]) => k.startsWith('h') && v?.mes && !chavesNovas.has(k)).length;

  const invalidas = lidas.length - validas.length;
  const podeSalvar = lidas.length > 0 && invalidas === 0 && totalUnidades <= MAX_UNIDADES;

  function salvar() {
    setTentou(true);
    if (!podeSalvar) return;
    // Os meses/valores das cadastradas que deixaram de existir saem do rascunho (as do Sienge ficam).
    const unidades = Object.fromEntries(Object.entries(dados?.unidades || {}).filter(([k]) => !k.startsWith('h') || chavesNovas.has(k)));
    onSalvar({ tipologias: novas, unidades });
  }

  const erroDe = (x, campo) => (tentou || (campo === 'nome' && x.erros.nome === 'Nome repetido.')) && x.erros[campo];
  const borda = (x, campo) => (erroDe(x, campo) ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white');

  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500">
        Informe as tipologias da obra: o sistema gera as unidades (ex.: “2 quartos 01”, “2 quartos 02”…) com o preço médio como valor de venda
        sugerido e a fração ideal de cada uma — e elas seguem a etapa Vendas como as do Sienge. Dá pra voltar para as unidades do Sienge sem
        perder este cadastro.
      </p>

      <div className="rounded-lg border border-gray-200">
        <table className="w-full border-separate border-spacing-0 text-left text-xs">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-blue-700">
              <th className={`${TH} rounded-tl-lg`}>Tipologia</th>
              <th className={`${TH} w-24 text-right`}>Quantidade</th>
              <th className={`${TH} w-36 text-right`}>Preço médio (R$)</th>
              <th className={`${TH} w-44 whitespace-nowrap text-right`} title="Fração ideal de CADA unidade da tipologia">
                Fração por unidade (%)
              </th>
              <th className={`${TH} w-36 text-right`}>VGV</th>
              <th className={`${TH} w-28 text-right`}>Fração total</th>
              <th className={`${TH} w-10 rounded-tr-lg`} />
            </tr>
          </thead>
          <tbody>
            {lidas.map((x) => (
              <tr key={x.l.id} className="bg-white">
                <td className="border-b border-gray-100 px-2 py-1.5">
                  <input
                    type="text"
                    value={x.l.nome}
                    maxLength={40}
                    placeholder="Ex.: 2 quartos"
                    onChange={(e) => mudar(x.l.id, 'nome', e.target.value)}
                    title={erroDe(x, 'nome') || undefined}
                    className={`${CAMPO} ${borda(x, 'nome')}`}
                    aria-label="Nome da tipologia"
                  />
                </td>
                <td className="border-b border-gray-100 px-2 py-1.5">
                  <input
                    type="number"
                    min="1"
                    max={MAX_POR_TIPOLOGIA}
                    step="1"
                    value={x.l.quantidade}
                    onChange={(e) => mudar(x.l.id, 'quantidade', e.target.value)}
                    title={erroDe(x, 'quantidade') || undefined}
                    className={`${CAMPO} text-right tabular-nums ${borda(x, 'quantidade')}`}
                    aria-label="Quantidade de unidades"
                  />
                </td>
                <td className="border-b border-gray-100 px-2 py-1.5">
                  <CelulaValor
                    valor={x.l.preco}
                    placeholder="0,00"
                    title={erroDe(x, 'preco') || 'Preço médio de venda de cada unidade'}
                    onCommit={(v) => mudar(x.l.id, 'preco', v !== null && v < 0 ? -v : v)}
                    className={erroDe(x, 'preco') ? 'border-red-300! bg-red-50!' : ''}
                  />
                </td>
                <td className="border-b border-gray-100 px-2 py-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={x.l.fracao}
                    placeholder="0,0000"
                    onChange={(e) => /^[\d.,\s%]*$/.test(e.target.value) && mudar(x.l.id, 'fracao', e.target.value)}
                    title={erroDe(x, 'fracao') || 'Fração ideal de cada unidade, em % (ex.: 1,25)'}
                    className={`${CAMPO} text-right tabular-nums ${borda(x, 'fracao')}`}
                    aria-label="Fração ideal por unidade em percentual"
                  />
                </td>
                <td className="border-b border-gray-100 px-2 py-1.5 text-right tabular-nums text-gray-600">
                  {Number.isInteger(x.qtd) && x.preco ? moeda(x.qtd * x.preco) : '—'}
                </td>
                <td className="border-b border-gray-100 px-2 py-1.5 text-right tabular-nums text-gray-600">
                  {Number.isInteger(x.qtd) && x.fracao ? pct(x.qtd * x.fracao, 4) : '—'}
                </td>
                <td className="border-b border-gray-100 px-2 py-1.5 text-center">
                  <button
                    type="button"
                    onClick={() => remover(x.l.id)}
                    className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                    title="Excluir a tipologia"
                    aria-label="Excluir a tipologia"
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-gray-50 font-semibold text-gray-800">
              <td className="rounded-bl-lg px-2 py-2">
                <button
                  type="button"
                  onClick={() => setLinhas((ls) => [...ls, novaLinha()])}
                  className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-primary-600 hover:bg-primary-50"
                >
                  <Plus size={14} /> Tipologia
                </button>
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{totalUnidades.toLocaleString('pt-BR')}</td>
              <td />
              <td />
              <td className="px-2 py-2 text-right tabular-nums">{moeda(vgv)}</td>
              <td className={`px-2 py-2 text-right tabular-nums ${fecha ? 'text-emerald-700' : 'text-amber-700'}`}>{pct(fracaoTotal, 4)}</td>
              <td className="rounded-br-lg" />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="space-y-1.5 text-xs">
        <p className={`flex items-start gap-1.5 ${fecha ? 'text-emerald-700' : 'text-amber-700'}`}>
          {fecha ? <CircleCheck size={14} className="mt-px shrink-0" /> : <TriangleAlert size={14} className="mt-px shrink-0" />}
          {fecha
            ? `A fração cadastrada fecha o que falta vender na trava (${pct(restante, 4)}).`
            : `A fração cadastrada (${pct(fracaoTotal, 4)}) não fecha o que falta vender na trava (${pct(restante, 4)}): vendidas todas, a POC de Despesa chega a ${pct(
                1 - restante + fracaoTotal,
                4
              )}.`}
        </p>
        {perdidas > 0 && (
          <p className="flex items-start gap-1.5 text-amber-700">
            <TriangleAlert size={14} className="mt-px shrink-0" />
            {perdidas} unidade(s) com mês de venda deixam de existir (quantidade menor ou tipologia excluída).
          </p>
        )}
        {totalUnidades > MAX_UNIDADES && (
          <p className="flex items-start gap-1.5 text-red-600">
            <TriangleAlert size={14} className="mt-px shrink-0" />
            No máximo {MAX_UNIDADES.toLocaleString('pt-BR')} unidades por obra.
          </p>
        )}
        {tentou && (invalidas > 0 || !lidas.length) && (
          <p className="flex items-start gap-1.5 text-red-600">
            <TriangleAlert size={14} className="mt-px shrink-0" />
            {lidas.length ? 'Preencha nome (sem repetir), quantidade, preço médio e fração por unidade de cada tipologia.' : 'Inclua ao menos uma tipologia.'}
          </p>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button onClick={salvar} disabled={tentou && !podeSalvar}>
          Salvar e gerar unidades
        </Button>
      </div>
    </div>
  );
}
