import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Calculator,
  Check,
  CopyPlus,
  FilePlus2,
  History,
  Loader2,
  Lock,
  Minimize2,
  Minus,
  Plus,
  Save,
  TriangleAlert,
} from 'lucide-react';
import { listCentrosCustoDfc } from '../../../api/dfcCentros.api';
import { nomeCentro } from '../../../utils/centroCusto';
import { listDfcMascaras, listTiposParcelaDfc } from '../../../api/dfcMascaras.api';
import { listContas } from '../../../api/planosFinanceirosSienge.api';
import { listTodasClassificacoesPlanoDfc } from '../../../api/dfcPlanoContas.api';
import { getOrcamentoProjecaoCef } from '../../../api/dfcProjecaoCef.api';
import { getOrcamentoDfc, getRascunhoOrcamentoDfc, salvarVersaoOrcamentoDfc } from '../../../api/dfcOrcamento.api';
import { regrasParcela, SEM_TIPO } from './regrasParcela';
import { useAlert, useConfirm } from '../../../confirm/ConfirmContext';
import {
  listOrcamentoInformadoDfc,
  replicarOrcamentoInformadoDfc,
  salvarOrcamentoInformadoDfc,
} from '../../../api/dfcOrcamentoInformado.api';
import ReplicarValorModal from './ReplicarValorModal';
import LogAlteracoesModal from './LogAlteracoesModal';
import { ORIGEM_INFORMADO, ORIGEM_NAO_INFORMADA, interpretarValor } from './orcamentoValores';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function rotuloMes(anoMes) {
  const [ano, mes] = anoMes.split('-');
  return `${MESES[Number(mes) - 1]}/${ano.slice(2)}`;
}

// 'AAAA-MM' de cada mês entre as duas datas ('AAAA-MM-DD'), inclusive.
function mesesEntre(inicio, fim) {
  const meses = [];
  let [ano, mes] = inicio.slice(0, 7).split('-').map(Number);
  const [anoFim, mesFim] = fim.slice(0, 7).split('-').map(Number);
  while ((ano < anoFim || (ano === anoFim && mes <= mesFim)) && meses.length < 240) {
    meses.push(`${ano}-${String(mes).padStart(2, '0')}`);
    mes += 1;
    if (mes > 12) {
      mes = 1;
      ano += 1;
    }
  }
  return meses;
}

// Chave da linha de conta nos valores: o código da conta ou, na conta assumida por uma máscara por tipo
// de parcela, 'conta@máscara' (a mesma conta aparece em cada máscara que a assume).
const idValor = (c) => c.chaveValor ?? c.sienge_id;
// Máscara com Detalhamento "Tipo de parcela" (aba Máscaras): uma linha por tipo de parcela — chave 'conta@máscara@tipo'.
// Na nova versão, o tipo escolhido na máscara é editável: o valor digitado SUBSTITUI o da integração (Projeção CEF /
// Aging) naquele mês; 0 zera; apagar volta ao da integração.
const chaveTipo = (conta, mascaraId, tipo) => `${conta}@${mascaraId}@${tipo}`;
function tipoDaChave(chave) {
  const m = /^(\d+)@(\d+)@(.+)$/.exec(typeof chave === 'string' ? chave : '');
  return m ? { conta: Number(m[1]), tipo: m[3] } : null;
}
// Chave do valor digitado (HORIZON - INFORMADO): centro|conta|mês e, no tipo de parcela, |tipo no fim.
const chaveInformado = (centro, conta, mes, tipo = '') => `${centro}|${conta}|${mes}${tipo ? `|${tipo}` : ''}`;
const informadosPorChave = (lista) =>
  Object.fromEntries(lista.map((v) => [chaveInformado(v.centro_id, v.sienge_id, v.mes, v.tipo_parcela || ''), v.valor]));

// Mesma lógica de PlanoFinanceiroDetalhe.jsx::formatarCodigoMascara (duplicada aqui de
// propósito — telas não importam umas das outras nesse projeto).
function codigoFormatado(conta) {
  const larguras = [1, 2, 3, 4, 5, 6, 7].map((n) => conta[`mascara_nivel_${n}`]);
  const digitos = String(conta.sienge_id);
  const segmentos = [];
  let pos = 0;
  for (const largura of larguras) {
    if (pos >= digitos.length) break;
    if (!largura) {
      segmentos[segmentos.length - 1] += digitos.slice(pos);
      pos = digitos.length;
      break;
    }
    segmentos.push(digitos.slice(pos, pos + largura));
    pos += largura;
  }
  if (pos < digitos.length && segmentos.length > 0) segmentos[segmentos.length - 1] += digitos.slice(pos);
  return segmentos.length > 0 ? segmentos.join('.') : digitos;
}

// "PM · PARCELA MENSAL" (só a sigla quando o Sienge não tem nome).
const rotuloTipo = (conta) =>
  !conta.tipoParcela ? SEM_TIPO : conta.nomeTipo ? `${conta.tipoParcela} · ${conta.nomeTipo}` : conta.tipoParcela;

