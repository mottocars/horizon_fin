import { useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import Modal from '../../../components/Modal';
import Button from '../../../components/Button';
import SearchableSelect from '../../../components/SearchableSelect';
import { deParaPlanoDre } from '../../../api/drePlanoContas.api';

// DE-PARA do Plano de Contas da DRE (pedido de 03/12/2026 — o mesmo da DFC, DfcConstrutoras/DeParaPlanoModal.jsx,
// duplicado de propósito: telas não importam umas das outras): troca em massa a Máscara DRE e/ou a Origem
// Projeção das contas do plano aberto. DE = o critério (as contas têm de bater nos dois: "Qualquer" não filtra,
// "NÃO INFORMADO" = em branco, "NÃO ENTRA NA DRE" é um valor da máscara); PARA = o novo valor ("Manter" não
// mexe, "NÃO INFORMADO" limpa). A prévia sai do estado da tela (mesmas regras do backend,
// drePlanoContas.service.js::dePara): só contas analíticas, sem as que já estão iguais ao PARA.
// `contas`: analíticas [{ sienge_id, codigo, name }]; `mascaras`: sienge_id -> id da máscara ou 'NAO_ENTRA';
// `origens`: sienge_id -> origem; `opcoesMascara`: as de nível 2 ({ value, label, grupo }), sem NÃO ENTRA;
// `opcoesOrigem`: [{ value, label }]. `onAplicado({ alteradas })` depois de gravar.
const QUALQUER = 'qualquer';
const VAZIO = 'vazio';
const MANTER = 'manter';
const NAO_ENTRA = 'nao_entra'; // como o backend recebe; na tela a classificação vem como 'NAO_ENTRA'

export default function DeParaPlanoModal({
  open,
  onClose,
  empresaId,
  centroId = null,
  grupoId = null,
  tituloPlano = '',
  contas = [],
  mascaras = {},
  origens = {},
  opcoesMascara = [],
  opcoesOrigem = [],
  onAplicado,
}) {
  const [deMascara, setDeMascara] = useState(QUALQUER);
  const [deOrigem, setDeOrigem] = useState(QUALQUER);
  const [paraMascara, setParaMascara] = useState(MANTER);
  const [paraOrigem, setParaOrigem] = useState(MANTER);
  const [aplicando, setAplicando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (!open) return;
    setDeMascara(QUALQUER);
    setDeOrigem(QUALQUER);
    setParaMascara(MANTER);
    setParaOrigem(MANTER);
    setErro('');
  }, [open]);

  const opcaoNaoEntra = { value: NAO_ENTRA, label: 'NÃO ENTRA NA DRE' };
  const opcoesDeMascara = useMemo(
    () => [{ value: QUALQUER, label: 'Qualquer máscara' }, { value: VAZIO, label: 'NÃO INFORMADO' }, opcaoNaoEntra, ...opcoesMascara],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [opcoesMascara]
  );
  const opcoesParaMascara = useMemo(
    () => [{ value: MANTER, label: 'Manter a máscara' }, { value: VAZIO, label: 'NÃO INFORMADO (limpar)' }, opcaoNaoEntra, ...opcoesMascara],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [opcoesMascara]
  );
  const opcoesDeOrigem = [{ value: QUALQUER, label: 'Qualquer origem' }, { value: VAZIO, label: 'NÃO INFORMADO' }, ...opcoesOrigem];
  const opcoesParaOrigem = [{ value: MANTER, label: 'Manter a origem' }, { value: VAZIO, label: 'NÃO INFORMADO (limpar)' }, ...opcoesOrigem];
  const nomeMascara = useMemo(() => Object.fromEntries(opcoesMascara.map((o) => [o.value, o.label])), [opcoesMascara]);
  const nomeOrigem = useMemo(() => Object.fromEntries(opcoesOrigem.map((o) => [o.value, o.label])), [opcoesOrigem]);

  const temDe = deMascara !== QUALQUER || deOrigem !== QUALQUER;
  const temPara = paraMascara !== MANTER || paraOrigem !== MANTER;

  // Prévia: as contas que mudam, com o antes → depois. Máscara da conta: null, NAO_ENTRA ou o id.
  const atingidas = useMemo(() => {
    if (!temDe || !temPara) return [];
    const daTela = (v) => (v === 'NAO_ENTRA' ? NAO_ENTRA : v ?? null);
    const bate = (criterio, valor) => criterio === QUALQUER || (criterio === VAZIO ? valor == null : valor === criterio);
    const novo = (alvo, atual) => (alvo === MANTER ? atual : alvo === VAZIO ? null : alvo);
    return contas
      .map((c) => {
        const antes = { mascara: daTela(mascaras[c.sienge_id]), origem: origens[c.sienge_id] ?? null };
        if (!bate(deMascara, antes.mascara) || !bate(deOrigem, antes.origem)) return null;
        const depois = { mascara: novo(paraMascara, antes.mascara), origem: novo(paraOrigem, antes.origem) };
        if (depois.mascara === antes.mascara && depois.origem === antes.origem) return null;
        return { ...c, antes, depois };
      })
      .filter(Boolean);
  }, [contas, mascaras, origens, temDe, temPara, deMascara, deOrigem, paraMascara, paraOrigem]);

  async function aplicar() {
    setErro('');
    setAplicando(true);
    try {
      const r = await deParaPlanoDre(
        empresaId,
        { de: { mascara: deMascara, origem: deOrigem }, para: { mascara: paraMascara, origem: paraOrigem } },
        { centroId, grupoId }
      );
      onAplicado?.(r);
    } catch (e) {
      setErro(e.response?.data?.message || 'Não foi possível aplicar o DE-PARA.');
    } finally {
      setAplicando(false);
    }
  }

  const textoMascara = (v) => (v == null ? '—' : v === NAO_ENTRA ? 'NÃO ENTRA NA DRE' : nomeMascara[v] || `máscara ${v}`);
  const textoOrigem = (v) => (v == null ? '—' : nomeOrigem[v] || v);

  return (
    <Modal open={open} onClose={aplicando ? () => {} : onClose} title={`DE-PARA — ${tituloPlano}`} maxWidthClass="max-w-3xl">
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        {erro && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{erro}</div>}

        <div className="grid grid-cols-[110px_minmax(0,1fr)_20px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5">
          <span />
          <span className="text-xs font-medium uppercase tracking-wide text-gray-500">DE</span>
          <span />
          <span className="text-xs font-medium uppercase tracking-wide text-gray-500">PARA</span>

          <span className="text-sm font-medium text-gray-700">Máscara DRE</span>
          <SearchableSelect
            value={deMascara}
            onChange={(v) => setDeMascara(v === '' || v == null ? QUALQUER : v)}
            options={opcoesDeMascara}
            clearable={false}
            larguraPainel={420}
            alturaLista="max-h-64"
          />
          <ArrowRight size={16} className="text-gray-400" />
          <SearchableSelect
            value={paraMascara}
            onChange={(v) => setParaMascara(v === '' || v == null ? MANTER : v)}
            options={opcoesParaMascara}
            clearable={false}
            larguraPainel={420}
            alturaLista="max-h-64"
          />

          <span className="text-sm font-medium text-gray-700">Origem Projeção</span>
          <SearchableSelect value={deOrigem} onChange={(v) => setDeOrigem(v || QUALQUER)} options={opcoesDeOrigem} clearable={false} />
          <ArrowRight size={16} className="text-gray-400" />
          <SearchableSelect value={paraOrigem} onChange={(v) => setParaOrigem(v || MANTER)} options={opcoesParaOrigem} clearable={false} />
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200">
          <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-3 py-2 text-xs">
            <span className="font-medium text-gray-600">Contas que mudam</span>
            <span className="tabular-nums text-gray-500">{temDe && temPara ? atingidas.length : '—'}</span>
          </div>
          <div className="max-h-72 min-h-[96px] flex-1 overflow-y-auto">
            {!temDe || !temPara ? (
              <p className="px-3 py-6 text-center text-xs text-gray-400">Escolha ao menos um DE e um PARA para ver as contas atingidas.</p>
            ) : atingidas.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-gray-400">Nenhuma conta deste plano muda com esse DE-PARA.</p>
            ) : (
              atingidas.map((c) => (
                <div key={c.sienge_id} className="flex items-center gap-3 border-b border-gray-50 px-3 py-1.5 text-xs last:border-b-0">
                  <span className="w-20 shrink-0 tabular-nums text-gray-400">{c.codigo}</span>
                  <span className="min-w-0 flex-1 truncate text-gray-800" title={c.name}>
                    {c.name}
                  </span>
                  <span className="flex min-w-0 max-w-[55%] shrink-0 flex-col items-end gap-0.5 text-[11px]">
                    {c.antes.mascara !== c.depois.mascara && (
                      <span className="truncate text-gray-500">
                        {textoMascara(c.antes.mascara)} <span className="text-gray-300">→</span>{' '}
                        <span className="font-medium text-primary-700">{textoMascara(c.depois.mascara)}</span>
                      </span>
                    )}
                    {c.antes.origem !== c.depois.origem && (
                      <span className="truncate text-gray-500">
                        {textoOrigem(c.antes.origem)} <span className="text-gray-300">→</span>{' '}
                        <span className="font-medium text-primary-700">{textoOrigem(c.depois.origem)}</span>
                      </span>
                    )}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
        <p className="text-[11px] text-gray-400">
          {grupoId
            ? 'Vale para todos os centros deste plano agrupador.'
            : centroId
              ? 'Vale só para este centro de custo.'
              : 'Vale para todos os centros sem plano próprio nem agrupador.'}
        </p>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose} disabled={aplicando}>
            Cancelar
          </Button>
          <Button type="button" onClick={aplicar} disabled={!atingidas.length} loading={aplicando}>
            {atingidas.length ? `Aplicar em ${atingidas.length} conta${atingidas.length === 1 ? '' : 's'}` : 'Aplicar'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
