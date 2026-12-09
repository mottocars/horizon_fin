const pool = require('../../config/db');
const { decrypt } = require('../../utils/crypto');
const siengeUnitsApi = require('./sienge-units-api.client');
const progresso = require('../repasses-cef/progressoSincronizacao');
const repassesCefService = require('../repasses-cef/repassesCef.service');
const { bloquearSeEmpresaModelo, ehEmpresaModelo } = require('../../utils/empresaModelo');
const cache = require('../dre-versoes/cache');

// Operações > DRE Gerencial > Unidades: unidades dos empreendimentos (/units do Sienge) em
// sie_units — mesma lógica da sincronização de contratos do Repasses CEF
// (repassesCef.service.js::sincronizarContratos): busca tudo paginado, guarda o progresso em
// memória pra barra do log e substitui o que estava salvo da empresa (apaga e reinsere). A análise
// (listar) cruza com os contratos de venda (sie_sales_contracts + sie_sales_contracts_units), que
// a aba atualiza junto, pela própria sincronização do Repasses CEF.

// Chaves do progresso em memória (progressoSincronizacao.js é por empresa + tipo). 'sienge' é a
// que a sincronização de contratos do Repasses CEF já usa.
const TIPO_PROGRESSO = 'sienge-units';
const TIPO_PROGRESSO_CONTRATOS = 'sienge';

