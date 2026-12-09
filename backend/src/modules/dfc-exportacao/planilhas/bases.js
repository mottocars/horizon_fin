const { CORES, FORMATOS, borda, preencher, dataExcel, dataHoraExcel, cabecalho, cabecalhoTabela, impressao } = require('../../../utils/excelMarca');
const { PLANO_GLOBAL } = require('../exportacao.service');

// Abas "Base Realizado", "Base Projetado" e "Plano de Contas" (no fim). Bases: base empilhada, uma linha por lançamento/parcela/item,
// com a classificação completa (centro, máscaras, entrada/saída, natureza) — pronta pra filtro e
// tabela dinâmica. Acima do cabeçalho, o TOTAL DO FILTRO (SUBTOTAL: soma só as linhas visíveis).

const LINHA_TOTAL = 6;
const LINHA_CAB = 7;

const FORMATO_DE = {
  mes: FORMATOS.mes,
  data: FORMATOS.data,
  dataHora: FORMATOS.dataHora,
  moeda: FORMATOS.moeda,
  pct: FORMATOS.pct,
  int: FORMATOS.int,
  numero: '#,##0.0',
};
const DATAS = new Set(['mes', 'data', 'dataHora']);

// colunas: [{ chave, rotulo, largura, formato?, total?, formula? }]; `estiloLinha(l)` -> fill opcional.
// `formula(linha, letra)`: fórmula da célula (letra(chave) = coluna desta aba); o valor da linha vira
// o resultado guardado.
function base(workbook, { nome, titulo, subtitulo, colunas, linhas, estiloLinha, link }, meta) {
  const ultima = colunas.length;
  const sheet = workbook.addWorksheet(nome, { views: [{ state: 'frozen', xSplit: 0, ySplit: LINHA_CAB, showGridLines: false }] });
  colunas.forEach((c, i) => (sheet.getColumn(i + 1).width = c.largura));
  cabecalho(workbook, sheet, { titulo, subtitulo, filtros: meta.filtros, gerado: meta.gerado, ultimaColuna: ultima });
  cabecalhoTabela(sheet, LINHA_CAB, colunas.map((c) => c.rotulo));

  const primeira = LINHA_CAB + 1;
  const ultimaLinha = Math.max(primeira, LINHA_CAB + linhas.length);
  const letra = (chave) => sheet.getColumn(colunas.findIndex((c) => c.chave === chave) + 1).letter;
  linhas.forEach((l, i) => {
    const row = sheet.getRow(primeira + i);
    const fill = estiloLinha?.(l);
    colunas.forEach((c, j) => {
      const cel = row.getCell(j + 1);
      let v = l[c.chave];
      if (v === undefined || v === '') v = null;
      if (v !== null && DATAS.has(c.formato)) v = c.formato === 'dataHora' ? dataHoraExcel(v) : dataExcel(v);
      // Código só de dígitos vira número (sem o aviso de "número armazenado como texto").
      if (c.numerico && typeof v === 'string' && /^\d+$/.test(v)) v = Number(v);
      if (c.formula) {
        cel.value = { formula: c.formula(primeira + i, letra), result: v ?? 0 };
      } else if (c.link && v !== null) {
        const destino = link?.(l);
        cel.value = destino ? { text: String(v), hyperlink: destino } : v;
        if (destino) cel.font = { size: 9, underline: true, color: { argb: CORES.AZUL } };
      } else {
        cel.value = v;
      }
      if (!cel.font) cel.font = { size: 9, color: { argb: c.chave === 'valor' ? CORES.PRETO : CORES.CINZA_ESCURO }, bold: c.chave === 'valor' };
      if (c.formato) cel.numFmt = FORMATO_DE[c.formato];
      cel.border = { bottom: borda() };
      if (fill) cel.fill = preencher(fill);
    });
  });

  // Total do filtro, por cima do cabeçalho.
  const rTotal = sheet.getRow(LINHA_TOTAL);
  rTotal.height = 20;
  sheet.mergeCells(LINHA_TOTAL, 1, LINHA_TOTAL, 2);
  const rot = rTotal.getCell(1);
  rot.value = 'TOTAL DO FILTRO';
  rot.font = { bold: true, size: 9, color: { argb: CORES.AZUL_ESCURO } };
  rot.alignment = { vertical: 'middle', indent: 1 };
  rTotal.getCell(3).value = {
    formula: `SUBTOTAL(103,A${primeira}:A${ultimaLinha})`,
    result: linhas.length,
  };
  rTotal.getCell(3).numFmt = '#,##0" linhas visíveis"';
  rTotal.getCell(3).font = { size: 9, color: { argb: CORES.CINZA } };
  colunas.forEach((c, j) => {
    if (!c.total) return;
    const letra = sheet.getColumn(j + 1).letter;
    const cel = rTotal.getCell(j + 1);
    cel.value = {
      formula: `SUBTOTAL(109,${letra}${primeira}:${letra}${ultimaLinha})`,
      result: Math.round(linhas.reduce((t, l) => t + (Number(l[c.chave]) || 0), 0) * 100) / 100,
    };
    cel.numFmt = FORMATO_DE[c.formato];
    cel.font = { bold: true, size: 10, color: { argb: CORES.PRETO } };
  });
  for (let col = 1; col <= ultima; col += 1) {
    const cel = rTotal.getCell(col);
    cel.fill = preencher(CORES.AZUL_CLARO);
    cel.border = { top: borda(CORES.AZUL), bottom: borda(CORES.AZUL) };
  }

  sheet.autoFilter = { from: { row: LINHA_CAB, column: 1 }, to: { row: ultimaLinha, column: ultima } };
  impressao(sheet, `${LINHA_CAB}:${LINHA_CAB}`);
  // faixa(chave): a coluna inteira dos dados, pra SOMASES de outra aba.
  const faixa = (chave) => `'${nome}'!$${letra(chave)}$${primeira}:$${letra(chave)}$${ultimaLinha}`;
  return { sheet, faixa };
}

