const pool = require('../../config/db');
const demonstrativo = require('../dre-demonstrativo/demonstrativo.service');
const mascarasService = require('../dre-mascaras/dreMascaras.service');
const financeiro = require('../dre-financeiro/financeiro.service');
const correcoes = require('../dre-correcoes/correcoes.service');
const unidades = require('../dre-unidades/unidades.service');
const agrupadores = require('../dre-agrupadores/agrupadores.service');

const projecoes = require('../dre-projecoes/dreProjecoes.service');
const calculoProjecao = require('../dre-projecoes/calculo');

const { motor, meses, vespera, hojeIso, CALCULOS_RECEITA } = demonstrativo;

// Exportação de auditoria da DRE (Operações › DRE Gerencial): tudo o que fez a DRE de um período chegar
// em cada valor, pra conferir antes de entregar ao CFO. Usa o MESMO motor da aba DRE
// (demonstrativo.service.js::motor) — a DRE do sistema, a memória de cálculo (cada linha × centro ×
// mês: base acumulada × fator), as POCs de cada obra em cada data e as bases, linha a linha (Financeiro,
// Unidades, Correções, Orçamento), mais o plano de contas aplicado, o que ficou fora da DRE no período
// e os alertas de dados. A planilha (exportacao.excel.js) refaz a conta em fórmulas a partir das bases.

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const doFinanceiro = (x) => x.origem === 'FINANCEIRO' && x.calculo === 'ENTRADAS_SAIDAS';

// Base de cada cálculo de receita: a coluna da aba Base Unidades / Base Correções que ele soma.
const BASE_RECEITA = {
  VALOR_VENDAS: { fonte: 'UNID', coluna: 'venda', texto: 'vendas (todo contrato, até o cancelado depois; data do contrato, valor × participação)' },
  RECEITA_PERMUTA: { fonte: 'UNID', coluna: 'permuta', texto: 'permutas (data e valor da avaliação)' },
  ESTORNO_VENDAS: { fonte: 'UNID', coluna: 'estorno', texto: '−valor dos contratos distratados (data do distrato)' },
  RECEITA_DISTRATO: { fonte: 'UNID', coluna: 'distrato_liquido', texto: 'recebido − devolvido nos distratos (data do distrato)' },
  CORRECAO_MONETARIA: { fonte: 'CORR', coluna: 'total', texto: 'correção monetária (paga + reparcelada + em aberto, pelo vencimento da parcela)' },
};