function erro(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

function vazioParaNulo(valor) {
  return valor === '' || valor === undefined ? null : valor;
}

function data(valor) {
  if (!valor) return null;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function json(valor) {
  return valor === null || valor === undefined ? null : JSON.stringify(valor);
}

async function getCredenciaisSiengeAtivas(empresaId) {
  await bloquearSeEmpresaModelo(empresaId); // empresa modelo: integração simulada, nunca chama o Sienge
  const { rows } = await pool.query(
    'SELECT tenant, username, password_enc FROM integracoes_sienge WHERE empresa_id = $1 AND ativo = TRUE',
    [empresaId]
  );
  return rows[0] || null;
}

// Campos da unidade (endpoint /units), achatados — camelCase da API pro snake_case da coluna.
// `conv` trata datas e objetos (JSONB); o resto vai como veio.
const CAMPOS_UNIDADE = [
  ['enterprise_id', (u) => u.enterpriseId],
  ['contract_id', (u) => u.contractId],
  ['indexer_id', (u) => u.indexerId],
  ['name', (u) => u.name],
  ['property_type', (u) => u.propertyType],
  ['note', (u) => u.note],
  ['commercial_stock', (u) => u.commercialStock],
  ['latitude', (u) => u.latitude],
  ['longitude', (u) => u.longitude],
  ['legal_registration_number', (u) => u.legalRegistrationNumber],
  ['delivery_date', (u) => data(u.deliveryDate)],
  ['scheduled_delivery_date', (u) => data(u.scheduledDeliveryDate)],
  ['private_area', (u) => u.privateArea],
  ['common_area', (u) => u.commonArea],
  ['terrain_area', (u) => u.terrainArea],
  ['non_proportional_common_area', (u) => u.nonProportionalCommonArea],
  ['ideal_fraction', (u) => u.idealFraction],
  ['ideal_fraction_square_meter', (u) => u.idealFractionSquareMeter],
  ['general_sale_value_fraction', (u) => u.generalSaleValueFraction],
  ['indexed_quantity', (u) => u.indexedQuantity],
  ['prized_compliance', (u) => u.prizedCompliance],
  ['terrain_value', (u) => u.terrainValue],
  ['floor', (u) => u.floor],
  ['contract_number', (u) => u.contractNumber],
  ['usable_area', (u) => u.usableArea],
  ['iptu_value', (u) => u.iptuValue],
  ['real_estate_registration', (u) => u.realEstateRegistration],
  ['cib_code', (u) => u.cibCode],
  ['incra_code', (u) => u.incraCode],
  ['location_type', (u) => u.locationType],
  ['framework_type', (u) => u.frameworkType],
  ['evaluation_date', (u) => data(u.evaluation?.evaluationDate)],
  ['evaluation_price', (u) => u.evaluation?.evaluationPrice],
  ['sale_value_date', (u) => data(u.evaluation?.saleValueDate)],
  ['sale_value_price', (u) => u.evaluation?.saleValuePrice],
  ['address_city_id', (u) => u.address?.cityId],
  ['address_city', (u) => u.address?.city],
  ['address_street_name', (u) => u.address?.streetName],
  ['address_complement', (u) => u.address?.complement],
  ['address_number', (u) => u.address?.number],
  ['address_neighborhood', (u) => u.address?.neighborhood],
  ['address_zip_code', (u) => u.address?.zipCode],
  ['address_street_type', (u) => u.address?.streetType],
  ['child_units', (u) => json(u.childUnits)],
  ['groupings', (u) => json(u.groupings)],
  ['special_values', (u) => json(u.specialValues)],
  ['links', (u) => json(u.links)],
];

const COLUNAS_UNIDADE = ['sienge_unit_id', 'empresa_id', ...CAMPOS_UNIDADE.map(([col]) => col)];

async function inserirUnidade(client, empresaId, unidade) {
  const valores = [unidade.id, empresaId, ...CAMPOS_UNIDADE.map(([, campo]) => vazioParaNulo(campo(unidade)))];
  const placeholders = valores.map((_, i) => `$${i + 1}`).join(', ');
  await client.query(
    `INSERT INTO sie_units (${COLUNAS_UNIDADE.join(', ')})
     VALUES (${placeholders})
     ON CONFLICT (sienge_unit_id, empresa_id) DO NOTHING`,
    valores
  );
}

// Puxa TODAS as unidades da API do Sienge (/units) pra essa empresa e substitui completamente o
// que já estava salvo — mesmo critério dos contratos: apaga tudo e reinsere, pra nunca duplicar.
// `onProgress` (opcional): chamado a cada página com { paginaAtual, totalPaginas }.
async function sincronizar(empresaId, onProgress) {
  if (await ehEmpresaModelo(empresaId)) return { total_importado: (await pool.query('SELECT COUNT(*)::int n FROM sie_units WHERE empresa_id = $1', [empresaId])).rows[0].n, simulado: true };
  const credenciais = await getCredenciaisSiengeAtivas(empresaId);
  if (!credenciais) throw erro(400, 'Esta empresa não possui uma integração Sienge ativa configurada.');

  const password = decrypt(credenciais.password_enc);
  try {
    const unidades = await siengeUnitsApi.fetchAllUnits({
      tenant: credenciais.tenant,
      username: credenciais.username,
      password,
      onProgress: (p) => {
        progresso.set(empresaId, TIPO_PROGRESSO, p);
        onProgress?.(p);
      },
    });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM sie_units WHERE empresa_id = $1', [empresaId]);
      for (const unidade of unidades) {
        if (!unidade || unidade.id === undefined || unidade.id === null) continue;
        await inserirUnidade(client, empresaId, unidade);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return { total_importado: unidades.length };
  } finally {
    progresso.clear(empresaId, TIPO_PROGRESSO);
  }
}

// Contratos de venda (/sales-contracts) — a mesma sincronização do Repasses CEF (substitui
// sie_sales_contracts da empresa, com compradores e unidades de cada contrato).
function sincronizarContratos(empresaId) {
  return repassesCefService.sincronizarContratos(empresaId);
}

// Progresso "ao vivo" das sincronizações em andamento — o frontend faz polling enquanto espera os POSTs.
function getStatusSincronizacao(empresaId) {
  return {
    unidades: progresso.get(empresaId, TIPO_PROGRESSO),
    contratos: progresso.get(empresaId, TIPO_PROGRESSO_CONTRATOS),
  };
}

// Estoque comercial (commercial_stock) do Sienge que conta como vendido hoje: Vendida,
// Vendido/Terceiros e Vendida em Pré-contrato (ver frontend/src/utils/statusUnidade.js). Permuta = E.
const ESTOQUE_VENDIDO = new Set(['V', 'G', 'O']);
const ESTOQUE_PERMUTA = 'E';

function num(valor) {
  return valor === null || valor === undefined ? null : Number(valor);
}

// Ordem natural do nome da unidade (101, 102… 1001) e, empatando, pela data.
function ordenar(linhas) {
  return linhas.sort(
    (a, b) =>
      (a.unidade || '').localeCompare(b.unidade || '', 'pt-BR', { numeric: true }) ||
      String(a.data || '').localeCompare(String(b.data || ''))
  );
}

// Análise das unidades por centro de custo (só os com "Realiza DRE"), em 4 clusters (pedido do
// usuário) — a mesma unidade entra em todos em que se encaixa (ex.: vendida, distratada e hoje em
// estoque aparece em Vendidas, Distratadas e Unidades disponíveis):
//   vendidas    — todo contrato de venda, de qualquer situação (o cancelado também foi uma venda):
//                 uma linha por contrato × unidade; data = data do contrato, valor = valor do contrato.
//   distratadas — contratos cancelados; data = data do cancelamento, valor = valor do contrato.
//                 Receita com distrato = o que o cliente pagou no título a receber do contrato
//                 (extrato de contas do Sienge, sie_extrato_contas, lançamentos "Recebimento" do
//                 receivable_bill_id); despesa com distrato = −total_cancellation_amount (o que se
//                 devolve). Só nesse cluster — em Vendidas o mesmo contrato contaria em dobro.
//   permuta     — unidades com estoque Permuta; data e valor = avaliação (sale_value_date/price).
//   disponiveis — unidades que hoje não estão vendidas nem em permuta; sem data, valor estimado
//                 pelo ticket médio das vendas ativas (não canceladas) do mesmo tipo no mesmo
//                 empreendimento (sem venda desse tipo, fica sem valor).
// "Valor do contrato" = `value` (soma das condições de pagamento), não `total_selling_value`, menos as condições
// de pagamento marcadas como fora da DRE na aba Configurações (dre_condicoes_excluidas — ex.: DESCONTO). Pedido do
// usuário (24/11/2026): tirar uma condição altera todas as linhas de origem Contrato de Vendas — Venda de imóveis e
// Estorno de receita pelo valor do contrato; Receita com distrato sem o recebido nas parcelas dessas condições
// (parcela do extrato → sie_income.payment_term_id). O Estorno de custo é por fração ideal: não muda.
// Contrato com mais de uma unidade: o valor de cada uma é o do contrato × participação da unidade.
// Guardada no cache da DRE (dre-versoes/cache.js): a DRE e a Projeção leem o mesmo (e cortam pelas datas).
function listar(empresaId) {
  return cache.lembrar(empresaId, 'unidades.listar', [], () => montarLista(empresaId));
}

// Aba Unidades (pedido do usuário, 23/11/2026: "as unidades não podem mostrar dados diferentes da DRE"): a
// posição no limite do realizado da versão da DRE do pedido (o fim do mês de corte, ou hoje se vier antes —
// demonstrativo.limiteDoRealizado, a mesma data da DRE e da POC). Ver `limite` em montarLista.
async function listarNoCorte(empresaId) {
  const { limiteDoRealizado } = require('../dre-demonstrativo/demonstrativo.service'); // aqui: ele importa este módulo
  const limite = limiteDoRealizado();
  const lista = await cache.lembrar(empresaId, 'unidades.listarNoCorte', [limite], () => montarLista(empresaId, limite));
  return { ...lista, posicao_em: limite, versao: pool.contextoAtual()?.versao?.numero ?? null };
}

// `limite` ('AAAA-MM-DD', aba Unidades): a posição naquela data, como a DRE enxerga — vendidas só os contratos
// assinados até ela; distrato só o cancelado até ela (o cancelado depois continua venda ativa, sem o selo);
// permuta só a avaliada até ela (sem data = desde sempre, como na POC); disponíveis = as unidades sem venda ativa
// nem permuta nela — o estoque da POC: entra a vendida/permutada depois (hoje vendida, no limite em estoque) e a
// marcada como vendida no Sienge sem contrato (a DRE não a conta como venda); sai a que estava vendida no limite e
// foi distratada depois. Ticket médio e receita/despesa com distrato pelos mesmos contratos.
async function montarLista(empresaId, limite = null) {
  const { rows: unidades } = await pool.query(
    `SELECT u.sienge_unit_id::int AS id, u.enterprise_id::int AS centro_id, c.name AS centro, u.name,
            u.property_type, u.commercial_stock, u.ideal_fraction,
            to_char(u.sale_value_date, 'YYYY-MM-DD') AS sale_value_date, u.sale_value_price
       FROM sie_units u
       JOIN centros_custo_sienge c ON c.empresa_id = u.empresa_id AND c.sienge_id = u.enterprise_id
      WHERE u.empresa_id = $1 AND c.realiza_dre`,
    [empresaId]
  );
  const { rows: contratos } = await pool.query(
    `SELECT k.sienge_contract_id::int AS contrato_id, k.number, k.situation, k.enterprise_id::int AS centro_id,
            cc.name AS centro, to_char(k.contract_date, 'YYYY-MM-DD') AS contract_date,
            to_char(k.cancellation_date, 'YYYY-MM-DD') AS cancellation_date, k.cancellation_reason, k.value,
            cu.unit_id::int AS unit_id, cu.name AS unit_name, cu.participation_percentage,
            r.recebido, k.total_cancellation_amount, cf.fora AS condicoes_fora
       FROM sie_sales_contracts k
       JOIN sie_sales_contracts_units cu ON cu.sienge_contract_id = k.sienge_contract_id AND cu.empresa_id = k.empresa_id
       JOIN centros_custo_sienge cc ON cc.empresa_id = k.empresa_id AND cc.sienge_id = k.enterprise_id
       LEFT JOIN (
         SELECT e.bill_id, SUM(e.value) AS recebido
           FROM sie_extrato_contas e
          WHERE e.empresa_id = $1 AND e.statement_type_notes = 'Recebimento' AND e.bill_id IS NOT NULL
            -- recebimento de parcela de condição de pagamento fora da DRE não é receita com distrato
            AND NOT EXISTS (
              SELECT 1
                FROM sie_income i
                JOIN dre_condicoes_excluidas x ON x.empresa_id = i.empresa_id AND x.condicao = TRIM(i.payment_term_id)
               WHERE i.empresa_id = $1 AND i.bill_id = e.bill_id AND i.installment_id = e.installment_number)
          GROUP BY e.bill_id
       ) r ON r.bill_id = k.receivable_bill_id
       LEFT JOIN (
         SELECT p.sienge_contract_id, SUM(p.total_value) AS fora
           FROM sie_sales_contracts_payment_conditions p
          WHERE p.empresa_id = $1
            AND EXISTS (SELECT 1 FROM dre_condicoes_excluidas x WHERE x.empresa_id = $1 AND x.condicao = p.condition_type_id)
          GROUP BY p.sienge_contract_id
       ) cf ON cf.sienge_contract_id = k.sienge_contract_id
      WHERE k.empresa_id = $1 AND cc.realiza_dre`,
    [empresaId]
  );
  const { rows: ultimas } = await pool.query(
    `SELECT (SELECT MAX(criado_em) FROM sie_units WHERE empresa_id = $1) AS unidades,
            (SELECT MAX(criado_em) FROM sie_sales_contracts WHERE empresa_id = $1) AS contratos`,
    [empresaId]
  );

  const unidadePorId = new Map(unidades.map((u) => [u.id, u]));
  const centros = new Map();
  const centro = (id, nome) => {
    if (!centros.has(id)) {
      centros.set(id, {
        id,
        nome,
        total_unidades: 0,
        fracao_ideal: 0,
        receita_distrato: 0,
        despesa_distrato: 0,
        clusters: { vendidas: [], distratadas: [], permuta: [], disponiveis: [] },
      });
    }
    return centros.get(id);
  };
  const base = (u, nomeReserva) => ({
    unit_id: u?.id ?? null,
    unidade: u?.name ?? nomeReserva ?? null,
    tipo: u?.property_type ?? null,
    situacao_atual: u?.commercial_stock ?? null,
    fracao_ideal: num(u?.ideal_fraction),
  });

  // Revenda com data retroativa (pedido do usuário, 09/12/2026 — 708 do TOSTES LINE: contrato novo assinado em
  // 16/11, mas emitido em 02/12, no dia do cancelamento do anterior): a unidade só pode estar vendida uma vez, então
  // a revenda só existe quando a unidade é liberada — a data dela é a mais tarde entre a assinatura e o
  // cancelamento do contrato anterior da mesma unidade que ainda estava ativo nela. Sem isso a DRE "conhecia" no
  // mês de corte uma venda que só aconteceu depois (fração e receita em dobro). Contrato anterior sem data de
  // cancelamento não mexe em nada (é dado a acertar no Sienge).
  const porUnidade = new Map();
  contratos.forEach((k) => {
    if (k.unit_id === null || !k.contract_date) return;
    if (!porUnidade.has(k.unit_id)) porUnidade.set(k.unit_id, []);
    porUnidade.get(k.unit_id).push({ id: k.contrato_id, assinatura: k.contract_date, cancelamento: k.cancellation_date });
  });
  contratos.forEach((k) => {
    if (k.unit_id === null || !k.contract_date) return;
    const liberada = porUnidade
      .get(k.unit_id)
      .filter((y) => y.id !== k.contrato_id && y.assinatura <= k.contract_date && y.cancelamento && y.cancelamento > k.contract_date)
      .reduce((max, y) => (y.cancelamento > max ? y.cancelamento : max), k.contract_date);
    if (liberada !== k.contract_date) {
      k.assinado_em = k.contract_date;
      k.contract_date = liberada;
    }
  });

  // Contratos → Vendidas (todos) e Distratadas (cancelados); ticket médio das vendas ativas.
  const ticket = new Map(); // `${centro}|${tipo}` -> { soma, n }
  const ocupadaNoLimite = new Set(); // unidades com venda ativa no limite
  contratos.forEach((k) => {
    if (limite && !(k.contract_date && k.contract_date <= limite)) return;
    const u = unidadePorId.get(k.unit_id);
    const c = centro(k.centro_id, k.centro);
    const participacao = k.participation_percentage === null ? 1 : Number(k.participation_percentage) / 100;
    const valor = k.value === null ? null : (Number(k.value) - Number(k.condicoes_fora || 0)) * participacao;
    const cancelado = limite
      ? Boolean(k.cancellation_date && k.cancellation_date <= limite)
      : k.situation === 'Cancelado' || Boolean(k.cancellation_date);
    if (!cancelado) ocupadaNoLimite.add(k.unit_id);
    const contrato = {
      id: k.contrato_id,
      numero: k.number,
      cancelado,
      motivo: k.cancellation_reason || null,
      ...(k.assinado_em ? { assinado_em: k.assinado_em } : {}),
    };
    c.clusters.vendidas.push({ ...base(u, k.unit_name), chave: `v${k.contrato_id}-${k.unit_id}`, data: k.contract_date, valor, participacao, contrato });
    if (cancelado) {
      const receita = k.recebido === null ? null : Number(k.recebido) * participacao;
      const despesa = k.total_cancellation_amount === null ? null : -Number(k.total_cancellation_amount) * participacao;
      c.receita_distrato += receita || 0;
      c.despesa_distrato += despesa || 0;
      c.clusters.distratadas.push({
        ...base(u, k.unit_name),
        chave: `d${k.contrato_id}-${k.unit_id}`,
        data: k.cancellation_date,
        valor,
        participacao,
        receita_distrato: receita,
        despesa_distrato: despesa,
        contrato,
      });
    } else if (u && valor !== null) {
      const chave = `${u.centro_id}|${u.property_type}`;
      const t = ticket.get(chave) || { soma: 0, n: 0 };
      ticket.set(chave, { soma: t.soma + valor, n: t.n + 1 });
    }
  });

  // Unidades → Permuta e Unidades disponíveis (pela situação de hoje; com `limite`, pela posição nele).
  const permutaNoLimite = (u) =>
    u.commercial_stock === ESTOQUE_PERMUTA && (!limite || !u.sale_value_date || u.sale_value_date <= limite);
  const disponivel = (u) => (limite ? !ocupadaNoLimite.has(u.id) : !ESTOQUE_VENDIDO.has(u.commercial_stock));
  unidades.forEach((u) => {
    const c = centro(u.centro_id, u.centro);
    c.total_unidades += 1;
    c.fracao_ideal += num(u.ideal_fraction) || 0;
    if (permutaNoLimite(u)) {
      c.clusters.permuta.push({
        ...base(u),
        chave: `p${u.id}`,
        data: u.sale_value_date,
        valor: num(u.sale_value_price),
      });
    } else if (disponivel(u)) {
      const t = ticket.get(`${u.centro_id}|${u.property_type}`);
      c.clusters.disponiveis.push({
        ...base(u),
        chave: `e${u.id}`,
        data: null,
        valor: t ? t.soma / t.n : null,
        estimado: { vendas: t ? t.n : 0 },
      });
    }
  });

  const lista = [...centros.values()]
    .sort((a, b) => a.id - b.id)
    .map((c) => ({
      ...c,
      clusters: Object.fromEntries(Object.entries(c.clusters).map(([k, linhas]) => [k, ordenar(linhas)])),
    }));
  return { centros: lista, ultima_atualizacao: ultimas[0] };
}

module.exports = { sincronizar, sincronizarContratos, getStatusSincronizacao, listar, listarNoCorte };
