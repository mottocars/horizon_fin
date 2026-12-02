import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BarChart3, CalendarClock, FileSearch, Grid3x3, House, Landmark, Wallet } from 'lucide-react';
import ControlesDashboard from '../ControlesDashboard';
import CabecalhoDashboard from '../CabecalhoDashboard';
import { getTelaFavorita, salvarTelaFavorita } from '../../../api/dashboards.api';
import { listEmpresas } from '../../../api/empresas.api';
import { nomeExibicaoEmpresa } from '../../../utils/empresa';
import { useEmpresaTravada } from '../../../hooks/useEmpresaTravada';
import FluxoCaixaPainel from './fluxo/FluxoCaixaPainel';
import AgingPainel from './aging/AgingPainel';
import DetalhamentoPainel from './detalhamento/DetalhamentoPainel';
import DrePainel from './dre/DrePainel';
import GestaoMatricialPainel from './matricial/GestaoMatricialPainel';
import CapaDashboard from '../capa/CapaDashboard';
import { PERSONAGEM_EXECUTIVO } from '../capa/PersonagemVivo';

// Dashboards > Econômico Financeiro — a tela inteira é do dashboard (só o menu lateral fica, ver
// AppShell.jsx): cabeçalho (nome do dashboard, título da tela e o contexto dos dados) e o conteúdo
// ocupando o resto; o botão de menu abre o painel com as telas.
// Tela aberta: a da URL (?tela=); sem ela, a favorita do usuário (estrela, gravada no servidor);
// sem favorita, a primeira da lista (pedido do usuário) — a Home, que abre com o menu de telas aberto.
// Enquanto a favorita não chega, nada é desenhado (para o menu não abrir na Home e a tela trocar em seguida).
// Fluxo de Caixa: painel no layout do painel do CFO (fluxo/FluxoCaixaPainel.jsx), com os filtros na
// barra de controles dele. Aging List, Detalhamento Financeiro (o realizado) e Demonstração do Resultado: no
// mesmo layout (aging/AgingPainel.jsx, detalhamento/DetalhamentoPainel.jsx, dre/DrePainel.jsx). A empresa fica na URL
// (?empresa_id=), como nas outras telas. As demais telas ainda serão construídas.
const DASHBOARD = 'economico-financeiro'; // chave no servidor (favoritas, filtros salvos) — não muda com o nome
const NOME = 'Econômico/Financeiro'; // nome no menu e nos cabeçalhos (pedido do usuário)
const TELAS = [
  { id: 'home', label: 'Home', icon: House },
  { id: 'dre', label: 'Demonstração do Resultado', icon: BarChart3 },
  { id: 'fluxo-caixa', label: 'Fluxo de Caixa', icon: Wallet },
  // Pedido do usuário (26/11/2026): a barra de filtros do Fluxo de Caixa (matricial/GestaoMatricialPainel.jsx).
  { id: 'gestao-matricial', label: 'Gestão Matricial', icon: Grid3x3 },
  { id: 'aging', label: 'Aging List', icon: CalendarClock },
  { id: 'detalhamento', label: 'Detalhamento Financeiro', icon: FileSearch },
  { id: 'saldos', label: 'Saldo das Contas', icon: Landmark },
];
const existe = (id) => TELAS.some((t) => t.id === id);

