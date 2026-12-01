import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import Modal from '../../../components/Modal';
import Button from '../../../components/Button';
import SearchableSelect from '../../../components/SearchableSelect';
import { listCentrosCustoDre } from '../../../api/dreCentros.api';
import { criarGrupoPlanoDre, editarGrupoPlanoDre } from '../../../api/drePlanoContas.api';

// Plano agrupador da aba Plano de Contas da DRE (mesma janela de DfcConstrutoras/GrupoPlanoModal.jsx) (pedido de 01/12/2026): um plano com nome (ex.: "Administrativo") seguido
// pelos centros marcados aqui. Cada centro segue um plano só, então a lista mostra os centros com "Realiza DRE"
// que não têm plano próprio nem estão em outro agrupador (os deste agrupador aparecem marcados).
// `grupo`: o agrupador sendo editado ({ id, nome, centros }) — sem ele, cria um novo (com "Começar a partir de").
// `versoes` / `grupos`: os planos próprios e os agrupadores que já existem (pra lista e pra cópia).
export default function GrupoPlanoModal({ open, onClose, empresaId, grupo = null, versoes = [], grupos = [], onSalvo }) {
  const editando = Boolean(grupo);
  const [centros, setCentros] = useState([]);
  const [nome, setNome] = useState('');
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
    const deste = new Set((grupo?.centros || []).map((c) => c.centro_id));
    listCentrosCustoDre(empresaId)
      .then((lista) =>
        setCentros(
          lista
            .filter((c) => deste.has(c.sienge_id) || (c.realiza_dre && !ocupados.has(c.sienge_id)))
            .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
        )
      )
      .catch(() => setCentros([]));
  }, [open, empresaId, grupo, versoes, grupos]);

  const visiveis = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return termo ? centros.filter((c) => `${c.sienge_id} ${c.name}`.toLowerCase().includes(termo)) : centros;
  }, [centros, busca]);
  const marcadosSet = useMemo(() => new Set(marcados), [marcados]);
  const todosVisiveisMarcados = visiveis.length > 0 && visiveis.every((c) => marcadosSet.has(c.sienge_id));

  function alternar(id) {
    setMarcados((atual) => (atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id]));
  }
  function alternarVisiveis() {
    const ids = visiveis.map((c) => c.sienge_id);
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
          tiverem).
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
              {marcados.length} selecionado{marcados.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar centro..."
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
                  {centros.length ? 'Nenhum centro encontrado.' : 'Nenhum centro com Realiza DRE livre (sem plano próprio nem agrupador).'}
                </p>
              ) : (
                visiveis.map((c) => (
                  <label
                    key={c.sienge_id}
                    className="flex cursor-pointer items-center gap-2.5 border-b border-gray-50 px-3 py-2 text-sm text-gray-700 last:border-b-0 hover:bg-gray-50"
                  >
                    <input
                      type="checkbox"
                      checked={marcadosSet.has(c.sienge_id)}
                      onChange={() => alternar(c.sienge_id)}
                      className="h-4 w-4 cursor-pointer rounded border-gray-300 text-primary-600 focus:ring-primary-100"
                    />
                    <span className="w-14 shrink-0 tabular-nums text-xs text-gray-400">{c.sienge_id}</span>
                    <span className="truncate">{c.name}</span>
                  </label>
                ))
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
