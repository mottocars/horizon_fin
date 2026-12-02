import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, TriangleAlert } from 'lucide-react';
import Modal from '../../../../components/Modal';
import Button from '../../../../components/Button';
import CelulaValor from './CelulaValor';
import { moeda, planoPorTipologia, vendaDaUnidade } from './util';

const MAX_POR_MES = 999;
const CAMPO =
  'h-7 w-full rounded-md border px-1.5 text-xs outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100';
const TH = 'sticky top-0 z-10 border-b-2 border-blue-500 bg-blue-50 px-2 py-2 font-medium';
const mesValido = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m || '');

// Distribuir por mês e tipologia (etapa Vendas, pedido do usuário, 02/12/2026): em vez de ir unidade a unidade,
// linhas com tipologia, período (de/até), unidades por mês e valor por unidade (vazio = o valor que a unidade já tem:
// ticket médio / preço médio). Aplicar preenche o mês (e o valor, se informado) só das unidades SEM mês, na ordem da
// tabela (util.js::planoPorTipologia); depois tudo segue editável na tabela. As linhas ficam na etapa enquanto o
// assistente estiver aberto (dá pra reabrir e reaplicar). Renderizado no body (createPortal), como TipologiasModal.
export default function DistribuirMesModal({ open, onClose, unidades, dados, meses, linhasIniciais, onAplicar }) {
  if (!open) return null;
  return createPortal(
    <Modal open title="Distribuir por mês e tipologia" onClose={onClose} maxWidthClass="max-w-6xl">
      <Formulario unidades={unidades} dados={dados} meses={meses} linhasIniciais={linhasIniciais} onClose={onClose} onAplicar={onAplicar} />
    </Modal>,
    document.body
  );
}

