import { useEffect, useMemo, useState } from 'react';
import { Boxes, Search } from 'lucide-react';
import Modal from '../../../components/Modal';
import Button from '../../../components/Button';
import SearchableSelect from '../../../components/SearchableSelect';
import { listUnidadesDre } from '../../../api/dreCentros.api';
import { criarGrupoPlanoDre, editarGrupoPlanoDre } from '../../../api/drePlanoContas.api';

// Plano agrupador da aba Plano de Contas da DRE (mesma janela de DfcConstrutoras/GrupoPlanoModal.jsx, pedido de
// 01/12/2026): um plano com nome (ex.: "Administrativo") seguido pelos centros marcados aqui. Na DRE a lista vem
// juntada pelos Agrupadores da aba Centros Custos (uma obra só — listUnidadesDre): marcar o agrupador põe todos
// os centros dele no plano; na DFC é centro a centro. Cada centro segue um plano só, então só aparecem as
// unidades com "Realiza DRE" cujos centros não têm plano próprio nem estão em outro plano agrupador (as deste
// plano aparecem marcadas).
// `grupo`: o plano agrupador sendo editado ({ id, nome, centros }) — sem ele, cria um novo (com "Começar a partir
// de"). `versoes` / `grupos`: os planos próprios e os agrupadores que já existem (pra lista e pra cópia).
export default function GrupoPlanoModal({ open, onClose, empresaId, grupo = null, versoes = [], grupos = [], onSalvo }) {
  const editando = Boolean(grupo);
  const [unidades, setUnidades] = useState([]);
  const [nome, setNome] = useState('');
  // Os centros (sienge_id) do plano — marcar uma unidade põe/tira todos os centros dela.
  const [marcados, setMarcados] = useState([]);
  const [busca, setBusca] = useState('');
  const [copiarDe, setCopiarDe] = useState('global');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (!open || !empresaId) return;
    setNome(grupo?.nome || '');
    setMarcados((grupo?.centros || []).map((c) => c.centro_id));
    setBusca('');
    setCopiarDe('global');
    setErro('');
    const ocupados = new Set([
      ...versoes.map((v) => v.centro_id),
      ...grupos.filter((g) => g.id !== grupo?.id).flatMap((g) => g.centros.map((c) => c.centro_id)),
    ]);
    listUnidadesDre(empresaId)
      .then((lista) =>
        setUnidades(
          lista
            .filter((u) => u.centros.every((id) => !ocupados.has(id)))
            .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
        )
      )
      .catch(() => setUnidades([]));
  }, [open, empresaId, grupo, versoes, grupos]);

  const marcadosSet = useMemo(() => new Set(marcados), [marcados]);
  const estado = (u) => {
    const n = u.centros.filter((id) => marcadosSet.has(id)).length;
    return n === 0 ? 'nao' : n === u.centros.length ? 'sim' : 'parte';
  };
  const visiveis = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo) return unidades;
    return unidades.filter((u) =>
      [u.name, u.apelido, ...(u.membros || []).flatMap((m) => [m.id, m.nome, m.rotulo])].join(' ').toLowerCase().includes(termo)
    );
  }, [unidades, busca]);
  const todosVisiveisMarcados = visiveis.length > 0 && visiveis.every((u) => estado(u) === 'sim');
  const unidadesMarcadas = unidades.filter((u) => estado(u) !== 'nao').length;

  function alternar(u) {
    const tirar = estado(u) === 'sim';
    setMarcados((atual) => (tirar ? atual.filter((id) => !u.centros.includes(id)) : [...new Set([...atual, ...u.centros])]));
  }
  function alternarVisiveis() {
    const ids = visiveis.flatMap((u) => u.centros);
    setMarcados((atual) => (todosVisiveisMarcados ? atual.filter((id) => !ids.includes(id)) : [...new Set([...atual, ...ids])]));
  }

  const opcoesOrigem = [
    { value: 'global', label: 'Copiar o plano Global' },
    ...grupos.map((g) => ({ value: `g${g.id}`, label: `Copiar o agrupador ${g.nome}` })),
    ...versoes.map((v) => ({ value: String(v.centro_id), label: `Copiar o plano de ${v.name}` })),
    { value: 'branco', label: 'Começar em branco' },
  ];

  async function salvar() {
    setErro('');
    setSalvando(true);
    try {
      const dados = { nome: nome.trim(), centros: marcados };
      const r = editando
        ? await editarGrupoPlanoDre(empresaId, grupo.id, dados)
        : await criarGrupoPlanoDre(empresaId, {
            ...dados,
            copiarDe: copiarDe === 'global' || copiarDe === 'branco' || copiarDe.startsWith('g') ? copiarDe : Number(copiarDe),
          });
      onSalvo(r);
    } catch (e) {
      setErro(e.response?.data?.message || 'Não foi possível salvar o plano agrupador.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={salvando ? () => {} : onClose}
      title={editando ? 'Editar plano agrupador' : 'Novo plano agrupador'}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-gray-500">
          Os centros marcados passam a seguir este plano. Os demais continuam no Global (ou no plano próprio que já
          tiverem). Os agrupadores da aba Centros Custos entram inteiros.
        </p>
        {erro && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{erro}</div>}
        <div>
          <label className="mb-1 block text-sm font-medium text-gray-700">Nome</label>
          <input
            type="text"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            maxLength={120}
            placeholder="Ex.: Administrativo"
            className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-100"
          />
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="text-sm font-medium text-gray-700">Centros de custo</label>
            <span className="text-xs tabular-nums text-gray-500">
              {unidadesMarcadas} selecionado{unidadesMarcadas === 1 ? '' : 's'}
              {marcados.length !== unidadesMarcadas ? ` (${marcados.length} centros)` : ''}
            </span>
          </div>
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar centro ou agrupador..."
              className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary-100"
            />
          </div>
          <div className="mt-2 overflow-hidden rounded-lg border border-gray-200">
            {visiveis.length > 0 && (
              <label className="flex cursor-pointer items-center gap-2.5 border-b border-gray-100 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-600">
                <input
                  type="checkbox"
                  checked={todosVisiveisMarcados}
                  onChange={alternarVisiveis}
                  className="h-4 w-4 cursor-pointer rounded border-gray-300 text-primary-600 focus:ring-primary-100"
                />
                {busca.trim() ? 'Marcar os encontrados' : 'Marcar todos'}
              </label>
            )}
            <div className="max-h-64 overflow-y-auto">
              {visiveis.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-gray-400">
                  {unidades.length ? 'Nenhum centro encontrado.' : 'Nenhum centro com Realiza DRE livre (sem plano próprio nem agrupador).'}
                </p>
              ) : (
                visiveis.map((u) => {
                  const e = estado(u);
                  const membros = u.membros || [];
                  return (
                    <label
                      key={u.sienge_id}
                      title={u.agrupador ? membros.map((m) => `${m.id} - ${m.nome}`).join('\n') : undefined}
                      className="flex cursor-pointer items-center gap-2.5 border-b border-gray-50 px-3 py-2 text-sm text-gray-700 last:border-b-0 hover:bg-gray-50"
                    >
                      <input
                        type="checkbox"
                        checked={e === 'sim'}
                        ref={(el) => {
                          if (el) el.indeterminate = e === 'parte';
                        }}
                        onChange={() => alternar(u)}
                        className="h-4 w-4 cursor-pointer rounded border-gray-300 text-primary-600 focus:ring-primary-100"
                      />
                      {u.agrupador ? (
                        <span className="flex w-14 shrink-0 justify-start text-gray-400">
                          <Boxes size={14} />
                        </span>
                      ) : (
                        <span className="w-14 shrink-0 tabular-nums text-xs text-gray-400">{u.sienge_id}</span>
                      )}
                      <span className="min-w-0 flex-1 truncate">{u.name}</span>
                      {u.agrupador && (
                        <span className="shrink-0 text-[11px] text-gray-400">
                          agrupador · {u.centros.length} centro{u.centros.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          </div>
          {editando && <p className="mt-1.5 text-[11px] text-gray-400">Centro desmarcado volta a seguir o Global.</p>}
        </div>
        {!editando && (
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Começar a partir de</label>
            <SearchableSelect
              value={copiarDe}
              onChange={(v) => setCopiarDe(v ? String(v) : 'global')}
              options={opcoesOrigem}
              clearable={false}
            />
            <p className="mt-1.5 text-[11px] text-gray-400">
              {copiarDe === 'branco'
                ? 'O plano começa sem nenhuma Máscara DRE nem Origem Projeção — tudo a preencher.'
                : 'O plano começa com a Máscara DRE e a Origem Projeção de cada conta do plano escolhido; depois é editado à parte.'}
            </p>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose} disabled={salvando}>
            Cancelar
          </Button>
          <Button type="button" onClick={salvar} disabled={!nome.trim() || !marcados.length} loading={salvando}>
            {editando ? 'Salvar' : 'Criar plano'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