function dinheiro(v) {
  return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Célula do valor informado (contas "HORIZON - INFORMADO"): fora de edição mostra "1.234,56"; ao
// focar vira o número puro; grava ao sair (Enter também). Vazio apaga; texto inválido descarta a
// edição. Botão direito abre o menu (Replicar valor até / Log de alterações) — com o que estiver
// digitado, se houver. Mesmo par de cores das outras abas: âmbar sem valor, azul claro com valor.
// `valor` é o digitado (rascunho); `pendente` = difere da versão salva (`valorVersao`) — borda
// tracejada laranja, só entra no Orçamento ao gravar o orçamento gerado ("Gerar orçamento").
// Tipo de parcela (`porTipo`): `base` = o valor da integração (Projeção CEF / Aging), mostrado enquanto não há
// digitado (borda cinza); o digitado o substitui (azul) — 0 fica como zerado; apagar volta ao da integração.
function CelulaInformada({ valor, pendente, valorVersao, onCommit, onMenu, porTipo = false, base = null }) {
  const [texto, setTexto] = useState(null);
  const editando = texto !== null;
  const vazio = valor === null || valor === undefined;
  const mostrado = vazio && porTipo ? base : vazio ? null : valor;
  const semMostrado = mostrado === null || mostrado === undefined;

  // Valor que vale agora: o digitado (se válido) ou o gravado.
  function valorAtual() {
    if (texto === null) return vazio ? null : valor;
    const novo = interpretarValor(texto);
    if (Number.isNaN(novo)) return vazio ? null : valor;
    return novo === 0 && !porTipo ? null : novo;
  }

  function commit() {
    if (texto === null) return;
    const novo = valorAtual();
    setTexto(null);
    if (novo === (vazio ? null : valor)) return;
    // Tipo de parcela sem digitado: confirmar o próprio valor da integração não vira digitado.
    if (porTipo && vazio && novo !== null && Math.round(novo * 100) === Math.round((base || 0) * 100)) return;
    onCommit(novo);
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={editando ? texto : semMostrado ? '' : dinheiro(mostrado)}
      placeholder="—"
      title={[
        porTipo &&
          (vazio
            ? 'Valor da integração (Projeção CEF / Aging). Digite para substituir (0 zera).'
            : `Valor digitado: substitui o da integração (${base === null || base === undefined ? 'sem valor' : dinheiro(base)}). Apague para voltar a ele.`),
        pendente
          ? `Pendente: só entra no Orçamento ao gravar o orçamento gerado. No orçamento gravado: ${
              valorVersao === null || valorVersao === undefined ? 'sem valor' : dinheiro(valorVersao)
            }`
          : 'Botão direito: replicar valor até / log de alterações',
      ]
        .filter(Boolean)
        .join(' ')}
      onFocus={(e) => {
        setTexto(semMostrado ? '' : String(mostrado).replace('.', ','));
        const campo = e.currentTarget;
        setTimeout(() => campo.select(), 0);
      }}
      onChange={(e) => {
        if (/^[-\d.,\s]*$/.test(e.target.value)) setTexto(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') {
          setTexto(null);
          e.currentTarget.blur();
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const atual = valorAtual();
        commit();
        onMenu(e, atual ?? (porTipo ? base : null));
      }}
      className={`h-7 w-full rounded-md border px-1.5 text-right text-xs tabular-nums outline-none transition-colors placeholder:text-gray-300 focus:border-primary-500 focus:bg-white focus:ring-2 focus:ring-primary-100 ${
        pendente
          ? 'border-dashed border-orange-400 bg-orange-50'
          : porTipo
            ? vazio
              ? 'border-gray-200 bg-white'
              : 'border-primary-300 bg-primary-50 font-semibold'
            : vazio
              ? 'border-amber-200 bg-amber-50'
              : 'border-primary-100 bg-primary-50'
      } ${!editando && !semMostrado && mostrado < 0 ? 'text-red-600' : 'text-gray-900'}`}
    />
  );
}

// Menu do botão direito numa célula de conta: fixo na posição do clique, fecha ao clicar fora,
// rolar ou com Esc. `opcoes`: [{ rotulo, icone, onClick }].
function MenuCelula({ menu, onFechar }) {
  useEffect(() => {
    if (!menu) return undefined;
    const fechar = () => onFechar();
    const aoTeclar = (e) => {
      if (e.key === 'Escape') onFechar();
    };
    window.addEventListener('mousedown', fechar);
    window.addEventListener('scroll', fechar, true);
    window.addEventListener('resize', fechar);
    window.addEventListener('keydown', aoTeclar);
    return () => {
      window.removeEventListener('mousedown', fechar);
      window.removeEventListener('scroll', fechar, true);
      window.removeEventListener('resize', fechar);
      window.removeEventListener('keydown', aoTeclar);
    };
  }, [menu, onFechar]);

  if (!menu) return null;
  const largura = 210;
  const x = Math.min(menu.x, window.innerWidth - largura - 8);
  const y = Math.min(menu.y, window.innerHeight - menu.opcoes.length * 36 - 16);
  return (
    <div
      role="menu"
      className="fixed z-[60] rounded-lg border border-gray-100 bg-white py-1 shadow-card"
      style={{ left: x, top: y, width: largura }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {menu.opcoes.map(({ rotulo, icone: Icone, onClick }) => (
        <button
          key={rotulo}
          type="button"
          role="menuitem"
          onClick={() => {
            onFechar();
            onClick();
          }}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
        >
          <Icone size={15} className="shrink-0 text-gray-400" />
          {rotulo}
        </button>
      ))}
    </div>
  );
}

function dataHora(v) {
  return v
    ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';
}

const LARGURA_PRIMEIRA = 360;
const LARGURA_TOTAL_MIN = 112; // coluna "Total" (fixa, logo depois da primeira); cresce pra caber o maior total
const LARGURA_MES = 92; // largura mínima de um mês; cresce pra caber o maior valor da coluna
const FOLGA_MES = 30; // padding da célula + borda + campo de digitação
const ALTURA_MINIMA_GRADE = 320;
// Sombra na borda das colunas congeladas (nome + Total) quando os meses rolaram pra esquerda (indica
// que há conteúdo por baixo delas, como nas planilhas).
const SOMBRA_COLUNA_FIXA = '[&_tr>*:nth-child(2)]:shadow-[6px_0_8px_-6px_rgba(16,24,40,0.25)]';

// Largura (px) do texto no corpo da grade — text-xs semibold, a fonte da página. Canvas reaproveitado.
let contextoMedida;
function larguraTexto(texto) {
  if (contextoMedida === undefined) {
    contextoMedida = document.createElement('canvas').getContext('2d');
    if (contextoMedida) contextoMedida.font = `600 12px ${getComputedStyle(document.body).fontFamily}`;
  }
  // +8%: os algarismos tabulares (tabular-nums) são um pouco mais largos que os do canvas.
  return contextoMedida ? contextoMedida.measureText(texto).width * 1.08 : texto.length * 7.5;
}

function mesDeHoje() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const RECUO = [12, 32, 52, 76]; // padding-left de cada nível (centro, máscara 1, máscara 2, conta)

// Operações > DFC Construtoras > Orçamentos: o orçamento é por centro de custo e conta do plano de
// contas, projetado a partir dos Parâmetros. Valores por enquanto: a Projeção CEF (janela
// "Projeções" no topo — backend dfc-projecao-cef), que cai nas contas com Origem Projeção CEF_*;
// os níveis acima somam os de baixo. Estrutura:
// drilldown Centro de Custo › Máscara Nível 1 › Máscara Nível 2 › Conta analítica (a do plano de
// contas classificada com aquela máscara na aba Plano Contas), colunas = meses do período do topo.
// Centros = todos com "Projeta DFC" (obras e administrativos). Contas analíticas sem Máscara DFC
// entram num grupo "SEM MÁSCARA DFC" pra não sumirem; as com "Projeta DFC" desmarcado no plano do
// centro não entram (pedido do usuário), e máscara que fica sem conta nenhuma some. Começa tudo fechado.
// Contas com Origem Projeção "HORIZON - INFORMADO" no plano do centro — e os tipos de parcela das máscaras com
// Detalhamento "Tipo de parcela" (uma linha por tipo, na conta que a máscara assume; o digitado substitui o valor
// da integração, Projeção CEF / Aging, e apagar volta a ele): o valor é digitado na própria célula, e o botão direito abre o menu "Replicar valor até" / "Log de alterações" (nas demais
// contas, só o log).
// VERSÕES (pedido do usuário; backend dfc-orcamento): a grade mostra uma versão salva — `versao`
// (filtro "Versão" do topo): null = a última, ou o número. Ícone "Nova versão" do topo (janela
// NovaVersaoOrcamentoModal): atualiza as bases e monta a nova versão a partir do que está no banco
// (`versao` = 'nova', a cada `novaVersaoToken`) — os valores de hoje de todas as bases, com o que
// difere da última versão em laranja. Só nela as contas "HORIZON - INFORMADO" são editáveis e o
// "Salvar Versão" funciona (`ref.salvarVersao`); salva, ela vira a última versão (`onVersaoSalva`).
// `onVersoes(lista, temNova)`: lista das versões salvas pro filtro do topo.
// `telaCheia`: a grade ocupa a tela inteira (por cima do menu e do topo, e em tela cheia de verdade
// no navegador quando ele deixa); sai pelo botão "Sair da tela cheia" ou com Esc (`onSairTelaCheia`).
// `origens`: filtro "Origem DFC" do topo — só as contas com essas Origens Projeção no plano do centro
// (ORIGEM_NAO_INFORMADA = sem origem); vazio = todas. Máscara e centro sem conta nenhuma somem.
// `centrosFiltro`: filtro "Centro de custo" do topo (o mesmo da aba DFC) — só esses centros na grade; vazio = todos.
// Só a exibição: o "Gerar orçamento" continua gravando todos os centros.
const DfcOrcamentosTab = forwardRef(function DfcOrcamentosTab(
  {
    empresaId,
    inicio,
    fim,
    origens = [],
    centrosFiltro = [],
    versao: versaoEscolhida = null,
    novaVersaoToken = 0,
    novaVersaoPeriodos = 'todos',
    onVersoes,
    onVersaoSalva,
    refreshToken = 0,
    telaCheia = false,
    onSairTelaCheia,
  },
  ref
) {
  const confirm = useConfirm();
  const alert = useAlert();
  const [dados, setDados] = useState(null);
  const [salvandoVersao, setSalvandoVersao] = useState(false);
  const [menu, setMenu] = useState(null); // { x, y, opcoes }
  const [logDe, setLogDe] = useState(null); // alvo do "Log de alterações"
  const fecharMenu = useCallback(() => setMenu(null), []);
  // Versão salva na tela ({ versoes, versao, valores }) e a nova versão montada ({ gerado_em,
  // versao_base, valores, valores_versao, avisos }).
  const [salva, setSalva] = useState(null);
  const [nova, setNova] = useState(null);
  const [carregandoValores, setCarregandoValores] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erroCarga, setErroCarga] = useState('');
  const [abertos, setAbertos] = useState([]);
  // 'centro|conta|mês' -> valor informado.
  const [informados, setInformados] = useState({});
  const [replicando, setReplicando] = useState(null);
  const [pendentes, setPendentes] = useState(0);
  const [erroSalvar, setErroSalvar] = useState('');
  const [salvoAlgumaVez, setSalvoAlgumaVez] = useState(false);
  // Grade com rolagem própria (só os meses andam pro lado; a página fica parada).
  const gradeRef = useRef(null);
  const [alturaGrade, setAlturaGrade] = useState(null);
  const [rolouX, setRolouX] = useState(false);

  const carregar = useCallback(() => {
    if (!empresaId) return;
    setCarregando(true);
    setErroCarga('');
    Promise.all([
      listCentrosCustoDfc(empresaId),
      listDfcMascaras(empresaId),
      listContas(empresaId, { page: 1, limit: 2000, search: '' }),
      listTodasClassificacoesPlanoDfc(empresaId),
      getOrcamentoProjecaoCef(empresaId),
      listOrcamentoInformadoDfc(empresaId),
      listTiposParcelaDfc(empresaId).catch(() => []),
    ])
      .then(([centros, mascaras, contas, classificacoes, projecao, valoresInformados, tipos]) => {
        const nomesTipo = Object.fromEntries(tipos.map((t) => [t.sigla, t.nome]));
        setDados({ centros, mascaras, contas: contas.data, classificacoes, projecao, nomesTipo });
        setInformados(informadosPorChave(valoresInformados));
      })
      .catch((err) => setErroCarga(err.response?.data?.message || 'Não foi possível carregar o orçamento.'))
      .finally(() => setCarregando(false));
  }, [empresaId]);

  useEffect(() => {
    setDados(null);
    setSalva(null);
    setNova(null);
    setAbertos([]);
    setInformados({});
    setErroSalvar('');
    setSalvoAlgumaVez(false);
  }, [empresaId]);

  // Recarrega também com `refreshToken`, mantendo o que está aberto.
  useEffect(() => {
    carregar();
  }, [carregar, refreshToken]);

  const emNova = versaoEscolhida === 'nova';

  // Versão salva escolhida no filtro (null = a última). Com a nova versão na tela, carrega a última
  // só pra manter a lista de versões do filtro.
  const carregarSalva = useCallback(() => {
    if (!empresaId) return;
    setCarregandoValores(true);
    getOrcamentoDfc(empresaId, typeof versaoEscolhida === 'number' ? versaoEscolhida : null)
      .then(setSalva)
      .catch((err) => setErroCarga(err.response?.data?.message || 'Não foi possível carregar a versão.'))
      .finally(() => setCarregandoValores(false));
  }, [empresaId, versaoEscolhida]);
  useEffect(() => {
    carregarSalva();
  }, [carregarSalva, refreshToken]);

  // "Nova versão": monta a partir das bases a cada pedido (`novaVersaoToken`) e relê os valores HORIZON -
  // INFORMADO — eles também mudam fora desta tela (Planilha Orçamentária, Claude pelo conector MCP).
  useEffect(() => {
    if (!empresaId || !novaVersaoToken) return;
    setCarregandoValores(true);
    Promise.all([getRascunhoOrcamentoDfc(empresaId, { periodos: novaVersaoPeriodos }), listOrcamentoInformadoDfc(empresaId)])
      .then(([rascunhoNovo, valoresInformados]) => {
        setInformados(informadosPorChave(valoresInformados));
        setNova(rascunhoNovo);
      })
      .catch((err) => setErroCarga(err.response?.data?.message || 'Não foi possível montar a nova versão.'))
      .finally(() => setCarregandoValores(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a escolha de períodos chega junto com o token
  }, [empresaId, novaVersaoToken]);

  // Lista de versões pro filtro do topo.
  useEffect(() => {
    if (salva) onVersoes?.(salva.versoes, Boolean(nova));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salva, nova]);

  const periodoValido = Boolean(inicio && fim && fim >= inicio);
  const meses = useMemo(() => (periodoValido ? mesesEntre(inicio, fim) : []), [inicio, fim, periodoValido]);

  // Estrutura (máscara 1 > máscara 2 > contas) de cada plano: o Global e a versão própria de cada
  // centro que tem uma (aba Plano Contas) — o centro com versão própria usa a dele, os demais o Global.
  const filtroOrigens = useMemo(() => (origens.length ? new Set(origens) : null), [origens]);
  const filtroCentros = useMemo(() => (centrosFiltro.length ? new Set(centrosFiltro.map(Number)) : null), [centrosFiltro]);
  // Máscaras detalhadas por tipo de parcela (aba Máscaras): quem recebe cada valor da conta que assumem.
  const regras = useMemo(() => regrasParcela(dados?.mascaras), [dados]);
  // Tipos de parcela que aparecem nos valores (versão salva e nova) de cada 'conta@máscara' — os que não estão
  // escolhidos na máscara também ganham linha (só leitura), pra nenhum valor sumir da grade.
  const tiposVistos = useMemo(() => {
    const mapa = new Map();
    [salva?.valores, nova?.valores, nova?.valores_versao].forEach((lista) =>
      (lista || []).forEach((v) => {
        if (!(Number(v.sienge_id) > 0) || !regras.assumida(v.sienge_id)) return;
        const k = `${v.sienge_id}@${regras.mascaraDe(v.sienge_id, v.tipo_parcela || '')}`;
        if (!mapa.has(k)) mapa.set(k, new Set());
        mapa.get(k).add(v.tipo_parcela || '');
      })
    );
    return mapa;
  }, [salva, nova, regras]);
  const { centros, planoGlobal, planosCentro } = useMemo(() => {
    if (!dados) return { centros: [], planoGlobal: { estrutura: [], todasContas: [], origemDaConta: {} }, planosCentro: {} };
    const analiticas = [...dados.contas]
      .filter((c) => c.tp_conta !== 'T')
      .sort((a, b) => String(a.sienge_id).localeCompare(String(b.sienge_id)));
    const idsNivel2 = new Set(dados.mascaras.flatMap((g) => g.filhos.map((f) => f.id)));
    // Conta assumida por máscaras detalhadas por tipo de parcela (aba Máscaras): aparece em CADA máscara
    // que a assume, uma linha por tipo de parcela daquela máscara (ex.: o FI da Projeção CEF na máscara CEF,
    // os tipos do Aging na outra) — `chaveValor` = 'conta@máscara@tipo'. Os valores vêm das origens da máscara;
    // na nova versão, o tipo escolhido na máscara é editável (o digitado substitui o da integração). O filtro
    // "Origem DFC" olha as origens (Tipo Projeção) da máscara.

    function montar(classificacoes) {
      const mascaraDaConta = Object.fromEntries(classificacoes.map((c) => [c.sienge_id, c.mascara_id]));
      const origemDaConta = Object.fromEntries(classificacoes.map((c) => [c.sienge_id, c.origem_projecao]));
      // "Projeta DFC" desmarcado no plano: a conta fica fora do Orçamento. Sem linha = marcado.
      const foraDoDfc = new Set(classificacoes.filter((c) => c.projeta_dfc === false).map((c) => c.sienge_id));
      const assumidas = analiticas.filter((c) => regras.assumida(c.sienge_id));
      assumidas.forEach((c) => {
        origemDaConta[c.sienge_id] = null;
      });
      const contasDoPlano = analiticas.filter(
        (c) =>
          !regras.assumida(c.sienge_id) &&
          !foraDoDfc.has(c.sienge_id) &&
          (!filtroOrigens || filtroOrigens.has(origemDaConta[c.sienge_id] ?? ORIGEM_NAO_INFORMADA))
      );
      // Uma linha por tipo de parcela da máscara: os escolhidos (editáveis) e os que aparecem nos valores sem estar na
      // máscara (só leitura — ex.: máscara CEF sem tipo, '' = SEM TIPO DE PARCELA).
      const daMascara = (f) =>
        !filtroOrigens || (f.parcela_origens || []).some((o) => filtroOrigens.has(o))
          ? assumidas
              .filter((c) => regras.mascarasDe(c.sienge_id).includes(f.id))
              .flatMap((c) => {
                const escolhidos = regras.tiposDa(c.sienge_id, f.id);
                const extras = [...(tiposVistos.get(`${c.sienge_id}@${f.id}`) || [])].filter((t) => !escolhidos.includes(t)).sort();
                return [...escolhidos, ...extras].map((tipo) => ({
                  ...c,
                  chaveValor: chaveTipo(c.sienge_id, f.id, tipo),
                  tipoParcela: tipo,
                  nomeTipo: tipo ? dados.nomesTipo?.[tipo] || null : null,
                  tipoEditavel: Boolean(tipo) && escolhidos.includes(tipo),
                }));
              })
          : [];
      // Máscara sem nenhuma conta com "Projeta DFC" nesse plano não aparece (pedido do usuário) —
      // tanto a de nível 2 quanto a de nível 1 que ficar sem nenhuma de nível 2.
      const grupos = dados.mascaras
        .map((g) => ({
          chave: `m${g.id}`,
          descricao: g.descricao,
          filhos: g.filhos
            .map((f) => ({
              chave: `m${f.id}`,
              descricao: f.descricao,
              contas: [...contasDoPlano.filter((c) => mascaraDaConta[c.sienge_id] === f.id), ...daMascara(f)],
            }))
            .filter((f) => f.contas.length > 0),
        }))
        .filter((g) => g.filhos.length > 0);
      const semMascara = contasDoPlano.filter((c) => !idsNivel2.has(mascaraDaConta[c.sienge_id]));
      if (semMascara.length) {
        grupos.push({
          chave: 'sem',
          descricao: 'SEM MÁSCARA DFC',
          semMascara: true,
          filhos: [{ chave: 'sem2', descricao: 'Contas sem Máscara DFC na aba Plano Contas', contas: semMascara }],
        });
      }
      grupos.forEach((g) => {
        g.contas = g.filhos.flatMap((f) => f.contas);
      });
      return { estrutura: grupos, todasContas: grupos.flatMap((g) => g.contas), origemDaConta };
    }

    const global = montar(dados.classificacoes.global);
    const porCentro = Object.fromEntries(
      Object.entries(dados.classificacoes.centros).map(([id, lista]) => [id, { ...montar(lista), propria: true }])
    );
    return {
      // Com o filtro "Origem DFC", centro sem nenhuma conta daquelas origens some; com o "Centro de custo", só os escolhidos.
      centros: dados.centros
        .filter(
          (c) =>
            c.projeta_dfc &&
            (!filtroCentros || filtroCentros.has(Number(c.sienge_id))) &&
            (!filtroOrigens || (porCentro[c.sienge_id] || global).estrutura.length > 0)
        )
        .sort((a, b) => nomeCentro(a).localeCompare(nomeCentro(b), 'pt-BR')),
      planoGlobal: global,
      planosCentro: porCentro,
    };
  }, [dados, filtroOrigens, filtroCentros, regras, tiposVistos]);

  // A conta é "HORIZON - INFORMADO" no plano que o centro usa? (o valor vem da digitação)
  const contaInformada = useCallback(
    (sid, conta) => ((planosCentro[sid] || planoGlobal).origemDaConta[conta] ?? null) === ORIGEM_INFORMADO,
    [planosCentro, planoGlobal]
  );

  // Nova versão na tela (montada a partir das bases) ou uma versão salva.
  const previa = emNova && Boolean(nova);
  const temVersao = previa ? nova.versao_base !== null : Boolean(salva?.versao);
  // Nova versão "do mês atual em diante": os meses antes de `a_partir_de` ficam com a versão salva
  // (o backend já devolve esses valores e não os altera ao salvar); na grade, cadeado e sem digitação.
  const travadoAntes = previa ? nova.a_partir_de || null : null;
  const travado = useCallback((m) => Boolean(travadoAntes) && m < travadoAntes, [travadoAntes]);

  // Valor digitado (rascunho) de uma conta "HORIZON - INFORMADO" — o que aparece no campo.
  const rascunho = useCallback(
    (sid, conta, mes, tipo = '') => informados[chaveInformado(sid, conta, mes, tipo)] ?? null,
    [informados]
  );

  // Valores: centro -> conta -> mês -> valor. `valorConta` = o que a grade mostra — a versão salva
  // escolhida ou, na nova versão, os valores das bases (nas contas digitadas, o que está no campo);
  // `valorVersao` = a última versão salva (pra comparar na nova versão). E quando cada obra foi
  // projetada.
  const { valorConta, valorVersao, valorIntegracao, execucaoPorCentro } = useMemo(() => {
    const mapaDe = (lista) => {
      const mapa = new Map();
      // Conta de máscara por tipo de parcela: um valor por tipo — cada um soma na máscara que tem o tipo
      // ('conta@máscara', mesma regra da aba DFC).
      (lista || []).forEach((v) => {
        const tipo = v.tipo_parcela || '';
        const mk = Number(v.sienge_id) > 0 && regras.assumida(v.sienge_id) ? regras.mascaraDe(v.sienge_id, tipo) : null;
        const conta = mk === null ? v.sienge_id : chaveTipo(v.sienge_id, mk, tipo);
        const k = `${v.centro_id}|${conta}|${v.mes}`;
        mapa.set(k, (mapa.get(k) ?? 0) + Number(v.valor));
      });
      return (sid, conta, mes) => mapa.get(`${sid}|${conta}|${mes}`) ?? null;
    };
    const execucoes = Object.fromEntries((dados?.projecao?.execucoes || []).map((e) => [e.sienge_id, e]));
    if (previa) {
      const dasBases = mapaDe(nova.valores);
      // Tipos de parcela: o valor da integração (sem o digitado) — mostrado quando não há digitado.
      const daIntegracao = mapaDe(nova.valores_integracao);
      return {
        // Mês travado: o valor da versão (já em `nova.valores`), mesmo nas contas digitadas.
        valorConta: (sid, conta, mes) => {
          if (travado(mes)) return dasBases(sid, conta, mes);
          const t = tipoDaChave(conta);
          if (t) return rascunho(sid, t.conta, mes, t.tipo) ?? daIntegracao(sid, conta, mes);
          return contaInformada(sid, conta) ? rascunho(sid, conta, mes) : dasBases(sid, conta, mes);
        },
        valorVersao: mapaDe(nova.valores_versao),
        valorIntegracao: daIntegracao,
        execucaoPorCentro: execucoes,
      };
    }
    const daVersao = mapaDe(salva?.valores);
    return { valorConta: daVersao, valorVersao: daVersao, valorIntegracao: daVersao, execucaoPorCentro: execucoes };
  }, [dados, salva, nova, previa, contaInformada, rascunho, travado, regras]);
  const centavos = (v) => (v === null || v === undefined ? null : Math.round(v * 100));

  function trocarInformados(centroId, contaId, valoresPorMes, tipo = '') {
    setInformados((atual) => {
      const proximo = { ...atual };
      Object.entries(valoresPorMes).forEach(([mes, valor]) => {
        const chave = chaveInformado(centroId, contaId, mes, tipo);
        if (valor === null) delete proximo[chave];
        else proximo[chave] = valor;
      });
      return proximo;
    });
  }

  // Atualiza na hora e grava; se falhar, volta o que estava.
  // `tipo`: tipo de parcela da máscara com HORIZON - INFORMADO ('' = conta do plano de contas).
  async function salvarInformado(centroId, contaId, mes, valor, tipo = '') {
    const anterior = informados[chaveInformado(centroId, contaId, mes, tipo)] ?? null;
    trocarInformados(centroId, contaId, { [mes]: valor }, tipo);
    setErroSalvar('');
    setPendentes((n) => n + 1);
    try {
      await salvarOrcamentoInformadoDfc(empresaId, { centroId, siengeId: contaId, tipoParcela: tipo, mes, valor });
      setSalvoAlgumaVez(true);
    } catch (err) {
      trocarInformados(centroId, contaId, { [mes]: anterior }, tipo);
      setErroSalvar(err.response?.data?.message || 'Não foi possível salvar.');
    } finally {
      setPendentes((n) => n - 1);
    }
  }

  // "Replicar valor até" confirmado: grava no backend e põe o valor em cada mês na tela.
  async function replicar(ate) {
    const { centroId, contaId, tipoParcela = '', mes, valor } = replicando;
    setPendentes((n) => n + 1);
    try {
      const { meses: gravados } = await replicarOrcamentoInformadoDfc(empresaId, {
        centroId,
        siengeId: contaId,
        tipoParcela,
        de: mes,
        ate,
        valor,
      });
      trocarInformados(centroId, contaId, Object.fromEntries(gravados.map((m) => [m, valor])), tipoParcela);
      setErroSalvar('');
      setSalvoAlgumaVez(true);
      setReplicando(null);
    } finally {
      setPendentes((n) => n - 1);
    }
  }

  // Digitações ainda gravando (o clique em "Salvar Versão" tira o foco do campo e dispara a última).
  const gravacoesRef = useRef(0);
  gravacoesRef.current = pendentes;

  // "Gravar o orçamento" (antes "Salvar Versão" — versões da DFC, 25/11/2026): consolida as fontes de hoje no
  // Orçamento da versão aberta da DFC (backend compara com o gravado e registra o log do que mudou); ele só fica
  // cravado ao salvar a versão da DFC (aba Versões). Espera as digitações em andamento terminarem antes.
  // `versaoDfc`: o número da versão aberta da DFC (pros textos).
  async function salvarVersao(versaoDfc = null) {
    if (!empresaId || salvandoVersao || !previa) return;
    for (let i = 0; i < 50 && gravacoesRef.current > 0; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const naVersao = versaoDfc ? `da versão ${versaoDfc} da DFC` : 'da versão aberta da DFC';
    const ok = await confirm({
      title: 'Gravar o orçamento',
      description: `O orçamento gerado passa a ser o Orçamento ${naVersao}. ${
        travadoAntes
          ? `Só mudam os meses a partir de ${rotuloMes(travadoAntes)}; os anteriores continuam como estavam. `
          : 'Todos os períodos podem mudar, inclusive os meses passados. '
      }Cada valor que entrou, mudou ou saiu fica registrado no log de alterações. Ele só fica cravado (e vai para o dashboard depois de aprovado) ao salvar a versão da DFC na aba Versões.`,
      confirmLabel: 'Gravar orçamento',
    });
    if (!ok) return;
    setSalvandoVersao(true);
    try {
      const r = await salvarVersaoOrcamentoDfc(empresaId, { periodos: nova.periodos || 'todos' });
      await alert({
        title: 'Orçamento gravado',
        description: `${r.inclusoes} inclusão(ões), ${r.alteracoes} alteração(ões) e ${r.exclusoes} exclusão(ões) — cada uma registrada no log de alterações do valor. Salve a versão da DFC na aba Versões para cravar.`,
      });
      setNova(null);
      onVersaoSalva?.(r.numero);
    } catch (err) {
      await alert({
        title: 'Orçamento não gravado',
        description: err.response?.data?.message || 'Não foi possível gravar o orçamento.',
      });
    } finally {
      setSalvandoVersao(false);
    }
  }

  useImperativeHandle(ref, () => ({ salvarVersao }));

  // Saiu da nova versão pelo filtro sem salvar: ela continua montada até a próxima "Nova versão".

  // Botão direito numa célula de conta: menu com "Log de alterações" (e "Replicar valor até" nas
  // contas digitadas). `valorDigitado`: o que está no campo (contas "HORIZON - INFORMADO").
  function abrirMenu(e, { centro, conta, mes, informada, valorDigitado }) {
    e.preventDefault();
    // Linha de máscara por tipo de parcela (soma de vários tipos): sem Log de alterações. A linha de um tipo de
    // parcela de máscara com HORIZON - INFORMADO tem (é um valor só, como a conta do plano).
    if (conta.chaveValor && conta.tipoParcela === undefined) return;
    const alvo = {
      centroId: centro.sienge_id,
      contaId: conta.sienge_id,
      tipoParcela: conta.tipoParcela || '',
      centroNome: nomeCentro(centro),
      contaRotulo: `${codigoFormatado(conta)} ${conta.name}${conta.tipoParcela ? ` · ${rotuloTipo(conta)}` : ''}`,
      mes,
      valor: valorVersao(centro.sienge_id, idValor(conta), mes),
    };
    const opcoes = [];
    if (informada) {
      opcoes.push({
        rotulo: 'Replicar valor até',
        icone: CopyPlus,
        onClick: () => setReplicando({ ...alvo, valor: valorDigitado }),
      });
    }
    opcoes.push({ rotulo: 'Log de alterações', icone: History, onClick: () => setLogDe(alvo) });
    setMenu({ x: e.clientX, y: e.clientY, opcoes });
  }

  function alternar(chave) {
    setAbertos((atual) => (atual.includes(chave) ? atual.filter((v) => v !== chave) : [...atual, chave]));
  }

  // Somas da grade numa passada só (cada conta × mês é lida UMA vez): o total de cada centro, máscara 1 e máscara 2
  // por mês (`somas`, chave 'sid' / 'sid|n1' / 'sid|n1|n2' -> valor por índice do mês, null sem valor) e as larguras.
  // Largura de cada mês: o bastante pro maior valor da coluna, em qualquer nível (aberto ou não — assim a coluna não
  // pula ao abrir o drilldown), nunca menos que LARGURA_MES; a da coluna Total, o bastante pro maior total do período.
  // Antes eram dois laços que liam cada valor ~8 vezes e mediam o texto de todos — com período longo (ou o ano no meio
  // da digitação, 0002…) o navegador travava. Mede só o maior positivo e o mais negativo (os textos mais largos).
  const { somas, indiceMes, largurasMes, larguraTotal } = useMemo(() => {
    const n = meses.length;
    const mapa = new Map();
    const maxPos = new Array(n).fill(0);
    const minNeg = new Array(n).fill(0);
    let totalPos = 0;
    let totalNeg = 0;
    const r2 = (v) => Math.round(v * 100) / 100;
    // Valores (por mês) de uma linha: entram nas larguras dos meses e no total da linha.
    const considerar = (valores) => {
      let t = 0;
      for (let i = 0; i < n; i += 1) {
        const v = valores[i];
        if (v === null) continue;
        t += v;
        if (v > maxPos[i]) maxPos[i] = v;
        else if (v < minNeg[i]) minNeg[i] = v;
      }
      t = r2(t);
      if (t > totalPos) totalPos = t;
      else if (t < totalNeg) totalNeg = t;
    };
    const acumular = (alvo, valores) => {
      for (let i = 0; i < n; i += 1) if (valores[i] !== null) alvo[i] = (alvo[i] ?? 0) + valores[i];
    };
    const fechar = (valores) => valores.map((v) => (v === null ? null : r2(v)));
    centros.forEach((centro) => {
      const sid = centro.sienge_id;
      const { estrutura } = planosCentro[sid] || planoGlobal;
      const doCentro = new Array(n).fill(null);
      estrutura.forEach((n1) => {
        const doN1 = new Array(n).fill(null);
        n1.filhos.forEach((n2) => {
          const doN2 = new Array(n).fill(null);
          n2.contas.forEach((c) => {
            const id = idValor(c);
            const valores = meses.map((m) => valorConta(sid, id, m));
            considerar(valores);
            acumular(doN2, valores);
          });
          const s2 = fechar(doN2);
          mapa.set(`${sid}|${n1.chave}|${n2.chave}`, s2);
          considerar(s2);
          acumular(doN1, doN2);
        });
        const s1 = fechar(doN1);
        mapa.set(`${sid}|${n1.chave}`, s1);
        considerar(s1);
        acumular(doCentro, doN1);
      });
      const sc = fechar(doCentro);
      mapa.set(String(sid), sc);
      considerar(sc);
    });
    // Algarismos da grade têm largura fixa (tabular-nums): mede com '0' no lugar de cada um — o maior valor em módulo
    // é o texto mais comprido.
    const textoMedida = (v) => dinheiro(v).replace(/\d/g, '0');
    const largura = (pos, neg) =>
      Math.max(pos ? larguraTexto(textoMedida(pos)) : 0, neg ? larguraTexto(textoMedida(neg)) : 0);
    return {
      somas: mapa,
      indiceMes: Object.fromEntries(meses.map((m, i) => [m, i])),
      largurasMes: meses.map((_, i) => Math.max(LARGURA_MES, Math.ceil(largura(maxPos[i], minNeg[i])) + FOLGA_MES)),
      larguraTotal: Math.max(LARGURA_TOTAL_MIN, Math.ceil(largura(totalPos, totalNeg)) + FOLGA_MES),
    };
  }, [meses, centros, planosCentro, planoGlobal, valorConta]);
  // Na nova versão, as mesmas somas da versão salva (o laranja do que muda) — também numa passada só.
  const somasVersao = useMemo(() => {
    const mapa = new Map();
    if (!(previa && temVersao)) return mapa;
    const n = meses.length;
    const somar = (contas, sid) => {
      const t = new Array(n).fill(null);
      contas.forEach((c) => {
        const id = idValor(c);
        meses.forEach((m, i) => {
          const v = valorVersao(sid, id, m);
          if (v !== null) t[i] = (t[i] ?? 0) + v;
        });
      });
      return t.map((v) => (v === null ? null : Math.round(v * 100) / 100));
    };
    centros.forEach((centro) => {
      const sid = centro.sienge_id;
      const { estrutura, todasContas } = planosCentro[sid] || planoGlobal;
      mapa.set(String(sid), somar(todasContas, sid));
      estrutura.forEach((n1) => {
        mapa.set(`${sid}|${n1.chave}`, somar(n1.contas, sid));
        n1.filhos.forEach((n2) => mapa.set(`${sid}|${n1.chave}|${n2.chave}`, somar(n2.contas, sid)));
      });
    });
    return mapa;
  }, [previa, temVersao, meses, centros, planosCentro, planoGlobal, valorVersao]);
  // Soma da linha (centro / máscara 1 / máscara 2) no mês, já calculada acima (`versao`: a da versão salva).
  const somaGrade = (chave, versao = false) => (m) => (versao ? somasVersao : somas).get(chave)?.[indiceMes[m]] ?? null;

  const replicandoRef = useRef(null);
  replicandoRef.current = replicando;
  const logDeRef = useRef(null);
  logDeRef.current = logDe;

  // Tela cheia: pede também a tela cheia do navegador (some a barra de endereço e as abas). Esc ali
  // é do navegador — ele sai da tela cheia e o `fullscreenchange` fecha a nossa junto. Sem a do
  // navegador (recusada ou indisponível), o Esc é tratado aqui (fora de um campo em edição: lá o
  // primeiro Esc só cancela a digitação).
  useEffect(() => {
    if (!telaCheia) return undefined;
    const doc = document.documentElement;
    if (!document.fullscreenElement && doc.requestFullscreen) doc.requestFullscreen().catch(() => {});
    const aoTrocar = () => {
      if (!document.fullscreenElement) onSairTelaCheia?.();
    };
    const aoTeclar = (e) => {
      if (e.key !== 'Escape' || e.target.tagName === 'INPUT') return;
      // Com o "Replicar valor até" ou o log aberto, o Esc fecha só ele.
      if (replicandoRef.current) {
        setReplicando(null);
        return;
      }
      if (logDeRef.current) {
        setLogDe(null);
        return;
      }
      onSairTelaCheia?.();
    };
    document.addEventListener('fullscreenchange', aoTrocar);
    window.addEventListener('keydown', aoTeclar);
    return () => {
      document.removeEventListener('fullscreenchange', aoTrocar);
      window.removeEventListener('keydown', aoTeclar);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [telaCheia]);

  // A grade ocupa a altura que sobra na tela (do topo dela até o fim da janela), com a barra de
  // rolagem horizontal sempre à vista no rodapé — sem precisar descer até a última linha pra rolar
  // os meses. Mede a cada render (avisos e mensagens acima dela mudam a posição) e no resize.
  useLayoutEffect(() => {
    const el = gradeRef.current;
    if (!el) return undefined;
    const medir = () => {
      const main = el.closest('main');
      // Em tela cheia o quadro é fixo na janela (não rola com o <main>).
      const topo = el.getBoundingClientRect().top + (main && !telaCheia ? main.scrollTop : 0);
      // Normal: 24 = p-6 do <main> + 20 = p-5 do quadro branco. Tela cheia: só o p-5 do quadro.
      const altura = Math.max(ALTURA_MINIMA_GRADE, Math.floor(window.innerHeight - topo - (telaCheia ? 20 : 44)));
      setAlturaGrade((atual) => (atual === altura ? atual : altura));
    };
    medir();
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  });

  if (!empresaId) {
    return (
      <div className="flex min-h-70 flex-col items-center justify-center rounded-card rounded-tl-none bg-white text-center shadow-card">
        <Calculator size={28} className="mb-3 text-gray-300" />
        <h2 className="text-sm font-semibold text-gray-900">Selecione uma empresa</h2>
        <p className="mt-1 max-w-sm text-xs text-gray-500">Escolha a empresa no filtro acima para ver o orçamento.</p>
      </div>
    );
  }

  const statusSalvamento = pendentes > 0 ? 'salvando' : erroSalvar ? 'erro' : salvoAlgumaVez ? 'salvo' : null;

  // Células de valor do mês (`valorMes(m)` -> número ou null). Saída (negativo) em vermelho.
  // `aoMenu(e, mes)`: botão direito (só nas linhas de conta). Na prévia, `valorMesVersao(m)` (o
  // da versão salva) marca em laranja o que vai mudar ao salvar.
  const celulaMes = (nivel, m, valorMes, aoMenu, valorMesVersao) => {
    const v = valorMes ? valorMes(m) : null;
    const vazio = v === null || v === 0;
    // Sem versão nenhuma tudo é novo — não destaca (o laranja perderia o sentido).
    const compara = previa && temVersao && valorMesVersao;
    const vVersao = compara ? valorMesVersao(m) : null;
    const muda = compara && centavos(v || null) !== centavos(vVersao || null);
    return (
      <td
        key={m}
        title={muda ? `Na versão salva: ${vVersao ? dinheiro(vVersao) : 'sem valor'}` : travado(m) ? 'Mês travado: mantém a versão salva' : undefined}
        onContextMenu={aoMenu ? (e) => aoMenu(e, m) : undefined}
        className={`border-b border-l px-2 text-right tabular-nums ${
          nivel === 0 ? 'border-gray-200 bg-gray-50 py-2 group-hover/linha:bg-gray-100' : 'border-gray-100 bg-white py-1.5 group-hover/linha:bg-gray-50'
        } ${vazio ? 'text-gray-300' : v < 0 ? 'text-red-600' : 'text-gray-800'} ${nivel <= 1 && !vazio ? 'font-semibold' : ''} ${
          muda ? '!bg-orange-50 shadow-[inset_0_-2px_0_0_rgb(251,146,60)]' : ''
        }`}
      >
        {vazio ? '—' : dinheiro(v)}
      </td>
    );
  };
  const celulas = (nivel, valorMes, aoMenu, valorMesVersao) => meses.map((m) => celulaMes(nivel, m, valorMes, aoMenu, valorMesVersao));

  // Total da linha no período da tela (soma dos meses) — coluna "Total", fixa logo depois da
  // primeira, com o fundo azul do cabeçalho (pedido do usuário). null quando nenhum mês tem valor.
  function totalPeriodo(valorMes) {
    let total = null;
    meses.forEach((m) => {
      const v = valorMes(m);
      if (v !== null && v !== undefined) total = (total || 0) + v;
    });
    return total === null ? null : Math.round(total * 100) / 100;
  }
  // Negativo em vermelho, positivo em preto (como as outras células); na nova versão, laranja
  // embaixo quando o total muda em relação à versão salva.
  const celulaTotal = (nivel, valorMes, valorMesVersao) => {
    const t = totalPeriodo(valorMes);
    const vazio = t === null || t === 0;
    const compara = previa && temVersao && valorMesVersao;
    const tVersao = compara ? totalPeriodo(valorMesVersao) : null;
    const muda = compara && centavos(t || null) !== centavos(tVersao || null);
    return (
      <td
        title={muda ? `Na versão salva: ${tVersao ? dinheiro(tVersao) : 'sem valor'}` : 'Total do período'}
        className={`sticky z-10 border-b border-r border-b-blue-100 border-r-blue-200 bg-blue-50 px-2 text-right tabular-nums group-hover/linha:bg-blue-100 ${
          nivel === 0 ? 'py-2' : 'py-1.5'
        } ${vazio ? 'text-gray-300' : t < 0 ? 'text-red-600' : 'text-gray-900'} ${nivel <= 1 && !vazio ? 'font-semibold' : ''} ${
          muda ? 'shadow-[inset_0_-2px_0_0_rgb(251,146,60)]' : ''
        }`}
        style={{ left: LARGURA_PRIMEIRA }}
      >
        {vazio ? '—' : dinheiro(t)}
      </td>
    );
  };

  // Linha de agrupamento (centro, máscara 1, máscara 2) — função comum, não componente, pra não
  // ser recriada a cada render.
  function linhaGrupo({ chave, nivel, rotulo, contagem, podeAbrir, destaque = false, cinza = false, valorMes, valorMesVersao, dica }) {
    const aberto = abertos.includes(chave);
    return (
      <tr onClick={() => podeAbrir && alternar(chave)} className={`group/linha ${podeAbrir ? 'cursor-pointer' : ''}`}>
        <td
          className={`sticky left-0 z-10 border-b border-r py-2 pr-2 ${
            nivel === 0
              ? 'border-gray-200 bg-gray-50 group-hover/linha:bg-gray-100'
              : 'border-gray-100 border-r-gray-200 bg-white group-hover/linha:bg-gray-50'
          }`}
          style={{ paddingLeft: RECUO[nivel] }}
        >
          <span className="flex items-center gap-2">
            <span
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded ${
                podeAbrir ? 'bg-primary-100 text-primary-600' : 'bg-gray-100 text-gray-300'
              }`}
            >
              {aberto ? <Minus size={10} /> : <Plus size={10} />}
            </span>
            <span
              className={`min-w-0 truncate text-xs ${destaque ? 'font-semibold text-gray-900' : 'font-medium text-gray-800'} ${
                cinza ? 'italic text-gray-500' : ''
              }`}
              title={dica || rotulo}
            >
              {rotulo}
            </span>
            {contagem !== undefined && (
              <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-medium tabular-nums text-gray-500 ring-1 ring-gray-200">
                {contagem}
              </span>
            )}
          </span>
        </td>
        {celulaTotal(nivel, valorMes, valorMesVersao)}
        {celulas(nivel, valorMes, undefined, valorMesVersao)}
      </tr>
    );
  }

  const mesAtual = mesDeHoje();
  // Avisos da Projeção CEF + base do contas a receber / a pagar nunca carregada (o Aging fica zerado).
  const avisos = [...(dados?.projecao?.avisos || []), ...(previa ? nova.avisos : [])];
  const versao = salva?.versao || null;
  const larguraTabela = LARGURA_PRIMEIRA + larguraTotal + largurasMes.reduce((t, l) => t + l, 0);

  return (
    // O quadro branco fica na largura da página; quem rola pro lado é só a grade (abaixo). Em tela
    // cheia ele vira uma camada fixa por cima de tudo, com a barra de título e o botão de sair.
    <div
      className={
        telaCheia
          ? 'fixed inset-0 z-40 flex flex-col bg-white p-5'
          : 'min-w-0 rounded-card rounded-tl-none bg-white p-5 shadow-card'
      }
    >
      {telaCheia && (
        <div className="-mt-1 mb-4 flex items-center gap-3 border-b border-gray-100 pb-3">
          <Calculator size={18} className="shrink-0 text-primary-600" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-gray-900">Orçamentos</h2>
            {periodoValido && (
              <p className="text-xs text-gray-500">
                {rotuloMes(meses[0])} a {rotuloMes(meses[meses.length - 1])}
              </p>
            )}
          </div>
          <span className="ml-auto hidden text-xs text-gray-400 sm:inline">Esc para sair</span>
          <button
            type="button"
            onClick={salvarVersao}
            disabled={salvandoVersao || !previa}
            title={previa ? 'Salvar versão' : 'Monte uma nova versão pra poder salvar'}
            aria-label="Salvar versão"
            className="flex items-center rounded-lg bg-primary-600 p-2 text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {salvandoVersao ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
          </button>
          <button
            type="button"
            onClick={onSairTelaCheia}
            className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
          >
            <Minimize2 size={15} />
            Sair da tela cheia
          </button>
        </div>
      )}
      {dados && (
        <div className="-mt-1 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
          {previa ? (
            <>
              <span className="flex items-center gap-1.5 rounded-full bg-orange-50 px-2.5 py-0.5 font-medium text-orange-700 ring-1 ring-orange-200">
                <FilePlus2 size={13} className="shrink-0" />
                Nova versão (não salva) · montada em {dataHora(nova.gerado_em)}
              </span>
              <span className="text-gray-500">
                {temVersao
                  ? `Em laranja, o que difere da versão ${nova.versao_base} (passe o mouse pra ver o valor dela). Confira e salve pra virar a última versão.`
                  : 'Confira e salve pra virar a versão 1.'}
              </span>
              {travadoAntes && temVersao && (
                <span className="flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 font-medium text-blue-700 ring-1 ring-blue-200">
                  <Lock size={12} className="shrink-0" />
                  Meses antes de {rotuloMes(travadoAntes)} travados
                </span>
              )}
            </>
          ) : emNova ? (
            <span className="flex items-center gap-1.5 text-gray-500">
              <Loader2 size={14} className="animate-spin" /> Montando a nova versão a partir das bases...
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-gray-500">
              <History size={14} className="shrink-0 text-gray-400" />
              {versao
                ? `Versão ${versao.numero}${versao.numero === salva.versoes[0]?.numero ? ' (última)' : ''} · salva em ${dataHora(
                    versao.criado_em
                  )}${versao.usuario ? ` por ${versao.usuario}` : ''}`
                : carregandoValores
                  ? 'Carregando...'
                  : 'Nenhuma versão salva ainda — use o ícone "Nova versão", no topo, pra montar a primeira.'}
            </span>
          )}
        </div>
      )}
      {statusSalvamento && (
        <div className="-mt-1 mb-3 flex items-center justify-end text-xs" aria-live="polite">
          {statusSalvamento === 'salvando' ? (
            <span className="flex items-center gap-1.5 text-gray-500">
              <Loader2 size={14} className="animate-spin" /> Salvando...
            </span>
          ) : statusSalvamento === 'erro' ? (
            <span className="flex items-center gap-1.5 text-red-600" title={erroSalvar}>
              <TriangleAlert size={14} /> Erro ao salvar
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-emerald-600">
              <Check size={14} /> Alterações salvas
            </span>
          )}
        </div>
      )}

      {erroSalvar && (
        <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600" role="status">
          {erroSalvar}
        </div>
      )}

      <MenuCelula menu={menu} onFechar={fecharMenu} />
      <LogAlteracoesModal open={Boolean(logDe)} alvo={logDe} empresaId={empresaId} onClose={() => setLogDe(null)} />
      <ReplicarValorModal
        open={Boolean(replicando)}
        alvo={replicando}
        sugestaoAte={fim ? fim.slice(0, 7) : ''}
        onClose={() => setReplicando(null)}
        onConfirmar={replicar}
      />

      {!periodoValido ? (
        <div className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700">
          <TriangleAlert size={15} className="shrink-0" />A Data fim precisa ser igual ou depois da Data início.
        </div>
      ) : carregando && !dados ? (
        <div className="py-12 text-center text-sm text-gray-400">Carregando...</div>
      ) : erroCarga ? (
        <div className="flex flex-col items-center gap-2 py-14 text-center">
          <TriangleAlert size={26} className="text-red-400" />
          <p className="text-sm text-gray-600">{erroCarga}</p>
          <button
            type="button"
            onClick={carregar}
            className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
          >
            Tentar de novo
          </button>
        </div>
      ) : (
        // Grade no padrão de planilha: rolagem própria nos dois sentidos, com a primeira coluna
        // (centro / máscara / conta) e o cabeçalho dos meses congelados. Rolando pro lado, só os
        // meses andam; a página (filtros, abas) fica parada.
        <div>
          {avisos.length > 0 && (
            <div className="mb-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
              {avisos.map((a) => (
                <p key={a} className="flex items-start gap-1.5">
                  <TriangleAlert size={13} className="mt-0.5 shrink-0" />
                  {a}
                </p>
              ))}
            </div>
          )}
          <div
            ref={gradeRef}
            onScroll={(e) => setRolouX(e.currentTarget.scrollLeft > 0)}
            className={`overflow-auto overscroll-x-contain rounded-lg ${rolouX ? SOMBRA_COLUNA_FIXA : ''}`}
            style={{ maxHeight: alturaGrade ?? undefined }}
          >
            <table
              className="border-separate border-spacing-0 text-left text-xs"
              style={{ tableLayout: 'fixed', width: larguraTabela, minWidth: '100%' }}
            >
              <colgroup>
                <col style={{ width: LARGURA_PRIMEIRA }} />
                <col style={{ width: larguraTotal }} />
                {meses.map((m, i) => (
                  <col key={m} style={{ width: largurasMes[i] }} />
                ))}
              </colgroup>
              <thead>
                <tr className="[&>th:first-child]:rounded-tl-lg [&>th:last-child]:rounded-tr-lg">
                  <th className="sticky left-0 top-0 z-30 border-b-2 border-r border-b-blue-500 border-r-blue-100 bg-blue-50 py-2.5 pl-4 pr-3 text-xs font-medium uppercase tracking-wide text-blue-700">
                    Centro de custo / Máscara / Conta
                  </th>
                  <th
                    className="sticky top-0 z-30 border-b-2 border-r border-b-blue-500 border-r-blue-200 bg-blue-100 px-2 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-blue-800"
                    style={{ left: LARGURA_PRIMEIRA }}
                    title="Soma dos meses do período"
                  >
                    Total
                  </th>
                  {meses.map((m) => (
                    <th
                      key={m}
                      title={m === mesAtual ? 'Mês atual' : travado(m) ? `Travado: mantém a versão ${nova.versao_base}` : undefined}
                      className={`sticky top-0 z-20 border-b-2 border-l border-b-blue-500 border-l-blue-100 px-2 py-2.5 text-right text-xs font-medium uppercase tracking-wide ${
                        m === mesAtual ? 'bg-blue-100 font-semibold text-blue-800' : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1">
                        {travado(m) && <Lock size={10} className="shrink-0 text-blue-400" />}
                        {rotuloMes(m)}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {centros.length === 0 && (
                  <tr>
                    <td colSpan={meses.length + 2} className="border-b border-gray-100 py-10 text-center text-sm text-gray-400">
                      {filtroOrigens
                        ? `Nenhuma conta com essa Origem DFC nos centros de custo${filtroCentros ? ' escolhidos' : ''}.`
                        : filtroCentros
                        ? 'Nenhum dos centros de custo escolhidos tem "Projeta DFC" marcado.'
                        : 'Nenhum centro de custo com "Projeta DFC" marcado. Marque na aba Centros Custos.'}
                    </td>
                  </tr>
                )}
                {centros.map((centro) => {
                  const chaveCentro = `c${centro.sienge_id}`;
                  const { estrutura, todasContas, propria } = planosCentro[centro.sienge_id] || planoGlobal;
                  return (
                    <Fragment key={chaveCentro}>
                      {linhaGrupo({
                        chave: chaveCentro,
                        nivel: 0,
                        rotulo: `${nomeCentro(centro)}${propria ? ' · plano próprio' : ''}`,
                        podeAbrir: estrutura.length > 0,
                        destaque: true,
                        valorMes: somaGrade(String(centro.sienge_id)),
                        valorMesVersao: somaGrade(String(centro.sienge_id), true),
                        dica: execucaoPorCentro[centro.sienge_id]
                          ? `Projeção CEF atualizada em ${new Date(execucaoPorCentro[centro.sienge_id].atualizado_em).toLocaleString('pt-BR')} (Parâmetros v${execucaoPorCentro[centro.sienge_id].versao_parametros})`
                          : undefined,
                      })}
                      {abertos.includes(chaveCentro) &&
                        estrutura.map((n1) => {
                          const chaveN1 = `${chaveCentro}|${n1.chave}`;
                          return (
                            <Fragment key={chaveN1}>
                              {linhaGrupo({
                                chave: chaveN1,
                                nivel: 1,
                                rotulo: n1.descricao,
                                contagem: n1.filhos.length,
                                podeAbrir: n1.filhos.length > 0,
                                destaque: true,
                                cinza: n1.semMascara,
                                valorMes: somaGrade(`${centro.sienge_id}|${n1.chave}`),
                                valorMesVersao: somaGrade(`${centro.sienge_id}|${n1.chave}`, true),
                              })}
                              {abertos.includes(chaveN1) &&
                                n1.filhos.map((n2) => {
                                  const chaveN2 = `${chaveN1}|${n2.chave}`;
                                  return (
                                    <Fragment key={chaveN2}>
                                      {linhaGrupo({
                                        chave: chaveN2,
                                        nivel: 2,
                                        rotulo: n2.descricao,
                                        contagem: n2.contas.length,
                                        podeAbrir: n2.contas.length > 0,
                                        cinza: n1.semMascara,
                                        valorMes: somaGrade(`${centro.sienge_id}|${n1.chave}|${n2.chave}`),
                                        valorMesVersao: somaGrade(`${centro.sienge_id}|${n1.chave}|${n2.chave}`, true),
                                      })}
                                      {abertos.includes(chaveN2) &&
                                        n2.contas.map((conta) => {
                                          // Digitável só na nova versão; numa versão salva, só leitura. Tipo de parcela
                                          // escolhido na máscara: digitável, substituindo o valor da integração.
                                          const porTipo = conta.tipoParcela !== undefined;
                                          const tipo = conta.tipoParcela || '';
                                          const informada =
                                            previa &&
                                            (porTipo ? conta.tipoEditavel : !conta.chaveValor && contaInformada(centro.sienge_id, conta.sienge_id));
                                          const chave = idValor(conta);
                                          return (
                                            <tr key={`${chaveN2}|${idValor(conta)}`} className="group/linha">
                                              <td
                                                className="sticky left-0 z-10 border-b border-r border-gray-100 border-r-gray-200 bg-white py-1.5 pr-3 group-hover/linha:bg-gray-50"
                                                style={{ paddingLeft: RECUO[3] }}
                                              >
                                                <span className="flex min-w-0 items-center gap-2">
                                                  <span className="shrink-0 text-[11px] tabular-nums text-gray-400">
                                                    {codigoFormatado(conta)}
                                                  </span>
                                                  {porTipo ? (
                                                    <span
                                                      className="min-w-0 truncate text-xs text-gray-700"
                                                      title={`${conta.name} · tipo de parcela ${rotuloTipo(conta)}`}
                                                    >
                                                      {rotuloTipo(conta)}
                                                    </span>
                                                  ) : (
                                                    <span className="min-w-0 truncate text-xs text-gray-700" title={conta.name}>
                                                      {conta.name}
                                                    </span>
                                                  )}
                                                </span>
                                              </td>
                                              {celulaTotal(
                                                3,
                                                (m) => valorConta(centro.sienge_id, idValor(conta), m),
                                                (m) => valorVersao(centro.sienge_id, idValor(conta), m)
                                              )}
                                              {informada
                                                ? meses.map((m) =>
                                                    travado(m) ? (
                                                      celulaMes(
                                                        3,
                                                        m,
                                                        (mes) => valorConta(centro.sienge_id, chave, mes),
                                                        (e, mes) => abrirMenu(e, { centro, conta, mes, informada: false }),
                                                        (mes) => valorVersao(centro.sienge_id, chave, mes)
                                                      )
                                                    ) : (
                                                      <td
                                                        key={m}
                                                        className="border-b border-l border-gray-100 bg-white px-1 py-1 group-hover/linha:bg-gray-50"
                                                      >
                                                        <CelulaInformada
                                                          valor={rascunho(centro.sienge_id, conta.sienge_id, m, tipo)}
                                                          porTipo={porTipo}
                                                          base={porTipo ? valorIntegracao(centro.sienge_id, chave, m) : null}
                                                          valorVersao={valorVersao(centro.sienge_id, chave, m)}
                                                          pendente={
                                                            centavos(valorConta(centro.sienge_id, chave, m)) !==
                                                            centavos(valorVersao(centro.sienge_id, chave, m))
                                                          }
                                                          onCommit={(novo) => salvarInformado(centro.sienge_id, conta.sienge_id, m, novo, tipo)}
                                                          onMenu={(e, valorDigitado) =>
                                                            abrirMenu(e, { centro, conta, mes: m, informada: true, valorDigitado })
                                                          }
                                                        />
                                                      </td>
                                                    )
                                                  )
                                                : celulas(
                                                    3,
                                                    (m) => valorConta(centro.sienge_id, idValor(conta), m),
                                                    (e, m) => abrirMenu(e, { centro, conta, mes: m, informada: false }),
                                                    (m) => valorVersao(centro.sienge_id, idValor(conta), m)
                                                  )}
                                            </tr>
                                          );
                                        })}
                                    </Fragment>
                                  );
                                })}
                            </Fragment>
                          );
                        })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
});

export default DfcOrcamentosTab;
