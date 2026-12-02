import { useMemo, useState } from 'react';
import { CalendarDays, CalendarRange, Database, Eraser, Home, ListPlus, Pencil, Repeat, TriangleAlert } from 'lucide-react';
import CelulaValor from './CelulaValor';
import DistribuirMesModal from './DistribuirMesModal';
import TipologiasModal from './TipologiasModal';
import { FONTE_UNIDADES, mesesEntre, moeda, pct, rotuloMes, unidadesAtivas, unidadesCadastradas, usaCadastradas, vendaDaUnidade } from './util';

// Diferença aceita entre a fração cadastrada e a que falta vender na trava (0,01 ponto percentual).
const TOLERANCIA_FRACAO = 0.0001;

const CAMPO_MES =
  'h-7 rounded-md border px-1.5 text-xs tabular-nums outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100';

function Placar({ rotulo, valor, detalhe }) {
  return (
    <div className="min-w-0 flex-1 rounded-xl border border-gray-200/80 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <p className="text-[11px] text-gray-500">{rotulo}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums text-gray-900">{valor}</p>
      {detalhe && <p className="text-[11px] tabular-nums text-gray-400">{detalhe}</p>}
    </div>
  );
}

// Etapa 3 (obra): as unidades disponíveis na trava — mês e valor de venda de cada uma (do primeiro mês
// projetado até o fim do ciclo; valor vazio = ticket médio do tipo). Ferramentas: ritmo fixo (N por mês
// a partir de um mês) e distribuição igual até um mês, nas selecionadas ou, sem seleção, nas sem mês;
// limpar o mês das selecionadas.
// Obra sem unidade disponível no Sienge na trava (pedido do usuário, 02/12/2026): seletor "Unidades do Sienge |
// Unidades cadastradas" — as cadastradas saem das tipologias do rascunho (TipologiasModal; `dados.tipologias`,
// `dados.unidades_fonte` = HORIZON) e seguem o mesmo fluxo. O seletor aparece com o Sienge vazio ou enquanto as
// cadastradas estiverem valendo (se o Sienge passar a ter unidades, elas continuam até o usuário voltar).
// `sienge`: as unidades do Sienge disponíveis na trava; `fracaoRestante`: a fração ideal que falta vender nela.
export default function EtapaVendas({ sienge = [], fracaoRestante = null, meses, dados, onDados }) {
  const [selecao, setSelecao] = useState(() => new Set());
  const [tipo, setTipo] = useState('');
  const [ritmo, setRitmo] = useState({ n: '1', de: meses[0] || '' });
  const [ate, setAte] = useState(meses[meses.length - 1] || '');
  const [cadastrando, setCadastrando] = useState(false);
  // Distribuir por mês e tipologia: as linhas da última aplicação ficam enquanto a etapa estiver aberta.
  const [distribuindoMes, setDistribuindoMes] = useState(false);
  const [planoMes, setPlanoMes] = useState([]);
  const primeiro = meses[0];
  const ultimo = meses[meses.length - 1];
  const cadastradas = usaCadastradas(dados);
  const unidades = useMemo(() => unidadesAtivas(sienge, dados), [sienge, dados]);
  const temTipologias = Array.isArray(dados?.tipologias) && dados.tipologias.length > 0;
  const mostraSeletor = !sienge.length || cadastradas;

  // Trocar a fonte só muda `unidades_fonte`: as tipologias e os meses das duas listas ficam guardados.
  function escolherFonte(fonte) {
    if (fonte === (cadastradas ? FONTE_UNIDADES.HORIZON : FONTE_UNIDADES.SIENGE)) return;
    if (fonte === FONTE_UNIDADES.HORIZON && !temTipologias) {
      setCadastrando(true);
      return;
    }
    setSelecao(new Set());
    setTipo('');
    onDados({ ...dados, unidades_fonte: fonte });
  }

  function salvarTipologias({ tipologias, unidades: porChave }) {
    setCadastrando(false);
    setSelecao(new Set());
    setTipo('');
    onDados({ ...dados, unidades_fonte: FONTE_UNIDADES.HORIZON, tipologias, unidades: porChave });
  }

  const tipos = useMemo(() => [...new Set(unidades.map((u) => u.tipo || '—'))].sort(), [unidades]);
  const linhas = useMemo(
    () => unidades.filter((u) => !tipo || (u.tipo || '—') === tipo).map((u) => ({ u, ...vendaDaUnidade(u, dados) })),
    [unidades, tipo, dados]
  );
  const todas = useMemo(() => unidades.map((u) => ({ u, ...vendaDaUnidade(u, dados) })), [unidades, dados]);
  const noPeriodo = (mes) => mes && mes >= primeiro && mes <= ultimo;
  const vendidas = todas.filter((x) => noPeriodo(x.mes));
  const foraDoPeriodo = todas.filter((x) => x.mes && !noPeriodo(x.mes)).length;
  const vgv = vendidas.reduce((t, x) => t + x.valor, 0);
  const fracao = vendidas.reduce((t, x) => t + Number(x.u.fracao_ideal || 0), 0);
  const fracaoEstoque = todas.reduce((t, x) => t + Number(x.u.fracao_ideal || 0), 0);

  function gravar(alteracoes) {
    const novo = { ...(dados.unidades || {}) };
    alteracoes.forEach(({ chave, ...campos }) => {
      const atual = novo[chave] || {};
      const u = unidades.find((x) => x.chave === chave);
      // Primeira mudança numa unidade com venda registrada: guarda a venda registrada junto.
      const base = novo[chave] ? atual : { mes: u?.venda_registrada?.mes || null, valor: null };
      novo[chave] = { ...base, ...campos };
    });
    onDados({ ...dados, unidades: novo });
  }

  // Alvo das ferramentas: as selecionadas (na ordem da tabela) ou, sem seleção, as sem mês.
  const alvo = () => (selecao.size ? linhas.filter((x) => selecao.has(x.u.chave)) : linhas.filter((x) => !x.mes));

  function aplicarRitmo() {
    const n = Math.max(1, Math.floor(Number(ritmo.n) || 0));
    if (!ritmo.de) return;
    const lista = mesesEntre(ritmo.de < primeiro ? primeiro : ritmo.de, ultimo);
    gravar(alvo().map((x, i) => ({ chave: x.u.chave, mes: lista[Math.floor(i / n)] || null })));
  }

  function distribuir() {
    const lista = mesesEntre(primeiro, ate > ultimo ? ultimo : ate);
    const a = alvo();
    if (!lista.length || !a.length) return;
    gravar(a.map((x, i) => ({ chave: x.u.chave, mes: lista[Math.floor((i * lista.length) / a.length)] })));
  }

  function limpar() {
    gravar(linhas.filter((x) => selecao.has(x.u.chave)).map((x) => ({ chave: x.u.chave, mes: null })));
    setSelecao(new Set());
  }

  const todasMarcadas = linhas.length > 0 && linhas.every((x) => selecao.has(x.u.chave));
  const alternarTodas = () => setSelecao(todasMarcadas ? new Set() : new Set(linhas.map((x) => x.u.chave)));
  const alternar = (chave) =>
    setSelecao((s) => {
      const n = new Set(s);
      if (n.has(chave)) n.delete(chave);
      else n.add(chave);
      return n;
    });

  const nCadastradas = cadastradas ? unidades.length : unidadesCadastradas(dados).length;
  const modal = (
    <TipologiasModal
      open={cadastrando}
      onClose={() => setCadastrando(false)}
      dados={dados}
      fracaoRestante={fracaoRestante}
      onSalvar={salvarTipologias}
    />
  );
  // Linha de cima: seletor da fonte (Sienge vazio ou cadastradas valendo), Editar tipologias e — com unidades na
  // lista — Por mês e tipologia (ao lado de Editar; pedido do usuário, 02/12/2026).
  const cabecalho = (comDistribuir) =>
    (mostraSeletor || comDistribuir) && (
    <div className="flex flex-wrap items-center gap-3">
      {mostraSeletor && (
        <div className="grid grid-cols-2 rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label="De onde vêm as unidades">
          {[
            [FONTE_UNIDADES.SIENGE, 'Unidades do Sienge', Database, sienge.length],
            [FONTE_UNIDADES.HORIZON, 'Unidades cadastradas', ListPlus, nCadastradas],
          ].map(([fonte, rotulo, Icone, n]) => {
            const ativo = (fonte === FONTE_UNIDADES.HORIZON) === cadastradas;
            return (
              <button
                key={fonte}
                type="button"
                onClick={() => escolherFonte(fonte)}
                aria-pressed={ativo}
                className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  ativo ? 'bg-primary-50 text-primary-700' : 'text-gray-500 hover:bg-gray-50'
                }`}
              >
                <Icone size={14} /> {rotulo}
                <span className={`rounded-full px-1.5 text-[10px] tabular-nums ${ativo ? 'bg-white text-primary-700' : 'bg-gray-100 text-gray-500'}`}>{n}</span>
              </button>
            );
          })}
        </div>
      )}
      {cadastradas && (
        <button
          type="button"
          onClick={() => setCadastrando(true)}
          className="flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
        >
          <Pencil size={13} /> Editar tipologias
        </button>
      )}
      {comDistribuir && (
        <button
          type="button"
          onClick={() => setDistribuindoMes(true)}
          title="Distribuir por mês e tipologia: unidades por mês, período e valor de cada tipologia"
          className="flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
        >
          <CalendarDays size={13} /> Por mês e tipologia
        </button>
      )}
      {cadastradas && sienge.length > 0 && (
        <div className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <TriangleAlert size={14} className="shrink-0" />
          O Sienge agora tem {sienge.length} unidade(s) disponível(is) na trava. As cadastradas continuam valendo neste orçamento.
          <button
            type="button"
            onClick={() => escolherFonte(FONTE_UNIDADES.SIENGE)}
            className="ml-auto rounded-md border border-amber-300 bg-white px-2.5 py-1 font-medium text-amber-800 hover:bg-amber-100"
          >
            Usar as do Sienge
          </button>
        </div>
      )}
    </div>
  );

  if (!unidades.length) {
    return (
      <div className="space-y-4 p-6">
        {cabecalho(false)}
        <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
          <Home size={26} className="text-gray-300" />
          <p className="text-sm text-gray-600">{cadastradas ? 'Nenhuma unidade cadastrada.' : 'Nenhuma unidade do Sienge disponível na trava.'}</p>
          <p className="text-xs text-gray-400">
            Cadastre as unidades por tipologia para projetar as vendas. Sem vendas, a POC de Despesa segue com as vendas já realizadas.
          </p>
          <button
            type="button"
            onClick={() => setCadastrando(true)}
            className="mt-2 flex items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-primary-700"
          >
            <ListPlus size={15} /> Cadastrar unidades
          </button>
        </div>
        {modal}
      </div>
    );
  }

  const alvoTexto = selecao.size ? `${selecao.size} selecionada(s)` : 'unidades sem mês';
  const fracaoNaoFecha = cadastradas && fracaoRestante !== null && Math.abs(fracaoEstoque - fracaoRestante) > TOLERANCIA_FRACAO;
  return (
    <div className="space-y-4 p-6">
      {cabecalho(true)}
      <div className="flex gap-3">
        <Placar rotulo="Unidades com venda" valor={`${vendidas.length} de ${unidades.length}`} detalhe={foraDoPeriodo ? `${foraDoPeriodo} fora do período` : null} />
        <Placar rotulo="VGV projetado" valor={`R$ ${moeda(vgv)}`} />
        <Placar rotulo="Fração ideal vendida" valor={pct(fracao, 4)} detalhe={`de ${pct(fracaoEstoque, 4)} ${cadastradas ? 'cadastrada' : 'em estoque'}`} />
      </div>
      {fracaoNaoFecha && (
        <p className="-mt-2 flex items-center gap-1.5 text-xs text-amber-700">
          <TriangleAlert size={14} className="shrink-0" />A fração ideal cadastrada ({pct(fracaoEstoque, 4)}) não fecha o que falta vender na trava (
          {pct(fracaoRestante, 4)}) — ajuste em Editar tipologias.
        </p>
      )}

      {/* Ferramentas de distribuição */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-gray-200 bg-gray-50/70 px-4 py-2.5 text-xs text-gray-600">
        <span className="flex items-center gap-1.5">
          <Repeat size={14} className="text-primary-600" />
          <input
            type="number"
            min="1"
            value={ritmo.n}
            onChange={(e) => setRitmo({ ...ritmo, n: e.target.value })}
            className={`${CAMPO_MES} w-14 border-gray-200 bg-white text-right`}
          />
          por mês a partir de
          <input
            type="month"
            value={ritmo.de}
            min={primeiro}
            max={ultimo}
            onChange={(e) => setRitmo({ ...ritmo, de: e.target.value })}
            className={`${CAMPO_MES} border-gray-200 bg-white`}
          />
          <button type="button" onClick={aplicarRitmo} className="rounded-md bg-primary-600 px-2.5 py-1 font-medium text-white hover:bg-primary-700">
            Ritmo fixo
          </button>
        </span>
        <span className="flex items-center gap-1.5">
          <CalendarRange size={14} className="text-primary-600" />
          igual até
          <input
            type="month"
            value={ate}
            min={primeiro}
            max={ultimo}
            onChange={(e) => setAte(e.target.value)}
            className={`${CAMPO_MES} border-gray-200 bg-white`}
          />
          <button type="button" onClick={distribuir} className="rounded-md bg-primary-600 px-2.5 py-1 font-medium text-white hover:bg-primary-700">
            Distribuir
          </button>
        </span>
        <span className="text-gray-400">em {alvoTexto}</span>
        <span className="ml-auto flex items-center gap-2">
          {tipos.length > 1 && (
            <select
              value={tipo}
              onChange={(e) => {
                setTipo(e.target.value);
                setSelecao(new Set());
              }}
              className={`${CAMPO_MES} border-gray-200 bg-white pr-7`}
              title="Mostrar só um tipo de unidade"
            >
              <option value="">Todos os tipos</option>
              {tipos.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={limpar}
            disabled={!selecao.size}
            title="Limpar o mês das selecionadas"
            aria-label="Limpar o mês das selecionadas"
            className="flex items-center rounded-md border border-gray-200 bg-white p-1.5 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
          >
            <Eraser size={14} />
          </button>
        </span>
      </div>
      <DistribuirMesModal
        open={distribuindoMes}
        onClose={() => setDistribuindoMes(false)}
        unidades={unidades}
        dados={dados}
        meses={meses}
        linhasIniciais={planoMes}
        onAplicar={({ alteracoes, linhas: novas }) => {
          setDistribuindoMes(false);
          setPlanoMes(novas);
          setSelecao(new Set());
          gravar(alteracoes);
        }}
      />

      <div className="rounded-lg border border-gray-200">
        <table className="w-full border-separate border-spacing-0 text-left text-xs">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-blue-700">
              <th className="sticky top-0 z-10 w-10 rounded-tl-lg border-b-2 border-blue-500 bg-blue-50 px-3 py-2.5">
                <input type="checkbox" checked={todasMarcadas} onChange={alternarTodas} className="h-3.5 w-3.5 rounded border-gray-300 text-primary-600" />
              </th>
              <th className="sticky top-0 z-10 border-b-2 border-blue-500 bg-blue-50 px-3 py-2.5 font-medium">Unidade</th>
              <th className="sticky top-0 z-10 border-b-2 border-blue-500 bg-blue-50 px-3 py-2.5 font-medium">Tipo</th>
              <th className="sticky top-0 z-10 w-28 border-b-2 border-blue-500 bg-blue-50 px-3 py-2.5 text-right font-medium">Fração ideal</th>
              <th className="sticky top-0 z-10 w-36 border-b-2 border-blue-500 bg-blue-50 px-3 py-2.5 text-right font-medium">
                {cadastradas ? 'Preço médio' : 'Ticket médio'}
              </th>
              <th className="sticky top-0 z-10 w-40 border-b-2 border-blue-500 bg-blue-50 px-3 py-2.5 text-right font-medium">Valor de venda</th>
              <th className="sticky top-0 z-10 w-36 rounded-tr-lg border-b-2 border-blue-500 bg-blue-50 px-3 py-2.5 font-medium">Mês de venda</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map(({ u, mes, informado }) => {
              const fora = mes && !noPeriodo(mes);
              return (
                <tr key={u.chave} className={`${selecao.has(u.chave) ? 'bg-primary-50/50' : 'bg-white'} hover:bg-gray-50`}>
                  <td className="border-b border-gray-100 px-3 py-1">
                    <input
                      type="checkbox"
                      checked={selecao.has(u.chave)}
                      onChange={() => alternar(u.chave)}
                      className="h-3.5 w-3.5 rounded border-gray-300 text-primary-600"
                    />
                  </td>
                  <td className="border-b border-gray-100 px-3 py-1 font-medium text-gray-800">
                    {u.unidade}
                    {u.venda_registrada && (
                      <span className="ml-2 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                        vendida em {rotuloMes(u.venda_registrada.mes)}
                      </span>
                    )}
                  </td>
                  <td className="border-b border-gray-100 px-3 py-1 text-gray-600">{u.tipo || '—'}</td>
                  <td className="border-b border-gray-100 px-3 py-1 text-right tabular-nums text-gray-700">
                    {u.fracao_ideal === null || u.fracao_ideal === undefined ? (
                      <span className="text-amber-600" title="Sem fração ideal no Sienge: não entra na POC de Despesa">
                        —
                      </span>
                    ) : (
                      pct(Number(u.fracao_ideal), 4)
                    )}
                  </td>
                  <td className="border-b border-gray-100 px-3 py-1 text-right tabular-nums text-gray-500">
                    {u.ticket === null ? '—' : moeda(u.ticket)}
                  </td>
                  <td className="border-b border-gray-100 px-3 py-1">
                    <CelulaValor
                      sugestao
                      title={cadastradas ? 'Vazio = preço médio da tipologia' : 'Vazio = ticket médio do tipo (ou o valor da venda registrada)'}
                      valor={informado}
                      placeholder={u.venda_registrada?.valor ? moeda(u.venda_registrada.valor) : u.ticket ? moeda(u.ticket) : '—'}
                      onCommit={(v) => gravar([{ chave: u.chave, valor: v }])}
                    />
                  </td>
                  <td className="border-b border-gray-100 px-3 py-1">
                    <input
                      type="month"
                      value={mes || ''}
                      min={primeiro}
                      max={ultimo}
                      onChange={(e) => gravar([{ chave: u.chave, mes: e.target.value || null }])}
                      className={`${CAMPO_MES} w-full ${
                        fora ? 'border-red-300 bg-red-50 text-red-700' : mes ? 'border-primary-100 bg-primary-50' : 'border-amber-200 bg-amber-50'
                      }`}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {modal}
    </div>
  );
}