const CLASSIFICACAO = [
  { chave: 'centro', rotulo: 'Centro de custo', largura: 22 },
  // Agrupador da DFC do centro (aba Centros Custos), como no Excel de auditoria da DRE; vazio = fora de agrupador.
  { chave: 'agrupador', rotulo: 'Agrupador', largura: 20 },
  { chave: 'plano', rotulo: 'Plano de contas', largura: 12 },
  { chave: 'mascara_n1', rotulo: 'Máscara N1', largura: 26 },
  { chave: 'lado', rotulo: 'Entrada / Saída', largura: 10 },
  { chave: 'mascara_n2', rotulo: 'Máscara N2', largura: 30 },
  { chave: 'natureza_codigo', rotulo: 'Cód. natureza', largura: 13, numerico: true },
  { chave: 'natureza', rotulo: 'Natureza', largura: 34 },
];

function realizado(workbook, d, meta) {
  return base(
    workbook,
    {
      nome: 'Base Realizado',
      titulo: 'Base do Realizado',
      subtitulo:
        'Uma linha por lançamento do extrato bancário × rateio (centro de custo e natureza). "No DFC" = lançamento × rateio — a soma por mês é o Realizado do fluxo.',
      colunas: [
        { chave: 'mes', rotulo: 'Mês', largura: 10, formato: 'mes' },
        { chave: 'data', rotulo: 'Data', largura: 11, formato: 'data' },
        ...CLASSIFICACAO,
        { chave: 'empresa', rotulo: 'Empresa', largura: 30 },
        { chave: 'conta_bancaria', rotulo: 'Conta bancária', largura: 24 },
        { chave: 'origem', rotulo: 'Origem', largura: 14 },
        { chave: 'titulo', rotulo: 'Título / Parc.', largura: 12 },
        { chave: 'documento', rotulo: 'Documento', largura: 18 },
        { chave: 'favorecido', rotulo: 'Favorecido / Descrição', largura: 36 },
        { chave: 'valor_lancamento', rotulo: 'Valor do lançamento', largura: 15, formato: 'moeda', total: false },
        { chave: 'percentual', rotulo: '% rateio', largura: 9, formato: 'pct' },
        { chave: 'valor', rotulo: 'No DFC', largura: 15, formato: 'moeda', total: true },
        { chave: 'id_sienge', rotulo: 'Id Sienge', largura: 10 },
      ],
      linhas: d.realizado,
    },
    meta
  );
}

function projetado(workbook, d, meta, abasCef) {
  return base(
    workbook,
    {
      nome: 'Base Projetado',
      titulo: 'Base do Projetado',
      subtitulo: `O que compõe cada valor da versão ${d.fluxo.versao?.numero ?? '—'} do Orçamento, fonte a fonte. Linhas amarelas = ajuste: a fonte mudou depois da versão salva (a base soma exatamente o Projetado do fluxo).`,
      colunas: [
        { chave: 'mes', rotulo: 'Mês', largura: 10, formato: 'mes' },
        ...CLASSIFICACAO,
        { chave: 'origem', rotulo: 'Origem projeção', largura: 22 },
        { chave: 'fonte', rotulo: 'Fonte', largura: 24, link: true },
        { chave: 'referencia', rotulo: 'Título / Referência', largura: 18 },
        { chave: 'documento', rotulo: 'Documento', largura: 16 },
        { chave: 'descricao', rotulo: 'Credor / Cliente / Descrição', largura: 36 },
        { chave: 'emissao', rotulo: 'Emissão / Digitado em', largura: 12, formato: 'data' },
        { chave: 'vencimento', rotulo: 'Vencimento', largura: 11, formato: 'data' },
        { chave: 'mes_orcado', rotulo: 'Mês orçado', largura: 10, formato: 'mes' },
        { chave: 'prazo', rotulo: 'Prazo médio (dias)', largura: 9, formato: 'numero' },
        { chave: 'valor_base', rotulo: 'Valor base', largura: 15, formato: 'moeda' },
        { chave: 'percentual', rotulo: '% rateio', largura: 9, formato: 'pct' },
        { chave: 'saldo_aberto', rotulo: 'Saldo em aberto', largura: 14, formato: 'moeda' },
        { chave: 'valor', rotulo: 'No DFC', largura: 15, formato: 'moeda', total: true },
        { chave: 'observacao', rotulo: 'Observação', largura: 40 },
      ],
      linhas: d.projetado,
      estiloLinha: (l) => (l.ajuste ? CORES.AMARELO_CLARO : null),
      link: (l) => (l.dossie && abasCef.has(l.dossie) ? `#'${abasCef.get(l.dossie)}'!A1` : null),
    },
    meta
  );
}