// Regra de cada linha de nível 2, na mesma ordem de decisão de reconhecidoNoCentro:
//   fator — o que multiplica a base acumulada: POC de Receita, POC de Despesa, POC de Despesa − fração
//           distratada, fração distratada, ou nenhum (1);
//   base  — de onde vem a base: Financeiro (máscaras `mascaras`, com `sinal`), Unidades ou Correções.
function regraDa(x, m) {
  if (x.origem === 'IMPOSTO_FIXO') {
    // Base: as linhas marcadas em "Informar histórico" (sem marcação, todas as de cima).
    const base = x.imposto_base ? demonstrativo.baseDoImposto(m.mascaras, m.mascaras.indexOf(x)) : null;
    return {
      tipo: 'RET',
      curto: x.imposto_base ? 'Imposto fixo (base escolhida)' : 'Imposto fixo',
      texto: base
        ? `−alíquota × soma das linhas da base, no mês: ${base.map((y) => y.descricao).join(', ') || 'nenhuma linha acima'}`
        : '−alíquota × soma das linhas acima dela na DRE, no mês',
    };
  }
  if (!m.calculavel(x)) {
    const temBase = doFinanceiro(x) || CALCULOS_RECEITA.has(x.calculo);
    const motivo = m.comPocReceita(x)
      ? 'POC de Receita não configurada (aba Configurações)'
      : temBase && x.realiza_poc && !x.tipo_poc
        ? '% POC marcada sem Tipo POC (aba Máscaras)'
        : 'sem Origem/Cálculo válido na aba Máscaras';
    return { tipo: 'SEM_CALCULO', curto: 'Sem cálculo', texto: `Sem cálculo: ${motivo}` };
  }
  const fin = (fator, curto, texto, mascaras = [x.id], sinal = 1) => ({
    tipo: 'FIN',
    fator,
    base: { fonte: 'FIN', mascaras, sinal },
    curto,
    texto,
  });
  // Base × multiplicador independentes: a base vem da Origem/Cálculo e o fator do Tipo POC.
  if (m.custoCiv(x)) return fin('POC_DESPESA', 'POC de Despesa', 'Lançado na máscara (acumulado) × POC de Despesa (fração vendida + permutada)');
  if (doFinanceiro(x)) {
    if (m.comPocDespesa(x))
      return fin('POC_DESPESA_LIQ', 'POC Despesa − distratos', 'Lançado na máscara (acumulado) × (POC de Despesa − fração distratada)');
    if (m.comPocReceita(x))
      return fin('POC_RECEITA', 'POC de Receita', 'Lançado na máscara (acumulado) × POC de Receita (obra executada: custo ÷ orçamento)');
    return fin(null, 'Sem POC (emissão)', 'Lançado na máscara no mês (emissão do título; data do movimento no extrato)');
  }
  if (x.calculo === 'ESTORNO_CUSTO') {
    const grupo = m.custosDoGrupo(x);
    return fin(
      'DISTRATADA',
      'Fração distratada',
      `−custos do grupo (${grupo.map((y) => y.descricao).join(', ') || 'nenhum'}) acumulados × fração distratada`,
      grupo.map((y) => y.id),
      -1
    );
  }
  const b = BASE_RECEITA[x.calculo];
  if (m.comPocDespesa(x))
    return {
      tipo: 'RECEITA',
      fator: 'POC_DESPESA_LIQ',
      base: { fonte: b.fonte, coluna: b.coluna },
      curto: 'POC Despesa − distratos',
      texto: `Base acumulada de ${b.texto} × (POC de Despesa − fração distratada)`,
    };
  const poc = m.comPocReceita(x);
  return {
    tipo: 'RECEITA',
    fator: poc ? 'POC_RECEITA' : null,
    base: { fonte: b.fonte, coluna: b.coluna },
    curto: poc ? 'POC de Receita' : 'Sem POC',
    texto: poc ? `Base acumulada de ${b.texto} × POC de Receita` : `Base de ${b.texto}, no mês`,
  };
}

// Alíquota (%) vigente num mês, pelo histórico do imposto (como em calcular).
function aliquotas(m) {
  const historico = new Map();
  m.aliquotas.forEach((h) => {
    if (!historico.has(h.mascara_id)) historico.set(h.mascara_id, []);
    historico.get(h.mascara_id).push({ inicio: h.inicio, aliquota: num(h.aliquota) });
  });
  return (mascaraId, data) => (historico.get(mascaraId) || []).filter((h) => h.inicio <= data).pop() || null;
}

