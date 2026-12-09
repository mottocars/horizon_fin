const ExcelJS = require('exceljs');
const pool = require('../../config/db');
const informado = require('../dfc-orcamento-informado/orcamentoInformado.service');
const { classificador, mesDeHoje, mesesEntre, somarMeses } = require('../dfc-fluxo/fluxo.service');
const { CORES, FORMATOS, borda, preencher, dataExcel, dataHoraExcel, cabecalho, cabecalhoTabela, corrigirArquivo } = require('../../utils/excelMarca');

// Planilha Orçamentária do DFC Construtoras (pedido do usuário):
// - layout(): Excel com a base empilhada — uma linha por centro (Projeta DFC) × natureza de origem
//   HORIZON - INFORMADO no plano do centro × mês — e o valor da última versão salva do Orçamento.
//   Planilha travada: só a coluna Valor pode ser alterada. Meses (03/12/2026, pedido do usuário): exatamente a
//   Data início / Data fim da aba Orçamentos, em todos os centros (sem trava do cronograma de obras). Sem esse período
//   (chamada antiga), 24 meses a partir do mês atual, ou até o último mês HORIZON - INFORMADO da versão (no máximo 60).
//   Centros: os do filtro "Centro de custo" da aba (vazio = todos com Projeta DFC). A importação só mexe nas linhas que
//   estão no arquivo, então um layout filtrado não apaga nada dos outros centros.
// - importar(): lê esse Excel e grava os valores como HORIZON - INFORMADO (via = 'PLANILHA'), como se
//   tivessem sido digitados — entram na próxima "Salvar Versão". Primeiro a prévia (o que muda e os erros
//   por linha); com `aplicar`, grava. Célula vazia limpa o valor.
// - Tipo de parcela (03/12/2026): as máscaras com Detalhamento "Tipo de parcela" entram também — uma linha por
//   centro × conta da máscara × tipo de parcela escolhido × mês (coluna "Tipo parcela" = "SIGLA · NOME"; vazia nas
//   contas do plano), com o valor que vale hoje: o digitado, se houver, senão o da última versão salva (o da
//   integração — Projeção CEF / Aging). Na importação, só o que mudou em relação a esse valor vira digitado (e passa a
//   SUBSTITUIR o da integração); 0 zera; célula vazia tira o digitado (volta ao da integração). A importação acha as
//   colunas pelo cabeçalho: o layout de antes (sem a coluna) continua sendo aceito, só com as contas do plano.

