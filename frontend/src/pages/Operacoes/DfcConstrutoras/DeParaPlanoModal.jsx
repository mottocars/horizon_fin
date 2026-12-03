import { useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import Modal from '../../../components/Modal';
import Button from '../../../components/Button';
import SearchableSelect from '../../../components/SearchableSelect';
import { useConfirm } from '../../../confirm/ConfirmContext';
import { deParaPlanoDfc } from '../../../api/dfcPlanoContas.api';
import { ORIGENS_PROJECAO } from './orcamentoValores';

// DE-PARA da aba Plano Contas (pedido de 03/12/2026): troca em massa a Máscara DFC e/ou a Origem Projeção das
// contas do plano aberto. DE = o critério (as contas têm de bater nos dois: "Qualquer" não filtra, "NÃO
// INFORMADO" = em branco); PARA = o novo valor ("Manter" não mexe, "NÃO INFORMADO" limpa). A prévia sai do
// estado da tela (mesmas regras do backend, dfcPlanoContas.service.js::dePara): só contas analíticas, fora das
// travadas por tipo de parcela, e sem as que já estão iguais ao PARA. Projeta DFC não muda.
// `contas`: analíticas [{ sienge_id, codigo, name }]; `classificacoes`: sienge_id -> { mascara_id,
// origem_projecao }; `opcoesMascara`: as de nível 2 ({ value, label, grupo }); `assumidas`: sienge_id -> máscaras
// (travadas). `onAplicado({ alteradas })` depois de gravar.
const QUALQUER = 'qualquer';
const VAZIO = 'vazio';
const MANTER = 'manter';

const rotuloOrigem = (v) => ORIGENS_PROJECAO.find((o) => o.value === v)?.label || v;

export default function DeParaPlanoModal({
  open,
  onClose,
  empresaId,
  centroId = null,
  grupoId = null,
  tituloPlano = '',
  contas = [],
  classificacoes = {},
  opcoesMascara = [],
  assumidas = {},
  onAplicado,
}) {
  const confirm = useConfirm();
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

  const opcoesDeMascara = useMemo(
    () => [{ value: QUALQUER, label: 'Qualquer máscara' }, { value: VAZIO, label: 'NÃO INFORMADO' }, ...opcoesMascara],
    [opcoesMascara]
  );
  const opcoesParaMascara = useMemo(
    () => [{ value: MANTER, label: 'Manter a máscara' }, { value: VAZIO, label: 'NÃO INFORMADO (limpar)' }, ...opcoesMascara],
    [opcoesMascara]
  );
  const opcoesDeOrigem = [{ value: QUALQUER, label: 'Qualquer origem' }, { value: VAZIO, label: 'NÃO INFORMADO' }, ...ORIGENS_PROJECAO];
  const opcoesParaOrigem = [{ value: MANTER, label: 'Manter a origem' }, { value: VAZIO, label: 'NÃO INFORMADO (limpar)' }, ...ORIGENS_PROJECAO];
  const nomeMascara = useMemo(() => Object.fromEntries(opcoesMascara.map((o) => [o.value, o.label])), [opcoesMascara]);

  const temDe = deMascara !== QUALQUER || deOrigem !== QUALQUER;
  const temPara = paraMascara !== MANTER || paraOrigem !== MANTER;

  // Prévia: as contas que mudam, com o antes → depois.
  const atingidas = useMemo(() => {
    if (!temDe || !temPara) return [];
    const bate = (criterio, valor) => criterio === QUALQUER || (criterio === VAZIO ? valor == null : valor === criterio);
    const novo = (alvo, atual) => (alvo === MANTER ? atual : alvo === VAZIO ? null : alvo);
    return contas
      .filter((c) => !assumidas[c.sienge_id])
      .map((c) => {
        const cl = classificacoes[c.sienge_id] || {};
        const antes = { mascara_id: cl.mascara_id ?? null, origem_projecao: cl.origem_projecao ?? null };
        if (!bate(deMascara, antes.mascara_id) || !bate(deOrigem, antes.origem_projecao)) return null;
        const depois = { mascara_id: novo(paraMascara, antes.mascara_id), origem_projecao: novo(paraOrigem, antes.origem_projecao) };
        if (depois.mascara_id === antes.mascara_id && depois.origem_projecao === antes.origem_projecao) return null;
        return { ...c, antes, depois };
      })
      .filter(Boolean);
  }, [contas, classificacoes, assumidas, temDe, temPara, deMascara, deOrigem, paraMascara, paraOrigem]);

  const paraCef = typeof paraOrigem === 'string' && paraOrigem.startsWith('CEF_');
  const cefDemais = paraCef && atingidas.length > 1;

  async function aplicar(transferir = false) {
    setErro('');
    setAplicando(true);
    try {
      const r = await deParaPlanoDfc(
        empresaId,
        { de: { mascara: deMascara, origem: deOrigem }, para: { mascara: paraMascara, origem: paraOrigem } },
        { transferir, centroId, grupoId }
      );
      onAplicado?.(r);
    } catch (e) {
      const dados = e.response?.data;
      if (dados?.codigo === 'ORIGEM_CEF_EM_USO' && !transferir) {
        setAplicando(false);
        const ok = await confirm({
          title: 'Origem já informada em outra conta',
          description: `"${rotuloOrigem(paraOrigem)}" já está na conta ${dados.conta?.sienge_id} - ${dados.conta?.name || ''}. Cada origem CEF só pode estar em uma conta. Transferir? Aquela conta fica sem Origem Projeção.`,
          confirmLabel: 'Transferir',
          variant: 'warning',
        });
        if (ok) await aplicar(true);
        return;
      }
      setErro(dados?.message || 'Não foi possível aplicar o DE-PARA.');
    } finally {
      setAplicando(false);
    }
  }

  const textoMascara = (id) => (id == null ? '—' : nomeMascara[id] || `máscara ${id}`);
  const textoOrigem = (v) => (v == null ? '—' : rotuloOrigem(v));
  const mexeMascara = paraMascara !== MANTER;
  const mexeOrigem = paraOrigem !== MANTER;

  return (
    <Modal open={open} onClose={aplicando ? () => {} : onClose} title={`DE-PARA — ${tituloPlano}`} maxWidthClass="max-w-3xl">
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        {erro && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{erro}</div>}

        <div className="grid grid-cols-[110px_minmax(0,1fr)_20px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5">
          <span />
          <span className="text-xs font-medium uppercase tracking-wide text-gray-500">DE</span>
          <span />
          <span className="text-xs font-medium uppercase tracking-wide text-gray-500">PARA</span>

          <span className="text-sm font-medium text-gray-700">Máscara DFC</span>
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
          <SearchableSelect
            value={deOrigem}
            onChange={(v) => setDeOrigem(v || QUALQUER)}
            options={opcoesDeOrigem}
            clearable={false}
          />
          <ArrowRight size={16} className="text-gray-400" />
          <SearchableSelect
            value={paraOrigem}
            onChange={(v) => setParaOrigem(v || MANTER)}
            options={opcoesParaOrigem}
            clearable={false}
          />
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200">
          <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-3 py-2 text-xs">
            <span className="font-medium text-gray-600">Contas que mudam</span>
            <span className="tabular-nums text-gray-500">{temDe && temPara ? atingidas.length : '—'}</span>
          </div>
          <div className="max-h-72 min-h-[96px] flex-1 overflow-y-auto">
            {!temDe || !temPara ? (
              <p className="px-3 py-6 text-center text-xs text-gray-400">
                Escolha ao menos um DE e um PARA para ver as contas atingidas.
              </p>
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
                    {mexeMascara && c.antes.mascara_id !== c.depois.mascara_id && (
                      <span className="truncate text-gray-500">
                        {textoMascara(c.antes.mascara_id)} <span className="text-gray-300">→</span>{' '}
                        <span className="font-medium text-primary-700">{textoMascara(c.depois.mascara_id)}</span>
                      </span>
                    )}
                    {mexeOrigem && c.antes.origem_projecao !== c.depois.origem_projecao && (
                      <span className="truncate text-gray-500">
                        {textoOrigem(c.antes.origem_projecao)} <span className="text-gray-300">→</span>{' '}
                        <span className="font-medium text-primary-700">{textoOrigem(c.depois.origem_projecao)}</span>
                      </span>
                    )}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
        {cefDemais && (
          <p className="text-xs text-amber-700">
            Cada origem CEF só pode estar em uma conta — refine o DE até sobrar uma conta.
          </p>
        )}
        <p className="text-[11px] text-gray-400">
          {grupoId
            ? 'Vale para todos os centros deste plano agrupador. '
            : centroId
              ? 'Vale só para este centro de custo. '
              : 'Vale para todos os centros sem plano próprio nem agrupador. '}
          Contas travadas por tipo de parcela (aba Máscaras) ficam de fora; o Projeta DFC não muda.
        </p>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose} disabled={aplicando}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => aplicar(false)} disabled={!atingidas.length || cefDemais} loading={aplicando}>
            {atingidas.length ? `Aplicar em ${atingidas.length} conta${atingidas.length === 1 ? '' : 's'}` : 'Aplicar'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