// Aba "Plano de Contas": os planos que valem pros centros da exportação, por tipo — o Global (centros
// sem plano próprio) e o Próprio de cada centro com versão —, uma linha por plano × conta analítica.
// As colunas de linhas e valor contam/somam as bases (CONT.SES/SOMASES pelo plano, centro e natureza):
// a soma do Realizado/Projetado de todos os planos = o total das bases.
function planoContas(workbook, d, meta, bases) {
  const chaveBase = (tipo, centro, codigo) => (tipo === PLANO_GLOBAL ? `${tipo}|${codigo}` : `${tipo}|${centro}|${codigo}`);
  const somas = new Map();
  [
    ['realizado', d.realizado],
    ['projetado', d.projetado],
  ].forEach(([qual, linhas]) =>
    linhas.forEach((l) => {
      const k = chaveBase(l.plano, l.centro, l.natureza_codigo);
      const s = somas.get(k) || { realizado: 0, realizado_linhas: 0, projetado: 0, projetado_linhas: 0 };
      s[qual] += Number(l.valor) || 0;
      s[`${qual}_linhas`] += 1;
      somas.set(k, s);
    })
  );
  const linhas = d.planos.map((p) => {
    const s = somas.get(chaveBase(p.tipo, p.plano, p.natureza_codigo)) || {};
    return { ...p, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.round(v * 100) / 100])) };
  });
  // Global: plano + natureza; Próprio: plano + centro (= nome do plano) + natureza.
  const criterios = (b, r, letra, linha) =>
    `${b.faixa('plano')},$${letra('tipo')}${r},${b.faixa('natureza_codigo')},$${letra('natureza_codigo')}${r}` +
    (linha.tipo === PLANO_GLOBAL ? '' : `,${b.faixa('centro')},$${letra('plano')}${r}`);
  const contar = (b) => (r, letra) => `COUNTIFS(${criterios(b, r, letra, linhas[r - LINHA_CAB - 1])})`;
  const somar = (b) => (r, letra) => `SUMIFS(${b.faixa('valor')},${criterios(b, r, letra, linhas[r - LINHA_CAB - 1])})`;

  const nPlanos = new Set(d.planos.map((p) => `${p.tipo}|${p.plano}`)).size;
  return base(
    workbook,
    {
      nome: 'Plano de Contas',
      titulo: 'Plano de Contas DFC por tipo de plano',
      subtitulo: `${nPlanos} plano(s): o Global vale pros centros sem plano próprio; o Próprio, só pro seu centro. Uma linha por plano × conta analítica — conta sem Máscara DFC fica fora do fluxo. Linhas e valores contam/somam a Base Realizado e a Base Projetado.`,
      colunas: [
        { chave: 'tipo', rotulo: 'Tipo de plano', largura: 13 },
        { chave: 'plano', rotulo: 'Plano', largura: 24 },
        { chave: 'centros_usam', rotulo: 'Centros que usam', largura: 30 },
        { chave: 'natureza_codigo', rotulo: 'Cód. natureza', largura: 14, numerico: true },
        { chave: 'natureza', rotulo: 'Natureza', largura: 34 },
        { chave: 'ativa', rotulo: 'No Sienge', largura: 10 },
        { chave: 'projeta', rotulo: 'Projeta DFC', largura: 10 },
        { chave: 'mascara_n1', rotulo: 'Máscara N1', largura: 26 },
        { chave: 'mascara_n2', rotulo: 'Máscara N2', largura: 30 },
        { chave: 'origem', rotulo: 'Origem projeção', largura: 24 },
        { chave: 'situacao', rotulo: 'No DFC?', largura: 21 },
        { chave: 'realizado_linhas', rotulo: 'Linhas Realizado', largura: 11, formato: 'int', total: true, formula: contar(bases.realizado) },
        { chave: 'realizado', rotulo: 'Realizado no DFC', largura: 16, formato: 'moeda', total: true, formula: somar(bases.realizado) },
        { chave: 'projetado_linhas', rotulo: 'Linhas Projetado', largura: 11, formato: 'int', total: true, formula: contar(bases.projetado) },
        { chave: 'projetado', rotulo: 'Projetado no DFC', largura: 16, formato: 'moeda', total: true, formula: somar(bases.projetado) },
      ],
      linhas,
      estiloLinha: (l) => (l.situacao === 'Entra no DFC' ? null : CORES.CINZA_CLARO),
    },
    meta
  );
}

module.exports = { realizado, projetado, planoContas };
