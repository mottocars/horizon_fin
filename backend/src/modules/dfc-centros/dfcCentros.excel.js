const ExcelJS = require('exceljs');
const pool = require('../../config/db');
const { CORES, FORMATOS, borda, preencher, cabecalho, impressao, corrigirArquivo } = require('../../utils/excelMarca');
const agrupadores = require('../dfc-agrupadores/agrupadores.service');
const { dfcAtual } = require('../dfc-versoes/contexto');

// Exportar Excel da aba Centros Custos da DFC Construtoras (pedido do usuário, 10/12/2026): tudo o que a aba mostra
// — todas as situações, sem a busca/filtro da tela —, na ordem da aba (dfc_ordem): cada agrupador da DFC (linha do
// agrupador em cinza e negrito, com o Projeta DFC dele, e os centros embaixo, com drilldown pelo contorno do Excel)
// no meio dos centros fora de agrupador. Colunas da aba (Tipo, Projeta DFC, Contrato Caixa, Código Prevision) +
// nome original e apelido do centro (a tela mostra o apelido; Excel da DFC usa o nome original — REGRAS_DFC 2.1).
// + em que plano da aba Plano Contas o centro está (pedido de 10/12/2026 — REGRAS_DFC 2.4): Global (sem linha em
// dfc_plano_contas_versoes; a aba só lista os com Projeta DFC, então sem Projeta DFC fica em branco), o plano
// agrupador (dfc_plano_contas_grupos.nome) ou Plano próprio; a linha do agrupador da DFC mostra o(s) plano(s) dos
// centros dele. Lê pelo contexto da versão da DFC do pedido (contextoDfc da rota). Mesmo modelo do Excel da DRE
// (dre-centros/dreCentros.excel.js). Ordem = dfcCentros.service ORDEM.

const LINHA_CABECALHO = 6;
const VERDE = 'FF059669';

const sn = (v) => (v ? 'Sim' : 'Não');
const TIPO = { OBRA: 'Obra', ADMINISTRATIVO: 'Administrativo' };
const dataHora = (v) =>
  new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(v));

// `valor(c)` = o valor da linha de um centro; `grupo(g)` = o da linha do agrupador (ausente = vazio).
const COLUNAS = [
  { titulo: 'Agrupador', largura: 30, valor: (c) => c.agrupador || '', grupo: (g) => g.nome },
  { titulo: 'Código', largura: 10, valor: (c) => c.sienge_id },
  {
    titulo: 'Centro de custo',
    largura: 46,
    valor: (c) => c.name,
    grupo: (g) => (g.centros.length ? `${g.centros.length} ${g.centros.length === 1 ? 'centro' : 'centros'}` : 'vazio'),
  },
  { titulo: 'Apelido', largura: 22, valor: (c) => c.apelido || '' },
  { titulo: 'Situação', largura: 11, valor: (c) => (c.status === 'ATIVO' ? 'Ativo' : c.status ? 'Inativo' : '') },
  { titulo: 'Tipo', largura: 15, valor: (c) => TIPO[c.natureza] || '', grupo: (g) => TIPO[g.natureza] || '' },
  { titulo: 'Projeta DFC', largura: 12, centro: true, valor: (c) => sn(c.projeta_dfc), grupo: (g) => sn(g.projeta_dfc) },
  { titulo: 'Plano de contas', largura: 30, valor: (c) => c.plano || '', grupo: (g) => g.plano },
  { titulo: 'Tipo do plano', largura: 16, valor: (c) => c.tipo_plano || '', grupo: (g) => g.tipo_plano },
  { titulo: 'Contrato Caixa', largura: 16, valor: (c) => c.codigo_contrato_caixa || '' },
  { titulo: 'Empreendimento (Contrato Caixa)', largura: 36, valor: (c) => c.nome_contrato || '' },
  { titulo: 'Código Prevision', largura: 16, valor: (c) => c.codigo_prevision || '' },
  { titulo: 'Empresa (Sienge)', largura: 36, valor: (c) => c.company_name || '' },
  { titulo: 'CNPJ', largura: 20, valor: (c) => c.cnpj || '' },
  { titulo: 'Nº de unidades', largura: 12, numero: FORMATOS.int, valor: (c) => (c.numero_unidades === null ? '' : Number(c.numero_unidades)) },
  { titulo: 'VGV', largura: 18, numero: FORMATOS.moeda, valor: (c) => (c.valor_geral_vendas === null ? '' : Number(c.valor_geral_vendas)) },
];
const COL = Object.fromEntries(COLUNAS.map((c, i) => [c.titulo, i + 1]));