// Unidades do motor (aba Unidades, só os centros pedidos) como eventos da Base Unidades — cada um com a
// coluna que alimenta cada cálculo preenchida (as outras vazias). Tudo na posição do limite do realizado, como a
// aba Unidades: o "Cancelado" da venda só se o distrato foi até ele (o motor já corta vendas, distratos e
// permutas) e o Estoque = as disponíveis nele (`estoque`: unidade da DRE → linhas de unidades.listarNoCorte).
function eventosUnidades(m, estoque) {
  const linhas = [];
  m.unidadesPorCentro.forEach((c) => {
    const comum = (u) => ({ centro_id: c.id, unidade: u.unidade, tipo: u.tipo, situacao: u.situacao_atual, fracao: u.fracao_ideal });
    const distratados = new Set(c.clusters.distratadas.map((d) => d.chave.slice(1)));
    c.clusters.vendidas.forEach((v) =>
      linhas.push({
        ...comum(v),
        evento: 'Venda',
        data: v.data,
        contrato: v.contrato?.numero ?? v.contrato?.id ?? null,
        cancelado: distratados.has(v.chave.slice(1)) ? 'Sim' : 'Não',
        participacao: v.participacao,
        venda: v.valor === null ? null : num(v.valor),
        fracao_vendida: v.fracao_ideal === null ? null : num(v.fracao_ideal) * v.participacao,
      })
    );
    c.clusters.distratadas.forEach((d) =>
      linhas.push({
        ...comum(d),
        evento: 'Distrato',
        data: d.data,
        contrato: d.contrato?.numero ?? d.contrato?.id ?? null,
        cancelado: 'Sim',
        motivo: d.contrato?.motivo || null,
        participacao: d.participacao,
        estorno: d.valor === null ? null : -num(d.valor),
        recebido: d.receita_distrato,
        devolvido: d.despesa_distrato,
        distrato_liquido: d.receita_distrato === null && d.despesa_distrato === null ? null : num(d.receita_distrato) + num(d.despesa_distrato),
        fracao_distratada: d.fracao_ideal === null ? null : num(d.fracao_ideal) * d.participacao,
      })
    );
    c.clusters.permuta.forEach((p) =>
      linhas.push({
        ...comum(p),
        evento: 'Permuta',
        data: p.data,
        permuta: p.valor === null ? null : num(p.valor),
        fracao_permuta: p.fracao_ideal === null ? null : num(p.fracao_ideal),
      })
    );
    (estoque.get(c.id) || []).forEach((d) => linhas.push({ ...comum(d), evento: 'Estoque', data: null, estimado: d.valor }));
  });
  return linhas;
}

// A projeção que entra no Excel (a mesma da coluna Projetado da aba DRE): os orçamentos da fonte (versão
// salva ou rascunhos + última versão), só dos centros da DRE, cada um com a foto (`resultado`) e — se
// tiver mês projetado dentro do período — o motor refeito com as premissas da foto (prepararMotor), de
// onde saem a Memória e a POC da projeção. Sem nenhum orçamento: null (o Excel fica sem as abas).
async function dadosProjecao(empresaId, { de, ate, m, projecao }) {
  if (!projecao || !m.ids.length) return null;
  const f = await projecoes.orcamentosDaFonte(empresaId, { centros: m.ids, completo: true });
  const mesDe = de.slice(0, 7);
  const mesAte = ate.slice(0, 7);
  const orcamentos = [];
  for (const orc of f.orcamentos) {
    const j = calculoProjecao.janela(orc);
    const mesesMem = j.meses.filter((x) => x >= mesDe && x <= mesAte);
    // Um motor por centro (carrega o realizado dele até a trava) — em sequência, pra não afogar o pool.
    // eslint-disable-next-line no-await-in-loop
    const prep = mesesMem.length ? await calculoProjecao.prepararMotor(empresaId, orc, { foto: orc.resultado }) : null;
    // As unidades disponíveis na trava — do Sienge ou as cadastradas no assistente (de onde veio o valor de cada
    // venda projetada).
    const c = prep?.d.unidadesCentros.find((x) => x.id === orc.centro_id);
    const naTrava = prep?.obra
      ? new Map(calculoProjecao.unidadesDaProjecao(c, j.travaFim, orc.dados).unidades.map((u) => [u.chave, u]))
      : new Map();
    orcamentos.push({ orc, foto: orc.resultado || {}, j, mesesMem, prep, naTrava });
  }
  return { fonte: f.fonte, versao: f.versao, avisos: f.avisos, orcamentos, mesAtual: hojeIso().slice(0, 7) };
}

