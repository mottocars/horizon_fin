import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Boxes, Building2, CalendarClock, Globe2, ListTree, Plus, Tags, TriangleAlert, Waypoints } from 'lucide-react';
import { resumoPlanosDre } from '../../../api/drePlanoContas.api';

function dataHora(v) {
  return v ? new Date(v).toLocaleDateString('pt-BR') : null;
}

// Barra fina "x de y" (mesmo estilo da barra de progresso dos cards do Plano de Voo).
function Barra({ valor, total, cor }) {
  const pct = total ? Math.min(100, (valor / total) * 100) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
      <span className={`block h-full ${cor}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

// Na DRE os centros aparecem juntados pelos Agrupadores da aba Centros Custos (uma obra só — `unidades` do resumo,
// drePlanoContas.service unidadesDe): o agrupador é uma etiqueta só (passando o mouse, os centros dele); se só
// parte dele segue o plano, "NOME: centro" ou "NOME (2 de 4)". Na DFC é centro a centro.
function itensDe(unidades) {
  return unidades.map((u) => {
    const nomes = u.centros.map((c) => `${c.centro_id} - ${c.name}`).join('\n');
    if (!u.agrupador) return { centro_id: u.chave, name: u.nome, titulo: nomes, agrupador: false };
    const parte = u.centros.length < u.total;
    return {
      centro_id: u.chave,
      name: !parte ? u.nome : u.centros.length === 1 ? `${u.nome}: ${u.centros[0].name}` : `${u.nome} (${u.centros.length} de ${u.total})`,
      titulo: `Agrupador ${u.nome} — ${u.centros.length} de ${u.total} centro(s):\n${nomes}`,
      agrupador: true,
    };
  });
}

// Etiquetas dos centros numa caixa de altura fixa (3 linhas): as que não cabem viram "+N" (passando o mouse, a
// lista dos que ficaram de fora). Mede depois de desenhar e tira uma etiqueta por vez até caber.
function EtiquetasCentros({ centros, vazio }) {
  const caixa = useRef(null);
  const [limite, setLimite] = useState(centros.length);
  const [largura, setLargura] = useState(0);

  useEffect(() => {
    const el = caixa.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const obs = new ResizeObserver(([e]) => setLargura(Math.round(e.contentRect.width)));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Lista ou largura mudou: mede de novo a partir de todas.
  useLayoutEffect(() => setLimite(centros.length), [centros, largura]);

  useLayoutEffect(() => {
    const el = caixa.current;
    if (!el || limite <= 0) return;
    const filhos = [...el.children];
    const estourou = filhos.findIndex((f) => f.offsetTop + f.offsetHeight > el.clientHeight + 1);
    if (estourou === -1) return;
    // Sem o "+N" ainda: corta já no ponto em que estourou (e reserva lugar pra ele); com ele, uma a menos.
    setLimite((l) => (l === centros.length ? Math.max(0, Math.min(l - 1, estourou - 1)) : l - 1));
  }, [limite, centros, largura]);

  if (!centros.length) return <p className="text-xs text-gray-400">{vazio}</p>;
  const resto = centros.slice(limite);
  return (
    <div ref={caixa} className="relative flex h-[68px] flex-wrap content-start gap-1 overflow-hidden">
      {centros.slice(0, limite).map((c) => (
        <span
          key={c.centro_id}
          title={c.titulo}
          className="flex max-w-full items-center gap-1 truncate rounded-md bg-gray-100 px-2 py-0.5 text-[11px] leading-4 text-gray-600"
        >
          {c.agrupador && <Boxes size={11} className="shrink-0 text-gray-400" />}
          <span className="truncate">{c.name}</span>
        </span>
      ))}
      {resto.length > 0 && (
        <span
          title={resto.map((c) => c.name).join('\n')}
          className="rounded-md bg-primary-50 px-2 py-0.5 text-[11px] font-medium leading-4 text-primary-700"
        >
          +{resto.length}
        </span>
      )}
    </div>
  );
}

// Um plano por linha, largura toda e mesma altura (pedido de 01/12/2026): nome | barras | centros que seguem.
function CardPlano({ icone: Icone, titulo, subtitulo, destaque = false, comMascara, comOrigem, analiticas, rodape, rotuloCentros, unidades, vazio, onAbrir }) {
  const centros = itensDe(unidades);
  return (
    <button
      type="button"
      onClick={onAbrir}
      className={`group flex w-full flex-col gap-4 rounded-xl border bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition hover:border-primary-200 hover:shadow-card focus:outline-none focus:ring-2 focus:ring-primary-100 lg:h-32 lg:flex-row lg:gap-0 ${
        destaque ? 'border-primary-100' : 'border-gray-200/80'
      }`}
    >
      <div className="flex min-w-0 flex-col justify-between gap-3 lg:w-72 lg:shrink-0 lg:pr-5">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-600 transition group-hover:bg-primary-600 group-hover:text-white">
            <Icone size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] text-gray-400">{subtitulo}</p>
            <p className="line-clamp-2 text-sm font-semibold leading-snug text-gray-900">{titulo}</p>
          </div>
        </div>
        <div className="flex items-center gap-1 text-[11px] text-gray-500">{rodape}</div>
      </div>

      <div className="flex flex-col justify-center space-y-2.5 lg:w-64 lg:shrink-0 lg:border-l lg:border-gray-100 lg:px-5">
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-gray-500">
            <span className="flex items-center gap-1">
              <Tags size={12} className="text-gray-400" /> Máscara DRE
            </span>
            <span className="tabular-nums">
              {comMascara} de {analiticas}
            </span>
          </div>
          <Barra valor={comMascara} total={analiticas} cor="bg-primary-500" />
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-gray-500">
            <span className="flex items-center gap-1">
              <Waypoints size={12} className="text-gray-400" /> Origem Projeção
            </span>
            <span className="tabular-nums">
              {comOrigem} de {analiticas}
            </span>
          </div>
          <Barra valor={comOrigem} total={analiticas} cor="bg-emerald-500" />
        </div>
      </div>

      <div className="min-w-0 flex-1 lg:border-l lg:border-gray-100 lg:pl-5">
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-gray-400">
          {rotuloCentros} ({centros.length})
        </p>
        <EtiquetasCentros centros={centros} vazio={vazio} />
      </div>
    </button>
  );
}

function BotaoNovo({ onClick, titulo, texto }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-1 items-center gap-3 rounded-lg px-4 py-3 text-left transition hover:bg-white"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-gray-500 shadow-sm transition group-hover:text-primary-600">
        <Plus size={18} />
      </span>
      <span>
        <span className="block text-sm font-medium text-gray-600 group-hover:text-primary-600">{titulo}</span>
        <span className="block text-[11px] text-gray-400">{texto}</span>
      </span>
    </button>
  );
}

// Aba Plano de Contas da DRE, tela inicial (mesma tela de DfcConstrutoras/PlanosContasLista.jsx): um plano por linha — o Global primeiro (vale pra todos os centros sem outro
// plano), depois os agrupadores (um plano com nome seguido por vários centros), depois um por centro de custo
// com plano próprio e, no fim, a linha de criar. À direita de cada um, os centros que seguem o plano. Clicar
// abre o plano pra edição (`onAbrir`: 'global', 'g<id>' ou o id do centro).
export default function PlanosContasLista({ empresaId, onAbrir, onNovo, onNovoGrupo, refreshToken = 0 }) {
  const [resumo, setResumo] = useState(null);
  const [erro, setErro] = useState('');

  const carregar = useCallback(() => {
    if (!empresaId) return;
    setErro('');
    resumoPlanosDre(empresaId)
      .then(setResumo)
      .catch((e) => setErro(e.response?.data?.message || 'Não foi possível carregar os planos de contas.'));
  }, [empresaId]);

  useEffect(() => {
    setResumo(null);
    carregar();
  }, [carregar, refreshToken]);

  if (!empresaId) {
    return (
      <div className="flex min-h-70 flex-col items-center justify-center rounded-card rounded-tl-none bg-white text-center shadow-card">
        <ListTree size={28} className="mb-3 text-gray-300" />
        <h2 className="text-sm font-semibold text-gray-900">Selecione uma empresa</h2>
        <p className="mt-1 max-w-sm text-xs text-gray-500">Escolha a empresa no filtro acima para ver os planos de contas.</p>
      </div>
    );
  }

  return (
    <div className="rounded-card rounded-tl-none bg-white p-5 shadow-card">
      {erro ? (
        <div className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
          <TriangleAlert size={15} className="shrink-0" />
          {erro}
        </div>
      ) : !resumo ? (
        <div className="py-12 text-center text-sm text-gray-400">Carregando...</div>
      ) : (
        <div className="flex flex-col gap-3">
          <CardPlano
            icone={Globe2}
            titulo="Global"
            subtitulo="Plano de contas de todos os centros"
            destaque
            comMascara={resumo.global.com_mascara}
            comOrigem={resumo.global.com_origem}
            analiticas={resumo.analiticas}
            rodape={
              resumo.global.atualizado_em ? (
                <>
                  <CalendarClock size={12} className="text-gray-400" />
                  Atualizado em {dataHora(resumo.global.atualizado_em)}
                </>
              ) : null
            }
            rotuloCentros="Seguem este plano"
            unidades={resumo.global.unidades}
            vazio="Todos os centros com Realiza DRE têm plano próprio ou agrupador."
            onAbrir={() => onAbrir('global')}
          />
          {resumo.grupos.map((g) => (
            <CardPlano
              key={`g${g.id}`}
              icone={Boxes}
              titulo={g.nome}
              subtitulo={`Plano agrupador · ${g.centros.length} centro${g.centros.length === 1 ? '' : 's'} de custo`}
              comMascara={g.com_mascara}
              comOrigem={g.com_origem}
              analiticas={resumo.analiticas}
              rodape={
                <>
                  <CalendarClock size={12} className="text-gray-400" />
                  Criado em {dataHora(g.criado_em)}
                  {g.criado_por ? ` por ${g.criado_por}` : ''}
                </>
              }
              rotuloCentros="Neste plano"
              unidades={g.unidades}
              vazio="Nenhum centro neste agrupador."
              onAbrir={() => onAbrir(`g${g.id}`)}
            />
          ))}
          {resumo.versoes.map((v) => (
            <CardPlano
              key={v.centro_id}
              icone={Building2}
              titulo={v.name}
              subtitulo={`Plano próprio${v.natureza === 'ADMINISTRATIVO' ? ' · Administrativo' : v.natureza === 'OBRA' ? ' · Obra' : ''}`}
              comMascara={v.com_mascara}
              comOrigem={v.com_origem}
              analiticas={resumo.analiticas}
              rodape={
                <>
                  <CalendarClock size={12} className="text-gray-400" />
                  Criado em {dataHora(v.criado_em)}
                  {v.criado_por ? ` por ${v.criado_por}` : ''}
                </>
              }
              rotuloCentros="Centro"
              unidades={v.unidades}
              onAbrir={() => onAbrir(String(v.centro_id))}
            />
          ))}
          {(onNovo || onNovoGrupo) && (
            <div className="flex flex-col gap-1 rounded-xl border border-dashed border-gray-300 bg-gray-50/60 p-1 transition hover:border-gray-400 sm:flex-row">
              {onNovo && (
                <BotaoNovo
                  onClick={onNovo}
                  titulo="Novo plano por centro de custo"
                  texto="Copiando o Global, outro plano ou em branco — vale só para o centro escolhido."
                />
              )}
              {onNovoGrupo && (
                <BotaoNovo
                  onClick={onNovoGrupo}
                  titulo="Novo plano agrupador"
                  texto="Um plano com nome (ex.: Administrativo) seguido por vários centros de custo."
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