async function gerar(empresaId, usuarioId) {
  const [{ rows: centros }, grupos, { rows: empresas }, { rows: usuarios }] = await Promise.all([
    pool.query(
      `SELECT c.sienge_id, c.name, c.apelido, c.status, c.natureza, c.projeta_dfc, c.codigo_contrato_caixa, c.codigo_prevision,
              c.company_name, c.cnpj, c.numero_unidades, c.valor_geral_vendas, ac.agrupador_id,
              v.centro_id IS NOT NULL AS tem_plano, v.grupo_id AS plano_grupo_id, pg.nome AS plano_grupo,
              (SELECT MAX(e.nome_empreendimento) FROM extrato_empreendimentos e
                WHERE e.empresa_id = c.empresa_id AND e.contrato_empreendimento = c.codigo_contrato_caixa) AS nome_contrato
         FROM centros_custo_sienge c
         LEFT JOIN dfc_agrupadores_centros ac ON ac.empresa_id = c.empresa_id AND ac.centro_id = c.sienge_id
         LEFT JOIN dfc_plano_contas_versoes v ON v.empresa_id = c.empresa_id AND v.centro_id = c.sienge_id
         LEFT JOIN dfc_plano_contas_grupos pg ON pg.empresa_id = v.empresa_id AND pg.id = v.grupo_id
        WHERE c.empresa_id = $1
        ORDER BY c.dfc_ordem ASC NULLS LAST, c.sienge_id::text ASC`,
      [empresaId]
    ),
    agrupadores.listarAgrupadores(empresaId),
    pool.query('SELECT nome_fantasia, razao_social FROM empresas WHERE id = $1', [empresaId]),
    pool.query('SELECT nome FROM usuarios WHERE id = $1', [usuarioId]),
  ]);
  const empresa = empresas[0]?.nome_fantasia?.trim() || empresas[0]?.razao_social || `Empresa ${empresaId}`;
  const porId = new Map(grupos.map((g) => [g.id, g]));
  centros.forEach((c) => {
    c.agrupador = c.agrupador_id ? porId.get(c.agrupador_id)?.nome || '' : '';
    // Plano da aba Plano Contas (mesma regra de dfcPlanoContas.service.resumo).
    if (c.plano_grupo_id) [c.plano, c.tipo_plano] = [c.plano_grupo || '', 'Agrupador'];
    else if (c.tem_plano) [c.plano, c.tipo_plano] = [`Plano próprio — ${c.apelido?.trim() || c.name}`, 'Próprio'];
    else if (c.projeta_dfc) [c.plano, c.tipo_plano] = ['Global', 'Global'];
    else [c.plano, c.tipo_plano] = ['', ''];
  });
  const juntar = (lista) => [...new Set(lista.filter(Boolean))].join(' / ');

  // Ordem da aba (DfcCentrosTab.jsx): os agrupadores vazios no topo; depois a ordem dos centros, com cada agrupador
  // na posição do primeiro centro dele (os centros dele embaixo) e os centros fora de agrupador no lugar deles.
  const linhas = [];
  const comGrupo = (g) => {
    const membros = centros.filter((c) => c.agrupador_id === g.id);
    const natureza = membros.some((m) => m.natureza === 'OBRA') ? 'OBRA' : membros.some((m) => m.natureza === 'ADMINISTRATIVO') ? 'ADMINISTRATIVO' : null;
    linhas.push({ grupo: { ...g, natureza, plano: juntar(membros.map((m) => m.plano)), tipo_plano: juntar(membros.map((m) => m.tipo_plano)) } });
    membros.forEach((c) => linhas.push({ centro: c, nivel: 1 }));
  };
  grupos.filter((g) => !g.centros.length).forEach(comGrupo);
  const vistos = new Set();
  centros.forEach((c) => {
    const g = c.agrupador_id ? porId.get(c.agrupador_id) : null;
    if (!g) {
      linhas.push({ centro: c, nivel: 0 });
      return;
    }
    if (vistos.has(g.id)) return;
    vistos.add(g.id);
    comGrupo(g);
  });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Horizon Finanças';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Centros de Custo DFC', {
    views: [{ state: 'frozen', ySplit: LINHA_CABECALHO, xSplit: 3, showGridLines: false }],
    properties: { outlineProperties: { summaryBelow: false, summaryRight: false } },
  });
  COLUNAS.forEach((c, i) => (sheet.getColumn(i + 1).width = c.largura));
  const versao = dfcAtual()?.versao;
  cabecalho(workbook, sheet, {
    titulo: 'Centros de Custo — DFC Construtoras',
    subtitulo: 'Agrupadores e centros de custo, na ordem da aba Centros Custos',
    filtros: [
      ['Empresa', empresa],
      ...(versao ? [['Versão da DFC', `${versao.numero}${versao.status === 'ABERTA' ? ' (em edição)' : ''}`]] : []),
      ['Agrupadores', grupos.length],
      ['Centros', `${centros.length} (${centros.filter((c) => c.status === 'ATIVO').length} ativos)`],
      ['Com Projeta DFC', centros.filter((c) => c.projeta_dfc).length],
    ],
    gerado: `Gerado por ${usuarios[0]?.nome || 'usuário'} em ${dataHora(new Date())}`,
    ultimaColuna: COLUNAS.length,
  });

  // Cabeçalho da tabela como o da tela: azul claro, texto azul, linha azul embaixo.
  COLUNAS.forEach((c, i) => {
    const cel = sheet.getCell(LINHA_CABECALHO, i + 1);
    cel.value = c.titulo.toUpperCase();
    cel.font = { bold: true, size: 9, color: { argb: CORES.AZUL } };
    cel.fill = preencher(CORES.AZUL_MUITO_CLARO);
    cel.alignment = { vertical: 'middle', horizontal: c.centro ? 'center' : 'left', indent: c.centro ? 0 : 1, wrapText: true };
    cel.border = { bottom: borda(CORES.AZUL, 'medium') };
  });
  sheet.getRow(LINHA_CABECALHO).height = 24;

  linhas.forEach((l, i) => {
    const row = sheet.getRow(LINHA_CABECALHO + 1 + i);
    const ehGrupo = Boolean(l.grupo);
    row.values = COLUNAS.map((c) => (ehGrupo ? (c.grupo ? c.grupo(l.grupo) : '') : c.valor(l.centro)));
    row.height = ehGrupo ? 18 : 16;
    if (l.nivel) row.outlineLevel = 1;
    COLUNAS.forEach((c, j) => {
      const cel = row.getCell(j + 1);
      cel.fill = preencher(ehGrupo ? CORES.CINZA_CLARO : CORES.BRANCO);
      cel.border = { bottom: borda(ehGrupo ? CORES.CINZA_BORDA : CORES.CINZA_LINHA) };
      cel.alignment = { vertical: 'middle', horizontal: c.centro ? 'center' : c.numero ? 'right' : 'left', indent: c.centro || c.numero ? 0 : 1 };
      cel.font = { size: 9, bold: ehGrupo, color: { argb: ehGrupo ? CORES.PRETO : CORES.CINZA_ESCURO } };
      if (c.numero && !ehGrupo) cel.numFmt = c.numero;
    });
    const projeta = ehGrupo ? l.grupo.projeta_dfc : l.centro.projeta_dfc;
    row.getCell(COL['Projeta DFC']).font = { size: 9, bold: Boolean(projeta), color: { argb: projeta ? VERDE : CORES.CINZA } };
    if (!ehGrupo) {
      const c = l.centro;
      // Centro dentro de agrupador: recuado; o nome do agrupador em cinza.
      if (l.nivel) {
        row.getCell(COL.Agrupador).font = { size: 9, color: { argb: CORES.CINZA } };
        row.getCell(COL['Centro de custo']).alignment = { vertical: 'middle', horizontal: 'left', indent: 3 };
      }
      row.getCell(COL['Situação']).font = { size: 9, color: { argb: c.status === 'ATIVO' ? VERDE : CORES.CINZA } };
    }
  });

  sheet.properties.outlineLevelRow = 1;
  sheet.autoFilter = { from: { row: LINHA_CABECALHO, column: 1 }, to: { row: LINHA_CABECALHO, column: COLUNAS.length } };
  impressao(sheet, `${LINHA_CABECALHO}:${LINHA_CABECALHO}`);

  const buffer = await corrigirArquivo(await workbook.xlsx.writeBuffer());
  return { buffer, nome: `Centros de Custo DFC - ${empresa}.xlsx` };
}

module.exports = { gerar };