// Agrupadores (dre-agrupadores): as colunas do motor (`m.ids`) são as unidades da DRE. As bases vêm dos centros
// de cada unidade e levam o id da unidade em `centro_id` (as fórmulas somam por ele) e, nas de um agrupador, o
// centro de onde vieram em `centro_membro`. O orçamento da obra de um agrupador vira uma "versão" por data em que
// algum centro muda de versão, com as categorias vigentes de cada centro nela (a soma = orçamento do conjunto,
// como no motor — agrupadores.fundirOrcamentos).
function orcamentoPorUnidade(rows, mapa, doGrupo) {
  const out = [];
  const grupos = new Map();
  rows.forEach((r) => {
    const u = mapa.get(r.centro_id) ?? r.centro_id;
    if (!doGrupo.has(u)) {
      out.push(r);
      return;
    }
    if (!grupos.has(u)) grupos.set(u, new Map());
    const membros = grupos.get(u);
    if (!membros.has(r.centro_id)) membros.set(r.centro_id, new Map());
    const versoes = membros.get(r.centro_id);
    if (!versoes.has(r.inicio)) versoes.set(r.inicio, []);
    versoes.get(r.inicio).push(r);
  });
  grupos.forEach((membros, u) => {
    const datas = [...new Set([...membros.values()].flatMap((v) => [...v.keys()]))].sort();
    datas.forEach((data) => {
      membros.forEach((versoes, membro) => {
        const vigente = [...versoes.keys()].filter((x) => x <= data).sort().pop();
        if (!vigente) return;
        versoes.get(vigente).forEach((r) => out.push({ ...r, centro_id: u, centro_membro: membro, inicio: data, inicio_original: vigente }));
      });
    });
  });
  return out.sort((a, b) => a.centro_id - b.centro_id || a.inicio.localeCompare(b.inicio));
}