function Formulario({ unidades, dados, meses, linhasIniciais, onClose, onAplicar }) {
  const primeiro = meses[0];
  const ultimo = meses[meses.length - 1];

  // Tipologias da lista ativa: quantas unidades, quantas sem mês e o valor sugerido (o da primeira sem mês).
  const tipos = useMemo(() => {
    const m = new Map();
    unidades.forEach((u) => {
      const t = u.tipo || '—';
      if (!m.has(t)) m.set(t, { tipo: t, total: 0, semMes: 0, sugerido: null });
      const x = m.get(t);
      const v = vendaDaUnidade(u, dados);
      x.total += 1;
      if (!v.mes) {
        x.semMes += 1;
        if (x.sugerido === null) x.sugerido = v.valor;
      }
    });
    return [...m.values()].sort((a, b) => a.tipo.localeCompare(b.tipo, 'pt-BR', { numeric: true }));
  }, [unidades, dados]);

  const proximo = useRef(Math.max(0, ...(linhasIniciais || []).map((l) => l.id)) + 1);
  const novaLinha = () => ({
    id: proximo.current++,
    tipo: (tipos.find((t) => t.semMes > 0) || tipos[0])?.tipo || '',
    de: primeiro,
    ate: ultimo,
    n: '1',
    valor: null,
  });
  const [linhas, setLinhas] = useState(() => (linhasIniciais?.length ? linhasIniciais.map((l) => ({ ...l, n: String(l.n) })) : [novaLinha()]));
  const [tentou, setTentou] = useState(false);
  const mudar = (id, campo, valor) => setLinhas((ls) => ls.map((l) => (l.id === id ? { ...l, [campo]: valor } : l)));

  // Validação de cada linha.
  const lidas = linhas.map((l) => {
    const n = l.n === '' ? null : Number(l.n);
    const erros = {
      tipo: !tipos.some((t) => t.tipo === l.tipo) ? 'Escolha a tipologia.' : null,
      de: !mesValido(l.de) || l.de < primeiro || l.de > ultimo ? 'Mês fora do período projetado.' : null,
      ate: !mesValido(l.ate) || l.ate < primeiro || l.ate > ultimo ? 'Mês fora do período projetado.' : mesValido(l.de) && l.ate < l.de ? '"Até" antes de "De".' : null,
      n: n === null || !Number.isInteger(n) || n < 1 || n > MAX_POR_MES ? `Unidades por mês: inteiro de 1 a ${MAX_POR_MES}.` : null,
    };
    return { l, n, erros, ok: Object.values(erros).every((e) => !e) };
  });
  const validas = lidas.filter((x) => x.ok).map((x) => ({ id: x.l.id, tipo: x.l.tipo, de: x.l.de, ate: x.l.ate, n: x.n, valor: x.l.valor }));
  const plano = useMemo(() => planoPorTipologia(unidades, dados, validas), [unidades, dados, JSON.stringify(validas)]); // eslint-disable-line react-hooks/exhaustive-deps
  const doPlano = new Map(plano.porLinha.map((p) => [p.id, p]));
  const vgv = plano.porLinha.reduce((t, p) => t + p.vgv, 0);
  const invalidas = lidas.length - validas.length;
  const curtas = lidas.filter((x) => x.ok && doPlano.get(x.l.id).alocadas < doPlano.get(x.l.id).pedidas);
  const podeAplicar = lidas.length > 0 && invalidas === 0 && plano.alteracoes.length > 0;

  function aplicar() {
    setTentou(true);
    if (!podeAplicar) return;
    onAplicar({ alteracoes: plano.alteracoes, linhas: validas });
  }

  const erroDe = (x, campo) => tentou && x.erros[campo];
  const borda = (x, campo) => (erroDe(x, campo) ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white');

  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500">
        Informe quantas unidades de cada tipologia vendem por mês, em que período e por qual valor. Aplicar preenche só as unidades{' '}
        <strong className="font-medium text-gray-700">sem mês de venda</strong>, na ordem da tabela — as que já têm mês ficam como estão. Valor vazio =
        o valor atual da unidade (ticket médio / preço médio). Depois dá pra ajustar unidade a unidade na tabela.
      </p>

      <div className="rounded-lg border border-gray-200">
        <table className="w-full border-separate border-spacing-0 text-left text-xs">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-blue-700">
              <th className={`${TH} min-w-56 rounded-tl-lg`}>Tipologia</th>
              <th className={`${TH} w-36`}>De</th>
              <th className={`${TH} w-36`}>Até</th>
              <th className={`${TH} w-24 text-right`}>Unid./mês</th>
              <th className={`${TH} w-36 text-right`}>Valor por unidade</th>
              <th className={`${TH} w-24 text-right`}>Vende</th>
              <th className={`${TH} w-32 text-right`}>VGV</th>
              <th className={`${TH} w-10 rounded-tr-lg`} />
            </tr>
          </thead>
          <tbody>
            {lidas.map((x) => {
              const p = x.ok ? doPlano.get(x.l.id) : null;
              const info = tipos.find((t) => t.tipo === x.l.tipo);
              return (
                <tr key={x.l.id} className="bg-white">
                  <td className="border-b border-gray-100 px-2 py-1.5">
                    <select
                      value={x.l.tipo}
                      onChange={(e) => mudar(x.l.id, 'tipo', e.target.value)}
                      title={erroDe(x, 'tipo') || undefined}
                      className={`${CAMPO} pr-7 ${borda(x, 'tipo')}`}
                      aria-label="Tipologia"
                    >
                      {!info && <option value="">Escolha…</option>}
                      {tipos.map((t) => (
                        <option key={t.tipo} value={t.tipo}>
                          {t.tipo} · {t.semMes} sem mês
                        </option>
                      ))}
                    </select>
                  </td>
                  {['de', 'ate'].map((campo) => (
                    <td key={campo} className="border-b border-gray-100 px-2 py-1.5">
                      <input
                        type="month"
                        value={x.l[campo] || ''}
                        min={primeiro}
                        max={ultimo}
                        onChange={(e) => mudar(x.l.id, campo, e.target.value)}
                        title={erroDe(x, campo) || undefined}
                        className={`${CAMPO} tabular-nums ${borda(x, campo)}`}
                        aria-label={campo === 'de' ? 'De' : 'Até'}
                      />
                    </td>
                  ))}
                  <td className="border-b border-gray-100 px-2 py-1.5">
                    <input
                      type="number"
                      min="1"
                      max={MAX_POR_MES}
                      step="1"
                      value={x.l.n}
                      onChange={(e) => mudar(x.l.id, 'n', e.target.value)}
                      title={erroDe(x, 'n') || undefined}
                      className={`${CAMPO} text-right tabular-nums ${borda(x, 'n')}`}
                      aria-label="Unidades por mês"
                    />
                  </td>
                  <td className="border-b border-gray-100 px-2 py-1.5">
                    <CelulaValor
                      sugestao
                      valor={x.l.valor}
                      placeholder={info?.sugerido ? moeda(info.sugerido) : '—'}
                      title="Vazio = o valor atual da unidade (ticket médio / preço médio)"
                      onCommit={(v) => mudar(x.l.id, 'valor', v !== null && v < 0 ? -v : v)}
                    />
                  </td>
                  <td
                    className={`border-b border-gray-100 px-2 py-1.5 text-right tabular-nums ${
                      p && p.alocadas < p.pedidas ? 'text-amber-700' : 'text-gray-700'
                    }`}
                    title={p ? `${p.alocadas} de ${p.pedidas} pedidas` : undefined}
                  >
                    {p ? (p.alocadas < p.pedidas ? `${p.alocadas} de ${p.pedidas}` : p.alocadas) : '—'}
                  </td>
                  <td className="border-b border-gray-100 px-2 py-1.5 text-right tabular-nums text-gray-600">{p ? moeda(p.vgv) : '—'}</td>
                  <td className="border-b border-gray-100 px-2 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => setLinhas((ls) => ls.filter((l) => l.id !== x.l.id))}
                      className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                      title="Excluir a linha"
                      aria-label="Excluir a linha"
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="bg-gray-50 font-semibold text-gray-800">
              <td className="rounded-bl-lg px-2 py-2" colSpan={5}>
                <button
                  type="button"
                  onClick={() => setLinhas((ls) => [...ls, novaLinha()])}
                  className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-primary-600 hover:bg-primary-50"
                >
                  <Plus size={14} /> Linha
                </button>
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{plano.alteracoes.length.toLocaleString('pt-BR')}</td>
              <td className="px-2 py-2 text-right tabular-nums">{moeda(vgv)}</td>
              <td className="rounded-br-lg" />
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Resumo por tipologia: quantas sem mês recebem mês e quantas sobram. */}
      <div className="flex flex-wrap gap-2 text-xs">
        {tipos.map((t) => {
          const r = plano.porTipo.find((x) => x.tipo === t.tipo);
          const alocadas = r?.alocadas || 0;
          return (
            <span key={t.tipo} className="rounded-full border border-gray-200 bg-white px-2.5 py-1 text-gray-600">
              <span className="font-medium text-gray-800">{t.tipo}</span>: {alocadas} de {t.semMes} sem mês
              {t.semMes - alocadas > 0 ? ` · sobram ${t.semMes - alocadas}` : ''}
            </span>
          );
        })}
      </div>

      <div className="space-y-1.5 text-xs">
        {curtas.map((x) => {
          const p = doPlano.get(x.l.id);
          return (
            <p key={x.l.id} className="flex items-start gap-1.5 text-amber-700">
              <TriangleAlert size={14} className="mt-px shrink-0" />
              {x.l.tipo}: a linha pede {p.pedidas} e só {p.alocadas} cabe(m) — não há mais unidades sem mês dessa tipologia.
            </p>
          );
        })}
        {tentou && invalidas > 0 && (
          <p className="flex items-start gap-1.5 text-red-600">
            <TriangleAlert size={14} className="mt-px shrink-0" />
            Preencha tipologia, período dentro dos meses projetados e unidades por mês de cada linha.
          </p>
        )}
        {tentou && invalidas === 0 && lidas.length > 0 && !plano.alteracoes.length && (
          <p className="flex items-start gap-1.5 text-amber-700">
            <TriangleAlert size={14} className="mt-px shrink-0" />
            Nenhuma unidade sem mês nessas tipologias — nada a distribuir.
          </p>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button onClick={aplicar} disabled={tentou && !podeAplicar}>
          Aplicar{plano.alteracoes.length ? ` em ${plano.alteracoes.length} unidade(s)` : ''}
        </Button>
      </div>
    </div>
  );
}