export default function EconomicoFinanceiroPage() {
  const [params, setParams] = useSearchParams();
  const [favorita, setFavorita] = useState(undefined); // undefined = carregando
  const { travada: empresaTravada, empresaIdTravada } = useEmpresaTravada();

  function atualizarParams(patch) {
    setParams(
      (atual) => {
        const novo = new URLSearchParams(atual);
        Object.entries(patch).forEach(([k, v]) => (v === null || v === undefined || v === '' ? novo.delete(k) : novo.set(k, String(v))));
        return novo;
      },
      { replace: true }
    );
  }

  useEffect(() => {
    getTelaFavorita(DASHBOARD)
      .then((r) => setFavorita(existe(r.tela) ? r.tela : null))
      .catch(() => setFavorita(null));
  }, []);

  const daUrl = params.get('tela');
  const telaAtiva = existe(daUrl) ? daUrl : favorita === undefined ? null : favorita || TELAS[0].id;
  const tela = TELAS.find((t) => t.id === telaAtiva);

  function favoritar(id) {
    const anterior = favorita;
    setFavorita(id);
    salvarTelaFavorita(DASHBOARD, id).catch(() => setFavorita(anterior));
  }

  // ─── Empresa ──────────────────────────────────────────────────────────────────────────────────
  const empresaId = params.get('empresa_id') || '';
  const [empresas, setEmpresas] = useState([]);
  const [carregandoEmpresas, setCarregandoEmpresas] = useState(true);

  useEffect(() => {
    listEmpresas({ ativo: true, limit: 100 })
      .then((r) => setEmpresas(r.data))
      .finally(() => setCarregandoEmpresas(false));
  }, []);

  // Usuário preso a uma empresa: ela vem marcada; com uma empresa só, já entra nela.
  useEffect(() => {
    if (empresaTravada && empresaIdTravada && empresaId !== String(empresaIdTravada)) atualizarParams({ empresa_id: empresaIdTravada });
    else if (!carregandoEmpresas && !empresaId && empresas.length === 1) atualizarParams({ empresa_id: empresas[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaTravada, empresaIdTravada, carregandoEmpresas, empresas, empresaId]);

  const opcoesEmpresas = useMemo(() => empresas.map((e) => ({ value: e.id, label: nomeExibicaoEmpresa(e) })), [empresas]);
  // Logomarca (cadastro da empresa) da empresa escolhida, no canto direito do cabeçalho.
  const empresaAtual = empresas.find((e) => String(e.id) === String(empresaId));
  const marcaEmpresa = empresaAtual ? { logo: empresaAtual.logo || null, nome: nomeExibicaoEmpresa(empresaAtual) } : null;

  if (!tela) return null;
  const home = telaAtiva === 'home';
  return (
    <div className={home ? 'h-full w-full' : 'flex min-h-full w-full flex-col gap-3 p-5'}>
      {home ? (
        <CapaDashboard imagem={PERSONAGEM_EXECUTIVO.estatica} nome="Econômico/Financeiro" tema="azul" vivo={PERSONAGEM_EXECUTIVO} />
      ) : telaAtiva === 'fluxo-caixa' ? (
        <FluxoCaixaPainel
          dashboard={NOME}
          tituloTela={tela.label}
          empresaId={empresaId}
          onEmpresa={(v) => atualizarParams({ empresa_id: v })}
          opcoesEmpresas={opcoesEmpresas}
          empresaTravada={empresaTravada}
          carregandoEmpresas={carregandoEmpresas}
          marcaEmpresa={marcaEmpresa}
        />
      ) : telaAtiva === 'gestao-matricial' ? (
        <GestaoMatricialPainel
          dashboard={NOME}
          tituloTela={tela.label}
          empresaId={empresaId}
          onEmpresa={(v) => atualizarParams({ empresa_id: v })}
          opcoesEmpresas={opcoesEmpresas}
          empresaTravada={empresaTravada}
          carregandoEmpresas={carregandoEmpresas}
          marcaEmpresa={marcaEmpresa}
        />
      ) : telaAtiva === 'dre' ? (
        <DrePainel
          dashboard={NOME}
          tituloTela={tela.label}
          empresaId={empresaId}
          onEmpresa={(v) => atualizarParams({ empresa_id: v })}
          opcoesEmpresas={opcoesEmpresas}
          empresaTravada={empresaTravada}
          carregandoEmpresas={carregandoEmpresas}
          marcaEmpresa={marcaEmpresa}
        />
      ) : telaAtiva === 'aging' ? (
        <AgingPainel
          dashboard={NOME}
          tituloTela={tela.label}
          empresaId={empresaId}
          onEmpresa={(v) => atualizarParams({ empresa_id: v })}
          opcoesEmpresas={opcoesEmpresas}
          empresaTravada={empresaTravada}
          carregandoEmpresas={carregandoEmpresas}
          marcaEmpresa={marcaEmpresa}
        />
      ) : telaAtiva === 'detalhamento' ? (
        <DetalhamentoPainel
          dashboard={NOME}
          tituloTela={tela.label}
          empresaId={empresaId}
          onEmpresa={(v) => atualizarParams({ empresa_id: v })}
          opcoesEmpresas={opcoesEmpresas}
          empresaTravada={empresaTravada}
          carregandoEmpresas={carregandoEmpresas}
          marcaEmpresa={marcaEmpresa}
        />
      ) : (
        <CabecalhoDashboard dashboard={NOME} titulo={tela.label} marca={marcaEmpresa} />
      )}

      <ControlesDashboard
        telas={TELAS}
        telaAtiva={telaAtiva}
        onTela={(id) => atualizarParams({ tela: id })}
        telaFavorita={favorita}
        onFavoritar={favoritar}
        abertoInicial={home}
      />
    </div>
  );
}