async function dados(empresaId, { de, ate, centros = [], projecao = null }) {
  const m = await motor(empresaId, { ate, filtro: centros });
  const lista = await agrupadores.unidades(empresaId);
  const mapa = agrupadores.mapaDe(lista);
  // Estoque da Base Unidades na posição do limite do realizado (a da aba Unidades), por unidade da DRE.
  const noCorte = await unidades.listarNoCorte(empresaId);
  // Agrupador de cada centro (coluna "Agrupador" ao lado do centro nas bases — pedido do usuário, 23/11/2026): todos
  // os agrupadores da empresa, também os sem "Realiza DRE" (um centro fora da DRE aparece na Fora da DRE).
  const { rows: membrosAgrupador } = await pool.query(
    `SELECT ac.centro_id::int AS centro_id, a.nome
       FROM dre_agrupadores_centros ac JOIN dre_agrupadores a ON a.id = ac.agrupador_id
      WHERE a.empresa_id = $1`,
    [empresaId]
  );
  const nomeAgrupador = new Map(membrosAgrupador.map((r) => [r.centro_id, r.nome]));
  const agrupadorDe = (id) => (id === null || id === undefined ? null : nomeAgrupador.get(Number(id)) || null);
  const estoque = new Map(
    agrupadores
      .fundir({ unidadesCentros: noCorte.centros, corr: [], custos: [], orcamentos: [] }, lista)
      .unidadesCentros.map((c) => [c.id, c.clusters.disponiveis])
  );
  const doGrupo = new Set(lista.filter((u) => u.agrupador_id).map((u) => u.id));
  // Os centros das unidades pedidas (de um agrupador, todos os dele).
  const membros = m.ids.length ? agrupadores.centrosDe(lista, m.ids) : [];
  const paraUnidade = (r) => {
    const u = mapa.get(Number(r.centro_id));
    return u !== undefined && doGrupo.has(u) ? { ...r, centro_membro: Number(r.centro_id), centro_id: u } : r;
  };
  const regras = new Map(m.mascaras.map((x) => [x.id, regraDa(x, m)]));
  // Máscaras do Financeiro que a DRE usa (as linhas com base no Financeiro e a da POC de Receita).
  const mascarasFin = [
    ...new Set([
      ...(m.mascaraPoc && m.mascaras.some((x) => m.comPocReceita(x) && m.calculavel(x)) ? [m.mascaraPoc.id] : []),
      ...[...regras.values()].filter((r) => r.base?.fonte === 'FIN').flatMap((r) => r.base.mascaras),
    ]),
  ];
  const filtrado = centros.length > 0;
  // As bases param onde para o realizado da DRE (demonstrativo.carregar: hoje ou, dentro de uma versão, o fim
  // do mês de corte) — senão o Excel somaria o que o sistema não soma (títulos com emissão futura, correção de
  // parcelas que vencem depois, o mês corrente que ainda não fechou).
  const hoje = demonstrativo.limiteDoRealizado();
  const ateBase = ate < hoje ? ate : hoje;

  const [resultado, arvore, financeiroLinhas, fora, corr, orcamento, plano, centrosInfo, extras, proj] = await Promise.all([
    demonstrativo.calcular(empresaId, { de, ate, centros }, m),
    mascarasService.list(empresaId),
    m.ids.length && mascarasFin.length ? financeiro.linhasAuditoria(empresaId, { mascaraIds: mascarasFin, centros: membros, ate: ateBase }) : [],
    de <= ateBase ? financeiro.foraDaDre(empresaId, { de, ate: ateBase, centros: filtrado ? membros : null, mascarasUsadas: mascarasFin }) : [],
    m.ids.length ? correcoes.parcelasDaDre(empresaId, membros, ateBase) : [],
    pool.query(
      `SELECT v.sienge_id::int AS centro_id, to_char(v.data_inicio, 'YYYY-MM-DD') AS inicio, c.nome AS categoria, v.valor,
              v.atualizado_em
         FROM dre_orcamento_valores v LEFT JOIN dre_categorias_orcamento c ON c.id = v.categoria_id
        WHERE v.empresa_id = $1 AND v.data_inicio <= $2 AND v.sienge_id = ANY($3::int[])
        ORDER BY v.sienge_id, v.data_inicio, c.nome`,
      [empresaId, ate, membros]
    ),
    // Plano de contas que vale pra cada centro: toda conta analítica, com a Máscara DRE, "NÃO ENTRA NA
    // DRE" ou sem classificação.
    pool.query(
      `SELECT c.sienge_id::int AS centro_id, CASE WHEN v.centro_id IS NULL THEN 'Global' ELSE 'Próprio do centro' END AS plano,
              pf.sienge_id::text AS natureza_id, pf.name AS natureza_nome,
              CASE WHEN v.centro_id IS NULL THEN pg.mascara_id ELSE pc.mascara_id END AS mascara_id,
              CASE WHEN v.centro_id IS NULL THEN pg.nao_entra ELSE pc.nao_entra END AS nao_entra,
              CASE WHEN v.centro_id IS NULL THEN pg.origem_projecao ELSE pc.origem_projecao END AS origem_projecao
         FROM centros_custo_sienge c
         LEFT JOIN dre_plano_contas_versoes v ON v.empresa_id = c.empresa_id AND v.centro_id = c.sienge_id
         JOIN planos_financeiros_sienge pf ON pf.empresa_id = c.empresa_id AND pf.tp_conta <> 'T'
         LEFT JOIN dre_plano_contas_centro pc ON pc.empresa_id = c.empresa_id AND pc.centro_id = c.sienge_id AND pc.sienge_id = pf.sienge_id
         LEFT JOIN dre_plano_contas pg ON pg.empresa_id = c.empresa_id AND pg.sienge_id = pf.sienge_id
        WHERE c.empresa_id = $1 AND c.sienge_id = ANY($2::int[])
        ORDER BY c.dre_ordem ASC NULLS LAST, c.sienge_id ASC, pf.sienge_id`,
      [empresaId, membros]
    ),
    pool.query(
      `SELECT sienge_id::int AS id, name AS nome, NULLIF(TRIM(apelido), '') AS apelido, natureza, realiza_dre,
              EXISTS (SELECT 1 FROM dre_plano_contas_versoes v WHERE v.empresa_id = c.empresa_id AND v.centro_id = c.sienge_id) AS plano_proprio
         FROM centros_custo_sienge c WHERE empresa_id = $1 AND sienge_id = ANY($2::int[])`,
      [empresaId, membros]
    ),
    pool.query(
      `SELECT (SELECT COALESCE(NULLIF(TRIM(nome_fantasia), ''), razao_social) FROM empresas WHERE id = $1) AS empresa,
              (SELECT MAX(atualizado_em) FROM sie_income WHERE empresa_id = $1) AS receber,
              (SELECT MAX(atualizado_em) FROM sie_outcome WHERE empresa_id = $1) AS pagar,
              (SELECT MAX(criado_em) FROM sie_extrato_contas WHERE empresa_id = $1) AS extrato,
              (SELECT MAX(criado_em) FROM sie_sales_contracts WHERE empresa_id = $1) AS contratos,
              (SELECT MAX(criado_em) FROM sie_units WHERE empresa_id = $1) AS unidades,
              (SELECT json_agg(json_build_object('documento', d.documento, 'em', d.criado_em, 'por', u.nome) ORDER BY d.documento)
                 FROM dre_documentos_excluidos d LEFT JOIN usuarios u ON u.id = d.usuario_id WHERE d.empresa_id = $1) AS documentos_fora,
              (SELECT json_agg(json_build_object('condicao', d.condicao, 'em', d.criado_em, 'por', u.nome,
                        'nome', (SELECT MAX(p.condition_type_name) FROM sie_sales_contracts_payment_conditions p
                                  WHERE p.empresa_id = d.empresa_id AND p.condition_type_id = d.condicao)) ORDER BY d.condicao)
                 FROM dre_condicoes_excluidas d LEFT JOIN usuarios u ON u.id = d.usuario_id WHERE d.empresa_id = $1) AS condicoes_fora,
              (SELECT json_agg(json_build_object('documento', documento, 'nome', nome)) FROM (
                 SELECT TRIM(document_identification_id) AS documento, MAX(document_identification_name) AS nome
                   FROM sie_income WHERE empresa_id = $1 GROUP BY 1
                 UNION
                 SELECT TRIM(document_identification_id), MAX(document_identification_name)
                   FROM sie_outcome WHERE empresa_id = $1 GROUP BY 1) d) AS nomes_documentos`,
      [empresaId]
    ),
    dadosProjecao(empresaId, { de, ate, m, projecao }),
  ]);

  // Pontos em que a POC é tirada: a véspera do período e o fim de cada mês (o último pode ser parcial).
  const intervalos = meses(de, ate);
  const pontos = [vespera(de), ...intervalos.map(([, b]) => b)];
  const aliquotaEm = aliquotas(m);

  return {
    de,
    ate,
    filtrado,
    agrupadorDe,
    m,
    regras,
    mascarasFin,
    intervalos,
    pontos,
    aliquotaEm,
    resultado,
    arvore,
    financeiro: financeiroLinhas.map(paraUnidade),
    fora,
    correcoes: corr.map(paraUnidade),
    orcamento: orcamentoPorUnidade(
      orcamento.rows.map((r) => ({ ...r, valor: num(r.valor) })),
      mapa,
      doGrupo
    ),
    plano: plano.rows,
    // Cada unidade da DRE (um agrupador com o nome dele, no id do principal) e, em `cadastro`, cada centro.
    centros: new Map([
      ...centrosInfo.rows.map((c) => [c.id, c]),
      ...lista
        .filter((u) => u.agrupador_id && m.ids.includes(u.id))
        .map((u) => [
          u.id,
          { id: u.id, nome: `${u.nome} (agrupador: ${u.centros.join(', ')})`, apelido: u.nome, natureza: u.natureza, realiza_dre: true, plano_proprio: false, agrupador: true },
        ]),
    ]),
    cadastro: new Map(centrosInfo.rows.map((c) => [c.id, c])),
    unidades: eventosUnidades(m, estoque),
    extras: extras.rows[0],
    projecao: proj,
  };
}

module.exports = { dados, regraDa, aliquotas, BASE_RECEITA };