const ABA = 'Orçamento';
const ABA_META = '_horizon';
const SENHA_PROTECAO = 'HorizonFin';
const COLUNAS = [
  ['ID Centro', 9],
  ['Centro de custo', 30],
  ['ID Natureza', 11],
  ['Código', 13],
  ['Natureza', 38],
  ['Tipo parcela', 26],
  ['Máscara nível 1', 28],
  ['Máscara nível 2', 30],
  ['Mês', 11],
  ['Valor (R$)', 16],
];
const COL = { centro: 1, natureza: 3, tipo: 6, mes: 9, valor: 10 };
// "PM · PARCELA MENSAL" -> "PM" (a sigla é o que vale; o nome é só pra leitura).
const siglaDaCelula = (v) => {
  const t = String((typeof v === 'object' && v?.result !== undefined ? v.result : v) ?? '').trim();
  return t.split(' · ')[0].trim();
};
const LINHA_CAB = 6;
// Linhas de dados por aba: o Excel aceita 1.048.576 por aba; o que passar continua em "Orçamento 2", "Orçamento 3"…
const LINHAS_POR_ABA = 1000000;
const MESES_MINIMO = 24;
const MESES_MAXIMO = 60;
const MESES_CAB = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotuloMes = (m) => `${MESES_CAB[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;
const dataHora = (d) =>
  new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const centavos = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 100));

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// Combinações centro × natureza INFORMADO, ordenadas como na planilha.
async function combinacoes(empresaId) {
  const lista = await informado.contasInformadas(empresaId);
  if (!lista.length) {
    throw erro(
      400,
      'Nenhuma natureza com Origem Projeção "HORIZON - INFORMADO" (aba Plano Contas) nem máscara por tipo de parcela com tipos escolhidos (aba Máscaras) nos centros com Projeta DFC.'
    );
  }
  return lista;
}

// Tipos de parcela: o valor que vale hoje em cada centro|conta|tipo|mês — o digitado (inclusive 0), senão o da
// última versão salva. Map chave -> { valor, digitado }.
async function efetivosTipo(empresaId) {
  const [{ rows: versao }, { rows: digitados }] = await Promise.all([
    pool.query(
      `SELECT centro_id, sienge_id, tipo_parcela, to_char(mes, 'YYYY-MM') AS mes, valor FROM dfc_orcamento_valores
        WHERE empresa_id = $1 AND tipo_parcela <> '' AND sienge_id > 0`,
      [empresaId]
    ),
    pool.query(
      `SELECT centro_id, sienge_id, tipo_parcela, to_char(mes, 'YYYY-MM') AS mes, valor FROM dfc_orcamento_informado
        WHERE empresa_id = $1 AND tipo_parcela <> '' AND valor IS NOT NULL`,
      [empresaId]
    ),
  ]);
  const chave = (r) => `${r.centro_id}|${r.sienge_id}|${r.tipo_parcela}|${r.mes}`;
  const mapa = new Map(versao.map((r) => [chave(r), { valor: Number(r.valor), digitado: false }]));
  digitados.forEach((r) => mapa.set(chave(r), { valor: Number(r.valor), digitado: true }));
  return mapa;
}

async function ultimaVersao(empresaId) {
  const { rows } = await pool.query(
    `SELECT v.numero, v.criado_em, u.nome AS usuario FROM dfc_orcamento_versoes v LEFT JOIN usuarios u ON u.id = v.usuario_id
      WHERE v.empresa_id = $1 ORDER BY v.numero DESC LIMIT 1`,
    [empresaId]
  );
  return rows[0] || null;
}

// ─── Layout ─────────────────────────────────────────────────────────────────────────────────────
// `periodo` = { inicio, fim } ('AAAA-MM'): Data início / Data fim da aba Orçamentos — os meses da planilha, em todos os
// centros.
// `periodo` = { inicio, fim, centros }: Data início / Data fim ('AAAA-MM') e filtro "Centro de custo" (ids; vazio =
// todos) da aba Orçamentos.
async function layout(empresaId, usuarioId, periodo = {}) {
  const [todas, cls, versao, { rows: valores }, { rows: [ultimoMes] }, { rows: emp }, { rows: usu }, efetivos] = await Promise.all([
    combinacoes(empresaId),
    classificador(empresaId),
    ultimaVersao(empresaId),
    pool.query(
      `SELECT centro_id, sienge_id, tipo_parcela, to_char(mes, 'YYYY-MM') AS mes, valor FROM dfc_orcamento_valores
        WHERE empresa_id = $1 AND origem = $2`,
      [empresaId, informado.ORIGEM]
    ),
    pool.query(`SELECT to_char(max(mes), 'YYYY-MM') AS mes FROM dfc_orcamento_valores WHERE empresa_id = $1 AND origem = $2`, [
      empresaId,
      informado.ORIGEM,
    ]),
    pool.query(`SELECT COALESCE(NULLIF(nome_fantasia, ''), razao_social) AS nome FROM empresas WHERE id = $1`, [empresaId]),
    pool.query('SELECT nome FROM usuarios WHERE id = $1', [usuarioId]),
    efetivosTipo(empresaId),
  ]);
  const filtroCentros = periodo.centros?.length ? new Set(periodo.centros.map(Number)) : null;
  const lista = filtroCentros ? todas.filter((c) => filtroCentros.has(Number(c.centro_id))) : todas;
  if (!lista.length) {
    throw erro(
      400,
      'Nenhum dos centros de custo escolhidos tem natureza HORIZON - INFORMADO ou máscara por tipo de parcela com tipos escolhidos (só entram centros com Projeta DFC).'
    );
  }
  const qtdCentros = new Set(lista.map((c) => Number(c.centro_id))).size;
  let inicio = periodo.inicio;
  let fim = periodo.fim;
  if (!inicio || !fim || fim < inicio) {
    inicio = mesDeHoje();
    const minimo = somarMeses(inicio, MESES_MINIMO - 1);
    const maximo = somarMeses(inicio, MESES_MAXIMO - 1);
    const ultimoInformado = ultimoMes?.mes && ultimoMes.mes > minimo ? ultimoMes.mes : minimo;
    fim = ultimoInformado > maximo ? maximo : ultimoInformado;
  }
  const meses = mesesEntre(inicio, fim, Infinity);
  // Sem limite de linhas (03/12/2026): o que não cabe numa aba do Excel continua em "Orçamento 2", "Orçamento 3"…
  // (a importação lê todas). Roda na fila das exportações (exportacoes/fila.js: processo separado, prioridade baixa).
  const abas = Math.max(1, Math.ceil((lista.length * meses.length) / LINHAS_POR_ABA));
  const valor = new Map(valores.map((v) => [`${v.centro_id}|${v.sienge_id}|${v.tipo_parcela || ''}|${v.mes}`, Number(v.valor)]));
  const empresa = emp[0]?.nome || `Empresa ${empresaId}`;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Horizon Finanças';
  const novaAba = (n) => {
    const aba = wb.addWorksheet(n === 1 ? ABA : `${ABA} ${n}`, { views: [{ state: 'frozen', xSplit: 2, ySplit: LINHA_CAB, showGridLines: false }] });
    COLUNAS.forEach(([, w], i) => (aba.getColumn(i + 1).width = w));
    cabecalho(wb, aba, {
      titulo: abas > 1 ? `Planilha Orçamentária — DFC Construtoras (parte ${n} de ${abas})` : 'Planilha Orçamentária — DFC Construtoras',
      subtitulo:
        'Altere só a coluna Valor (saída NEGATIVA, entrada positiva; vazio limpa o mês). Importe em Orçamentos › Nova versão › Planilha Orçamentária.',
      filtros: [
        ['Empresa', empresa],
        ['Meses', `${rotuloMes(inicio)} a ${rotuloMes(fim)}`],
        ['Centros', filtroCentros ? (qtdCentros === 1 ? lista[0].centro : `${qtdCentros} escolhidos no filtro`) : 'todos com Projeta DFC'],
        ['Valores', versao ? `versão ${versao.numero} do Orçamento, salva em ${dataHora(versao.criado_em)}${versao.usuario ? ` por ${versao.usuario}` : ''}` : 'nenhuma versão salva'],
        ['Origem', 'HORIZON - INFORMADO'],
      ],
      gerado: `Gerado por ${usu[0]?.nome || 'usuário'} em ${dataHora(new Date())}`,
      ultimaColuna: COLUNAS.length,
    });
    cabecalhoTabela(aba, LINHA_CAB, COLUNAS.map(([r]) => r));
    return aba;
  };

  let parte = 1;
  let sh = novaAba(parte);
  let linha = LINHA_CAB + 1;
  let linhasTotal = 0;
  const prontas = []; // [aba, última linha] — filtro e trava postos no fim
  for (const c of lista) {
    const conta = cls.conta(c.sienge_id);
    const tipo = c.tipo_parcela || '';
    const m = cls.classificar(c.centro_id, c.sienge_id, tipo);
    const rotuloTipo = tipo ? (c.tipo_nome ? `${tipo} · ${c.tipo_nome}` : tipo) : '';
    for (const mes of meses) {
      if (linha > LINHA_CAB + LINHAS_POR_ABA) {
        prontas.push([sh, linha - 1]);
        parte += 1;
        sh = novaAba(parte);
        linha = LINHA_CAB + 1;
      }
      const r = sh.getRow(linha);
      const k = `${c.centro_id}|${c.sienge_id}|${tipo}|${mes}`;
      const v = tipo ? efetivos.get(k)?.valor : valor.get(k);
      r.values = [
        c.centro_id,
        c.centro,
        c.sienge_id,
        conta.codigo,
        conta.name || c.natureza,
        rotuloTipo,
        m ? cls.nomeMascara[m.n1] : '',
        m ? cls.nomeMascara[m.n2] : '',
        dataExcel(mes),
        v === undefined ? null : v,
      ];
      r.font = { size: 10, color: { argb: CORES.CINZA_ESCURO } };
      r.getCell(COL.mes).numFmt = FORMATOS.mes;
      const cv = r.getCell(COL.valor);
      cv.numFmt = FORMATOS.moeda;
      cv.protection = { locked: false };
      cv.fill = preencher(CORES.AMARELO_CLARO);
      cv.font = { size: 10, bold: true, color: { argb: CORES.PRETO } };
      cv.border = { left: borda(CORES.CINZA_BORDA), right: borda(CORES.CINZA_BORDA), bottom: borda(CORES.CINZA_LINHA) };
      cv.dataValidation = {
        type: 'decimal',
        operator: 'between',
        formulae: [-1e12, 1e12],
        allowBlank: true,
        showErrorMessage: true,
        errorTitle: 'Valor inválido',
        error: 'Digite um número (saída negativa, entrada positiva) ou deixe vazio para limpar.',
      };
      if (linha % 2 === 0) for (let k = 1; k < COL.valor; k += 1) r.getCell(k).fill = preencher(CORES.SLATE);
      linha += 1;
      linhasTotal += 1;
    }
  }
  prontas.push([sh, linha - 1]);
  for (const [aba, ultima] of prontas) {
    aba.autoFilter = { from: { row: LINHA_CAB, column: 1 }, to: { row: Math.max(LINHA_CAB, ultima), column: COLUNAS.length } };
    // Travada: só a coluna Valor (desbloqueada acima) pode ser alterada; filtro e largura de coluna liberados.
    await aba.protect(SENHA_PROTECAO, {
      selectLockedCells: true,
      selectUnlockedCells: true,
      autoFilter: true,
      sort: false,
      formatColumns: true,
      formatRows: false,
      insertRows: false,
      deleteRows: false,
    });
  }

  // Instruções.
  const ins = wb.addWorksheet('Instruções', { views: [{ showGridLines: false }] });
  ins.getColumn(1).width = 4;
  ins.getColumn(2).width = 110;
  [
    ['Como usar a Planilha Orçamentária', true],
    ['1. Altere somente a coluna "Valor (R$)" (em amarelo). As demais colunas e as linhas estão travadas.'],
    ['2. Saídas (despesas) com sinal NEGATIVO; entradas com sinal positivo. Ex.: um gasto de 1.500 = -1500.'],
    ['3. Para limpar o valor de um mês, apague a célula (deixe vazia).'],
    ['4. Use o filtro do cabeçalho para achar centro, natureza, tipo de parcela ou mês. Não inclua nem apague linhas.'],
    ['   Meses: os da Data início / Data fim da aba Orçamentos, em todos os centros. Para outro período, mude as datas na tela e baixe o layout de novo.'],
    ['   Planilha com mais de 1 milhão de linhas continua nas abas "Orçamento 2", "Orçamento 3"… — a importação lê todas.'],
    ['5. No Horizon Fin: DFC Construtoras › Projeções › Nova versão › Planilha Orçamentária › Importar.'],
    ['   O sistema mostra uma prévia (o que muda e eventuais erros) antes de gravar.'],
    ['6. Os valores importados entram como HORIZON - INFORMADO e só valem no Orçamento depois de "Salvar versão".'],
    ['Só aparecem naturezas com Origem Projeção "HORIZON - INFORMADO" nos centros com "Projeta DFC". Para incluir outra, ajuste a aba Plano Contas e baixe o layout de novo.'],
    ['Contas detalhadas por tipo de parcela (aba Máscaras) aparecem uma linha por tipo de parcela (coluna "Tipo parcela"), já com o valor projetado pela integração (Projeção CEF / Aging do Sienge) ou o que foi digitado.'],
    ['   Nelas, o valor que você alterar SUBSTITUI o da integração naquele mês (0 zera). Apagar a célula volta ao valor da integração. Linhas não alteradas continuam seguindo a integração.'],
  ].forEach(([t, titulo], i) => {
    const c = ins.getCell(i + 2, 2);
    c.value = t;
    c.font = titulo ? { bold: true, size: 14, color: { argb: CORES.AZUL_ESCURO } } : { size: 11, color: { argb: CORES.CINZA_ESCURO } };
    c.alignment = { wrapText: true, vertical: 'top' };
  });
  await ins.protect(SENHA_PROTECAO, { selectLockedCells: true, selectUnlockedCells: true });

  // Identificação (oculta): a importação confere a empresa.
  const meta = wb.addWorksheet(ABA_META, { state: 'veryHidden' });
  meta.getCell('A1').value = 'empresa_id';
  meta.getCell('B1').value = Number(empresaId);
  meta.getCell('A2').value = 'gerado_em';
  meta.getCell('B2').value = dataHoraExcel(new Date());
  meta.getCell('A3').value = 'versao';
  meta.getCell('B3').value = versao?.numero ?? null;
  await meta.protect(SENHA_PROTECAO, {});

  const buffer = await corrigirArquivo(await wb.xlsx.writeBuffer());
  const nomeArquivo = `Planilha Orçamentária - ${empresa} - ${rotuloMes(inicio).replace('/', '-')} a ${rotuloMes(fim).replace('/', '-')}.xlsx`;
  return { buffer, nome: nomeArquivo, linhas: linhasTotal };
}

// ─── Importação ─────────────────────────────────────────────────────────────────────────────────
// Célula -> 'AAAA-MM' (data do Excel, texto "AAAA-MM", "mm/aaaa" ou "mmm/aaaa").
function mesDaCelula(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, '0')}`;
  if (typeof v === 'object' && v.result !== undefined) return mesDaCelula(v.result);
  const t = String(v).trim().toLowerCase();
  let m = /^(\d{4})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = /^(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}`;
  m = /^([a-zç]{3})\/(\d{2,4})$/.exec(t);
  if (m && MESES_CAB.includes(m[1])) return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${String(MESES_CAB.indexOf(m[1]) + 1).padStart(2, '0')}`;
  return undefined;
}
// Célula -> número | null (vazio) | undefined (inválido).
function valorDaCelula(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined;
  if (typeof v === 'object' && v.result !== undefined) return valorDaCelula(v.result);
  const t = String(v).trim().replace(/\s|R\$/g, '');
  if (!t) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && Math.abs(n) < 1e12 ? Math.round(n * 100) / 100 : undefined;
}
const inteiro = (v) => {
  const n = Number(typeof v === 'object' && v?.result !== undefined ? v.result : v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

async function importar(empresaId, { buffer, arquivo }, usuarioId, { aplicar = false } = {}) {
  const wb = new ExcelJS.Workbook();
  try {
    // Vindo da fila das exportações (outro processo), o arquivo chega como Uint8Array.
    await wb.xlsx.load(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength));
  } catch {
    throw erro(400, 'Não foi possível ler o arquivo. Envie o .xlsx baixado em "Layout do orçamento".');
  }
  // "Orçamento" e, na planilha que passou de 1 milhão de linhas, "Orçamento 2", "Orçamento 3"… — todas são lidas.
  const abas = wb.worksheets.filter((w) => w.name === ABA || new RegExp(`^${ABA} \\d+$`).test(w.name));
  if (!abas.length) throw erro(400, `A planilha precisa ter a aba "${ABA}" do layout do orçamento. Baixe o layout de novo e preencha nele.`);
  const meta = wb.getWorksheet(ABA_META);
  const empresaArquivo = meta ? inteiro(meta.getCell('B1').value) : null;
  if (empresaArquivo && empresaArquivo !== Number(empresaId)) {
    throw erro(400, 'Esta planilha foi gerada para outra empresa. Baixe o layout da empresa selecionada.');
  }
  // Cabeçalho: acha as colunas-chave pelo nome (o layout de antes não tem "Tipo parcela").
  const colunasDa = (sh) => {
    const cabecalhos = new Map();
    sh.getRow(LINHA_CAB).eachCell((cell, k) => {
      const nome = String(cell.value || '').trim();
      if (nome && !cabecalhos.has(nome)) cabecalhos.set(nome, k);
    });
    const col = {
      centro: cabecalhos.get('ID Centro'),
      natureza: cabecalhos.get('ID Natureza'),
      tipo: cabecalhos.get('Tipo parcela'),
      mes: cabecalhos.get('Mês'),
      valor: [...cabecalhos].find(([nome]) => nome.startsWith('Valor'))?.[1],
    };
    if (!col.centro || !col.natureza || !col.mes || !col.valor) {
      throw erro(
        400,
        `O cabeçalho da aba "${sh.name}" não é o do layout do orçamento (colunas ID Centro, ID Natureza, Mês e Valor). Baixe o layout de novo.`
      );
    }
    return col;
  };
  const planilhas = abas.map((sh) => ({ sh, col: colunasDa(sh) }));

  const permitidas = new Set((await combinacoes(empresaId)).map((c) => `${c.centro_id}|${c.sienge_id}|${c.tipo_parcela || ''}`));
  const erros = [];
  const itens = [];
  const vistos = new Map();
  // Sem limite de linhas: lê todas as linhas de todas as abas (roda na fila das exportações — processo separado).
  for (const { sh, col } of planilhas) {
    const onde = (n) => (sh.name === ABA ? n : `${n} (aba ${sh.name})`);
    for (let n = LINHA_CAB + 1; n <= sh.rowCount; n += 1) {
      const r = sh.getRow(n);
      const c = r.getCell(col.centro).value;
      const nat = r.getCell(col.natureza).value;
      const tipo = col.tipo ? siglaDaCelula(r.getCell(col.tipo).value) : '';
      const mesV = r.getCell(col.mes).value;
      const valV = r.getCell(col.valor).value;
      if ([c, nat, mesV, valV].every((x) => x === null || x === undefined || x === '')) continue;
      const centroId = inteiro(c);
      const siengeId = inteiro(nat);
      const mes = mesDaCelula(mesV);
      const valor = valorDaCelula(valV);
      const falha = (msg) => erros.length < 200 && erros.push({ linha: onde(n), erro: msg });
      if (!centroId || !siengeId) {
        falha('ID Centro ou ID Natureza vazio ou inválido.');
        continue;
      }
      if (!mes) {
        falha('Mês inválido (use o mês do layout).');
        continue;
      }
      if (valor === undefined) {
        falha(`Valor "${typeof valV === 'object' ? JSON.stringify(valV) : valV}" não é um número.`);
        continue;
      }
      if (!permitidas.has(`${centroId}|${siengeId}|${tipo}`)) {
        falha(
          tipo
            ? `Centro ${centroId} × natureza ${siengeId} × tipo de parcela ${tipo} não está escolhido numa máscara da conta (aba Máscaras › Tipo parcelas) ou o centro não tem Projeta DFC.`
            : `Centro ${centroId} × natureza ${siengeId} não é HORIZON - INFORMADO (ou o centro não tem Projeta DFC).`
        );
        continue;
      }
      const chave = `${centroId}|${siengeId}|${tipo}|${mes}`;
      if (vistos.has(chave)) {
        falha(`Repetida (mesmo centro, natureza, tipo de parcela e mês da linha ${vistos.get(chave)}).`);
        continue;
      }
      vistos.set(chave, onde(n));
      // No tipo de parcela, 0 zera (fica gravado); na conta do plano, 0 limpa.
      itens.push({ centro_id: centroId, sienge_id: siengeId, tipo_parcela: tipo, mes, valor: valor === 0 && !tipo ? null : valor });
    }
  }
  if (!itens.length && !erros.length) throw erro(400, 'A planilha não tem linhas de orçamento.');

  // Diferença para o que está digitado hoje (HORIZON - INFORMADO, ainda não salvo ou já salvo).
  const { rows: atuais } = await pool.query(
    `SELECT centro_id, sienge_id, tipo_parcela, to_char(mes, 'YYYY-MM') AS mes, valor FROM dfc_orcamento_informado WHERE empresa_id = $1`,
    [empresaId]
  );
  const chaveDe = (a) => `${a.centro_id}|${a.sienge_id}|${a.tipo_parcela || ''}|${a.mes}`;
  const atual = new Map(atuais.map((a) => [chaveDe(a), a.valor === null ? null : Number(a.valor)]));
  // Tipo de parcela: compara com o valor que vale hoje (o digitado ou o da versão, como no layout). Vazio só muda
  // quando há digitado (tira o digitado e volta ao da integração); número igual ao que vale não vira digitado.
  const efetivos = itens.some((it) => it.tipo_parcela) ? await efetivosTipo(empresaId) : new Map();
  const mudancas = itens
    .map((it) => {
      if (!it.tipo_parcela) return { ...it, anterior: atual.get(chaveDe(it)) ?? null };
      const e = efetivos.get(chaveDe(it));
      if (it.valor === null) return e?.digitado ? { ...it, anterior: e.valor, volta_integracao: true } : null;
      return centavos(it.valor) === centavos(e?.valor ?? 0) ? null : { ...it, anterior: e ? e.valor : null };
    })
    .filter((it) => it && centavos(it.anterior) !== centavos(it.valor));
  const semMudanca = itens.length - mudancas.length;
  const resumo = {
    linhas: itens.length,
    sem_mudanca: semMudanca,
    incluidos: mudancas.filter((m) => m.anterior === null && m.valor !== null).length,
    alterados: mudancas.filter((m) => m.anterior !== null && m.valor !== null).length,
    limpos: mudancas.filter((m) => m.valor === null).length,
  };

  // Nomes para a prévia.
  const nomes = async () => {
    const ids = (k) => [...new Set(mudancas.map((m) => m[k]))];
    const [cs, ns] = await Promise.all([
      pool.query("SELECT sienge_id, COALESCE(NULLIF(TRIM(apelido), ''), name) AS name FROM centros_custo_sienge WHERE empresa_id = $1 AND sienge_id = ANY($2::int[])", [empresaId, ids('centro_id')]),
      pool.query('SELECT sienge_id, name FROM planos_financeiros_sienge WHERE empresa_id = $1 AND sienge_id = ANY($2::int[])', [empresaId, ids('sienge_id')]),
    ]);
    const c = new Map(cs.rows.map((r) => [r.sienge_id, r.name]));
    const n = new Map(ns.rows.map((r) => [r.sienge_id, r.name]));
    return mudancas.slice(0, 300).map((m) => ({ ...m, centro: c.get(m.centro_id) || `Centro ${m.centro_id}`, natureza: n.get(m.sienge_id) || `Natureza ${m.sienge_id}` }));
  };

  if (!aplicar || erros.length) {
    return { aplicado: false, resumo, erros, mudancas: await nomes() };
  }
  if (!mudancas.length) return { aplicado: false, resumo, erros, mudancas: [], aviso: 'Nada mudou em relação ao que já está no Orçamento.' };

  await informado.gravarVarios(
    empresaId,
    mudancas.map(({ centro_id, sienge_id, tipo_parcela, mes, valor }) => ({ centro_id, sienge_id, tipo_parcela, mes, valor })),
    usuarioId,
    'PLANILHA'
  );
  await pool.query(
    `INSERT INTO dfc_orcamento_importacoes (empresa_id, usuario_id, arquivo, linhas, incluidos, alterados, limpos, criado_em)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [empresaId, usuarioId, String(arquivo || '').slice(0, 255), resumo.linhas, resumo.incluidos, resumo.alterados, resumo.limpos, new Date()]
  );
  return { aplicado: true, resumo, erros: [] };
}

// Situação da base na janela Nova versão: a última importação.
async function situacao(empresaId) {
  const { rows } = await pool.query(
    `SELECT i.criado_em, i.arquivo, i.linhas, i.incluidos, i.alterados, i.limpos, u.nome AS usuario
       FROM dfc_orcamento_importacoes i LEFT JOIN usuarios u ON u.id = i.usuario_id
      WHERE i.empresa_id = $1 ORDER BY i.criado_em DESC LIMIT 1`,
    [empresaId]
  );
  return { ultima: rows[0] || null };
}

// Os leitores de célula também servem à Planilha da Projeção da DRE (dre-projecoes/planilha.js).
module.exports = { layout, importar, situacao, SENHA_PROTECAO, mesDaCelula, valorDaCelula, inteiro };
