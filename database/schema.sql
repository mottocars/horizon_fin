-- Horizon Fin — schema inicial
-- Executar: psql -U postgres -f database/schema.sql

CREATE DATABASE horizon_fin;

\c horizon_fin;

CREATE TABLE usuarios (
    id                SERIAL PRIMARY KEY,
    nome              VARCHAR(150) NOT NULL,
    email             VARCHAR(150) UNIQUE NOT NULL,
    -- Nome de usuário usado para login (não é mais o e-mail). Único.
    username          VARCHAR(50) UNIQUE NOT NULL,
    senha_hash        VARCHAR(255) NOT NULL,
    -- Foto do usuário — guardada como data URI (base64), já redimensionada
    -- e comprimida no navegador antes do envio. TEXT porque uma imagem em
    -- base64 estoura fácil os 255 caracteres de um VARCHAR comum.
    avatar_url        TEXT,
    telefone_ddd      VARCHAR(3),
    telefone_numero   VARCHAR(20),
    -- MASTER: acesso total, todas as telas, sem restrição nem de empresa.
    -- BASICO: acesso só às telas listadas em telas_permitidas, dentro da
    -- empresa vinculada.
    permissao         VARCHAR(20) NOT NULL DEFAULT 'BASICO'
                        CHECK (permissao IN ('MASTER', 'BASICO')),
    -- As empresas do usuário (um usuário pode pertencer a mais de uma) ficam
    -- na tabela usuarios_empresas, criada mais abaixo — não existe mais um
    -- único empresa_id aqui. MASTER não tem vínculo nenhum (acesso total).
    -- Só usado quando permissao = 'BASICO' — lista de rotas/telas liberadas
    -- (ex.: '/cadastros/empresas'). Vazio para MASTER, que já tem acesso
    -- implícito a tudo.
    telas_permitidas  TEXT[] NOT NULL DEFAULT '{}',
    -- Telas (subconjunto de telas_permitidas) em que o Básico é
    -- Administrador; as demais liberadas são nível Comum. O que o
    -- Administrador pode a mais é decidido em cada tela (ex.: Gestão de
    -- Cobranças). Vazio para MASTER, que é Administrador de tudo.
    telas_administrador TEXT[] NOT NULL DEFAULT '{}',
    -- TRUE até o usuário completar a tela obrigatória de primeiro acesso
    -- (confirmar e-mail, confirmar celular com o código enviado por
    -- WhatsApp, trocar senha e enviar foto).
    -- Usuários criados pelo cadastro de usuários já nascem com TRUE — o
    -- seed do administrador inicial é a única exceção (ver seed.js).
    primeiro_acesso   BOOLEAN NOT NULL DEFAULT TRUE,
    -- Aparência escolhida pelo usuário (menu do usuário › Aparência): modo e cor de destaque.
    tema_modo         VARCHAR(20) NOT NULL DEFAULT 'claro'
                        CHECK (tema_modo IN ('claro', 'escuro', 'contraste')),
    tema_destaque     VARCHAR(20) NOT NULL DEFAULT 'azul'
                        CHECK (tema_destaque IN ('azul', 'verde', 'grafite', 'roxo', 'laranja')),
    ativo             BOOLEAN DEFAULT TRUE,
    -- Versão das sessões: vai dentro dos tokens (sv). Subir o número derruba todo login aberto do usuário
    -- (desativar o usuário, ou Encerrar sessões de todos em Cadastros › Usuários).
    sessao_versao     INTEGER NOT NULL DEFAULT 0,
    criado_em         TIMESTAMP DEFAULT NOW(),
    atualizado_em     TIMESTAMP DEFAULT NOW()
);

CREATE TABLE clientes (
    id            SERIAL PRIMARY KEY,
    nome          VARCHAR(150) NOT NULL,
    email         VARCHAR(150) NOT NULL,
    telefone      VARCHAR(30),
    criado_em     TIMESTAMP DEFAULT NOW(),
    atualizado_em TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_clientes_nome ON clientes (nome);

CREATE TABLE empresas (
    id                     SERIAL PRIMARY KEY,
    cnpj                   VARCHAR(14) UNIQUE NOT NULL,
    razao_social           VARCHAR(255) NOT NULL,
    nome_fantasia          VARCHAR(255),
    cep                    VARCHAR(8),
    logradouro             VARCHAR(255),
    numero                 VARCHAR(20),
    complemento            VARCHAR(120),
    bairro                 VARCHAR(120),
    cidade                 VARCHAR(120),
    estado                 VARCHAR(2),
    telefone               VARCHAR(20),
    situacao_cadastral     VARCHAR(50),
    data_inicio_atividade  DATE,
    logo                   TEXT,  -- data URI PNG da logomarca (opcional)
    ativo                  BOOLEAN DEFAULT TRUE,
    criado_em              TIMESTAMP DEFAULT NOW(),
    atualizado_em          TIMESTAMP DEFAULT NOW(),
    -- Empresa modelo (HZN CONSTRUTORA): fictícia, de demonstração, no máximo uma, não pode ser
    -- excluída nem desativada; integrações simuladas. Migration 2026-11-05-empresa-modelo.sql.
    empresa_modelo         BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX idx_empresas_razao_social ON empresas (razao_social);
CREATE UNIQUE INDEX empresas_uma_modelo ON empresas ((TRUE)) WHERE empresa_modelo;

CREATE OR REPLACE FUNCTION empresas_protege_modelo() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.empresa_modelo THEN
      RAISE EXCEPTION 'A empresa modelo não pode ser excluída.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.empresa_modelo AND (NEW.empresa_modelo IS DISTINCT FROM TRUE OR NEW.ativo IS DISTINCT FROM TRUE) THEN
    RAISE EXCEPTION 'A empresa modelo não pode ser desativada nem deixar de ser modelo.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_empresas_protege_modelo
  BEFORE UPDATE OR DELETE ON empresas
  FOR EACH ROW EXECUTE FUNCTION empresas_protege_modelo();

-- Vínculo N:N entre usuários e empresas — um usuário (Administrador ou
-- Básico) pode pertencer a mais de uma empresa. MASTER não tem linhas aqui
-- (acesso total, sem vínculo de empresa nenhum).
CREATE TABLE usuarios_empresas (
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    PRIMARY KEY (usuario_id, empresa_id)
);

CREATE TABLE integracoes_sienge (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    tenant         VARCHAR(100) NOT NULL,
    username       VARCHAR(150) NOT NULL,
    password_enc   TEXT NOT NULL,
    ativo          BOOLEAN DEFAULT TRUE,
    criado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em  TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_integracoes_sienge_empresa ON integracoes_sienge (empresa_id);

-- Diferente de integracoes_sienge (1 registro por empresa, na prática): uma
-- empresa pode ter mais de uma conexão Z-API (números de WhatsApp
-- diferentes por setor, por exemplo) — por isso `nome_conexao`, pra
-- distinguir cada uma na listagem, sem UNIQUE em empresa_id.
CREATE TABLE integracoes_zapi (
    id                  SERIAL PRIMARY KEY,
    empresa_id          INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome_conexao        VARCHAR(150) NOT NULL,
    instance_id         VARCHAR(150) NOT NULL,
    instance_token_enc  TEXT NOT NULL,
    client_token_enc    TEXT NOT NULL,
    ativo               BOOLEAN DEFAULT TRUE,
    criado_em           TIMESTAMP DEFAULT NOW(),
    atualizado_em       TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_integracoes_zapi_empresa ON integracoes_zapi (empresa_id);

-- Código de verificação do celular no primeiro acesso, enviado por WhatsApp
-- pela conexão "Comunicação Oficial" da HORIZON (ver
-- primeiroAcessoCodigo.service.js). Um código pendente por usuário — pedir
-- de novo substitui o anterior; concluir o primeiro acesso apaga a linha.
-- `validado_em` = acertou o código; é o que libera a nova senha e o
-- "Concluir".
CREATE TABLE usuarios_codigos_verificacao (
    usuario_id    INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
    telefone      VARCHAR(20) NOT NULL,  -- só dígitos, com DDI 55 (formato da Z-API)
    codigo_hash   VARCHAR(255) NOT NULL,
    tentativas    INTEGER NOT NULL DEFAULT 0,
    enviado_em    TIMESTAMP NOT NULL DEFAULT NOW(),
    expira_em     TIMESTAMP NOT NULL,
    validado_em   TIMESTAMP
);

-- Conexão com a VanPix (tela Integrações > Convênios Bancários — hoje o único "tipo" de
-- conexão dessa tela, mas o combobox de tipo já é pensado pra ganhar outros no futuro; cada
-- tipo terá sua própria tabela, mesmo padrão de integracoes_sienge/integracoes_zapi). Uma
-- conexão reúne 1+ convênios/cedentes (ver integracoes_vanpix_convenios) que compartilham a
-- mesma Service Key/Client Secret — é o caso comum: 1 cliente VanPix com várias contas/
-- convênios na Caixa, autenticando com as mesmas credenciais.
CREATE TABLE integracoes_vanpix (
    id                 SERIAL PRIMARY KEY,
    empresa_id         INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome_conexao       VARCHAR(150) NOT NULL,
    -- EXTRATO = retornos de extrato (saldo das contas); COBRANCA = retornos de cobrança
    finalidade         VARCHAR(20) NOT NULL DEFAULT 'EXTRATO' CHECK (finalidade IN ('EXTRATO', 'COBRANCA')),
    service_key_enc    TEXT NOT NULL,
    client_secret_enc  TEXT NOT NULL,
    ativo              BOOLEAN DEFAULT TRUE,
    criado_em          TIMESTAMP DEFAULT NOW(),
    atualizado_em      TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_integracoes_vanpix_empresa ON integracoes_vanpix (empresa_id);

-- 1 linha por "apelido" (o identificador de convênio/cedente que a VanPix usa pra saber qual
-- conta consultar, ex. "ABPFJR") dentro de uma conexão — uma conexão pode ter vários. Único
-- só DENTRO da mesma conexão (não impede o mesmo apelido em conexões diferentes de propósito
-- — não temos garantia de que o código nunca se repete entre clientes/empresas diferentes).
CREATE TABLE integracoes_vanpix_convenios (
    id             SERIAL PRIMARY KEY,
    integracao_id  INTEGER NOT NULL REFERENCES integracoes_vanpix(id) ON DELETE CASCADE,
    apelido        VARCHAR(50) NOT NULL,
    UNIQUE (integracao_id, apelido)
);

-- Conexão "API Itaú" (Extrato Conta Corrente) em Integrações > Contas Bancárias — mesma tela
-- da VanPix, tabela própria. O Itaú manda por CNPJ uma credencial (client_id) e um token
-- temporário de USO ÚNICO, usado uma vez só pra emitir o certificado dinâmico (mTLS, 1 ano).
-- O token nunca é gravado. A chave privada é gerada no backend e gravada (criptografada com
-- ITAU_ENCRYPTION_KEY, AES-256-GCM) ANTES da chamada ao Itaú, com status GERANDO. Ver
-- backend/src/modules/integracoes-itau. Status:
--   GERANDO            registro criado, chamada ao Itaú em andamento (ou interrompida)
--   CERTIFICADO_ATIVO  certificado emitido e access token (mTLS) confirmado
--   AGUARDANDO_ESCOPOS token OK, mas a API de extrato ainda nega acesso (até 2 dias úteis)
--   ATIVA              extrato consultado com sucesso
--   ERRO_ITAU          o Itaú recusou a emissão (ou não respondeu) — ver ultimo_erro_codigo
--   ERRO_PROCESSAMENTO resposta 200 sem certificado/secret reconhecíveis — resposta_bruta_enc
--   ERRO_TOKEN         certificado emitido, mas o access token falhou — ver ultimo_erro_codigo
CREATE TABLE conexoes_itau (
    id                        SERIAL PRIMARY KEY,
    empresa_id                INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome                      VARCHAR(150) NOT NULL,
    client_id                 VARCHAR(36) NOT NULL,
    cnpj                      VARCHAR(14) NOT NULL,
    -- Conta usada na API de extrato: agência(4) + "00" + conta(5) + DAC(1).
    agencia                   VARCHAR(4),
    conta                     VARCHAR(5),
    dac                       VARCHAR(1),
    -- Subject do CSR já sanitizado, exatamente como foi enviado (OU, L, ST). CN = client_id.
    razao_social              VARCHAR(64) NOT NULL,
    cidade                    VARCHAR(64) NOT NULL,
    uf                        VARCHAR(2) NOT NULL,
    chave_privada_enc         TEXT,
    certificado_pem           TEXT,
    client_secret_enc         TEXT,
    resposta_bruta_enc        TEXT,
    data_validade_certificado TIMESTAMP,
    status                    VARCHAR(20) NOT NULL DEFAULT 'GERANDO' CHECK (status IN (
                                'GERANDO', 'CERTIFICADO_ATIVO', 'AGUARDANDO_ESCOPOS', 'ATIVA',
                                'ERRO_ITAU', 'ERRO_PROCESSAMENTO', 'ERRO_TOKEN')),
    ultimo_erro_codigo        VARCHAR(20),   -- HTTP status do Itaú, ou TIMEOUT / REDE
    ativo                     BOOLEAN NOT NULL DEFAULT TRUE,
    criado_por                INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em                 TIMESTAMP DEFAULT NOW(),
    atualizado_em             TIMESTAMP DEFAULT NOW(),
    -- Conexão ESPELHO da empresa modelo: credenciais/certificado/conta consultada vêm desta
    -- conexão de origem (nunca alterada); a linha da empresa modelo só guarda o que aparece
    -- na tela, e o extrato passa por itau.mascara.js. Migration 2026-11-05-empresa-modelo.sql.
    conexao_origem_id         INTEGER REFERENCES conexoes_itau(id) ON DELETE SET NULL
);

CREATE INDEX idx_conexoes_itau_empresa ON conexoes_itau (empresa_id);

-- Conectores MCP remotos (Model Context Protocol) — permitem que o Claude
-- (claude.ai/Desktop, via "custom connector") consulte, só leitura, os
-- dados de cobrança/contas a receber desta empresa (ver
-- backend/src/modules/integracoes-mcp). Mesmo motivo de nome_conexao acima:
-- uma empresa pode ter mais de um conector nomeado (ex.: "Diretoria",
-- "Financeiro"), cada um com seu próprio token — revogar/regenerar 1 não
-- afeta os outros.
CREATE TABLE integracoes_mcp (
    id                  SERIAL PRIMARY KEY,
    empresa_id          INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome_conector       VARCHAR(150) NOT NULL,
    -- SHA-256 hex do token em claro (64 chars) — lookup O(1) no endpoint
    -- público /api/mcp/:token, sem decriptar linha por linha.
    token_hash          VARCHAR(64) NOT NULL UNIQUE,
    -- Token cifrado (AES-256-GCM, backend/src/utils/crypto.js) — só para
    -- remontar a URL completa e reexibi-la na tela (fica sempre visível,
    -- não é reveal-once); nunca usado para autenticar a chamada MCP em si.
    token_enc           TEXT NOT NULL,
    -- COBRANCA (token na URL) ou HORIZON (login Horizon via OAuth, ferramentas dos `modulos`) — ver
    -- database/migrations/2026-10-14-mcp-dfc-oauth.sql e 2026-10-28-mcp-modulos.sql.
    escopo              VARCHAR(30) NOT NULL DEFAULT 'COBRANCA' CHECK (escopo IN ('COBRANCA', 'HORIZON')),
    -- Conector HORIZON: DFC, DFC_ORCAMENTO (inclui DFC), SALDOS_CONTAS — ver integracoes-mcp/modulos.js.
    modulos             TEXT[] NOT NULL DEFAULT '{}',
    -- Duração do login no Claude (conectores DFC).
    sessao_horas        INTEGER NOT NULL DEFAULT 24 CHECK (sessao_horas BETWEEN 1 AND 720),
    ativo               BOOLEAN DEFAULT TRUE,
    ultimo_uso_em       TIMESTAMP,
    criado_em           TIMESTAMP DEFAULT NOW(),
    atualizado_em       TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_integracoes_mcp_empresa ON integracoes_mcp (empresa_id);

-- Usuários liberados em cada conector MCP (MASTER pode sempre) — migration 2026-10-15-mcp-usuarios.sql.
CREATE TABLE integracoes_mcp_usuarios (
    conector_id  INTEGER NOT NULL REFERENCES integracoes_mcp(id) ON DELETE CASCADE,
    usuario_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    PRIMARY KEY (conector_id, usuario_id)
);
CREATE INDEX idx_integracoes_mcp_usuarios_usuario ON integracoes_mcp_usuarios (usuario_id);

-- Mesmo motivo de nome_conexao acima: uma empresa pode ter mais de uma
-- caixa de e-mail configurada (financeiro@, cobranca@ etc.).
CREATE TABLE integracoes_email (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome_conexao   VARCHAR(150) NOT NULL,
    driver         VARCHAR(30) NOT NULL DEFAULT 'smtp',
    host           VARCHAR(255) NOT NULL,
    porta          INTEGER NOT NULL,
    encriptacao    VARCHAR(20) NOT NULL DEFAULT 'tls',
    email          VARCHAR(255) NOT NULL,
    senha_enc      TEXT NOT NULL,
    ativo          BOOLEAN DEFAULT TRUE,
    criado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em  TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_integracoes_email_empresa ON integracoes_email (empresa_id);

CREATE TABLE integracoes_construtor_vendas (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    tenant         VARCHAR(100) NOT NULL DEFAULT '',
    email          VARCHAR(150) NOT NULL,
    senha_enc      TEXT NOT NULL,
    ativo          BOOLEAN DEFAULT TRUE,
    criado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em  TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_integracoes_construtor_vendas_empresa ON integracoes_construtor_vendas (empresa_id);

CREATE TABLE integracoes_actioon (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    email          VARCHAR(150) NOT NULL,
    senha_enc      TEXT NOT NULL,
    ativo          BOOLEAN DEFAULT TRUE,
    criado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em  TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_integracoes_actioon_empresa ON integracoes_actioon (empresa_id);

-- "sgbd" só aceita 'postgres' por enquanto (validado no controller, GRUPOS_DRE-style) — mais
-- SGBDs (MySQL, SQL Server, Oracle...) entram como novos valores válidos quando o teste de
-- conexão daquele SGBD for implementado, sem precisar de coluna nova.
CREATE TABLE integracoes_banco_dados (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome_conexao   VARCHAR(150) NOT NULL,
    sgbd           VARCHAR(30) NOT NULL DEFAULT 'postgres',
    host           VARCHAR(255) NOT NULL,
    porta          INTEGER NOT NULL,
    banco          VARCHAR(150) NOT NULL,
    usuario        VARCHAR(150) NOT NULL,
    senha_enc      TEXT NOT NULL,
    ssl            BOOLEAN DEFAULT FALSE,
    ativo          BOOLEAN DEFAULT TRUE,
    criado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em  TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_integracoes_banco_dados_empresa ON integracoes_banco_dados (empresa_id);

-- Reservas puxadas da API "cvdw" do Construtor de Vendas (CVCRM) — endpoint
-- /api/v1/cvdw/reservas, que devolve um registro já achatado por reserva
-- (sem objetos aninhados de titular/associados/comissões/contratos, ao
-- contrário do endpoint /comercial/reservas usado antes). Alimenta o bucket
-- "Reserva" do Kanban de Repasses CEF. A sincronização é sempre "apagar
-- tudo da empresa e reinserir" (ver repasses-cef.service.js) — cada clique
-- em "Atualizar" zera e repõe, nunca duplica. Nada de coluna JSON: cada
-- campo do payload da API vira coluna de verdade, batizada com o mesmo
-- nome que a API usa.
CREATE TABLE construtor_vendas_reservas (
    id                                      SERIAL PRIMARY KEY,
    empresa_id                              INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    idreserva                               INTEGER NOT NULL,

    referencia                              VARCHAR(255),
    referencia_data                         TIMESTAMP,
    ativo                                   VARCHAR(20),
    data_cad                                TIMESTAMP,
    codigointerno                           VARCHAR(255),
    numero_venda                            VARCHAR(255),
    aprovada                                VARCHAR(20),
    data_venda                              TIMESTAMP,
    situacao                                VARCHAR(255),
    idsituacao                              INTEGER,
    situacao_comercial                      VARCHAR(255),
    idempreendimento                        INTEGER,
    codigointerno_empreendimento            VARCHAR(255),
    empreendimento                          VARCHAR(255),
    data_entrega_chaves_contrato_cliente    TIMESTAMP,
    etapa                                   VARCHAR(255),
    bloco                                   VARCHAR(255),
    unidade                                 VARCHAR(255),
    regiao                                  VARCHAR(255),
    venda                                   VARCHAR(20),
    idcliente                               INTEGER,
    documento_cliente                       VARCHAR(30),
    cliente                                 VARCHAR(255),
    email                                   VARCHAR(255),
    cidade                                  VARCHAR(255),
    cep_cliente                             VARCHAR(20),
    renda                                   NUMERIC(15,2),
    sexo                                    VARCHAR(20),
    idade                                   INTEGER,
    estado_civil                            VARCHAR(100),
    idcorretor                              INTEGER,
    corretor                                VARCHAR(255),
    idimobiliaria                           INTEGER,
    imobiliaria                             VARCHAR(255),
    valor_contrato                          NUMERIC(15,2),
    valor_contrato_com_juros                NUMERIC(15,2),
    vencimento                              TIMESTAMP,
    campanha                                VARCHAR(255),
    cessao                                  VARCHAR(20),
    motivo_cancelamento                     TEXT,
    data_cancelamento                       TIMESTAMP,
    espacos_complementares                  TEXT,
    idlead                                  VARCHAR(255),
    data_ultima_alteracao_situacao          TIMESTAMP,
    idempresa_correspondente                INTEGER,
    empresa_correspondente                  VARCHAR(255),
    valor_fgts                              NUMERIC(15,2),
    valor_financiamento                     NUMERIC(15,2),
    valor_subsidio                          NUMERIC(15,2),
    nome_usuario                            VARCHAR(255),
    idunidade                               INTEGER,
    idprecadastro                           INTEGER,
    idmidia                                 INTEGER,
    midia                                   VARCHAR(255),
    descricao_motivo_cancelamento           TEXT,
    idsituacao_anterior                     INTEGER,
    situacao_anterior                       VARCHAR(255),
    idtabela                                INTEGER,
    nometabela                              VARCHAR(255),
    codigointernotabela                     VARCHAR(255),
    idtipo_tabela                           INTEGER,
    tipo_tabela                             VARCHAR(255),
    data_contrato                           TIMESTAMP,
    valor_proposta                          NUMERIC(15,2),
    vpl_reserva                             NUMERIC(15,2),
    valor_liquido_com_juros                 NUMERIC(15,2),
    valor_liquido_sem_juros                 NUMERIC(15,2),
    vgv_tabela                              NUMERIC(15,2),
    vpl_tabela                              NUMERIC(15,2),
    usuario_aprovacao                       VARCHAR(255),
    data_aprovacao                          TIMESTAMP,
    juros_condicao_aprovada                 NUMERIC(12,6),
    juros_apos_entrega_condicao_aprovada    NUMERIC(12,6),
    idtabela_condicao_aprovada              INTEGER,
    data_primeira_aprovacao                 TIMESTAMP,
    aprovacao_absoluto                      NUMERIC(15,2),
    aprovacao_vpl_valor                     NUMERIC(15,2),
    idtipovenda                             INTEGER,
    tipovenda                               VARCHAR(255),
    idgrupo                                 INTEGER,
    grupo                                   VARCHAR(255),
    data_modificacao                        TIMESTAMP,
    idgestor_time                           INTEGER,
    nome_time                               VARCHAR(255),
    juros_apos_entrega_cadastro             NUMERIC(12,6),
    juros_cadastro_fixa_adicional           NUMERIC(12,6),
    juros_cadastro                          NUMERIC(12,6),
    data_entrega                            TIMESTAMP,
    idtipo_reserva                          INTEGER,
    tipo_reserva                            VARCHAR(255),
    vgv_tabela_minima                       NUMERIC(15,2),
    vpl_tabela_minima                       NUMERIC(15,2),
    idtime                                  INTEGER,

    criado_em                               TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, idreserva)
);

CREATE INDEX idx_construtor_vendas_reservas_empresa ON construtor_vendas_reservas (empresa_id);

-- Máscaras de classificação (DRE, DFC, Pacotes, Unidades de Negócio, Etapas do
-- Centro de Custo, Tipo de Projeção), cadastro manual por empresa (sistema
-- multiempresa). Sequência automática por ordem de criação.
-- `grupo` só é usado pelo tipo REPASSES, para separar os itens (micro
-- etapas) por macro etapa fixa (RESERVA, VENDA, CONTRATO, ASSINATURA,
-- REGISTRO — ver mascaras.controller.js). Nos demais tipos fica '' e a
-- sequência é única por (tipo, empresa_id) como sempre foi. Definida antes
-- dos itens de Repasses CEF logo abaixo, que referenciam esta tabela por FK.
CREATE TABLE mascara_itens (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    tipo          VARCHAR(30) NOT NULL,
    grupo         VARCHAR(50) NOT NULL DEFAULT '',
    sequencia     INTEGER NOT NULL,
    descricao     VARCHAR(255) NOT NULL DEFAULT '',
    -- Só usado em tipo='REPASSES' (micro etapa) — prazo esperado, em dias,
    -- pra essa etapa. NULL nos demais tipos (DRE, DFC, PACOTES...), que não
    -- representam um passo de funil com prazo.
    sla_dias      INTEGER,
    -- Só usado em tipo='ETAPAS_CENTRO_CUSTO' — cor da etapa (#rrggbb) no cronograma das obras.
    -- Ver database/migrations/2026-10-20-mascara-itens-cor.sql.
    cor           VARCHAR(7),
    -- Só usado em tipo='ETAPAS_CENTRO_CUSTO' — unidade da duração da etapa no cronograma (MESES/ANOS).
    -- Ver database/migrations/2026-10-30-mascara-itens-tipo-duracao.sql.
    tipo_duracao  VARCHAR(5) CHECK (tipo_duracao IN ('MESES', 'ANOS')),
    criado_em     TIMESTAMP DEFAULT NOW(),
    atualizado_em TIMESTAMP DEFAULT NOW(),
    UNIQUE (tipo, empresa_id, grupo, sequencia)
);

CREATE INDEX idx_mascara_itens_tipo ON mascara_itens (tipo);
CREATE INDEX idx_mascara_itens_empresa ON mascara_itens (empresa_id);

-- Filtros de visualização do bucket "Reserva" do Kanban de Repasses CEF
-- ("Configurar Filtros de Visualização" — engrenagem ao lado do botão
-- Atualizar). Um registro por empresa; array vazio = sem filtro (mostra
-- tudo). Multi-seleção guardada como array nativo do Postgres, não JSON.
-- Em `tipovenda`, '' representa a opção "Não informado" (tipovenda NULL na
-- tabela de reservas) — nunca aparece um valor real vazio lá, então não há
-- ambiguidade.
CREATE TABLE repasses_cef_filtros_reserva (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL UNIQUE REFERENCES empresas(id) ON DELETE CASCADE,
    tipovenda      TEXT[] NOT NULL DEFAULT '{}',
    situacao       TEXT[] NOT NULL DEFAULT '{}',
    atualizado_em  TIMESTAMP DEFAULT NOW()
);

-- Cor escolhida (no seletor do "Configurar Filtros de Visualização") pra
-- cada valor de tipovenda/situação — é essa cor que aparece no badge do
-- card da reserva. Uma linha por valor, não por empresa (diferente da
-- tabela de filtros acima), porque cada valor tem sua própria cor.
CREATE TABLE repasses_cef_cores_reserva (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    campo         VARCHAR(20) NOT NULL,
    valor         VARCHAR(255) NOT NULL,
    cor           VARCHAR(7) NOT NULL,
    UNIQUE (empresa_id, campo, valor)
);

-- Histórico de movimentações de micro etapas, registrado manualmente pelo
-- usuário no modal "Histórico de Etapas" do Kanban de Repasses CEF. As
-- micro etapas em si são as já cadastradas em Máscaras (mascara_itens,
-- tipo='REPASSES', grupo=macro etapa). Ancorado sempre por
-- (empresa_id, idreserva) — o identificador estável da jornada do cliente,
-- que não muda quando o card troca de bucket — e por
-- centro_custo_sienge_id, garantindo que a movimentação nunca se perde nem
-- duplica ao longo do funil. Sem FK formal pro centro de custo (mesmo
-- critério de unidades_sienge/centro_custo_etapas_historico — o Sienge não
-- garante ordem de sincronização).
CREATE TABLE repasses_cef_historico_microetapas (
    id                     SERIAL PRIMARY KEY,
    empresa_id             INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    idreserva              INTEGER NOT NULL,
    centro_custo_sienge_id INTEGER NOT NULL,
    macro_etapa            VARCHAR(20) NOT NULL,
    mascara_item_id        INTEGER NOT NULL REFERENCES mascara_itens(id),
    data_movimentacao      DATE NOT NULL,
    descricao              TEXT,
    usuario_id             INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em              TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_repasses_hist_micro_reserva
    ON repasses_cef_historico_microetapas (empresa_id, idreserva);

-- Comunicado semanal de Repasses CEF por WhatsApp (aba Configurações da tela
-- Repasses CEF): conexão Z-API que dispara, dia da semana (0=domingo..6=sábado)
-- e horário (Brasília) do envio — 1 envio por semana. `ultimo_envio_em` evita
-- disparar 2× no mesmo dia (mesma lógica do Monitor de Integrações).
CREATE TABLE repasses_cef_comunicar_config (
    empresa_id          INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    zapi_integracao_id  INTEGER REFERENCES integracoes_zapi(id) ON DELETE SET NULL,
    dia_semana          SMALLINT CHECK (dia_semana BETWEEN 0 AND 6),
    horario             TIME,
    ultimo_envio_em     TIMESTAMP,
    atualizado_em       TIMESTAMP DEFAULT NOW()
);

-- Quem recebe o comunicado semanal de Repasses CEF de cada empresa.
CREATE TABLE repasses_cef_comunicar_usuarios (
    empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    criado_em   TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, usuario_id)
);

-- SLA (prazo esperado, em dias) de cada MACRO etapa do Kanban de Repasses
-- CEF (VENDA/CONTRATO/ASSINATURA/REGISTRO — mesmo código de mascara_itens.grupo),
-- preenchido na aba Máscaras da tela. Diferente do SLA da micro etapa
-- (mascara_itens.sla_dias): aqui é o tempo total que o cliente pode ficar
-- naquela macro etapa antes de passar pra próxima.
CREATE TABLE repasses_cef_sla_macro (
    empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    macro_etapa   VARCHAR(20) NOT NULL,
    sla_dias      INTEGER,
    atualizado_em TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, macro_etapa)
);

-- Vínculo manual reserva (Construtor de Vendas) ↔ contrato (Sienge), feito no
-- Histórico de Etapas do card de Reserva ("Nº Contrato Sienge"). Só pra
-- contratos gerados à mão no Sienge, sem a ligação automática (number "CV..."
-- + external_id = idreserva). Fica fora de sie_sales_contracts de propósito:
-- a sincronização dos contratos apaga e reinsere tudo, e o vínculo não pode
-- se perder. Uma reserva tem no máximo 1 contrato e vice-versa.
CREATE TABLE repasses_cef_vinculos_contrato (
    id                 SERIAL PRIMARY KEY,
    empresa_id         INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    idreserva          INTEGER NOT NULL,
    sienge_contract_id BIGINT NOT NULL,
    usuario_id         INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em          TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, idreserva),
    UNIQUE (empresa_id, sienge_contract_id)
);

-- Anexos de cada movimentação — tabela filha própria (não coluna JSON),
-- pra permitir vários arquivos por movimentação.
CREATE TABLE repasses_cef_historico_microetapas_anexos (
    id                  SERIAL PRIMARY KEY,
    historico_id        INTEGER NOT NULL REFERENCES repasses_cef_historico_microetapas(id) ON DELETE CASCADE,
    nome_original       VARCHAR(255),
    arquivo_armazenado  VARCHAR(500) NOT NULL,
    tamanho_bytes       INTEGER,
    criado_em           TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_repasses_hist_micro_anexos_historico
    ON repasses_cef_historico_microetapas_anexos (historico_id);

-- Contratos (endpoint /sales-contracts do Sienge) que alimentam o bucket
-- "Contrato" do Kanban de Repasses CEF. Campos achatados 1:1 com o nome do
-- campo da API (camelCase original -> snake_case), sem colunas JSON — os
-- dados aninhados (compradores) viram tabela filha cascateada por FK.
CREATE TABLE sie_sales_contracts (
    sienge_contract_id             BIGINT NOT NULL,
    empresa_id                     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    company_id                     BIGINT,
    internal_company_id            BIGINT,
    company_name                   VARCHAR(255),
    enterprise_id                  BIGINT,
    internal_enterprise_id         BIGINT,
    enterprise_name                VARCHAR(255),
    receivable_bill_id             BIGINT,
    cancellation_payable_bill_id   BIGINT,
    contract_date                  TIMESTAMP,
    issue_date                     TIMESTAMP,
    accounting_date                TIMESTAMP,
    expected_delivery_date         TIMESTAMP,
    keys_delivered_at              TIMESTAMP,
    number                         VARCHAR(100),
    external_id                    VARCHAR(100),
    correction_type                VARCHAR(50),
    situation                      VARCHAR(50),
    discount_type                  VARCHAR(50),
    discount_percentage            NUMERIC(10,4),
    value                          NUMERIC(18,2),
    total_selling_value            NUMERIC(18,2),
    cancellation_date              TIMESTAMP,
    total_cancellation_amount      NUMERIC(18,2),
    cancellation_reason            TEXT,
    financial_institution_number   VARCHAR(100),
    financial_institution_date     TIMESTAMP,
    pro_rata_indexer               BIGINT,
    interest_type                  VARCHAR(50),
    interest_percentage            NUMERIC(10,4),
    fine_rate                      NUMERIC(10,4),
    late_interest_calculation_type VARCHAR(50),
    daily_late_interest_value      NUMERIC(18,2),
    contains_remade_installments   BOOLEAN,
    special_clause                 TEXT,
    criado_em                      TIMESTAMP DEFAULT NOW(),
    atualizado_em                  TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (sienge_contract_id, empresa_id)
);

CREATE INDEX idx_sie_sales_contracts_empresa ON sie_sales_contracts (empresa_id);
CREATE INDEX idx_sie_sales_contracts_situation ON sie_sales_contracts (situation);

-- Unidades dos empreendimentos (/units do Sienge) — aba Fração Ideal da DRE Gerencial. Mesma
-- sincronização dos contratos acima (paginada, apaga e reinsere por empresa). Ver
-- database/migrations/2026-10-23-sie-units.sql.
CREATE TABLE sie_units (
    sienge_unit_id                BIGINT NOT NULL,
    empresa_id                    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    enterprise_id                 BIGINT,
    contract_id                   BIGINT,
    indexer_id                    BIGINT,
    name                          VARCHAR(255),
    property_type                 VARCHAR(100),
    note                          TEXT,
    commercial_stock              VARCHAR(20),
    latitude                      VARCHAR(50),
    longitude                     VARCHAR(50),
    legal_registration_number     VARCHAR(100),
    delivery_date                 DATE,
    scheduled_delivery_date       DATE,
    private_area                  NUMERIC(18,4),
    common_area                   NUMERIC(18,4),
    terrain_area                  NUMERIC(18,4),
    non_proportional_common_area  NUMERIC(18,4),
    ideal_fraction                NUMERIC(18,8),
    ideal_fraction_square_meter   NUMERIC(18,8),
    general_sale_value_fraction   NUMERIC(18,8),
    indexed_quantity              NUMERIC(18,4),
    prized_compliance             NUMERIC(18,4),
    terrain_value                 NUMERIC(18,2),
    floor                         VARCHAR(100),
    contract_number               VARCHAR(100),
    usable_area                   NUMERIC(18,4),
    iptu_value                    NUMERIC(18,2),
    real_estate_registration      VARCHAR(100),
    cib_code                      VARCHAR(100),
    incra_code                    VARCHAR(100),
    location_type                 VARCHAR(10),
    framework_type                INTEGER,
    evaluation_date               DATE,
    evaluation_price              NUMERIC(18,2),
    sale_value_date               DATE,
    sale_value_price              NUMERIC(18,2),
    address_city_id               BIGINT,
    address_city                  VARCHAR(150),
    address_street_name           VARCHAR(255),
    address_complement            VARCHAR(255),
    address_number                VARCHAR(50),
    address_neighborhood          VARCHAR(150),
    address_zip_code              VARCHAR(20),
    address_street_type           INTEGER,
    child_units                   JSONB,
    groupings                     JSONB,
    special_values                JSONB,
    links                         JSONB,
    criado_em                     TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (sienge_unit_id, empresa_id)
);

CREATE INDEX idx_sie_units_empresa_enterprise ON sie_units (empresa_id, enterprise_id);

-- Compradores (salesContractCustomers) de cada contrato — o marcado como
-- `main = TRUE` é o titular mostrado no card.
CREATE TABLE sie_sales_contracts_customers (
    id                        SERIAL PRIMARY KEY,
    sienge_contract_id        BIGINT NOT NULL,
    empresa_id                INTEGER NOT NULL,
    customer_id                BIGINT,
    name                       VARCHAR(255),
    main                       BOOLEAN,
    spouse                     BOOLEAN,
    participation_percentage  NUMERIC(10,4),
    FOREIGN KEY (sienge_contract_id, empresa_id)
        REFERENCES sie_sales_contracts (sienge_contract_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_sales_contracts_customers_contract
    ON sie_sales_contracts_customers (sienge_contract_id, empresa_id);

-- Unidades vendidas em cada contrato (salesContractUnits) — o elo contrato → unidade que sobrevive
-- ao distrato (sie_units.contract_id só tem o contrato atual). Ver
-- database/migrations/2026-10-27-sie-sales-contracts-units.sql.
CREATE TABLE sie_sales_contracts_units (
    sienge_contract_id        BIGINT NOT NULL,
    empresa_id                INTEGER NOT NULL,
    unit_id                   BIGINT NOT NULL,
    name                      VARCHAR(255),
    main                      BOOLEAN,
    participation_percentage  NUMERIC(10,4),
    PRIMARY KEY (sienge_contract_id, empresa_id, unit_id),
    FOREIGN KEY (sienge_contract_id, empresa_id)
        REFERENCES sie_sales_contracts (sienge_contract_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_sales_contracts_units_unidade ON sie_sales_contracts_units (empresa_id, unit_id);

CREATE TABLE integracoes_prevision (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    api_key_enc    TEXT NOT NULL,
    company_id     VARCHAR(50),
    ativo          BOOLEAN DEFAULT TRUE,
    criado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em  TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_integracoes_prevision_empresa ON integracoes_prevision (empresa_id);

-- Planos de contas (payment-categories) importados do Sienge por empresa.
-- Chave composta (sienge_id, empresa_id): reimportações fazem upsert nos campos
-- vindos da API, sem apagar linhas — permitindo enriquecer o cadastro depois
-- com colunas adicionais que a sincronização não sobrescreve.
CREATE TABLE planos_financeiros_sienge (
    sienge_id              INTEGER NOT NULL,
    empresa_id             INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    name                   VARCHAR(255) NOT NULL,
    tp_conta               VARCHAR(5),
    fl_redutora            VARCHAR(1),
    fl_ativa               VARCHAR(1),
    fl_adiantamento        VARCHAR(1),
    fl_imposto             VARCHAR(1),
    criado_em              TIMESTAMP DEFAULT NOW(),
    atualizado_em          TIMESTAMP DEFAULT NOW(),
    -- Sem uso desde 2026-10-22: a Máscara DRE de cada conta foi pro plano Global da DRE
    -- (dre_plano_contas — ver bloco DRE Gerencial > Plano de Contas). FK pra dre_mascaras,
    -- adicionada depois da tabela.
    classificacao_dre_id   INTEGER,
    classificacao_dfc_id   INTEGER REFERENCES mascara_itens(id) ON DELETE SET NULL,
    submascara_dre_id      INTEGER REFERENCES mascara_itens(id) ON DELETE SET NULL,
    submascara_dfc_id      INTEGER REFERENCES mascara_itens(id) ON DELETE SET NULL,
    projeta_mes_atual_dfc  BOOLEAN,
    -- Quantidade de dígitos do sienge_id que pertence a cada nível (1 a 7),
    -- definida pelo usuário ao gerar o plano financeiro. Usada para exibir o
    -- código separado por pontos (ex.: nível 1 = 2 dígitos, nível 2 = 2
    -- dígitos → "10.00..."). Um nível em branco encerra a divisão: os
    -- dígitos restantes ficam colados no último segmento, sem mais pontos.
    mascara_nivel_1        INTEGER,
    mascara_nivel_2        INTEGER,
    mascara_nivel_3        INTEGER,
    mascara_nivel_4        INTEGER,
    mascara_nivel_5        INTEGER,
    mascara_nivel_6        INTEGER,
    mascara_nivel_7        INTEGER,
    pacote_id              INTEGER REFERENCES mascara_itens(id) ON DELETE SET NULL,
    tipo_projecao          VARCHAR(30),
    quantidade_meses       INTEGER,
    gera_orcamento         BOOLEAN,
    fonte_dados            VARCHAR(30),
    regra_calculo          VARCHAR(40),
    incremento_jan         NUMERIC(6,2),
    incremento_fev         NUMERIC(6,2),
    incremento_mar         NUMERIC(6,2),
    incremento_abr         NUMERIC(6,2),
    incremento_mai         NUMERIC(6,2),
    incremento_jun         NUMERIC(6,2),
    incremento_jul         NUMERIC(6,2),
    incremento_ago         NUMERIC(6,2),
    incremento_set         NUMERIC(6,2),
    incremento_out         NUMERIC(6,2),
    incremento_nov         NUMERIC(6,2),
    incremento_dez         NUMERIC(6,2),
    -- Responsável pela conta (Cadastros > Planos Financeiros): usuário com a empresa no cadastro
    -- (usuarios_empresas). Junto com pacote_id, é o que a tela de cadastro da conta edita hoje.
    responsavel_id         INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    PRIMARY KEY (sienge_id, empresa_id)
);

CREATE INDEX idx_planos_fin_sienge_empresa ON planos_financeiros_sienge (empresa_id);

-- Centros de custo (enterprises) importados do Sienge por empresa.
-- Mesma lógica de chave composta e upsert do plano de contas.
CREATE TABLE centros_custo_sienge (
    sienge_id                  INTEGER NOT NULL,
    empresa_id                 INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    name                       VARCHAR(255) NOT NULL,
    commercial_name            VARCHAR(255),
    enterprise_observation     TEXT,
    cnpj                       VARCHAR(20),
    tipo                       VARCHAR(5),
    endereco                   VARCHAR(255),
    data_criacao               VARCHAR(50),
    data_modificacao           VARCHAR(50),
    criado_por                 VARCHAR(150),
    modificado_por             VARCHAR(150),
    company_id                 INTEGER,
    company_name               VARCHAR(255),
    cost_database_id           INTEGER,
    cost_database_description  VARCHAR(255),
    building_type_id           INTEGER,
    building_type_description  VARCHAR(255),
    criado_em                  TIMESTAMP DEFAULT NOW(),
    atualizado_em              TIMESTAMP DEFAULT NOW(),
    -- Campos de enriquecimento (cadastro manual, nunca sobrescritos pela sincronização com o Sienge)
    status                     VARCHAR(10) NOT NULL DEFAULT 'ATIVO',
    apelido                    VARCHAR(150),
    -- Pilar do centro (máscara tipo PILARES; até 27/10/2026 se chamava Unidade de Negócio).
    pilar_id                   INTEGER REFERENCES mascara_itens(id) ON DELETE SET NULL,
    -- Responsável pelo centro (usuário ativo da empresa). Ver 2026-10-27-centros-custo-responsavel.sql.
    responsavel_id             INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    numero_unidades            INTEGER,
    codigo_prevision           VARCHAR(50),
    -- TRUE = Primário, FALSE = Secundário. Corresponde ao campo primary_view
    -- usado nas tabelas prevision_dashboard_* para saber qual visão de
    -- orçamento (dashboard) deste projeto Prevision deve ser considerada.
    prevision_primary_view     BOOLEAN NOT NULL DEFAULT TRUE,
    codigo_construtor_vendas   VARCHAR(50),
    codigo_contrato_caixa      VARCHAR(50),
    -- Posição na aba Centros Custos da DFC (ordem livre, arrastando). Null = nunca ordenado. Ver 2026-12-09-dfc-centros-ordem.sql.
    dfc_ordem                  INTEGER,
    cep                        VARCHAR(8),
    cidade_enriquecida         VARCHAR(120),
    estado_enriquecido         VARCHAR(2),
    valor_geral_vendas         NUMERIC(14,2),
    faixa                      VARCHAR(10),
    -- OBRA | ADMINISTRATIVO (NULL = não classificado) — aba Centros Custos da DFC Construtoras.
    natureza                   VARCHAR(15) CHECK (natureza IN ('OBRA', 'ADMINISTRATIVO')),
    -- Flag "Projeta DFC" (aba Centros Custos) — só os marcados aparecem nos Parâmetros da DFC.
    projeta_dfc                BOOLEAN NOT NULL DEFAULT FALSE,
    -- Flag "Realiza DRE" (aba Centros Custos da DRE Gerencial) — só os marcados podem ter plano de
    -- contas próprio na DRE. Ver database/migrations/2026-10-23-centros-realiza-dre.sql.
    realiza_dre                BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (sienge_id, empresa_id)
);

CREATE INDEX idx_centros_custo_sienge_empresa ON centros_custo_sienge (empresa_id);

-- Dados de dashboard (curva S, avanço mensal, pacotes de trabalho, evolução por
-- pavimento) sincronizados da API do Prevision, por centro de custo. A
-- sincronização é on-demand (reimporta com delete+insert por
-- empresa_id+sienge_id+primary_view) e usa como project_id o
-- centros_custo_sienge.codigo_prevision.
CREATE TABLE prevision_dashboard_general_info (
    id                SERIAL PRIMARY KEY,
    empresa_id        INTEGER NOT NULL,
    sienge_id         INTEGER NOT NULL,
    project_id        VARCHAR(50) NOT NULL,
    company_id        VARCHAR(50),
    primary_view      BOOLEAN NOT NULL,
    start_at          DATE,
    end_at            DATE,
    days_since_start  INTEGER,
    days_to_end       INTEGER,
    delay             NUMERIC(12,4),
    idp               NUMERIC(12,4),
    cost              NUMERIC(15,2),
    realized          NUMERIC(12,4),
    expected          NUMERIC(12,4),
    realized_cost     NUMERIC(15,2),
    last_measurement  VARCHAR(50),
    importado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em     TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge (sienge_id, empresa_id) ON DELETE CASCADE,
    UNIQUE (empresa_id, sienge_id, primary_view)
);

CREATE TABLE prevision_dashboard_scurve (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL,
    sienge_id     INTEGER NOT NULL,
    primary_view  BOOLEAN NOT NULL,
    data          DATE NOT NULL,
    base          NUMERIC(12,4),
    expected      NUMERIC(12,4),
    realized      NUMERIC(12,4),
    measured      NUMERIC(12,4),
    importado_em  TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge (sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_prevision_scurve_centro ON prevision_dashboard_scurve (empresa_id, sienge_id, primary_view);

CREATE TABLE prevision_dashboard_monthly_progress (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL,
    sienge_id     INTEGER NOT NULL,
    primary_view  BOOLEAN NOT NULL,
    data          DATE NOT NULL,
    base          NUMERIC(12,4),
    expected      NUMERIC(12,4),
    realized      NUMERIC(12,4),
    importado_em  TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge (sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_prevision_monthly_centro ON prevision_dashboard_monthly_progress (empresa_id, sienge_id, primary_view);

CREATE TABLE prevision_dashboard_work_packages (
    id                    SERIAL PRIMARY KEY,
    empresa_id            INTEGER NOT NULL,
    sienge_id             INTEGER NOT NULL,
    primary_view          BOOLEAN NOT NULL,
    service_id            VARCHAR(50),
    nome                  VARCHAR(255),
    posicao               INTEGER,
    cor                   VARCHAR(20),
    custo_total           NUMERIC(15,2),
    custo_base            NUMERIC(15,2),
    data_inicio_base      DATE,
    data_fim_base         DATE,
    data_inicio_prevista  DATE,
    data_fim_prevista     DATE,
    base                  NUMERIC(12,4),
    previsto              NUMERIC(12,4),
    realizado             NUMERIC(12,4),
    idp                   NUMERIC(12,4),
    duracao_base          INTEGER,
    duracao_prevista      INTEGER,
    atraso                NUMERIC(12,4),
    delta                 NUMERIC(12,4),
    importado_em          TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge (sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_prevision_wp_centro ON prevision_dashboard_work_packages (empresa_id, sienge_id, primary_view);

CREATE TABLE prevision_dashboard_floor_evolution (
    id                    SERIAL PRIMARY KEY,
    empresa_id            INTEGER NOT NULL,
    sienge_id             INTEGER NOT NULL,
    primary_view          BOOLEAN NOT NULL,
    floor_id              VARCHAR(50),
    nome                  VARCHAR(255),
    posicao               INTEGER,
    grupo_replicacao      VARCHAR(100),
    custo_total           NUMERIC(15,2),
    custo_base            NUMERIC(15,2),
    data_inicio_base      DATE,
    data_fim_base         DATE,
    data_inicio_prevista  DATE,
    data_fim_prevista     DATE,
    base                  NUMERIC(12,4),
    previsto              NUMERIC(12,4),
    realizado             NUMERIC(12,4),
    idp                   NUMERIC(12,4),
    duracao_base          INTEGER,
    duracao_prevista      INTEGER,
    atraso                NUMERIC(12,4),
    delta                 NUMERIC(12,4),
    importado_em          TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge (sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_prevision_floor_centro ON prevision_dashboard_floor_evolution (empresa_id, sienge_id, primary_view);

-- Unidades (imóveis) de cada centro de custo, importadas do endpoint
-- /units do Sienge. enterprise_id corresponde ao centros_custo_sienge.sienge_id
-- da mesma empresa (sem FK formal pois o Sienge não garante a ordem de sincronização).
CREATE TABLE unidades_sienge (
    sienge_unit_id                  BIGINT NOT NULL,
    empresa_id                      INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    enterprise_id                   BIGINT,
    contract_id                     BIGINT,
    indexer_id                      BIGINT,
    name                            VARCHAR(200),
    property_type                   VARCHAR(100),
    note                            TEXT,
    commercial_stock                VARCHAR(20),
    latitude                        VARCHAR(100),
    longitude                       VARCHAR(100),
    legal_registration_number       VARCHAR(200),
    floor                           VARCHAR(50),
    contract_number                 VARCHAR(200),
    delivery_date                   DATE,
    scheduled_delivery_date         DATE,
    private_area                    NUMERIC(12,4),
    common_area                     NUMERIC(12,4),
    terrain_area                    NUMERIC(12,4),
    non_proportional_common_area    NUMERIC(12,4),
    ideal_fraction                  NUMERIC(15,8),
    ideal_fraction_square_meter     NUMERIC(12,4),
    general_sale_value_fraction     NUMERIC(12,4),
    terrain_value                   NUMERIC(18,2),
    indexed_quantity                NUMERIC(12,4),
    prized_compliance               VARCHAR(200),
    usable_area                     NUMERIC(12,4),
    iptu_value                      NUMERIC(18,2),
    real_estate_registration        VARCHAR(200),
    evaluation_date                 DATE,
    evaluation_price                NUMERIC(18,2),
    sale_value_date                 DATE,
    sale_value_price                NUMERIC(18,2),
    -- Valor de venda tal como veio do Sienge na última sincronização — nunca
    -- é sobrescrito por edição manual (sale_value_price é o valor "corrente",
    -- editável pela tela do Mapa de Unidades).
    sale_value_price_original       NUMERIC(18,2),
    -- Valor e situação do contrato de venda vinculado (endpoint
    -- /sales-contracts do Sienge, casado pelo contract_id já presente em
    -- cada unidade) — fonte usada para o VGV Vendido, já que
    -- evaluation.saleValuePrice normalmente vem vazio.
    contract_sale_value             NUMERIC(18,2),
    contract_situation              VARCHAR(30),
    contract_date                   DATE,
    child_units                     JSONB,
    groupings                       JSONB,
    special_values                  JSONB,
    criado_em                       TIMESTAMP DEFAULT NOW(),
    atualizado_em                   TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (sienge_unit_id, empresa_id)
);

CREATE INDEX idx_unidades_sienge_enterprise ON unidades_sienge (empresa_id, enterprise_id);

-- Histórico de etapas de cada centro de custo (datas não podem se sobrepor,
-- validado na aplicação). As etapas disponíveis vêm da máscara "Etapas do
-- Centro de Custo" (mascara_itens.tipo = 'ETAPAS_CENTRO_CUSTO') da empresa.
CREATE TABLE centro_custo_etapas_historico (
    id              SERIAL PRIMARY KEY,
    sienge_id       INTEGER NOT NULL,
    empresa_id      INTEGER NOT NULL,
    mascara_item_id INTEGER NOT NULL REFERENCES mascara_itens(id) ON DELETE RESTRICT,
    data_inicio     DATE NOT NULL,
    data_fim        DATE,
    criado_em       TIMESTAMP DEFAULT NOW(),
    atualizado_em   TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE,
    CHECK (data_fim IS NULL OR data_fim >= data_inicio)
);

CREATE INDEX idx_cc_etapas_hist_centro ON centro_custo_etapas_historico (sienge_id, empresa_id);

-- Contas bancárias (checking-accounts) importadas do Sienge por empresa.
-- Mesma lógica de chave composta e upsert do plano de contas e centros de custo.
-- company_id entra na chave porque alguns códigos (ex.: "CAIXA", "EMISSAOCHQ")
-- são contas virtuais repetidas uma vez por empresa (companyId) do Sienge.
CREATE TABLE contas_bancarias_sienge (
    numero_conta   VARCHAR(20) NOT NULL,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    company_id     INTEGER NOT NULL,
    nome           VARCHAR(255),
    tipo_id        VARCHAR(5),
    tipo_descricao VARCHAR(50),
    agencia        VARCHAR(20),
    banco_numero   VARCHAR(20),
    banco_nome     VARCHAR(120),
    company_name   VARCHAR(255),
    status         VARCHAR(20),
    -- "Projeta DFC" (DFC Construtoras > Contas Correntes) — migration 2026-10-14-contas-bancarias-projeta-dfc.sql.
    projeta_dfc BOOLEAN NOT NULL DEFAULT FALSE,
    criado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em  TIMESTAMP DEFAULT NOW(),
    banco_enriquecido    VARCHAR(120), -- código COMPE do banco (3 dígitos), escolhido na lista da BrasilAPI
    agencia_enriquecida  VARCHAR(20),
    conta_enriquecida    VARCHAR(20),
    digito               VARCHAR(5),
    projeta_saldo        BOOLEAN,
    saldo_inicial        NUMERIC(15,2),
    data_saldo_inicial   DATE,
    -- Classificação da conta PELO ID (classificacoes_bancarias.id; o nome vem sempre do cadastro, então
    -- renomear vale na hora) — a FK (RESTRICT) é criada logo depois de classificacoes_bancarias.
    -- Migration 2026-10-29-contas-classificacao-id.sql (antes era o nome, em texto).
    classificacao_id     INTEGER,
    -- Apelido VanPix do convênio de cobrança (conexão VanPix com finalidade COBRANCA): os
    -- títulos com Dt Crédito = dia somam no saldo na abertura do período.
    codigo_cedente_cobranca VARCHAR(50),
    -- Apelido VanPix do convênio de extrato (conexão com finalidade EXTRATO): a VanPix Extrato
    -- só é consultada para os apelidos informados nas contas.
    codigo_cedente_extrato  VARCHAR(50),
    -- Carga inicial da VanPix Extrato (1 ano para trás) já feita com este apelido — a partir
    -- daí a abertura do período olha só 10 dias e repete o último saldo de quem não aparecer.
    extrato_carga_inicial_apelido VARCHAR(50),
    extrato_carga_inicial_em      TIMESTAMP,
    -- De onde vem o saldo automático (migration 2026-11-04-contas-tipo-convenio-cnab-manual.sql):
    -- VANPIX (códigos cedente), ITAU (conexão API Itaú), CNAB_MANUAL (arquivos de retorno
    -- anexados na abertura do período) ou NULL (sem convênio).
    tipo_convenio        VARCHAR(12) CHECK (tipo_convenio IN ('VANPIX', 'ITAU', 'CNAB_MANUAL')),
    -- Código do beneficiário (cobrança SIGCB) das contas CNAB_MANUAL.
    codigo_beneficiario  VARCHAR(20),
    -- Limite do cheque especial da conta (NULL = não informado) — migration 2026-10-15-contas-bancarias-cheque-especial.sql.
    valor_cheque_especial NUMERIC(15,2),
    PRIMARY KEY (numero_conta, empresa_id, company_id)
);

CREATE INDEX idx_contas_bancarias_sienge_empresa ON contas_bancarias_sienge (empresa_id);

-- Classificações bancárias cadastráveis por empresa (antes era uma lista fixa de 6 valores
-- global pro sistema inteiro) — cada uma define a prioridade a seguir quando a busca
-- automática de saldo (VanPix) não retorna nada pra aquele dia: repetir o saldo do dia
-- anterior (SALDO_ANTERIOR) ou deixar sem saldo nenhum (SEM_SALDO). `contas_bancarias_sienge.
-- classificacao_id` aponta para o `id` daqui (empresa nova nasce sem nenhuma linha — o combobox de
-- classificação do cadastro de contas fica vazio até serem cadastradas). Com conta usando, não remove.
CREATE TABLE classificacoes_bancarias (
    id                     SERIAL PRIMARY KEY,
    empresa_id             INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome                   VARCHAR(50) NOT NULL,
    prioridade_sem_saldo   VARCHAR(20) NOT NULL DEFAULT 'SEM_SALDO'
        CHECK (prioridade_sem_saldo IN ('SALDO_ANTERIOR', 'SEM_SALDO')),
    -- Motivo da classificação, por que ela é necessária e o que ela classifica (texto livre).
    descricao              TEXT,
    -- Saldo das contas nessa classificação: TRUE = liberado, FALSE = bloqueado, NULL = não
    -- informado (só as cadastradas antes da migration 2026-10-28; o formulário obriga a escolher).
    libera_saldo           BOOLEAN,
    criado_em              TIMESTAMP DEFAULT NOW(),
    atualizado_em          TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, nome)
);
ALTER TABLE contas_bancarias_sienge
    ADD CONSTRAINT contas_bancarias_sienge_classificacao_id_fkey
    FOREIGN KEY (classificacao_id) REFERENCES classificacoes_bancarias(id) ON DELETE RESTRICT;
CREATE INDEX idx_contas_bancarias_sienge_classificacao ON contas_bancarias_sienge (classificacao_id);

-- Saldo de cada conta bancária em cada dia, informado à mão na tela Operações >
-- Saldo Contas Bancárias. Uma linha por (conta, dia): limpar a célula na tela apaga
-- a linha (dia sem linha = saldo não informado, que é diferente de saldo zero).
CREATE TABLE saldos_contas_bancarias (
    empresa_id     INTEGER NOT NULL,
    company_id     INTEGER NOT NULL,
    numero_conta   VARCHAR(20) NOT NULL,
    data           DATE NOT NULL,
    saldo          NUMERIC(15,2) NOT NULL,
    -- De onde veio o valor: API (busca automática VanPix, achou retorno pro dia), HERDADO
    -- (VanPix não retornou nada e a classificação da conta prioriza repetir o saldo do dia
    -- anterior) ou MANUAL (digitado/colado na grade — inclusive quando sobrescreve um valor
    -- que era API/HERDADO, vira MANUAL a partir daí). Só informa a cor/ícone da grade, não
    -- afeta nada da lógica de período/gravação.
    origem         VARCHAR(10) NOT NULL DEFAULT 'MANUAL' CHECK (origem IN ('API', 'HERDADO', 'MANUAL')),
    -- Qual integração trouxe o saldo automático (origem API): VANPIX ou ITAU. NULL nos
    -- manuais/herdados por classificação e nas linhas API anteriores a esta coluna (que eram
    -- todas da VanPix). Alimenta a coluna Automação da aba Contas bancárias.
    fonte          VARCHAR(10) CHECK (fonte IN ('VANPIX', 'ITAU', 'CNAB')),
    -- Parte do saldo que veio da cobrança (títulos com Dt Crédito = data); `saldo` é o total.
    saldo_cobranca NUMERIC(15,2),
    -- Composição do saldo automático (extrato/Itaú/herdado + cobrança com os boletos) — dica da
    -- célula na grade. NULL nos digitados à mão.
    composicao     JSONB,
    atualizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em  TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, company_id, numero_conta, data),
    FOREIGN KEY (numero_conta, empresa_id, company_id)
        REFERENCES contas_bancarias_sienge (numero_conta, empresa_id, company_id) ON DELETE CASCADE
);

CREATE INDEX idx_saldos_contas_bancarias_data ON saldos_contas_bancarias (empresa_id, data);

-- Bloqueio de saldo da conta no dia (botão direito na célula > Registrar bloqueio) — a grade
-- mostra Saldo bloqueado e Saldo disponível (saldo - bloqueado) abaixo da conta. Tabela própria
-- pra a busca automática regravar o saldo sem apagar o bloqueio. Migration 2026-10-15-saldos-bloqueios.sql.
CREATE TABLE saldos_bloqueios (
    empresa_id     INTEGER NOT NULL,
    company_id     INTEGER NOT NULL,
    numero_conta   VARCHAR(20) NOT NULL,
    data           DATE NOT NULL,
    valor          NUMERIC(15,2) NOT NULL CHECK (valor > 0),
    registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    registrado_em  TIMESTAMP NOT NULL DEFAULT NOW(),
    PRIMARY KEY (empresa_id, company_id, numero_conta, data),
    FOREIGN KEY (numero_conta, empresa_id, company_id)
        REFERENCES contas_bancarias_sienge (numero_conta, empresa_id, company_id) ON DELETE CASCADE
);

-- Retorno de cobrança CAIXA (CNAB 240/SIGCB) buscado na VanPix.
-- 1 linha por título do retorno (par de segmentos T + U), com todos os campos e as linhas cruas.
-- A varredura dos últimos dias repete arquivos: o UNIQUE + upsert evita duplicar.
CREATE TABLE cobranca_titulos (
    id                   SERIAL PRIMARY KEY,
    empresa_id           INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    integracao_id        INTEGER REFERENCES integracoes_vanpix(id) ON DELETE SET NULL,
    apelido              VARCHAR(50) NOT NULL,
    beneficiario_codigo  VARCHAR(10),
    arquivo_nsa          VARCHAR(10),
    arquivo_gerado_em    TIMESTAMP,
    cod_movimento        VARCHAR(2) NOT NULL,
    nosso_numero         VARCHAR(20) NOT NULL,
    nosso_numero_dv      VARCHAR(1),
    carteira             VARCHAR(1),
    numero_documento     VARCHAR(15),
    ident_titulo_empresa VARCHAR(25),
    vencimento           DATE,
    valor_titulo         NUMERIC(15,2),
    banco_cobrador       VARCHAR(3),
    agencia_cobradora    VARCHAR(6),
    pagador_tipo         VARCHAR(1),
    pagador_documento    VARCHAR(15),
    pagador_nome         VARCHAR(40),
    valor_tarifa         NUMERIC(15,2),
    canal                VARCHAR(2),
    motivo_ocorrencia    VARCHAR(10),
    juros_multa          NUMERIC(15,2),
    desconto             NUMERIC(15,2),
    abatimento           NUMERIC(15,2),
    iof                  NUMERIC(15,2),
    valor_pago           NUMERIC(15,2),
    valor_creditado      NUMERIC(15,2),
    outras_despesas      NUMERIC(15,2),
    outros_creditos      NUMERIC(15,2),
    data_ocorrencia      DATE NOT NULL,
    data_credito         DATE,
    data_debito_tarifa   DATE,
    pagador_efetivo      VARCHAR(15),
    linha_t              VARCHAR(240) NOT NULL,
    linha_u              VARCHAR(240) NOT NULL,
    buscado_em           TIMESTAMP NOT NULL,
    UNIQUE (apelido, nosso_numero, cod_movimento, data_ocorrencia)
);
CREATE INDEX idx_cobranca_titulos_credito ON cobranca_titulos (apelido, data_credito);


-- Histórico dos dias liberados pra lançar saldo na tela Operações > Saldo Contas Bancárias
-- (o cadeado) — 1 linha por dia que já foi aberto alguma vez, nunca apagada. status=ABERTO é
-- o dia liberado AGORA (só esse aceita gravação em salvarSaldos; ver saldos.service.js); sem
-- nenhuma linha ABERTO pra uma empresa = cadeado trancado, nada é editável. status=ENCERRADO
-- é um dia que já foi usado e fechado — abrir de novo o mesmo dia pede confirmação na tela
-- ("já foi encerrado, deseja reabrir?"). Índice único parcial garante no máximo 1 ABERTO por
-- empresa de cada vez (regra do usuário: não dá pra abrir outro sem encerrar o atual).
CREATE TABLE saldos_periodos (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    data           DATE NOT NULL,
    status         VARCHAR(10) NOT NULL DEFAULT 'ABERTO', -- ABERTO ou ENCERRADO
    aberto_por     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    aberto_em      TIMESTAMP DEFAULT NOW(),
    encerrado_por  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    encerrado_em   TIMESTAMP,
    UNIQUE (empresa_id, data)
);

CREATE UNIQUE INDEX idx_saldos_periodos_aberto_unico ON saldos_periodos (empresa_id) WHERE status = 'ABERTO';

-- Quem recebe aviso sobre os saldos lançados de cada empresa (parâmetro "Comunicar Saldos" na
-- aba Configurações de Operações > Saldo Contas Bancárias) — escolhido à mão dentre os usuários
-- elegíveis (todo MASTER + ADMINISTRADOR/BASICO vinculado à empresa via usuarios_empresas, ver
-- saldos.service.js::listUsuariosComunicarSaldos). Só guarda a lista de destinatários; o envio
-- em si ainda não existe.
CREATE TABLE saldos_comunicar_usuarios (
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    usuario_id     INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    criado_em      TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, usuario_id)
);

-- Qual conexão WhatsApp Z-API realiza o aviso de "Comunicar Saldos" — 1 conexão por empresa
-- (mesmo padrão de regua_cobranca_horario_disparo.zapi_integracao_id). ON DELETE SET NULL: apagar
-- a conexão não trava nada, só volta a ficar "nenhuma conexão selecionada".
CREATE TABLE saldos_comunicar_config (
    empresa_id          INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    zapi_integracao_id  INTEGER REFERENCES integracoes_zapi(id) ON DELETE SET NULL,
    atualizado_em       TIMESTAMP DEFAULT NOW()
);

-- Parâmetro "Gerar Rotinas" (aba Configurações de Saldo Contas Bancárias): com ele ligado, as
-- contas da grade são divididas entre responsáveis — por classificação ou por banco — e surge a
-- aba "Rotinas", onde cada responsável lança só os saldos das suas contas no período aberto e
-- encerra a própria rotina. O período só pode ser encerrado depois que todos os envolvidos
-- encerraram (ver saldo-contas-bancarias/rotinas.service.js).
CREATE TABLE saldos_rotinas_config (
    empresa_id      INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    gerar_rotinas   BOOLEAN NOT NULL DEFAULT FALSE,
    dividir_por     VARCHAR(15) NOT NULL DEFAULT 'CLASSIFICACAO' CHECK (dividir_por IN ('CLASSIFICACAO', 'BANCO')),
    atualizado_por  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em   TIMESTAMP DEFAULT NOW()
);

-- Responsável de cada classificação (chave = id da classificação, em texto — o mesmo de
-- contas_bancarias_sienge.classificacao_id) ou de cada banco (chave = código COMPE efetivo da
-- conta). As duas divisões ficam guardadas: trocar "Dividir por" não perde a outra.
CREATE TABLE saldos_rotinas_responsaveis (
    empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    tipo        VARCHAR(15) NOT NULL CHECK (tipo IN ('CLASSIFICACAO', 'BANCO')),
    chave       VARCHAR(50) NOT NULL,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    PRIMARY KEY (empresa_id, tipo, chave)
);

-- Quem já encerrou a própria rotina em cada período (1 linha por responsável). Apagada quando
-- o responsável reabre a rotina; reabrir um período já encerrado zera a lista do período.
-- encerrado_em vem do relógio da aplicação (o do Postgres da VPS é deslocado).
CREATE TABLE saldos_rotinas_encerramentos (
    periodo_id    INTEGER NOT NULL REFERENCES saldos_periodos(id) ON DELETE CASCADE,
    usuario_id    INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    encerrado_em  TIMESTAMP NOT NULL,
    PRIMARY KEY (periodo_id, usuario_id)
);

-- Logomarca customizada de um banco (cadastro de Bancos, aba Bancos de Operações > Saldo
-- Contas Bancárias) — sobrepõe a logo oficial da BrasilAPI pra aquele código enquanto
-- existir uma linha aqui. Data URI (base64), já redimensionada no navegador antes de
-- enviar; sem linha = usa a logo oficial (ou nenhuma, se a BrasilAPI também não tiver).
CREATE TABLE bancos_logos (
    codigo        VARCHAR(3) PRIMARY KEY,
    logo          TEXT NOT NULL,
    criado_em     TIMESTAMP DEFAULT NOW(),
    atualizado_em TIMESTAMP DEFAULT NOW()
);

-- Portal das Construtoras — EPR (Extrato de Unidades de Empreendimento / CAIXA).
-- Um empreendimento por (empresa_id, contrato_mestre_obra); reimportar o mesmo
-- contrato substitui integralmente os mutuários daquele contrato (delete + insert).
CREATE TABLE epr_empreendimentos (
    id                      SERIAL PRIMARY KEY,
    empresa_id              INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    contrato_mestre_obra    VARCHAR(20) NOT NULL,
    arquivo_original        VARCHAR(255),
    arquivo_armazenado      VARCHAR(500),
    nome_empreendimento     VARCHAR(255),
    uno                     VARCHAR(10),
    unidade_financeira      VARCHAR(10),
    data_inicio_obra        DATE,
    data_fim_obra           DATE,
    data_emissao_extrato    DATE,
    seguro_sgc_numero       VARCHAR(50),
    seguro_sgc_vigencia     DATE,
    seguro_sre_numero       VARCHAR(50),
    seguro_sre_vigencia     DATE,
    seguro_sgp_numero       VARCHAR(50),
    seguro_sgp_vigencia     DATE,
    seguro_sgt_numero       VARCHAR(50),
    seguro_sgt_vigencia     DATE,
    quantidade_mutuarios    INTEGER DEFAULT 0,
    enviado_por_usuario_id  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    importado_em            TIMESTAMP DEFAULT NOW(),
    atualizado_em           TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, contrato_mestre_obra)
);

CREATE INDEX idx_epr_empreendimentos_empresa ON epr_empreendimentos (empresa_id);

CREATE TABLE epr_mutuarios (
    id                          SERIAL PRIMARY KEY,
    empresa_id                  INTEGER NOT NULL,
    contrato_mestre_obra        VARCHAR(20) NOT NULL,
    contrato_mutuario           VARCHAR(20) NOT NULL,
    nome_mutuario                VARCHAR(255),
    uno                          VARCHAR(10),
    orr                          VARCHAR(10),
    to_codigo                    VARCHAR(5),
    cod                          VARCHAR(10),
    data_assinatura               DATE,
    tipo_unidade                 VARCHAR(5),
    garantia_automatica          VARCHAR(5),
    data_inclusao_contrato       DATE,
    data_inclusao_registro       DATE,
    valor_retido                 NUMERIC(14,2) DEFAULT 0,
    valor_amortizado             NUMERIC(14,2) DEFAULT 0,
    amortizado                   BOOLEAN DEFAULT FALSE,
    importado_em                  TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (empresa_id, contrato_mestre_obra)
      REFERENCES epr_empreendimentos (empresa_id, contrato_mestre_obra) ON DELETE CASCADE
);

CREATE INDEX idx_epr_mutuarios_contrato ON epr_mutuarios (empresa_id, contrato_mestre_obra);

-- Portal das Construtoras — DCD (Demonstrativo de Cronograma de Desembolso / CAIXA).
-- Um contrato por (empresa_id, numero_contrato); reimportar substitui integralmente
-- os cronogramas daquele contrato (delete + insert), igual ao EPR.
CREATE TABLE dcd_contratos (
    id                                      SERIAL PRIMARY KEY,
    empresa_id                              INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    numero_contrato                         VARCHAR(20) NOT NULL,
    arquivo_original                        VARCHAR(255),
    arquivo_armazenado                      VARCHAR(500),
    emitente                                VARCHAR(50),
    nome_empreendimento                     VARCHAR(255),
    origem_recurso                          VARCHAR(20),
    numero_pedido                           VARCHAR(20),
    codigo_pedido                           VARCHAR(20),
    linha_financiamento                     VARCHAR(20),
    numero_empreendimento                   VARCHAR(20),
    situacao_pedido                         VARCHAR(30),
    tipo_financiamento                      VARCHAR(20),
    quantidade_parcelas                     INTEGER,
    data_termino_suspensiva                 DATE,
    regencia_critica                        VARCHAR(20),
    numero_apf                              VARCHAR(20),
    data_inicio_rotina_atraso_obra          DATE,
    prazo_obra_atual                        INTEGER,
    codigo_seguradora_sgc                   VARCHAR(20),
    apolice_seguro_sgc                      VARCHAR(20),
    prazo_obra_original                     INTEGER,
    codigo_seguradora_sre                   VARCHAR(20),
    apolice_seguro_sre                      VARCHAR(20),
    percentual_minimo_obra                  NUMERIC(9,2),
    codigo_seguradora_sgp                   VARCHAR(20),
    apolice_seguro_sgp                      VARCHAR(20),
    adiantamento_defasagem_obra             VARCHAR(80),
    codigo_seguradora_sgt                   VARCHAR(20),
    apolice_seguro_sgt                      VARCHAR(20),
    tipo_rotina                             VARCHAR(80),
    quantidade_unidades                     INTEGER,
    quantidade_unidades_financiadas         INTEGER,
    quantidade_unidades_comercializadas     INTEGER,
    valor_custo_obra                        NUMERIC(15,2),
    total_financiamento                     NUMERIC(15,2),
    despesa_legal_terreno_financiamento     NUMERIC(15,2),
    orcamento_compra_venda                  NUMERIC(15,2),
    total_fgts                              NUMERIC(15,2),
    despesa_legal_terreno_fgts              NUMERIC(15,2),
    valor_compra_venda_unidade              NUMERIC(15,2),
    total_recurso_proprio_mutuario          NUMERIC(15,2),
    despesa_legal_terreno_recurso_proprio   NUMERIC(15,2),
    valor_compra_venda_terreno              NUMERIC(15,2),
    percentual_obra_executada               NUMERIC(9,2),
    valor_financiamento_outro_agente        NUMERIC(15,2),
    saldo_mutuario_pf                       NUMERIC(15,2),
    data_assinatura                         DATE,
    valor_terreno_outro_agente              NUMERIC(15,2),
    saldo_aporte_construtora                NUMERIC(15,2),
    data_inicio_obra                        DATE,
    valor_aporte_construtora                NUMERIC(15,2),
    saldo_mutuario_pj                       NUMERIC(15,2),
    data_termino_obra_original              DATE,
    valor_financiamento_pj                  NUMERIC(15,2),
    saldo_devedor_pj                        NUMERIC(15,2),
    data_termino_obra_atual                 DATE,
    garantia_termino_obra                   NUMERIC(15,2),
    subsidio_resolucao_460                  NUMERIC(15,2),
    subsidio_convenios                      NUMERIC(15,2),
    custo_terreno                           NUMERIC(15,2),
    total_suplementacao_pj                  NUMERIC(15,2),
    maximo_liberacao_geral_pj               NUMERIC(15,2),
    reducao_maxima_geral_pj                 NUMERIC(15,2),
    valor_minimo_garantia_hipotecaria       NUMERIC(15,2),
    maximo_liberacao_etapa_pj               NUMERIC(15,2),
    reducao_maxima_etapa_pj                 NUMERIC(15,2),
    recomposicao_etapa_pj                   NUMERIC(15,2),
    amortizacao_recomposicao_etapa_pj       NUMERIC(15,2),
    recomposicao_sem_registro_etapa_pj      NUMERIC(15,2),
    percentual_antecipacao_pj               NUMERIC(9,2),
    valor_total_antecipacao_pj              NUMERIC(15,2),
    enviado_por_usuario_id                  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    importado_em                            TIMESTAMP DEFAULT NOW(),
    atualizado_em                           TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, numero_contrato)
);

CREATE INDEX idx_dcd_contratos_empresa ON dcd_contratos (empresa_id);

CREATE TABLE dcd_cronograma_fisico_financeiro (
    id                              SERIAL PRIMARY KEY,
    empresa_id                      INTEGER NOT NULL,
    numero_contrato                 VARCHAR(20) NOT NULL,
    parcela                         VARCHAR(10),
    data_parcela                    DATE,
    percentual_etapa                NUMERIC(9,2),
    percentual_acumulado            NUMERIC(9,2),
    valor_compra_venda              NUMERIC(15,2),
    valor_fgts                      NUMERIC(15,2),
    valor_rp_mutuario                NUMERIC(15,2),
    valor_rp_aportado                NUMERIC(15,2),
    valor_desconto                  NUMERIC(15,2),
    valor_financiamento_mutuario    NUMERIC(15,2),
    valor_rp_construtora             NUMERIC(15,2),
    valor_financiamento_construtora NUMERIC(15,2),
    importado_em                    TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (empresa_id, numero_contrato)
      REFERENCES dcd_contratos (empresa_id, numero_contrato) ON DELETE CASCADE
);

CREATE INDEX idx_dcd_crono_ff_contrato ON dcd_cronograma_fisico_financeiro (empresa_id, numero_contrato);

CREATE TABLE dcd_cronograma_liberacao (
    id                          SERIAL PRIMARY KEY,
    empresa_id                  INTEGER NOT NULL,
    numero_contrato              VARCHAR(20) NOT NULL,
    parcela                      VARCHAR(10),
    data_parcela                 DATE,
    status                       VARCHAR(10),
    fgts                         NUMERIC(15,2),
    rp_mutuario                   NUMERIC(15,2),
    desconto                     NUMERIC(15,2),
    financiamento_mutuario       NUMERIC(15,2),
    aporte_construtora_ci        NUMERIC(15,2),
    aporte_terreno               NUMERIC(15,2),
    financiamento_construtora    NUMERIC(15,2),
    recomposicao_pj              NUMERIC(15,2),
    remuneracao                  NUMERIC(15,2),
    importado_em                 TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (empresa_id, numero_contrato)
      REFERENCES dcd_contratos (empresa_id, numero_contrato) ON DELETE CASCADE
);

CREATE INDEX idx_dcd_crono_lib_contrato ON dcd_cronograma_liberacao (empresa_id, numero_contrato);

CREATE TABLE extrato_empreendimentos (
    id                          SERIAL PRIMARY KEY,
    empresa_id                  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    contrato_empreendimento     VARCHAR(20) NOT NULL,
    nome_empreendimento         VARCHAR(255),
    entidade_organizadora       VARCHAR(255),
    cnpj_entidade_organizadora  VARCHAR(20),
    identificacao_empreendimento VARCHAR(30),
    apf                         VARCHAR(20),
    unidade_federacao           VARCHAR(2),
    municipio                   VARCHAR(120),
    arquivo_original            VARCHAR(255),
    arquivo_armazenado          VARCHAR(500),
    enviado_por_usuario_id      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    importado_em                TIMESTAMP DEFAULT NOW(),
    atualizado_em                TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, contrato_empreendimento)
);

CREATE TABLE extrato_unidades (
    id                            SERIAL PRIMARY KEY,
    empresa_id                    INTEGER NOT NULL,
    contrato_empreendimento       VARCHAR(20) NOT NULL,
    tipo_unidade                  VARCHAR(30),
    numero_contrato_unidade       VARCHAR(20) NOT NULL,
    nome_mutuario                 VARCHAR(255),
    cpf_cnpj_mutuario              VARCHAR(20),
    data_assinatura_contrato      DATE,
    data_inclusao_dados_registro_cri DATE,
    valor_financiamento           NUMERIC(15,2),
    valor_financiamento_terreno   NUMERIC(15,2),
    valor_desconto_subsidio_complementar NUMERIC(15,2),
    valor_fgts                    NUMERIC(15,2),
    valor_recursos_proprios       NUMERIC(15,2),
    valor_compra_venda            NUMERIC(15,2),
    valor_avaliacao_imovel        NUMERIC(15,2),
    fracao_ideal                  NUMERIC(15,6),
    data_inicio_atraso_obra       DATE,
    unidade_desligada             VARCHAR(5),
    importado_em                  TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (empresa_id, contrato_empreendimento)
      REFERENCES extrato_empreendimentos (empresa_id, contrato_empreendimento) ON DELETE CASCADE
);

CREATE INDEX idx_extrato_unidades_contrato ON extrato_unidades (empresa_id, contrato_empreendimento);

CREATE TABLE extrato_cronograma (
    id                       SERIAL PRIMARY KEY,
    empresa_id               INTEGER NOT NULL,
    contrato_empreendimento  VARCHAR(20) NOT NULL,
    data_evento              DATE,
    origem                   VARCHAR(60),
    evento                   VARCHAR(120),
    parcela                  VARCHAR(10),
    valor                    NUMERIC(15,2),
    importado_em             TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (empresa_id, contrato_empreendimento)
      REFERENCES extrato_empreendimentos (empresa_id, contrato_empreendimento) ON DELETE CASCADE
);

CREATE INDEX idx_extrato_cronograma_contrato ON extrato_cronograma (empresa_id, contrato_empreendimento);

CREATE TABLE extrato_proximos_eventos (
    id                       SERIAL PRIMARY KEY,
    empresa_id               INTEGER NOT NULL,
    contrato_empreendimento  VARCHAR(20) NOT NULL,
    data_evento              DATE,
    origem                   VARCHAR(60),
    evento                   VARCHAR(120),
    parcela                  VARCHAR(10),
    valor                    NUMERIC(15,2),
    importado_em             TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (empresa_id, contrato_empreendimento)
      REFERENCES extrato_empreendimentos (empresa_id, contrato_empreendimento) ON DELETE CASCADE
);

CREATE INDEX idx_extrato_proximos_eventos_contrato ON extrato_proximos_eventos (empresa_id, contrato_empreendimento);

CREATE TABLE curva_obras_calibragem_manual (
    id              SERIAL PRIMARY KEY,
    empresa_id      INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    sienge_id       INTEGER NOT NULL,
    ano             INTEGER NOT NULL,
    mes             INTEGER NOT NULL,
    avanco_mes      NUMERIC(9,2) NOT NULL,
    usuario_id      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em       TIMESTAMP DEFAULT NOW(),
    atualizado_em   TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, sienge_id, ano, mes)
);

CREATE INDEX idx_curva_calibragem_centro ON curva_obras_calibragem_manual (empresa_id, sienge_id);

-- Previsto (R$) da Curva de Vendas, editável manualmente pelo usuário apenas
-- para o mês atual e meses futuros. Mês sem ajuste aqui é tratado como 0.
CREATE TABLE curva_vendas_previsto_manual (
    id              SERIAL PRIMARY KEY,
    empresa_id      INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    sienge_id       INTEGER NOT NULL,
    ano             INTEGER NOT NULL,
    mes             INTEGER NOT NULL,
    valor_previsto  NUMERIC(18,2) NOT NULL,
    usuario_id      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em       TIMESTAMP DEFAULT NOW(),
    atualizado_em   TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, sienge_id, ano, mes)
);

CREATE INDEX idx_curva_vendas_previsto_centro ON curva_vendas_previsto_manual (empresa_id, sienge_id);

-- Unidades disponíveis "reservadas" para o Previsto de um mês específico da
-- Curva de Vendas (escolhidas na janela de unidades disponíveis). Uma unidade
-- só pode estar alocada a um único mês por vez (chave única sem ano/mes),
-- para não ser contada em dois meses ao mesmo tempo.
CREATE TABLE curva_vendas_previsto_unidades (
    id              SERIAL PRIMARY KEY,
    empresa_id      INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    sienge_id       INTEGER NOT NULL,
    ano             INTEGER NOT NULL,
    mes             INTEGER NOT NULL,
    sienge_unit_id  BIGINT NOT NULL,
    criado_em       TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, sienge_id, sienge_unit_id)
);

CREATE INDEX idx_curva_vendas_previsto_unidades_mes ON curva_vendas_previsto_unidades (empresa_id, sienge_id, ano, mes);

CREATE TABLE periodos (
    id                     SERIAL PRIMARY KEY,
    empresa_id             INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    data_inicio            DATE NOT NULL,
    data_fim               DATE NOT NULL,
    criado_por_usuario_id  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em              TIMESTAMP DEFAULT NOW(),
    atualizado_em          TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_periodos_empresa ON periodos (empresa_id);

-- Operações escolhidas para o período (ex.: CURVA_OBRAS, CURVA_VENDAS) — as
-- mesmas chaves usadas no menu Operações do frontend.
CREATE TABLE periodo_operacoes (
    id          SERIAL PRIMARY KEY,
    periodo_id  INTEGER NOT NULL REFERENCES periodos(id) ON DELETE CASCADE,
    operacao    VARCHAR(40) NOT NULL,
    UNIQUE (periodo_id, operacao)
);

-- Certificados digitais (.pfx) de uma empresa — uma empresa pode ter vários.
-- O arquivo em si fica no disco (backend/uploads/certificados/<empresaId>/...);
-- aqui só ficam os metadados e a senha criptografada (utils/crypto.js).
CREATE TABLE certificados_digitais (
    id                  SERIAL PRIMARY KEY,
    empresa_id          INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome                VARCHAR(255) NOT NULL,
    arquivo_original    VARCHAR(255) NOT NULL,
    arquivo_armazenado  VARCHAR(255) NOT NULL,
    senha_enc           TEXT NOT NULL,
    validade_ate        DATE,
    criado_em           TIMESTAMP DEFAULT NOW(),
    atualizado_em       TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_certificados_digitais_empresa ON certificados_digitais (empresa_id);

-- Estado de consulta NF-e/NFS-e por certificado (cada certificado = um CNPJ).
-- Guarda o último NSU de cada serviço para continuar de onde parou, e quando
-- foi a última consulta (usado para respeitar o limite de 1 consulta/hora por
-- CNPJ imposto pela Receita Federal).
CREATE TABLE espiao_certificado_estado (
    certificado_id      INTEGER PRIMARY KEY REFERENCES certificados_digitais(id) ON DELETE CASCADE,
    cnpj                 VARCHAR(14),
    ultima_consulta_em   TIMESTAMP,
    ultimo_nsu_nfe       VARCHAR(20) DEFAULT '000000000000000',
    ultimo_nsu_nfse      BIGINT DEFAULT 0,
    criado_em            TIMESTAMP DEFAULT NOW(),
    atualizado_em        TIMESTAMP DEFAULT NOW()
);

-- Notas fiscais (NF-e de produtos e NFS-e de serviços) encontradas para a
-- empresa. O XML de cada nota é salvo em disco (mesmo padrão de dcd/extrato).
CREATE TABLE espiao_notas (
    id                  SERIAL PRIMARY KEY,
    empresa_id          INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    -- RESTRICT (não SET NULL): excluir um certificado não pode nunca
    -- desvincular as notas já encontradas com ele — o cadastro de
    -- certificados só permite substituir, nunca excluir, por causa disso.
    certificado_id      INTEGER REFERENCES certificados_digitais(id) ON DELETE RESTRICT,
    tipo                VARCHAR(10) NOT NULL,
    chave_acesso        VARCHAR(60) NOT NULL,
    emissor              VARCHAR(255),
    destinatario         VARCHAR(255),
    data_emissao         TIMESTAMP,
    -- Número e série da nota (não a chave de acesso) — extraídos do XML
    -- (<nNF>/<serie> na NF-e, <nNFSe>/<serie> da DPS na NFS-e). Quando o
    -- documento é um resNFe (resumo) sem esses campos soltos, são derivados
    -- das posições fixas da própria chave de 44 dígitos.
    numero_nota          VARCHAR(20),
    serie_nota           VARCHAR(10),
    -- Valor da nota, tirado do XML ao salvar (ver
    -- espiao.service.js::extrairValorNota): NF-e = <vNF>; NFS-e = <vServ>
    -- (valor do serviço, bruto), ou <vLiq> na falta dele. Notas antigas
    -- foram preenchidas por backend/scripts/backfill-valor-notas.js.
    valor_total          NUMERIC(15, 2),
    arquivo_armazenado   VARCHAR(255),
    -- Atualizada quando chega um evento (resEvento/procEventoNFe da NF-e ou
    -- <evento> da NFS-e) referenciando esta nota — ex. "Cancelamento de
    -- NFS-e". Sempre reflete só a ÚLTIMA etapa; o histórico completo (toda
    -- etapa, uma linha cada) fica em espiao_notas_eventos.
    situacao             VARCHAR(100) NOT NULL DEFAULT 'Emitida',
    -- Classificação da situação em 3 grupos pra exibição (badge azul/
    -- vermelho/verde na tela): 'emitida' (nenhum evento ainda), 'cancelada'
    -- (a nota perdeu o valor fiscal — definitivo, nunca volta pra outra
    -- categoria mesmo com eventos posteriores, ver registrarEvento) e
    -- 'complementada' (qualquer outro evento — autorização de CT-e,
    -- registro de passagem, comprovante de entrega etc.).
    situacao_categoria   VARCHAR(20) NOT NULL DEFAULT 'emitida',
    -- Inativação manual (usuário marca notas e explica o motivo). Nota
    -- inativa some da tela comum e passa a aparecer só na tela de notas
    -- inativadas, com o log de quem inativou e por quê.
    inativa              BOOLEAN NOT NULL DEFAULT FALSE,
    inativada_por        INTEGER REFERENCES usuarios(id),
    inativada_em         TIMESTAMP,
    motivo_inativacao    TEXT,
    -- Ciência manual (usuário marca notas como já revisadas, sem inativar)
    -- — controla a aba "Cientes" da tela; NULL = ainda cai na aba "Novas".
    -- Diferente de `situacao` (evento oficial da Receita): ciência é uma
    -- marcação interna de quem já revisou a nota, não muda o status fiscal.
    ciente_por           INTEGER REFERENCES usuarios(id),
    ciente_em            TIMESTAMP,
    -- TRUE quando o XML salvo é só o resumo (resNFe) que a SEFAZ distribui
    -- pra quem não é o emitente — sem itens/produtos, sem valor de
    -- auditoria nenhum. Nota com apenas_resumo = TRUE fica escondida de
    -- toda listagem (ver espiao.service.js::montarFiltrosNotas e as
    -- funções list*) até a SEFAZ eventualmente distribuir a versão
    -- completa (procNFe/nfeProc) da mesma chave, que sobrescreve o XML e
    -- vira FALSE (ver salvarNota). NFS-e não tem esse conceito de resumo —
    -- sempre chega completa, então fica FALSE.
    apenas_resumo        BOOLEAN NOT NULL DEFAULT FALSE,
    criado_em            TIMESTAMP DEFAULT NOW(),
    -- CNPJ (ou CPF) do emitente e do destinatário/tomador, lidos do XML ao
    -- salvar (ver salvarNota). Notas antigas: backend/scripts/preencher-cnpjs-notas.js.
    cnpj_emitente        VARCHAR(14),
    cnpj_destinatario    VARCHAR(14),
    -- Última mudança de status (inativação, vínculo, evento fiscal) — mantida
    -- pelos gatilhos abaixo; base do filtro atualizadoDesde da API Horizon.
    atualizado_em        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (empresa_id, chave_acesso)
);

CREATE INDEX idx_espiao_notas_empresa ON espiao_notas (empresa_id, data_emissao);
CREATE INDEX idx_espiao_notas_inativa ON espiao_notas (empresa_id, inativa);
CREATE INDEX idx_espiao_notas_certificado_emissao ON espiao_notas (certificado_id, data_emissao);
CREATE INDEX idx_espiao_notas_atualizado ON espiao_notas (empresa_id, atualizado_em);

-- Histórico de etapas de cada nota do Espião — uma linha por evento
-- recebido (nunca sobrescreve, ao contrário de espiao_notas.situacao). A
-- 1ª linha de toda nota é sempre "Emitida" (criada junto com a nota, ver
-- espiao.service.js::salvarNota); as seguintes vêm de eventos reais da
-- SEFAZ/ADN (cancelamento, autorização de CT-e, registro de passagem
-- etc. — ver registrarEvento). Alimenta a janela de "histórico de etapas"
-- da tela.
CREATE TABLE espiao_notas_eventos (
    id            SERIAL PRIMARY KEY,
    nota_id       INTEGER NOT NULL REFERENCES espiao_notas(id) ON DELETE CASCADE,
    descricao     VARCHAR(255) NOT NULL,
    categoria     VARCHAR(20) NOT NULL,
    -- Data/hora do evento em si, extraída do XML da SEFAZ quando disponível
    -- (ver extrairEventoNfe/extrairEventoNfse) — null quando o tipo de
    -- evento não carrega essa tag; nesse caso a ordem de exibição usa `id`
    -- (ordem de chegada), não esta coluna.
    data_evento   TIMESTAMP,
    criado_em     TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_espiao_notas_eventos_nota ON espiao_notas_eventos (nota_id);

-- Agendamento de consulta automática — um por empresa do sistema (não por
-- certificado), para não criar centenas de rotinas quando a empresa tiver
-- muitos certificados. Quando a rotina dispara, ela varre todos os
-- certificados válidos daquela empresa.
CREATE TABLE espiao_agendamentos (
    empresa_id         INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    intervalo_horas    INTEGER NOT NULL,
    -- Controle do agendador (backend/src/modules/espiao-nfe-nfse/agendador.js):
    -- quando NOW() - ultima_execucao_em >= intervalo_horas, dispara a
    -- consulta automática dessa empresa (todos os certificados válidos).
    ultima_execucao_em TIMESTAMP,
    criado_em          TIMESTAMP DEFAULT NOW(),
    atualizado_em      TIMESTAMP DEFAULT NOW()
);

-- Aba "Configurações" do Espião NFe/NFSe — parâmetros por empresa. Por
-- enquanto só o código do documento do contas a pagar que identifica o
-- título de cada tipo de nota recebida: produto (NF-e) e serviço (NFS-e).
-- NULL = ainda não configurado. Guardado sempre em maiúsculas (ver
-- espiao.controller.js::configuracoesSchema).
CREATE TABLE espiao_configuracoes (
    empresa_id             INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    codigo_documento_nfe   VARCHAR(20),
    codigo_documento_nfse  VARCHAR(20),
    atualizado_por         INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em              TIMESTAMP DEFAULT NOW(),
    atualizado_em          TIMESTAMP DEFAULT NOW()
);

-- Vínculo entre uma nota recebida (Espião NFe/NFSe) e o título do contas a
-- pagar no Sienge (public/api/v1/bills) que corresponde a ela — 1 título por
-- nota (nota_id é a PK) e 1 nota por título dentro da empresa (UNIQUE), pra
-- ninguém conciliar o mesmo título com duas notas. Guarda um retrato do
-- título e do credor no momento do vínculo, pra listagem da tela não
-- depender de uma chamada ao Sienge a cada linha (ver
-- espiao-nfe-nfse/vinculo.service.js).
CREATE TABLE espiao_notas_vinculos (
    nota_id                  INTEGER PRIMARY KEY REFERENCES espiao_notas(id) ON DELETE CASCADE,
    empresa_id               INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    sienge_titulo_id         INTEGER NOT NULL,
    documento_identificacao  VARCHAR(10),
    documento_numero         VARCHAR(50),
    data_emissao             DATE,
    valor                    NUMERIC(15, 2),
    credor_id                INTEGER,
    credor_nome              VARCHAR(255),
    credor_documento         VARCHAR(20),
    vinculado_por            INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    vinculado_em             TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, sienge_titulo_id)
);

-- Monitor de Integrações (Integrações > Monitor de Integrações) — agenda e
-- executa as atualizações do sistema por empresa (ver
-- backend/src/modules/monitor-integracoes/rotinas.js pro catálogo de rotinas:
-- vinculação do Espião, contratos/reservas de Repasses CEF, base/clientes/
-- clusters da Gestão de Cobranças). Horário sempre de Brasília; frequência
-- diária, semanal (dia_semana 0=domingo..6=sábado) ou mensal (dia_mes; num
-- mês mais curto roda no último dia). ultima_agendada_em evita disparar 2x
-- no mesmo dia. Datas gravadas pelo relógio da aplicação (ver executor.js).
CREATE TABLE monitor_integracoes_agendamentos (
    empresa_id          INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    rotina              VARCHAR(40) NOT NULL,
    ativo               BOOLEAN NOT NULL DEFAULT TRUE,
    frequencia          VARCHAR(10) NOT NULL CHECK (frequencia IN ('diaria', 'semanal', 'mensal')),
    horario             TIME NOT NULL,
    dia_semana          SMALLINT CHECK (dia_semana BETWEEN 0 AND 6),
    dia_mes             SMALLINT CHECK (dia_mes BETWEEN 1 AND 31),
    ultima_agendada_em  TIMESTAMPTZ,
    atualizado_por      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em       TIMESTAMPTZ,
    PRIMARY KEY (empresa_id, rotina)
);

-- Histórico de execuções do monitor (manuais e agendadas). status:
-- executando | sucesso | erro | interrompida (servidor reiniciado no meio).
-- Parâmetros por empresa e rotina (ex.: dias retroativos do extrato) — migration 2026-10-16-monitor-parametros.sql.
CREATE TABLE monitor_integracoes_parametros (
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    rotina         VARCHAR(40) NOT NULL,
    parametros     JSONB NOT NULL DEFAULT '{}',
    atualizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em  TIMESTAMPTZ,
    PRIMARY KEY (empresa_id, rotina)
);

CREATE TABLE monitor_integracoes_execucoes (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    rotina         VARCHAR(40) NOT NULL,
    origem         VARCHAR(10) NOT NULL,
    status         VARCHAR(12) NOT NULL,
    iniciado_em    TIMESTAMPTZ NOT NULL,
    finalizado_em  TIMESTAMPTZ,
    resumo         TEXT,
    erro           TEXT,
    usuario_id     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL
);

CREATE INDEX idx_monitor_execucoes_empresa_rotina ON monitor_integracoes_execucoes (empresa_id, rotina, iniciado_em DESC);

-- Cache dos credores (fornecedores) do Sienge — public/api/v1/creditors/{id}
-- só devolve 1 credor por chamada, e a janela de vínculo do Espião precisa do
-- nome/CPF/CNPJ de centenas deles de uma vez. Guardado por tenant; renovado
-- quando fica velho (ver vinculo.service.js::DIAS_VALIDADE_CREDOR).
CREATE TABLE sienge_credores_cache (
    tenant         VARCHAR(100) NOT NULL,
    credor_id      INTEGER NOT NULL,
    nome           VARCHAR(255),
    documento      VARCHAR(20),
    atualizado_em  TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (tenant, credor_id)
);

-- Motor de Risco (Operações — Gestão de Cobranças) — parâmetros de contagem,
-- escalas/pesos dos indicadores e faixas de corte usados para classificar o
-- cliente em Bom pagador / Duvidoso / Mau pagador. Sempre versionado: cada
-- "Salvar nova versão" na tela INSERE uma linha nova aqui, nunca faz UPDATE
-- — por isso não tem atualizado_em/trigger, só criado_em. A versão de maior
-- número de cada empresa é a vigente; as demais ficam disponíveis só pra
-- consulta no combobox "Versão" da tela.
CREATE TABLE motor_risco_versoes (
    id                         SERIAL PRIMARY KEY,
    empresa_id                 INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    versao                     INTEGER NOT NULL,
    tolerancia_dias            INTEGER NOT NULL,
    janela_observacao_meses    INTEGER NOT NULL,
    gatilho_reincidencia_dias  INTEGER NOT NULL,
    minimo_parcelas            INTEGER NOT NULL,
    dia_recalculo              INTEGER NOT NULL,
    trava_subida_parcelas      INTEGER NOT NULL,
    -- Regra dura da régua de cobrança: qualquer parcela em aberto vencida há
    -- mais dias que este valor força o cliente pra Mau pagador na hora,
    -- ignorando o score (ver cobranca_clientes_clusters) — é o parâmetro que
    -- o pipeline real usa (o gatilho por protesto/acordo/execução planejado
    -- originalmente nunca foi implementado, pois o Sienge não fornece esse dado).
    dias_vencidos_regua_cobranca INTEGER NOT NULL,
    corte_bom_pagador          INTEGER NOT NULL,
    corte_pagador_duvidoso     INTEGER NOT NULL,
    criado_por_usuario_id      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em                  TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, versao)
);

CREATE INDEX idx_motor_risco_versoes_empresa ON motor_risco_versoes (empresa_id);

-- Escala (nota 0 = pior valor aceitável, nota 100 = valor ideal) e peso de
-- cada indicador do score, uma linha por indicador dentro de cada versão.
-- `indicador` é um dos 5 códigos fixos do motor (ver motorRisco.controller.js):
-- pct_em_dia, atraso_medio, maior_atraso, reincidencia, relacionamento.
CREATE TABLE motor_risco_indicadores (
    id         SERIAL PRIMARY KEY,
    versao_id  INTEGER NOT NULL REFERENCES motor_risco_versoes(id) ON DELETE CASCADE,
    indicador  VARCHAR(30) NOT NULL,
    nota_0     NUMERIC(10,2) NOT NULL,
    nota_100   NUMERIC(10,2) NOT NULL,
    peso       INTEGER NOT NULL,
    UNIQUE (versao_id, indicador)
);

-- Parcelas do contas a receber (endpoint bulk-data/v1/income do Sienge) —
-- base bruta usada pra clusterizar o cliente no Motor de Risco e, no
-- futuro, montar a régua de cobrança (Operações — Gestão de Cobranças).
-- Sincronização por empresa: cada "Sincronizar" apaga e reinsere tudo
-- daquela empresa (mesmo critério do sie_sales_contracts), identificando a
-- parcela por billId+installmentId dentro do tenant Sienge da empresa.
-- Campos achatados 1:1 com o nome do campo da API (camelCase -> snake_case),
-- sem coluna JSON — as listas aninhadas (categorias, recebimentos,
-- movimentos bancários, categorias do movimento) viram tabelas filhas
-- cascateadas por FK. O objeto `paymentTerm` (não é lista) entra achatado
-- direto nas duas colunas payment_term_*: a API devolve o campo da
-- descrição com o nome "descrition" (com esse erro de digitação mesmo,
-- confirmado testando a API ao vivo — o Swagger da documentação mostra
-- "description", mas não é isso que a API manda de verdade).
CREATE TABLE sie_income (
    bill_id                       BIGINT NOT NULL,
    installment_id                BIGINT NOT NULL,
    empresa_id                    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    company_id                    BIGINT,
    company_name                  VARCHAR(255),
    business_area_id              BIGINT,
    business_area_name            VARCHAR(255),
    project_id                    BIGINT,
    project_name                  VARCHAR(255),
    group_company_id              BIGINT,
    group_company_name            VARCHAR(255),
    holding_id                    BIGINT,
    holding_name                  VARCHAR(255),
    subsidiary_id                 BIGINT,
    subsidiary_name               VARCHAR(255),
    business_type_id              BIGINT,
    business_type_name            VARCHAR(255),
    client_id                     BIGINT,
    client_name                   VARCHAR(255),
    document_identification_id    VARCHAR(50),
    document_identification_name  VARCHAR(255),
    document_number               VARCHAR(100),
    document_forecast             VARCHAR(20),
    origin_id                     VARCHAR(50),
    original_amount               NUMERIC(18,2),
    discount_amount                NUMERIC(18,2),
    tax_amount                     NUMERIC(18,2),
    indexer_id                     BIGINT,
    indexer_name                   VARCHAR(255),
    due_date                       DATE,
    issue_date                     DATE,
    bill_date                      DATE,
    installment_base_date          DATE,
    balance_amount                 NUMERIC(18,2),
    corrected_balance_amount       NUMERIC(18,2),
    periodicity_type               VARCHAR(50),
    embedded_interest_amount       NUMERIC(18,2),
    interest_type                  VARCHAR(50),
    interest_rate                  NUMERIC(10,4),
    correction_type                VARCHAR(50),
    -- Vem como "string" solto na API (não como data formatada, diferente de
    -- due_date/issue_date/etc.) — guardado como texto de propósito.
    interest_base_date             VARCHAR(20),
    defaulter_situation            VARCHAR(50),
    sub_judicie                    VARCHAR(10),
    main_unit                      VARCHAR(100),
    installment_number             VARCHAR(20),
    payment_term_id                VARCHAR(50),
    payment_term_description       VARCHAR(255),
    bearer_id                      BIGINT,
    criado_em                      TIMESTAMP DEFAULT NOW(),
    atualizado_em                  TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (bill_id, installment_id, empresa_id)
);

CREATE INDEX idx_sie_income_empresa ON sie_income (empresa_id);
CREATE INDEX idx_sie_income_client ON sie_income (empresa_id, client_id);
CREATE INDEX idx_sie_income_due_date ON sie_income (empresa_id, due_date);
CREATE INDEX idx_sie_income_defaulter ON sie_income (empresa_id, defaulter_situation);

-- Rateio por categoria financeira/centro de custo (receiptsCategories) de
-- cada parcela — uma parcela pode ratear entre mais de um.
CREATE TABLE sie_income_categorias (
    id                          SERIAL PRIMARY KEY,
    bill_id                     BIGINT NOT NULL,
    installment_id              BIGINT NOT NULL,
    empresa_id                  INTEGER NOT NULL,
    business_type_id            BIGINT,
    business_type_name          VARCHAR(255),
    business_area_id            BIGINT,
    business_area_name          VARCHAR(255),
    cost_center_id               BIGINT,
    cost_center_name             VARCHAR(255),
    financial_category_id        VARCHAR(50),
    financial_category_name      VARCHAR(255),
    financial_category_reducer   VARCHAR(20),
    financial_category_type      VARCHAR(50),
    financial_category_rate      NUMERIC(10,4),
    project_id                   BIGINT,
    project_name                 VARCHAR(255),
    FOREIGN KEY (bill_id, installment_id, empresa_id)
        REFERENCES sie_income (bill_id, installment_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_income_categorias_parcela ON sie_income_categorias (bill_id, installment_id, empresa_id);

-- Recebimentos (receipts) já baixados/quitados de cada parcela — o
-- histórico real de pagamento (valor pago, data do pagamento) que alimenta
-- o cálculo de atraso/pontualidade do Motor de Risco.
CREATE TABLE sie_income_recebimentos (
    id                           SERIAL PRIMARY KEY,
    bill_id                      BIGINT NOT NULL,
    installment_id               BIGINT NOT NULL,
    empresa_id                   INTEGER NOT NULL,
    operation_type_id             BIGINT,
    operation_type_name           VARCHAR(255),
    gross_amount                  NUMERIC(18,2),
    monetary_correction_amount    NUMERIC(18,2),
    interest_amount                NUMERIC(18,2),
    fine_amount                    NUMERIC(18,2),
    discount_amount                NUMERIC(18,2),
    tax_amount                     NUMERIC(18,2),
    net_amount                     NUMERIC(18,2),
    addition_amount                NUMERIC(18,2),
    insurance_amount               NUMERIC(18,2),
    due_adm_amount                 NUMERIC(18,2),
    calculation_date                DATE,
    payment_date                    DATE,
    -- Não está no exemplo do Swagger da API, mas a resposta real devolve
    -- (testado ao vivo) — mantido por fidelidade 1:1 com o que a API manda.
    credit_date                     DATE,
    account_company_id              BIGINT,
    account_number                  VARCHAR(50),
    account_type                    VARCHAR(50),
    sequencial_number                INTEGER,
    indexer_id                       BIGINT,
    embedded_interest_amount         NUMERIC(18,2),
    pro_rata                         NUMERIC(10,4),
    FOREIGN KEY (bill_id, installment_id, empresa_id)
        REFERENCES sie_income (bill_id, installment_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_income_recebimentos_parcela ON sie_income_recebimentos (bill_id, installment_id, empresa_id);
CREATE INDEX idx_sie_income_recebimentos_pagamento ON sie_income_recebimentos (empresa_id, payment_date);

-- Movimentos bancários (bankMovements) de cada recebimento — a baixa em si,
-- com o valor de fato movimentado na conta.
CREATE TABLE sie_income_recebimentos_movimentos (
    id                  SERIAL PRIMARY KEY,
    recebimento_id       INTEGER NOT NULL REFERENCES sie_income_recebimentos(id) ON DELETE CASCADE,
    -- Id do movimento no Sienge — guardado só por fidelidade com a API (é o
    -- mesmo valor que aparece em bank_movement_id nas categorias abaixo);
    -- quem garante unicidade/integridade aqui é o id (SERIAL) da própria linha.
    bank_movement_id      BIGINT,
    bank_movement_date     DATE,
    sequencial_number       INTEGER,
    amount                   NUMERIC(18,2),
    historic_id              BIGINT,
    historic_name            VARCHAR(255),
    operation_id             BIGINT,
    operation_name           VARCHAR(255),
    operation_type           VARCHAR(50),
    reconcile                VARCHAR(10),
    corrected_amount         NUMERIC(18,2),
    origin_id                VARCHAR(50)
);

CREATE INDEX idx_sie_income_recebimentos_movimentos_recebimento
    ON sie_income_recebimentos_movimentos (recebimento_id);

-- Rateio por categoria financeira do movimento bancário (financialCategories
-- dentro de bankMovements) — mesmo formato de sie_income_categorias (a API
-- devolve os mesmos campos aqui também, não só o subconjunto do Swagger),
-- só que na baixa, mais bank_movement_id por fidelidade com a API.
CREATE TABLE sie_income_recebimentos_movimentos_categorias (
    id                          SERIAL PRIMARY KEY,
    movimento_id                 INTEGER NOT NULL REFERENCES sie_income_recebimentos_movimentos(id) ON DELETE CASCADE,
    business_type_id             BIGINT,
    business_type_name           VARCHAR(255),
    business_area_id             BIGINT,
    business_area_name           VARCHAR(255),
    cost_center_id                BIGINT,
    cost_center_name              VARCHAR(255),
    financial_category_id         VARCHAR(50),
    financial_category_name       VARCHAR(255),
    financial_category_reducer    VARCHAR(20),
    financial_category_type       VARCHAR(50),
    financial_category_rate       NUMERIC(10,4),
    project_id                    BIGINT,
    project_name                  VARCHAR(255),
    bank_movement_id              BIGINT
);

CREATE INDEX idx_sie_income_recebimentos_movimentos_categorias_movimento
    ON sie_income_recebimentos_movimentos_categorias (movimento_id);

-- Parcelas do contas a pagar (endpoint bulk-data/v1/outcome do Sienge) — base do Aging a pagar
-- do DFC Construtoras. Mesmo padrão do sie_income (apaga e reinsere tudo da empresa a cada
-- sincronização; listas aninhadas em tabelas filhas) — ver
-- database/migrations/2026-10-14-sie-outcome.sql.
CREATE TABLE sie_outcome (
    bill_id                       BIGINT NOT NULL,
    installment_id                BIGINT NOT NULL,
    empresa_id                    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    company_id                    BIGINT,
    company_name                  VARCHAR(255),
    business_area_id              BIGINT,
    business_area_name            VARCHAR(255),
    project_id                    BIGINT,
    project_name                  VARCHAR(255),
    group_company_id              BIGINT,
    group_company_name            VARCHAR(255),
    holding_id                    BIGINT,
    holding_name                  VARCHAR(255),
    subsidiary_id                 BIGINT,
    subsidiary_name               VARCHAR(255),
    business_type_id              BIGINT,
    business_type_name            VARCHAR(255),
    creditor_id                   BIGINT,
    creditor_name                 VARCHAR(255),
    document_identification_id    VARCHAR(50),
    document_identification_name  VARCHAR(255),
    document_number               VARCHAR(100),
    forecast_document             VARCHAR(20),
    consistency_status            VARCHAR(50),
    origin_id                     VARCHAR(50),
    original_amount               NUMERIC(18,2),
    discount_amount               NUMERIC(18,2),
    tax_amount                    NUMERIC(18,2),
    indexer_id                    BIGINT,
    indexer_name                  VARCHAR(255),
    due_date                      DATE,
    issue_date                    DATE,
    installment_base_date         DATE,
    balance_amount                NUMERIC(18,2),
    corrected_balance_amount      NUMERIC(18,2),
    authorization_status          VARCHAR(50),
    bill_date                     DATE,
    registered_user_id            VARCHAR(100),
    registered_by                 VARCHAR(255),
    registered_date               TIMESTAMPTZ,
    criado_em                     TIMESTAMP DEFAULT NOW(),
    atualizado_em                 TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (bill_id, installment_id, empresa_id)
);

CREATE INDEX idx_sie_outcome_empresa ON sie_outcome (empresa_id);
CREATE INDEX idx_sie_outcome_creditor ON sie_outcome (empresa_id, creditor_id);
CREATE INDEX idx_sie_outcome_due_date ON sie_outcome (empresa_id, due_date);

-- Rateio por categoria financeira/centro de custo (paymentsCategories) de cada parcela.
CREATE TABLE sie_outcome_categorias (
    id                          SERIAL PRIMARY KEY,
    bill_id                     BIGINT NOT NULL,
    installment_id              BIGINT NOT NULL,
    empresa_id                  INTEGER NOT NULL,
    cost_center_id              BIGINT,
    cost_center_name            VARCHAR(255),
    project_id                  BIGINT,
    project_name                VARCHAR(255),
    financial_category_id       VARCHAR(50),
    financial_category_name     VARCHAR(255),
    financial_category_reducer  VARCHAR(20),
    financial_category_type     VARCHAR(50),
    financial_category_rate     NUMERIC(10,4),
    FOREIGN KEY (bill_id, installment_id, empresa_id)
        REFERENCES sie_outcome (bill_id, installment_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_outcome_categorias_parcela ON sie_outcome_categorias (bill_id, installment_id, empresa_id);
CREATE INDEX idx_sie_outcome_categorias_centro ON sie_outcome_categorias (empresa_id, cost_center_id, financial_category_id);

-- Rateio por departamento (departamentsCosts — "departaments" é o nome real do campo na API).
CREATE TABLE sie_outcome_departamentos (
    id                 SERIAL PRIMARY KEY,
    bill_id            BIGINT NOT NULL,
    installment_id     BIGINT NOT NULL,
    empresa_id         INTEGER NOT NULL,
    departament_id     BIGINT,
    departament_name   VARCHAR(255),
    rate               NUMERIC(10,4),
    FOREIGN KEY (bill_id, installment_id, empresa_id)
        REFERENCES sie_outcome (bill_id, installment_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_outcome_departamentos_parcela ON sie_outcome_departamentos (bill_id, installment_id, empresa_id);

-- Apropriação por obra / unidade / item de orçamento (buildingsCosts).
CREATE TABLE sie_outcome_obras (
    id                           SERIAL PRIMARY KEY,
    bill_id                      BIGINT NOT NULL,
    installment_id               BIGINT NOT NULL,
    empresa_id                   INTEGER NOT NULL,
    building_id                  BIGINT,
    building_name                VARCHAR(255),
    building_unit_id             BIGINT,
    building_unit_name           VARCHAR(255),
    cost_estimation_sheet_id     VARCHAR(100),
    cost_estimation_sheet_name   VARCHAR(255),
    rate                         NUMERIC(10,4),
    FOREIGN KEY (bill_id, installment_id, empresa_id)
        REFERENCES sie_outcome (bill_id, installment_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_outcome_obras_parcela ON sie_outcome_obras (bill_id, installment_id, empresa_id);

-- Pagamentos (payments) já baixados de cada parcela.
CREATE TABLE sie_outcome_pagamentos (
    id                           SERIAL PRIMARY KEY,
    bill_id                      BIGINT NOT NULL,
    installment_id               BIGINT NOT NULL,
    empresa_id                   INTEGER NOT NULL,
    operation_type_id            BIGINT,
    operation_type_name          VARCHAR(255),
    gross_amount                 NUMERIC(18,2),
    monetary_correction_amount   NUMERIC(18,2),
    interest_amount              NUMERIC(18,2),
    fine_amount                  NUMERIC(18,2),
    discount_amount              NUMERIC(18,2),
    tax_amount                   NUMERIC(18,2),
    net_amount                   NUMERIC(18,2),
    calculation_date             DATE,
    payment_date                 DATE,
    sequencial_number            INTEGER,
    corrected_net_amount         NUMERIC(18,2),
    payment_authentication       VARCHAR(255),
    FOREIGN KEY (bill_id, installment_id, empresa_id)
        REFERENCES sie_outcome (bill_id, installment_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_outcome_pagamentos_parcela ON sie_outcome_pagamentos (bill_id, installment_id, empresa_id);
CREATE INDEX idx_sie_outcome_pagamentos_pagamento ON sie_outcome_pagamentos (empresa_id, payment_date);

-- Movimentos bancários (bankMovements) de cada pagamento. Aqui a conta (accountCompanyId,
-- accountNumber, accountType) vem no movimento, não no pagamento como no income.
CREATE TABLE sie_outcome_pagamentos_movimentos (
    id                   SERIAL PRIMARY KEY,
    pagamento_id         INTEGER NOT NULL REFERENCES sie_outcome_pagamentos(id) ON DELETE CASCADE,
    account_company_id   BIGINT,
    account_number       VARCHAR(50),
    account_type         VARCHAR(50),
    bank_movement_date   DATE,
    sequencial_number    INTEGER,
    -- Id do movimento no Sienge (fidelidade com a API) — a linha é identificada pelo id (SERIAL).
    bank_movement_id     BIGINT,
    amount               NUMERIC(18,2),
    historic_id          BIGINT,
    historic_name        VARCHAR(255),
    operation_id         BIGINT,
    operation_name       VARCHAR(255),
    operation_type       VARCHAR(50),
    reconcile            VARCHAR(10),
    origin_id            VARCHAR(50)
);

CREATE INDEX idx_sie_outcome_pagamentos_movimentos_pagamento
    ON sie_outcome_pagamentos_movimentos (pagamento_id);

-- Rateio por categoria financeira do movimento bancário (paymentCategories dentro de bankMovements).
CREATE TABLE sie_outcome_pagamentos_movimentos_categorias (
    id                          SERIAL PRIMARY KEY,
    movimento_id                INTEGER NOT NULL REFERENCES sie_outcome_pagamentos_movimentos(id) ON DELETE CASCADE,
    cost_center_id              BIGINT,
    -- Não está no exemplo da documentação, mas a resposta real devolve (visto ao vivo).
    cost_center_name            VARCHAR(255),
    financial_category_id       VARCHAR(50),
    financial_category_name     VARCHAR(255),
    financial_category_reducer  VARCHAR(20),
    financial_category_type     VARCHAR(50),
    financial_category_rate     NUMERIC(10,4),
    bank_movement_id            BIGINT
);

CREATE INDEX idx_sie_outcome_pagamentos_movimentos_categorias_movimento
    ON sie_outcome_pagamentos_movimentos_categorias (movimento_id);

-- Autorizações (authorizations) da parcela. authorizationDate vem como "string" solto na API —
-- guardado como texto, como o interest_base_date do income.
CREATE TABLE sie_outcome_autorizacoes (
    id                        SERIAL PRIMARY KEY,
    bill_id                   BIGINT NOT NULL,
    installment_id            BIGINT NOT NULL,
    empresa_id                INTEGER NOT NULL,
    authorization_user_id     VARCHAR(100),
    authorization_user_name   VARCHAR(255),
    authorization_date        VARCHAR(50),
    is_last_to_authorize      VARCHAR(10),
    FOREIGN KEY (bill_id, installment_id, empresa_id)
        REFERENCES sie_outcome (bill_id, installment_id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_outcome_autorizacoes_parcela ON sie_outcome_autorizacoes (bill_id, installment_id, empresa_id);

-- Orçamento Empresarial (endpoint bulk-data/v1/business-budget do Sienge) — base do cronograma
-- de desembolso das naturezas "SIENGE - EMPRESARIAL DESEMBOLSO" no DFC Construtoras. Mesmo padrão
-- do sie_income / sie_outcome — ver database/migrations/2026-10-14-sie-business-budget.sql.
-- Um orçamento (uma versão dele). A mesma `id` pode vir em várias versões — por isso a linha tem
-- id próprio (registro_id). As datas vêm como texto solto na API — guardadas como vieram.
CREATE TABLE sie_business_budget (
    registro_id          SERIAL PRIMARY KEY,
    empresa_id           INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    id                   BIGINT,
    start_date           VARCHAR(30),
    end_date             VARCHAR(30),
    base_date            VARCHAR(30),
    description          VARCHAR(500),
    budget_type          VARCHAR(100),
    vision               VARCHAR(100),
    company_id           BIGINT,
    company_name         VARCHAR(255),
    cost_center_id       BIGINT,
    cost_center_name     VARCHAR(255),
    department_id        BIGINT,
    department_name      VARCHAR(255),
    version_number       INTEGER,
    version_description  VARCHAR(500),
    api_error            TEXT,             -- campo "api-error" da API
    criado_em            TIMESTAMP DEFAULT NOW(),
    atualizado_em        TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_sie_business_budget_empresa ON sie_business_budget (empresa_id, cost_center_id);
CREATE INDEX idx_sie_business_budget_versao ON sie_business_budget (empresa_id, id, version_number);

-- Naturezas financeiras orçadas (paymentCategories) de cada orçamento.
CREATE TABLE sie_business_budget_categorias (
    categoria_id   SERIAL PRIMARY KEY,
    registro_id    INTEGER NOT NULL REFERENCES sie_business_budget(registro_id) ON DELETE CASCADE,
    id             VARCHAR(50),       -- a natureza (código do plano financeiro)
    description    VARCHAR(255),
    type           VARCHAR(50),
    notes          TEXT
);

CREATE INDEX idx_sie_business_budget_categorias_registro ON sie_business_budget_categorias (registro_id);

-- Valor orçado mês a mês (interval) de cada natureza. `month_year` como veio da API; `mes` é o
-- primeiro dia daquele mês, lido dele na gravação (null se o formato não for reconhecido).
CREATE TABLE sie_business_budget_valores (
    valor_id       SERIAL PRIMARY KEY,
    categoria_id   INTEGER NOT NULL REFERENCES sie_business_budget_categorias(categoria_id) ON DELETE CASCADE,
    month_year     VARCHAR(20),
    mes            DATE,
    total_price    NUMERIC(18,2)
);

CREATE INDEX idx_sie_business_budget_valores_categoria ON sie_business_budget_valores (categoria_id);

-- Extrato das contas bancárias (endpoint v1/accounts-statements do Sienge), só das contas com
-- "Projeta DFC" — base do Saldo Inicial do fluxo de caixa do DFC Construtoras. Ver
-- database/migrations/2026-10-14-sie-extrato-contas.sql.
CREATE TABLE sie_extrato_contas (
    registro_id            SERIAL PRIMARY KEY,
    empresa_id             INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    company_id             INTEGER NOT NULL,
    numero_conta           VARCHAR(20) NOT NULL,
    id                     BIGINT,
    value                  NUMERIC(18,2),
    date                   DATE,
    document_number        VARCHAR(100),
    description            VARCHAR(500),
    document_id            VARCHAR(50),
    type                   VARCHAR(30),
    reconciliation_date    DATE,
    bill_id                BIGINT,
    installment_number     INTEGER,
    statement_origin       VARCHAR(30),
    statement_type         VARCHAR(100),
    statement_type_notes   VARCHAR(500),
    budget_categories      JSONB,
    criado_em              TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (numero_conta, empresa_id, company_id)
        REFERENCES contas_bancarias_sienge (numero_conta, empresa_id, company_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_extrato_contas_conta ON sie_extrato_contas (empresa_id, company_id, numero_conta, date);

-- Quando cada conta foi buscada por último (e quantos lançamentos vieram) — situação na tela.
CREATE TABLE sie_extrato_contas_sincronizacoes (
    empresa_id      INTEGER NOT NULL,
    company_id      INTEGER NOT NULL,
    numero_conta    VARCHAR(20) NOT NULL,
    data_ate        DATE NOT NULL,          -- endDate usado na busca
    lancamentos     INTEGER NOT NULL,
    sincronizado_em TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (empresa_id, company_id, numero_conta),
    FOREIGN KEY (numero_conta, empresa_id, company_id)
        REFERENCES contas_bancarias_sienge (numero_conta, empresa_id, company_id) ON DELETE CASCADE
);

-- Extrato das contas achatado por rateio (centro × natureza) — base do Realizado do fluxo de caixa.
-- Ver database/migrations/2026-10-14-sie-extrato-contas-rateio.sql.
CREATE TABLE sie_extrato_contas_rateio (
    id             BIGSERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL,
    registro_id    INTEGER NOT NULL REFERENCES sie_extrato_contas(registro_id) ON DELETE CASCADE,
    company_id     INTEGER NOT NULL,
    numero_conta   VARCHAR(20) NOT NULL,
    data           DATE,
    mes            DATE,                    -- 1º dia do mês do lançamento
    centro_id      INTEGER,                 -- centro de custo (null = sem rateio)
    natureza_id    INTEGER,                 -- natureza financeira = conta do plano (null = sem natureza)
    percentual     NUMERIC(12,8) NOT NULL,
    valor          NUMERIC(20,6) NOT NULL   -- com sinal: entrada (Income) +, saída (Expense) −; 6 casas pra a soma do rateio bater com o lançamento
);

CREATE INDEX idx_sie_extrato_contas_rateio_mes ON sie_extrato_contas_rateio (empresa_id, mes);
CREATE INDEX idx_sie_extrato_contas_rateio_conta ON sie_extrato_contas_rateio (empresa_id, company_id, numero_conta);

-- Clientes (customers) do Sienge — public/api/v1/customers, diferente da
-- bulk-data do income (essa aqui pagina de verdade por limit/offset, ver
-- customersSienge-api.client.js). Mesmo padrão de sie_income: grava o
-- empresa_id de quem sincronizou, apaga tudo da empresa e reinsere inteiro
-- a cada "Atualizar Clientes" (ver customersSienge.service.js::sincronizar).
CREATE TABLE sie_customers (
    id                              BIGINT NOT NULL,
    empresa_id                      INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    person_type                     VARCHAR(20),
    foreigner                       VARCHAR(5),
    international_id                VARCHAR(60),
    -- created_at/modified_at* vêm como texto solto na API (não como data
    -- formatada) — guardados como texto de propósito, mesmo critério de
    -- interest_base_date em sie_income.
    created_at                      VARCHAR(40),
    modified_at                     VARCHAR(40),
    modified_at_date_time           VARCHAR(40),
    issuing_body                    VARCHAR(60),
    name                            VARCHAR(255),
    social_name                     VARCHAR(255),
    email                           VARCHAR(255),
    birth_date                      VARCHAR(20),
    birth_place                     VARCHAR(120),
    civil_status                    VARCHAR(40),
    cpf                             VARCHAR(20),
    father_name                     VARCHAR(255),
    mother_name                     VARCHAR(255),
    sex                             VARCHAR(20),
    issue_date_identity_card        VARCHAR(20),
    matrimonial_regime              VARCHAR(60),
    marriage_date                   VARCHAR(20),
    nationality                     VARCHAR(60),
    number_identity_card            VARCHAR(40),
    profession                      VARCHAR(120),
    mailing_address                 VARCHAR(5),
    license_number                  VARCHAR(40),
    license_issuing_body            VARCHAR(60),
    license_issue_date              VARCHAR(20),
    city_registration_number        VARCHAR(60),
    cnae_number                     VARCHAR(20),
    cnpj                            VARCHAR(20),
    contact_name                    VARCHAR(255),
    crea_number                     VARCHAR(40),
    establishment_date              VARCHAR(20),
    fantasy_name                    VARCHAR(255),
    note                            TEXT,
    site                            VARCHAR(255),
    share_capital                   NUMERIC(18,2),
    state_registration_number       VARCHAR(60),
    technical_manager               VARCHAR(255),
    client_type                     VARCHAR(60),
    activity_id                     BIGINT,
    activity_description            VARCHAR(255),
    government_entity_id            BIGINT,
    government_entity_description   VARCHAR(255),
    criado_em                       TIMESTAMP DEFAULT NOW(),
    atualizado_em                   TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (id, empresa_id)
);

CREATE INDEX idx_sie_customers_empresa ON sie_customers (empresa_id);
CREATE INDEX idx_sie_customers_cpf_cnpj ON sie_customers (empresa_id, cpf, cnpj);

-- Subtipos do cliente (subTypes[]) — ex.: comprador, fiador, procurador.
CREATE TABLE sie_customers_sub_types (
    id             SERIAL PRIMARY KEY,
    customer_id    BIGINT NOT NULL,
    empresa_id     INTEGER NOT NULL,
    sub_type_id    BIGINT,
    description    VARCHAR(255),
    FOREIGN KEY (customer_id, empresa_id) REFERENCES sie_customers (id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_customers_sub_types_cliente ON sie_customers_sub_types (customer_id, empresa_id);

-- Telefones do cliente (phones[], nível raiz — diferente dos telefones do
-- procurador, ver sie_customers_procurator_phones abaixo).
CREATE TABLE sie_customers_phones (
    id             SERIAL PRIMARY KEY,
    customer_id    BIGINT NOT NULL,
    empresa_id     INTEGER NOT NULL,
    number         VARCHAR(40),
    main           BOOLEAN,
    type           VARCHAR(60),
    note           VARCHAR(255),
    idd            VARCHAR(10),
    FOREIGN KEY (customer_id, empresa_id) REFERENCES sie_customers (id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_customers_phones_cliente ON sie_customers_phones (customer_id, empresa_id);

-- Endereços do cliente (addresses[], nível raiz).
CREATE TABLE sie_customers_addresses (
    id              SERIAL PRIMARY KEY,
    customer_id     BIGINT NOT NULL,
    empresa_id      INTEGER NOT NULL,
    type            VARCHAR(60),
    street_name     VARCHAR(255),
    number          VARCHAR(20),
    complement      VARCHAR(255),
    neighborhood    VARCHAR(120),
    city_id         BIGINT,
    city            VARCHAR(120),
    state           VARCHAR(10),
    zip_code        VARCHAR(20),
    mail            BOOLEAN,
    FOREIGN KEY (customer_id, empresa_id) REFERENCES sie_customers (id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_customers_addresses_cliente ON sie_customers_addresses (customer_id, empresa_id);

-- Agentes vinculados ao cliente (agents[] — a API só devolve o id).
CREATE TABLE sie_customers_agents (
    id             SERIAL PRIMARY KEY,
    customer_id    BIGINT NOT NULL,
    empresa_id     INTEGER NOT NULL,
    agent_id       BIGINT,
    FOREIGN KEY (customer_id, empresa_id) REFERENCES sie_customers (id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_customers_agents_cliente ON sie_customers_agents (customer_id, empresa_id);

-- Renda familiar declarada (familyIncome[]) — usado em financiamento de
-- imóvel, quando aplicável.
CREATE TABLE sie_customers_family_income (
    id             SERIAL PRIMARY KEY,
    customer_id    BIGINT NOT NULL,
    empresa_id     INTEGER NOT NULL,
    kins_name      VARCHAR(255),
    kinship        VARCHAR(120),
    income_value   NUMERIC(18,2),
    observation    VARCHAR(255),
    FOREIGN KEY (customer_id, empresa_id) REFERENCES sie_customers (id, empresa_id) ON DELETE CASCADE
);

CREATE INDEX idx_sie_customers_family_income_cliente ON sie_customers_family_income (customer_id, empresa_id);

-- Procurador do cliente (procurators — objeto único na API, não lista; 1
-- linha por cliente quando existir). `proxy_*` é o sub-objeto `proxy`
-- (dados da procuração) achatado com prefixo.
CREATE TABLE sie_customers_procurators (
    id                     SERIAL PRIMARY KEY,
    customer_id            BIGINT NOT NULL,
    empresa_id             INTEGER NOT NULL,
    cpf                    VARCHAR(20),
    email                  VARCHAR(255),
    name                   VARCHAR(255),
    profession             VARCHAR(120),
    civil_status           VARCHAR(40),
    nationality            VARCHAR(60),
    number_identity_card   VARCHAR(40),
    proxy_book             VARCHAR(40),
    proxy_date             VARCHAR(20),
    proxy_expiration_date  VARCHAR(20),
    proxy_district         VARCHAR(120),
    proxy_registry         VARCHAR(120),
    proxy_sheet            VARCHAR(40),
    FOREIGN KEY (customer_id, empresa_id) REFERENCES sie_customers (id, empresa_id) ON DELETE CASCADE,
    UNIQUE (customer_id, empresa_id)
);

-- Endereços do procurador (procurators.addresses[] — sem cityId/mail,
-- diferente do endereço raiz do cliente).
CREATE TABLE sie_customers_procurator_addresses (
    id              SERIAL PRIMARY KEY,
    procurator_id   INTEGER NOT NULL REFERENCES sie_customers_procurators (id) ON DELETE CASCADE,
    type            VARCHAR(60),
    street_name     VARCHAR(255),
    number          VARCHAR(20),
    complement      VARCHAR(255),
    neighborhood    VARCHAR(120),
    city            VARCHAR(120),
    state           VARCHAR(10),
    zip_code        VARCHAR(20)
);

CREATE INDEX idx_sie_customers_procurator_addresses_procurador
    ON sie_customers_procurator_addresses (procurator_id);

-- Telefones do procurador (procurators.phones[]).
CREATE TABLE sie_customers_procurator_phones (
    id              SERIAL PRIMARY KEY,
    procurator_id   INTEGER NOT NULL REFERENCES sie_customers_procurators (id) ON DELETE CASCADE,
    number          VARCHAR(40),
    main            BOOLEAN,
    type            VARCHAR(60),
    note            VARCHAR(255),
    idd             VARCHAR(10)
);

CREATE INDEX idx_sie_customers_procurator_phones_procurador
    ON sie_customers_procurator_phones (procurator_id);

-- Cônjuge do cliente (spouse — objeto único na API; o endereço dele
-- (spouse.addresses) também é um objeto único, não lista, por isso vem
-- achatado aqui mesmo com prefixo `endereco_`, sem tabela filha própria.
CREATE TABLE sie_customers_spouse (
    id                        SERIAL PRIMARY KEY,
    customer_id               BIGINT NOT NULL,
    empresa_id                INTEGER NOT NULL,
    cpf                       VARCHAR(20),
    name                      VARCHAR(255),
    email                     VARCHAR(255),
    sex                       VARCHAR(20),
    foreigner                 VARCHAR(5),
    international_id          VARCHAR(60),
    civil_status              VARCHAR(40),
    birth_date                VARCHAR(20),
    number_identity_card      VARCHAR(40),
    issue_date_identity_card  VARCHAR(20),
    profession                VARCHAR(120),
    nationality               VARCHAR(60),
    birth_place               VARCHAR(120),
    father_name               VARCHAR(255),
    mother_name               VARCHAR(255),
    cellphone_number          VARCHAR(40),
    business_phone            VARCHAR(40),
    company                   VARCHAR(255),
    endereco_city             VARCHAR(120),
    endereco_complement       VARCHAR(255),
    endereco_neighborhood     VARCHAR(120),
    endereco_number           VARCHAR(20),
    endereco_street_name      VARCHAR(255),
    endereco_zip_code         VARCHAR(20),
    FOREIGN KEY (customer_id, empresa_id) REFERENCES sie_customers (id, empresa_id) ON DELETE CASCADE,
    UNIQUE (customer_id, empresa_id)
);

-- Flag "Comunicar" da aba Clientes — SEM FK pra sie_customers de propósito:
-- essa tabela apaga e reinsere tudo a cada "Atualizar clientes" (ver
-- customers.service.js::sincronizar), então uma FK com ON DELETE CASCADE
-- apagaria a marcação escolhida pelo usuário a cada sincronização nova.
-- Fica com vida própria, só ligada por client_id + empresa_id. Sem linha =
-- TRUE (mesmo "sem linha = valor padrão" usado em outras tabelas da régua
-- de cobrança) — por padrão, todo cliente ativo entra na comunicação;
-- desmarcar é a exceção.
CREATE TABLE sie_customers_comunicar (
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    client_id      BIGINT NOT NULL,
    comunicar      BOOLEAN NOT NULL DEFAULT TRUE,
    atualizado_em  TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, client_id)
);

-- Estado oficial atual do cluster de cada cliente (Novo cliente / Bom
-- pagador / Pagador duvidoso / Mau pagador), calculado pelo pipeline real do
-- Motor de Risco (backend/src/modules/cobranca-clusters) a partir de
-- sie_income + sie_income_recebimentos, aplicando a versão vigente de
-- motor_risco_versoes. Uma linha por cliente — cada "Recalcular clusters"
-- faz UPSERT aqui (nunca duplica). `cluster` usa o mesmo vocabulário do
-- `tom` do simulador (novo/bom/duvidoso/mau). Piorar é sempre imediato;
-- melhorar respeita a trava de subida (trava_subida_parcelas) — por isso o
-- cluster aqui pode não bater com o que o score "bruto" indicaria; o motivo
-- fica registrado em cobranca_clientes_clusters_historico.
CREATE TABLE cobranca_clientes_clusters (
    id                        SERIAL PRIMARY KEY,
    empresa_id                INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    client_id                 BIGINT NOT NULL,
    client_name                VARCHAR(255),
    cluster                    VARCHAR(10) NOT NULL, -- novo | bom | duvidoso | mau
    score                      NUMERIC(5,2),
    motivo_tipo                VARCHAR(20) NOT NULL, -- score | novo_cliente | regra_dura
    regra_dura_ativa           BOOLEAN NOT NULL DEFAULT FALSE,
    parcelas_em_dia_seguidas   INTEGER NOT NULL DEFAULT 0,
    versao_motor_risco_id      INTEGER REFERENCES motor_risco_versoes(id) ON DELETE SET NULL,
    -- Mesmo objeto { indicadores, contexto } gravado em
    -- cobranca_clientes_clusters_historico.indicadores_detalhe (ver lá) —
    -- duplicado aqui pra listar o rastreio do score direto na tela de
    -- clientes do cluster (nível 2), sem precisar de join com o histórico.
    indicadores_detalhe          JSONB,
    mes_referencia              DATE NOT NULL,
    calculado_em                TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, client_id)
);

CREATE INDEX idx_cobranca_clientes_clusters_empresa ON cobranca_clientes_clusters (empresa_id, cluster);

-- Log append-only de cada reclassificação (nunca UPDATE fora do upsert por
-- competência — clicar em "Recalcular" mais de uma vez dentro do mesmo
-- mes_referencia atualiza a mesma linha, não duplica; uma competência nova
-- sempre insere linha nova). É a base auditável de "por que este cliente
-- está neste cluster": guarda o breakdown completo por indicador (nota,
-- peso, pontos) e o detalhe da regra dura (qual parcela disparou, quantos
-- dias de atraso), igual à tabela "Como o score foi formado" do simulador.
CREATE TABLE cobranca_clientes_clusters_historico (
    id                        SERIAL PRIMARY KEY,
    empresa_id                 INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    client_id                  BIGINT NOT NULL,
    client_name                 VARCHAR(255),
    mes_referencia               DATE NOT NULL,
    cluster_anterior             VARCHAR(10),
    cluster_novo                 VARCHAR(10) NOT NULL,
    score                        NUMERIC(5,2),
    indicadores_detalhe           JSONB,
    regra_dura_disparada           BOOLEAN NOT NULL DEFAULT FALSE,
    regra_dura_detalhe             JSONB,
    subiu_bloqueado_por_trava       BOOLEAN NOT NULL DEFAULT FALSE,
    parcelas_em_dia_seguidas        INTEGER NOT NULL DEFAULT 0,
    versao_motor_risco_id            INTEGER REFERENCES motor_risco_versoes(id) ON DELETE SET NULL,
    criado_por_usuario_id             INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em                          TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, client_id, mes_referencia)
);

CREATE INDEX idx_cobranca_clusters_historico_cliente
    ON cobranca_clientes_clusters_historico (empresa_id, client_id, mes_referencia DESC);

-- Biblioteca de templates da aba Comunicação — nome/descrição pra achar o
-- template, assunto + corpo (com variáveis tipo @nome_cliente, substituídas
-- na hora de enviar/pré-visualizar), se manda o boleto junto e em quais
-- clusters da régua ele pode ser escolhido (mesmo vocabulário de
-- novo/bom/duvidoso/mau/inad usado em regua_cobranca_etapas.cluster).
-- Definida antes de regua_cobranca_etapas por causa da FK abaixo.
CREATE TABLE comunicacao_templates (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome           VARCHAR(150) NOT NULL DEFAULT 'Novo template',
    descricao      VARCHAR(255) NOT NULL DEFAULT '',
    assunto        VARCHAR(255) NOT NULL DEFAULT '',
    corpo          TEXT NOT NULL DEFAULT '',
    enviar_boleto  BOOLEAN NOT NULL DEFAULT FALSE,
    clusters       VARCHAR(20)[] NOT NULL DEFAULT '{}',
    -- Template fixo de "Comunicação em massa" (1 por empresa, criado pelo
    -- backend, só editável) — ver comunicacao.service.js::garantirTemplateEmMassa.
    em_massa       BOOLEAN NOT NULL DEFAULT FALSE,
    criado_em      TIMESTAMP DEFAULT NOW(),
    atualizado_em  TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_comunicacao_templates_empresa ON comunicacao_templates (empresa_id);
CREATE UNIQUE INDEX uq_comunicacao_templates_em_massa ON comunicacao_templates (empresa_id) WHERE em_massa;

-- Régua de Cobrança: etapas de contato configuradas por empresa + cluster.
-- "inad" (Inadimplência) é um 5º cluster que existe só aqui, dentro da
-- régua — não é uma categoria em cobranca_clientes_clusters (que continua
-- só com novo/bom/duvidoso/mau; a regra dura por dias vencidos já cai em
-- "mau" lá, ver cobrancaClusters.service.js). A régua só LÊ o parâmetro
-- dias_vencidos_regua_cobranca da versão vigente do Motor de Risco (pra
-- mostrar a fronteira D+N e validar o intervalo de dias de cada etapa),
-- nunca escreve nele.
CREATE TABLE regua_cobranca_etapas (
    id                      SERIAL PRIMARY KEY,
    empresa_id              INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    cluster                 VARCHAR(20) NOT NULL CHECK (cluster IN ('novo','bom','duvidoso','mau','inad')),
    nome                    VARCHAR(150) NOT NULL DEFAULT 'Nova etapa',
    -- Relativo ao vencimento: negativo = antes, 0 = no dia, positivo = depois.
    -- NULL = etapa recém-criada, ainda não configurada (nasce em branco e
    -- inativa — ver reguaCobranca.service.js::criarEtapa; o front mostra
    -- esse e os demais campos obrigatórios em âmbar enquanto vazios).
    dias                    INTEGER,
    canal_whatsapp          BOOLEAN NOT NULL DEFAULT TRUE,
    canal_email             BOOLEAN NOT NULL DEFAULT FALSE,
    canal_ligacao           BOOLEAN NOT NULL DEFAULT FALSE,
    -- Referência a um template da biblioteca de Comunicação (mesma
    -- empresa). Só pode apontar pra um template cujo `clusters` inclua este
    -- `cluster` — validado no backend (ver
    -- reguaCobranca.service.js::garantirTemplateElegivel), não só escondido
    -- no combobox do front. Template excluído solta a etapa (SET NULL) em
    -- vez de bloquear a exclusão.
    template_id             INTEGER REFERENCES comunicacao_templates(id) ON DELETE SET NULL,
    responsavel_usuario_id  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    ativa                   BOOLEAN NOT NULL DEFAULT TRUE,
    -- Independente de `ativa`: uma etapa pode estar ativa (configurada,
    -- contada nos badges/desenho da régua) sem ainda estar liberada pra
    -- rotina automática de disparo (ver aba Rotinas) pegar e disparar de
    -- verdade — dá pra revisar/testar a etapa sem risco de já sair
    -- mensagem pro cliente. Nasce desligada, mesmo critério de `ativa`
    -- (ver reguaCobranca.service.js::criarEtapa).
    rotina_habilitada       BOOLEAN NOT NULL DEFAULT FALSE,
    criado_em               TIMESTAMP DEFAULT NOW(),
    atualizado_em           TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_regua_cobranca_etapas_empresa_cluster ON regua_cobranca_etapas (empresa_id, cluster);

-- Histórico de etapas é escopado POR PARCELA (bill_id+installment_id), não
-- por cliente: um mesmo cliente pode ter parcelas diferentes em etapas
-- diferentes da mesma régua ao mesmo tempo (ex.: uma parcela em D+15 e
-- outra em D+60), e cada uma tem sua própria jornada. Diferente da 1ª
-- versão deste desenho, NÃO existe mais uma tabela de "rastro" persistido:
-- pra 1 parcela só, a data em que ela alcançou cada etapa é 100%
-- determinística (`due_date + etapa.dias` dias), então a timeline inteira
-- (passado E futuro) é calculada na hora, direto de regua_cobranca_etapas +
-- sie_income.due_date (ver historicoCliente.service.js::
-- montarTimelineParcela) — nada pra reconciliar ou manter sincronizado.
-- Só o que não dá pra derivar — observações manuais do responsável e, no
-- futuro, o rastro de disparos automáticos de verdade (tipo='automatico',
-- usuario_id NULL) — precisa ser de fato persistido, na tabela abaixo.
CREATE TABLE regua_cobranca_historico_registros (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    bill_id        BIGINT NOT NULL,
    installment_id BIGINT NOT NULL,
    tipo           VARCHAR(20) NOT NULL DEFAULT 'manual' CHECK (tipo IN ('manual', 'automatico')),
    usuario_id     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    canal          VARCHAR(20) CHECK (canal IN ('whatsapp', 'email', 'ligacao')),
    descricao      TEXT NOT NULL DEFAULT '',
    data_registro  DATE NOT NULL,
    criado_em      TIMESTAMP DEFAULT NOW()
);
CREATE INDEX idx_regua_historico_registros ON regua_cobranca_historico_registros (empresa_id, bill_id, installment_id, data_registro);

-- Anexos de 1 registro — mesmo padrão de armazenamento de
-- repasses_cef_historico_microetapas_anexos (arquivo em disco, só o
-- metadado aqui).
CREATE TABLE regua_cobranca_historico_anexos (
    id                  SERIAL PRIMARY KEY,
    registro_id         INTEGER NOT NULL REFERENCES regua_cobranca_historico_registros(id) ON DELETE CASCADE,
    nome_original       VARCHAR(255) NOT NULL,
    arquivo_armazenado  VARCHAR(255) NOT NULL,
    tamanho_bytes       INTEGER,
    criado_em           TIMESTAMP DEFAULT NOW()
);
CREATE INDEX idx_regua_historico_anexos ON regua_cobranca_historico_anexos (registro_id);

-- Registra QUANDO uma tentativa de envio (hoje só WhatsApp, via Z-API —
-- ver historicoCliente.service.js::registrarObservacao) falhou de verdade
-- (telefone sem WhatsApp, conexão Z-API fora do ar, etc.) — diferente de
-- `regua_cobranca_historico_registros`, que só existe pra tentativa BEM
-- SUCEDIDA (nada é gravado lá quando falha, de propósito). É o que
-- distingue, na tela de Rotinas, "ainda não tentei" (pendente) de "tentei
-- e não consegui" (erro) — ver rotinas.service.js. 1 linha por
-- parcela+canal+data (UNIQUE): tentar de novo na mesma data só atualiza a
-- mensagem/hora, não acumula; um envio bem-sucedido depois apaga esta
-- linha (a falha "para de existir" assim que resolve).
CREATE TABLE regua_cobranca_envios_falhos (
    id              SERIAL PRIMARY KEY,
    empresa_id      INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    bill_id         BIGINT NOT NULL,
    installment_id  BIGINT NOT NULL,
    canal           VARCHAR(20) NOT NULL CHECK (canal IN ('whatsapp', 'email')),
    data_registro   DATE NOT NULL,
    mensagem_erro   TEXT,
    criado_em       TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, bill_id, installment_id, canal, data_registro)
);
CREATE INDEX idx_regua_envios_falhos ON regua_cobranca_envios_falhos (empresa_id, bill_id, installment_id, data_registro);

-- Parâmetros de disparo diário das etapas ativas, 1 linha por
-- empresa+cluster (cada cluster tem os próprios parâmetros, ver
-- ConfiguracoesGlobaisPainel.jsx). Sem linha = 09:00 e nenhuma conexão
-- selecionada — só grava quando o usuário mexe em algum campo.
CREATE TABLE regua_cobranca_horario_disparo (
    empresa_id           INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    cluster              VARCHAR(20) NOT NULL CHECK (cluster IN ('novo','bom','duvidoso','mau','inad')),
    horario              TIME NOT NULL DEFAULT '09:00:00',
    -- Qual conexão (de qual integração) dispara as mensagens deste cluster.
    -- NULL = nenhuma selecionada ainda (não impede o horário/canal de
    -- serem configurados antes da conexão existir). Perde a referência
    -- (SET NULL) se a conexão for excluída, não bloqueia a exclusão.
    zapi_integracao_id   INTEGER REFERENCES integracoes_zapi(id) ON DELETE SET NULL,
    email_integracao_id  INTEGER REFERENCES integracoes_email(id) ON DELETE SET NULL,
    atualizado_em        TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, cluster)
);

-- Parametrização da "data de hoje" usada pelos disparos da régua — 1 linha
-- por empresa. Sem linha = usar_data_real TRUE (default abaixo). Com
-- usar_data_real desligado, data_ficticia substitui a data real do dia em
-- todos os cálculos de disparo, pra simular datas em teste sem esperar o
-- calendário andar.
CREATE TABLE regua_cobranca_data_sistema (
    empresa_id      INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    usar_data_real  BOOLEAN NOT NULL DEFAULT TRUE,
    data_ficticia   DATE,
    atualizado_em   TIMESTAMP DEFAULT NOW()
);

-- Flag "Ativar Comunicação Automática" (Configurações Globais) — 1 linha
-- por empresa. Sem linha = desligada (mesmo critério de "nasce desligada"
-- de rotina_habilitada: ligada de propósito, não por padrão). Desligada é
-- o estado real hoje mesmo (ainda não existe nenhum job de disparo de
-- verdade rodando) — enquanto isso, WhatsApp/E-mail na Rotina do dia viram
-- checkbox manual, igual à Ligação (ver rotinas.service.js). Ligada é só a
-- preparação pro dia em que esse job existir — status de leitura, como já
-- é hoje.
CREATE TABLE regua_cobranca_comunicacao_automatica (
    empresa_id      INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    ativa           BOOLEAN NOT NULL DEFAULT FALSE,
    -- 'automatica' | 'visualizar' | 'copiar' (Tipo de Comunicação) — `ativa` ficou só por compatibilidade
    tipo            VARCHAR(20) NOT NULL DEFAULT 'visualizar' CHECK (tipo IN ('automatica', 'visualizar', 'copiar')),
    atualizado_em   TIMESTAMP DEFAULT NOW()
);

-- Gestão de Cobranças › Configurações › "Usuário Administrador" (por empresa): quem está aqui é
-- Administrador da Gestão de Cobranças (todas as abas); quem não está é Comum (Rotinas, Gestão das
-- Parcelas e Clusters de Clientes). Master é sempre Administrador. Ver modules/cobranca-acesso.
CREATE TABLE cobranca_administradores (
    empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    criado_por  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (empresa_id, usuario_id)
);

-- "Tipos de Pagamentos para Cobrança" (Configurações Globais da Régua): os
-- tipos de pagamento (sie_income.payment_term_description, com TRIM) cujas
-- parcelas entram na Gestão das Parcelas, na Rotina e no relatório
-- Desempenho da Cobrança. Sem linha = nenhuma parcela na cobrança; tipo novo
-- vindo do Sienge fica de fora até ser incluído — ver
-- regua-cobranca/reguaCobranca.service.js::condicaoTipoPagamento.
CREATE TABLE regua_cobranca_tipos_pagamento (
    empresa_id      INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    descricao       VARCHAR(255) NOT NULL,
    criado_por      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em       TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (empresa_id, descricao)
);

-- Distribuição da Rotina (Configurações Globais da Régua): "Responsável por
-- etapa" ou "Distribuição automática" entre atendentes — ver
-- regua-cobranca/distribuicao.service.js.
-- 1 linha por empresa. Sem linha = 'etapa' e liberação em 10 dias.
CREATE TABLE regua_cobranca_distribuicao_config (
    empresa_id      INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    modo            VARCHAR(20) NOT NULL DEFAULT 'etapa' CHECK (modo IN ('etapa', 'automatica')),
    -- Dias sem aparecer na Rotina até o cliente sair da carteira do atendente.
    dias_liberacao  INTEGER NOT NULL DEFAULT 10 CHECK (dias_liberacao BETWEEN 1 AND 365),
    atualizado_por  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em   TIMESTAMPTZ DEFAULT NOW()
);

-- Atendentes que participam da distribuição. Pausado (férias) continua na
-- lista: os clientes dele são atendidos por outros como "cobertura" até
-- `pausado_ate` (inclusive), sem sair da carteira dele.
-- `placar_herdado_de`/`herdado_em`: numa substituição o novo atendente
-- herda a carteira e o placar do mês do anterior (a vaga continua, só muda
-- a pessoa) — ver distribuicao.service.js::carregarPlacar.
CREATE TABLE regua_cobranca_distribuicao_participantes (
    empresa_id         INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    usuario_id         INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    pausado_ate        DATE,
    placar_herdado_de  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    herdado_em         DATE,
    entrou_em          DATE NOT NULL,
    criado_em          TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, usuario_id)
);

-- Carteira: de quem é cada cliente (continuidade). Sai daqui quando passa
-- `dias_liberacao` dias sem aparecer na Rotina, ou quando o dono deixa de
-- ser atendente e o cliente volta a aparecer (é redistribuído).
CREATE TABLE regua_cobranca_carteira (
    empresa_id       INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    client_id        BIGINT NOT NULL,
    usuario_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    desde            DATE NOT NULL,
    ultima_aparicao  DATE NOT NULL,
    PRIMARY KEY (empresa_id, client_id)
);
CREATE INDEX idx_regua_carteira_usuario ON regua_cobranca_carteira (empresa_id, usuario_id);

-- Resultado gravado de cada dia: 1 linha por cliente. É o que a Rotina lê
-- pra saber de quem é cada item naquela data (histórico fiel, mesmo que a
-- carteira mude depois). `motivo`: continuidade | novo | liberado |
-- cobertura | transferido.
CREATE TABLE regua_cobranca_distribuicao_itens (
    empresa_id   INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    data         DATE NOT NULL,
    client_id    BIGINT NOT NULL,
    usuario_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    motivo       VARCHAR(20) NOT NULL CHECK (motivo IN ('continuidade', 'novo', 'liberado', 'cobertura', 'transferido')),
    faixa        VARCHAR(80),
    valor        NUMERIC(15, 2) NOT NULL DEFAULT 0,
    titulos      INTEGER NOT NULL DEFAULT 0,
    gerado_em    TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (empresa_id, data, client_id)
);
CREATE INDEX idx_regua_distribuicao_itens_usuario ON regua_cobranca_distribuicao_itens (empresa_id, usuario_id, data);

-- Quem participou da distribuição de cada dia — base dos "dias trabalhados"
-- da média de valor do mês (quem estava pausado não conta o dia).
CREATE TABLE regua_cobranca_distribuicao_presencas (
    empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    data        DATE NOT NULL,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    PRIMARY KEY (empresa_id, data, usuario_id)
);

-- Registro de tudo que mexe na distribuição: geração do dia, redistribuição,
-- entrada/saída/substituição/pausa de atendente, troca de modo.
CREATE TABLE regua_cobranca_distribuicao_log (
    id          SERIAL PRIMARY KEY,
    empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    acao        VARCHAR(30) NOT NULL,
    descricao   TEXT NOT NULL,
    usuario_id  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em   TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_regua_distribuicao_log ON regua_cobranca_distribuicao_log (empresa_id, criado_em DESC);

CREATE OR REPLACE FUNCTION set_atualizado_em()
RETURNS TRIGGER AS $$
BEGIN
    NEW.atualizado_em = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_usuarios_atualizado_em
BEFORE UPDATE ON usuarios
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_clientes_atualizado_em
BEFORE UPDATE ON clientes
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_empresas_atualizado_em
BEFORE UPDATE ON empresas
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_integracoes_sienge_atualizado_em
BEFORE UPDATE ON integracoes_sienge
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_integracoes_construtor_vendas_atualizado_em
BEFORE UPDATE ON integracoes_construtor_vendas
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_integracoes_actioon_atualizado_em
BEFORE UPDATE ON integracoes_actioon
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_integracoes_banco_dados_atualizado_em
BEFORE UPDATE ON integracoes_banco_dados
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_planos_fin_sienge_atualizado_em
BEFORE UPDATE ON planos_financeiros_sienge
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_centros_custo_sienge_atualizado_em
BEFORE UPDATE ON centros_custo_sienge
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_unidades_sienge_atualizado_em
BEFORE UPDATE ON unidades_sienge
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_certificados_digitais_atualizado_em
BEFORE UPDATE ON certificados_digitais
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_espiao_certificado_estado_atualizado_em
BEFORE UPDATE ON espiao_certificado_estado
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_espiao_agendamentos_atualizado_em
BEFORE UPDATE ON espiao_agendamentos
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_espiao_configuracoes_atualizado_em
BEFORE UPDATE ON espiao_configuracoes
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_mascara_itens_atualizado_em
BEFORE UPDATE ON mascara_itens
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_cc_etapas_hist_atualizado_em
BEFORE UPDATE ON centro_custo_etapas_historico
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_contas_bancarias_sienge_atualizado_em
BEFORE UPDATE ON contas_bancarias_sienge
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_saldos_contas_bancarias_atualizado_em
BEFORE UPDATE ON saldos_contas_bancarias
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_bancos_logos_atualizado_em
BEFORE UPDATE ON bancos_logos
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_sie_sales_contracts_atualizado_em
BEFORE UPDATE ON sie_sales_contracts
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_periodos_atualizado_em
BEFORE UPDATE ON periodos
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_epr_empreendimentos_atualizado_em
BEFORE UPDATE ON epr_empreendimentos
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_dcd_contratos_atualizado_em
BEFORE UPDATE ON dcd_contratos
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_extrato_empreendimentos_atualizado_em
BEFORE UPDATE ON extrato_empreendimentos
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_curva_calibragem_atualizado_em
BEFORE UPDATE ON curva_obras_calibragem_manual
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_curva_vendas_previsto_atualizado_em
BEFORE UPDATE ON curva_vendas_previsto_manual
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_regua_cobranca_etapas_atualizado_em
BEFORE UPDATE ON regua_cobranca_etapas
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_regua_cobranca_horario_disparo_atualizado_em
BEFORE UPDATE ON regua_cobranca_horario_disparo
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_regua_cobranca_data_sistema_atualizado_em
BEFORE UPDATE ON regua_cobranca_data_sistema
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_regua_cobranca_comunicacao_automatica_atualizado_em
BEFORE UPDATE ON regua_cobranca_comunicacao_automatica
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_sie_customers_comunicar_atualizado_em
BEFORE UPDATE ON sie_customers_comunicar
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_comunicacao_templates_atualizado_em
BEFORE UPDATE ON comunicacao_templates
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TRIGGER trg_integracoes_mcp_atualizado_em
BEFORE UPDATE ON integracoes_mcp
FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

-- Views usadas SOMENTE pela ferramenta de SQL livre do servidor MCP
-- (backend/src/modules/integracoes-mcp/tools/consultaSql.js). Cada uma já
-- filtra a empresa sozinha, lendo de `current_setting('app.empresa_id')` —
-- que o handler da ferramenta define via `SELECT set_config(...)` dentro da
-- MESMA transação, antes de rodar a consulta montada pelo Claude. Isso
-- torna estruturalmente impossível vazar dado de outra empresa nessa
-- ferramenta, mesmo que a consulta "esqueça" o filtro: a query do Claude só
-- enxerga estas views (nunca as tabelas reais), e a view já vem pré-filtrada
-- pelo próprio Postgres. `current_setting(..., true)` com o 2º argumento
-- `true` faz devolver NULL (em vez de erro) quando a config não foi
-- setada — nesse caso a comparação com empresa_id nunca bate e a view
-- devolve 0 linhas, nunca "todas as empresas".
CREATE VIEW mcp_sie_income AS
    SELECT * FROM sie_income
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE VIEW mcp_sie_income_categorias AS
    SELECT * FROM sie_income_categorias
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE VIEW mcp_sie_income_recebimentos AS
    SELECT * FROM sie_income_recebimentos
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE VIEW mcp_sie_customers AS
    SELECT * FROM sie_customers
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE VIEW mcp_sie_customers_phones AS
    SELECT * FROM sie_customers_phones
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE VIEW mcp_cobranca_clientes_clusters AS
    SELECT * FROM cobranca_clientes_clusters
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE VIEW mcp_regua_cobranca_historico_registros AS
    SELECT * FROM regua_cobranca_historico_registros
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

-- Módulo GESTÃO DE COBRANÇAS do conector Horizon (cobranca_consultar_sql) — migration
-- 2026-11-11-mcp-cobranca-views.sql (que também dá o GRANT ao mcp_leitor).
CREATE OR REPLACE VIEW mcp_cobranca_clusters_historico AS
    SELECT * FROM cobranca_clientes_clusters_historico
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_motor_risco_versoes AS
    SELECT * FROM motor_risco_versoes
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_motor_risco_indicadores AS
    SELECT i.* FROM motor_risco_indicadores i
    JOIN motor_risco_versoes v ON v.id = i.versao_id
    WHERE v.empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_regua_cobranca_etapas AS
    SELECT * FROM regua_cobranca_etapas
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_comunicacao_templates AS
    SELECT * FROM comunicacao_templates
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_regua_cobranca_tipos_pagamento AS
    SELECT * FROM regua_cobranca_tipos_pagamento
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_regua_cobranca_envios_falhos AS
    SELECT * FROM regua_cobranca_envios_falhos
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_regua_cobranca_distribuicao_itens AS
    SELECT * FROM regua_cobranca_distribuicao_itens
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_regua_cobranca_distribuicao_presencas AS
    SELECT * FROM regua_cobranca_distribuicao_presencas
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_regua_cobranca_distribuicao_participantes AS
    SELECT * FROM regua_cobranca_distribuicao_participantes
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_regua_cobranca_distribuicao_log AS
    SELECT * FROM regua_cobranca_distribuicao_log
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_regua_cobranca_carteira AS
    SELECT * FROM regua_cobranca_carteira
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

CREATE OR REPLACE VIEW mcp_sie_customers_comunicar AS
    SELECT * FROM sie_customers_comunicar
    WHERE empresa_id = current_setting('app.empresa_id', true)::int;

-- Só id e nome (nada de login, e-mail ou senha) dos usuários desta empresa e de quem aparece na cobrança
-- dela (registros, distribuição, responsável de etapa) — para trocar usuario_id por nome.
CREATE OR REPLACE VIEW mcp_cobranca_usuarios AS
    SELECT u.id, u.nome FROM usuarios u
    WHERE u.id IN (
        SELECT usuario_id FROM usuarios_empresas WHERE empresa_id = current_setting('app.empresa_id', true)::int
        UNION SELECT usuario_id FROM regua_cobranca_historico_registros WHERE empresa_id = current_setting('app.empresa_id', true)::int
        UNION SELECT usuario_id FROM regua_cobranca_distribuicao_itens WHERE empresa_id = current_setting('app.empresa_id', true)::int
        UNION SELECT responsavel_usuario_id FROM regua_cobranca_etapas WHERE empresa_id = current_setting('app.empresa_id', true)::int
    );

-- Logs de acesso às telas do sistema — cada linha é uma visita a uma tela
-- (ver frontend/src/hooks/useLogAcesso.js), usada pelo dashboard de
-- Relatórios > Métricas de Uso. `tela` guarda o caminho canônico da tela
-- (ex.: '/operacoes/espiao-nfe-nfse'), não a URL completa — uma rota de
-- detalhe como /cadastros/empresas/42 é normalizada pro path da tela-mãe
-- antes de chegar aqui, senão a métrica por tela ficaria fragmentada por
-- registro em vez de agregada por tela.
CREATE TABLE logs_acesso (
    id           SERIAL PRIMARY KEY,
    usuario_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    tela         VARCHAR(120) NOT NULL,
    criado_em    TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_logs_acesso_usuario ON logs_acesso (usuario_id);
CREATE INDEX idx_logs_acesso_tela ON logs_acesso (tela);
CREATE INDEX idx_logs_acesso_criado_em ON logs_acesso (criado_em);

-- De onde vêm as chamadas autenticadas à API (navegador, celular, Postman,
-- script Python...) — Métricas de Uso > "Como cada usuário acessa". Gravado
-- pelo auth.middleware.js (ver utils/clienteHttp.js), agregado por usuário +
-- dia + tipo + User-Agent + IP. `assinatura` = md5(tipo|user_agent|ip), pro UNIQUE.
CREATE TABLE logs_acesso_clientes (
    id            SERIAL PRIMARY KEY,
    usuario_id    INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    dia           DATE NOT NULL,
    tipo          VARCHAR(30) NOT NULL,
    detalhe       VARCHAR(120),
    user_agent    TEXT NOT NULL DEFAULT '',
    ip            VARCHAR(64),
    assinatura    CHAR(32) NOT NULL,
    total         INTEGER NOT NULL DEFAULT 0,
    primeiro_em   TIMESTAMP NOT NULL DEFAULT NOW(),
    ultimo_em     TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE (usuario_id, dia, assinatura)
);

CREATE INDEX idx_logs_acesso_clientes_dia ON logs_acesso_clientes (dia);

-- Alertas de atividade suspeita (chamadas por fora do navegador, token forjado, força bruta,
-- limite estourado, varredura, acesso do exterior...) — mandados por WhatsApp ao Bruno Motta
-- pela conexão "Comunicação Oficial" e listados em Métricas de Uso. 1 linha por episódio: os
-- sinais iguais (`chave`) dentro do intervalo de silêncio só somam `ocorrencias`. Ver
-- backend/src/modules/alertas-seguranca/.
CREATE TABLE alertas_seguranca (
    id               SERIAL PRIMARY KEY,
    motivo           VARCHAR(40) NOT NULL,
    titulo           VARCHAR(200) NOT NULL,
    chave            VARCHAR(200) NOT NULL,
    usuario_id       INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    username         VARCHAR(150),
    ip               VARCHAR(64),
    pais             VARCHAR(10),
    user_agent       TEXT,
    rota             VARCHAR(300),
    detalhe          TEXT,
    ocorrencias      INTEGER NOT NULL DEFAULT 1,
    whatsapp_enviado BOOLEAN NOT NULL DEFAULT FALSE,
    whatsapp_erro    TEXT,
    criado_em        TIMESTAMP NOT NULL DEFAULT NOW(),
    ultimo_em        TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_alertas_seguranca_chave ON alertas_seguranca (chave, criado_em DESC);
CREATE INDEX idx_alertas_seguranca_criado ON alertas_seguranca (criado_em);

-- Categorias de orçamento cadastráveis por empresa (aba "Categorias Orçamento" de Operações >
-- DRE POC Gerencial) — mesmo padrão de classificacoes_bancarias (lista simples por empresa,
-- sem valor fixo pro sistema inteiro). Cadastro simples de propósito: só nome e exclusão, sem
-- edição nem parâmetro extra — é a lista de categorias que a aba Orçamento vai usar pra montar
-- o orçamento da DRE.
CREATE TABLE dre_categorias_orcamento (
    id           SERIAL PRIMARY KEY,
    empresa_id   INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome         VARCHAR(80) NOT NULL,
    criado_em    TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, nome)
);

-- Histórico de orçamentos por centro de custo (aba "Orçamento" de Operações > DRE POC
-- Gerencial) — um orçamento é o conjunto de valores (1 por categoria) válido a partir de
-- `data_inicio` (sempre normalizado pro dia 1 do mês), repetindo mensalmente até que um
-- orçamento mais novo (data_inicio posterior) o substitua. Sem tabela de "cabeçalho" de versão
-- separada: a versão é o conjunto de linhas que compartilha (empresa_id, sienge_id,
-- data_inicio) — mesmo espírito "flat" de saldos_contas_bancarias. A lógica de "qual orçamento
-- vale pro mês X" fica pra quando a aba DRE em si for construída; aqui é só o cadastro/histórico.
CREATE TABLE dre_orcamento_valores (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    sienge_id     INTEGER NOT NULL,
    data_inicio   DATE NOT NULL,
    categoria_id  INTEGER NOT NULL REFERENCES dre_categorias_orcamento(id) ON DELETE RESTRICT,
    valor         NUMERIC(15,2) NOT NULL DEFAULT 0,
    criado_em     TIMESTAMP DEFAULT NOW(),
    atualizado_em TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE,
    UNIQUE (empresa_id, sienge_id, data_inicio, categoria_id)
);

CREATE INDEX idx_dre_orcamento_valores_centro ON dre_orcamento_valores (empresa_id, sienge_id);

-- ─── DFC Construtoras › Dívida PJ — ver database/migrations/2026-11-16-dfc-divida-pj.sql ───
-- O valor da dívida PJ de cada centro de custo (os com "Projeta DFC"), mês a mês; `mes` = dia 1.
CREATE TABLE dfc_divida_pj (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    sienge_id     INTEGER NOT NULL,
    mes           DATE NOT NULL CHECK (EXTRACT(DAY FROM mes) = 1),
    valor         NUMERIC(15,2) NOT NULL DEFAULT 0,
    criado_em     TIMESTAMP DEFAULT NOW(),
    atualizado_em TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE,
    UNIQUE (empresa_id, sienge_id, mes)
);

-- ─── Home > Plano de Voo (Kanban de atividades) — ver database/migrations/2026-10-05-projetos-kanban.sql ───
-- Planos de voo (aba "Plano de voo", Gantt) e macro tarefas — ver 2026-10-06-planos-de-voo.sql.
CREATE TABLE projetos_planos (
    id             SERIAL PRIMARY KEY,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome           VARCHAR(150) NOT NULL,
    criador_id     INTEGER NOT NULL REFERENCES usuarios(id),
    criado_em      TIMESTAMP NOT NULL,
    atualizado_em  TIMESTAMP NOT NULL
);
CREATE INDEX idx_projetos_planos_empresa ON projetos_planos (empresa_id);

-- Quem enxerga o plano (além de quem criou).
CREATE TABLE projetos_planos_membros (
    plano_id    INTEGER NOT NULL REFERENCES projetos_planos(id) ON DELETE CASCADE,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    PRIMARY KEY (plano_id, usuario_id)
);
CREATE INDEX idx_projetos_planos_membros_usuario ON projetos_planos_membros (usuario_id);

CREATE TABLE projetos_macros (
    id         SERIAL PRIMARY KEY,
    plano_id   INTEGER NOT NULL REFERENCES projetos_planos(id) ON DELETE CASCADE,
    nome       VARCHAR(150) NOT NULL,
    ordem      INTEGER NOT NULL DEFAULT 0,
    criado_em  TIMESTAMP NOT NULL
);
CREATE INDEX idx_projetos_macros_plano ON projetos_macros (plano_id);

-- Card do Kanban. O bucket "Atrasado" NÃO é gravado: é calculado na hora (data_fim já passou e
-- o card não foi finalizado) — assim vira atrasado sozinho, sem rotina agendada. `status` guarda
-- o bucket escolhido: AGUARDANDO, PROGRESSO ou CONCLUIDO (pelo responsável) ou FINALIZADO (só pelo
-- criador, a partir de Concluído). Concluído e Finalizado nunca ficam atrasados.
CREATE TABLE projetos_cards (
    id              SERIAL PRIMARY KEY,
    empresa_id      INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    assunto         VARCHAR(200) NOT NULL,
    descricao       TEXT,
    data_inicio     DATE NOT NULL,
    data_fim        DATE NOT NULL,
    responsavel_id  INTEGER NOT NULL REFERENCES usuarios(id),
    criador_id      INTEGER NOT NULL REFERENCES usuarios(id),
    status          VARCHAR(12) NOT NULL DEFAULT 'AGUARDANDO' CHECK (status IN ('AGUARDANDO', 'PROGRESSO', 'CONCLUIDO', 'FINALIZADO')),
    concluido_em    TIMESTAMP,
    finalizado_em   TIMESTAMP,
    criado_em       TIMESTAMP NOT NULL,
    atualizado_em   TIMESTAMP NOT NULL,
    -- Micro tarefa de um plano de voo (opcional): a macro tarefa; o plano sai da macro.
    macro_id        INTEGER REFERENCES projetos_macros(id) ON DELETE SET NULL,
    CHECK (data_fim >= data_inicio)
);
CREATE INDEX idx_projetos_cards_macro ON projetos_cards (macro_id);
CREATE INDEX idx_projetos_cards_responsavel ON projetos_cards (responsavel_id);
CREATE INDEX idx_projetos_cards_criador ON projetos_cards (criador_id);

CREATE TABLE projetos_comentarios (
    id          SERIAL PRIMARY KEY,
    card_id     INTEGER NOT NULL REFERENCES projetos_cards(id) ON DELETE CASCADE,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
    texto       TEXT NOT NULL,
    criado_em   TIMESTAMP NOT NULL
);
CREATE INDEX idx_projetos_comentarios_card ON projetos_comentarios (card_id);

-- Arquivo em backend/uploads/projetos/<card_id>/<arquivo_armazenado> (volume Docker em produção).
CREATE TABLE projetos_anexos (
    id                  SERIAL PRIMARY KEY,
    card_id             INTEGER NOT NULL REFERENCES projetos_cards(id) ON DELETE CASCADE,
    usuario_id          INTEGER NOT NULL REFERENCES usuarios(id),
    nome_original       VARCHAR(255) NOT NULL,
    arquivo_armazenado  VARCHAR(255) NOT NULL,
    mime                VARCHAR(150),
    tamanho             INTEGER NOT NULL,
    criado_em           TIMESTAMP NOT NULL
);
CREATE INDEX idx_projetos_anexos_card ON projetos_anexos (card_id);

-- Linha do tempo do card: criação, edição, movimentação entre buckets, anexo, comentário.
CREATE TABLE projetos_historico (
    id          SERIAL PRIMARY KEY,
    card_id     INTEGER NOT NULL REFERENCES projetos_cards(id) ON DELETE CASCADE,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id),
    acao        VARCHAR(20) NOT NULL,
    detalhe     VARCHAR(300),
    criado_em   TIMESTAMP NOT NULL
);
CREATE INDEX idx_projetos_historico_card ON projetos_historico (card_id);


-- ─── Operações > DFC Construtoras > Máscaras — ver database/migrations/2026-10-13-dfc-mascaras.sql ───
-- Estrutura da DFC por empresa em 2 níveis: parent_id NULL = nível 1. Reordenável arrastando
-- (inclusive trocando de nível/grupo); o limite de 2 níveis é garantido no backend.
CREATE TABLE dfc_mascaras (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    parent_id     INTEGER REFERENCES dfc_mascaras(id) ON DELETE CASCADE,
    ordem         INTEGER NOT NULL,
    descricao     VARCHAR(150) NOT NULL,
    criado_em     TIMESTAMP DEFAULT NOW(),
    atualizado_em TIMESTAMP DEFAULT NOW(),
    CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE INDEX idx_dfc_mascaras_empresa ON dfc_mascaras (empresa_id, parent_id, ordem);

CREATE TRIGGER trg_dfc_mascaras_atualizado_em
    BEFORE UPDATE ON dfc_mascaras
    FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

-- ─── Operações > DRE Gerencial > Máscaras — ver database/migrations/2026-10-22-dre-mascaras.sql ───
-- Estrutura da DRE por empresa em 2 níveis, espelho de dfc_mascaras. A Máscara DRE escolhida em
-- cada conta do Plano de Contas (dre_plano_contas / dre_plano_contas_centro) aponta pra cá.
CREATE TABLE dre_mascaras (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    parent_id     INTEGER REFERENCES dre_mascaras(id) ON DELETE CASCADE,
    ordem         INTEGER NOT NULL,
    descricao     VARCHAR(150) NOT NULL,
    -- Marcações só informativas por enquanto — ver 2026-10-22-dre-mascaras-flags.sql.
    -- Totalizadora (nível 1) não tem nível 2 dentro (garantido no backend); % POC (realiza_poc) é do nível 2,
    -- e só com ela o Tipo POC ('RECEITA' | 'DESPESA', opcional).
    totalizadora  BOOLEAN NOT NULL DEFAULT FALSE,
    realiza_poc   BOOLEAN NOT NULL DEFAULT FALSE,
    tipo_poc      VARCHAR(10),
    -- Sinal da linha (só nível 1): 'MAIS' | 'MENOS' | 'MAIS_MENOS', ou 'IGUAL' — só e sempre com totalizadora.
    icone         VARCHAR(10),
    -- Origem (nível 2) e Cálculo (um dos da origem) — ver 2026-10-22-dre-mascaras-origem-calculo.sql.
    origem        VARCHAR(30),
    calculo       VARCHAR(30),
    -- Imposto Fixo: linhas de nível 2 da base (NULL = todas acima) — ver 2026-11-06-dre-mascaras-imposto-base.sql.
    imposto_base  INTEGER[],
    criado_em     TIMESTAMP DEFAULT NOW(),
    atualizado_em TIMESTAMP DEFAULT NOW(),
    CHECK (parent_id IS NULL OR parent_id <> id),
    CONSTRAINT dre_mascaras_imposto_base_so_imposto CHECK (imposto_base IS NULL OR (origem = 'IMPOSTO_FIXO' AND cardinality(imposto_base) > 0)),
    CONSTRAINT dre_mascaras_totalizadora_so_nivel_1 CHECK (parent_id IS NULL OR NOT totalizadora),
    CONSTRAINT dre_mascaras_realiza_poc_so_nivel_2 CHECK (parent_id IS NOT NULL OR NOT realiza_poc),
    CONSTRAINT dre_mascaras_tipo_poc_valido CHECK (tipo_poc IS NULL OR (realiza_poc AND tipo_poc IN ('RECEITA', 'DESPESA'))),
    CONSTRAINT dre_mascaras_icone_valido CHECK ((icone IS NULL OR icone IN ('IGUAL', 'MAIS', 'MENOS', 'MAIS_MENOS'))
        AND (icone IS NOT DISTINCT FROM 'IGUAL') = totalizadora AND (parent_id IS NULL OR icone IS NULL)),
    CONSTRAINT dre_mascaras_origem_valida CHECK (origem IS NULL OR (parent_id IS NOT NULL
        AND origem IN ('CONTRATOS_VENDAS', 'UNIDADES_IMOBILIARIAS', 'FINANCEIRO', 'IMPOSTO_FIXO'))),
    CONSTRAINT dre_mascaras_calculo_valido CHECK (calculo IS NULL
        OR (origem = 'CONTRATOS_VENDAS' AND calculo IN ('VALOR_VENDAS', 'ESTORNO_VENDAS', 'RECEITA_DISTRATO', 'ESTORNO_CUSTO'))
        OR (origem = 'UNIDADES_IMOBILIARIAS' AND calculo = 'RECEITA_PERMUTA')
        OR (origem = 'FINANCEIRO' AND calculo IN ('ENTRADAS_SAIDAS', 'CORRECAO_MONETARIA')))
);

CREATE INDEX idx_dre_mascaras_empresa ON dre_mascaras (empresa_id, parent_id, ordem);

CREATE TRIGGER trg_dre_mascaras_atualizado_em
    BEFORE UPDATE ON dre_mascaras
    FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

-- Alíquotas da máscara com origem IMPOSTO_FIXO — ver 2026-10-22-dre-mascaras-origem-calculo.sql.
-- Cada uma vale do mês `inicio` até o mês anterior ao início da seguinte (o fim não é gravado).
CREATE TABLE dre_mascaras_imposto_historico (
    id         SERIAL PRIMARY KEY,
    mascara_id INTEGER NOT NULL REFERENCES dre_mascaras(id) ON DELETE CASCADE,
    inicio     DATE NOT NULL CHECK (EXTRACT(DAY FROM inicio) = 1),
    aliquota   NUMERIC(7, 4) NOT NULL CHECK (aliquota >= 0 AND aliquota <= 100),
    criado_em  TIMESTAMP DEFAULT NOW(),
    CONSTRAINT dre_mascaras_imposto_historico_inicio_unico UNIQUE (mascara_id, inicio)
);

ALTER TABLE planos_financeiros_sienge
    ADD CONSTRAINT planos_financeiros_sienge_classificacao_dre_id_fkey
    FOREIGN KEY (classificacao_dre_id) REFERENCES dre_mascaras(id) ON DELETE SET NULL;

-- ─── Operações > DRE Gerencial > Plano de Contas — ver database/migrations/2026-10-22-dre-plano-contas.sql ───
-- Mesmo esquema do Plano Contas da DFC: Máscara DRE (nível 2) de cada conta analítica no plano
-- Global (vale pra todos os centros) e em versões próprias por centro de custo. Linha só existe
-- pra conta classificada; apagar a máscara apaga a classificação (CASCADE). "NÃO ENTRA NA DRE" é
-- classificação também: nao_entra = TRUE e mascara_id NULL (as duas andam juntas).
CREATE TABLE dre_plano_contas (
    empresa_id     INTEGER NOT NULL,
    sienge_id      INTEGER NOT NULL,
    mascara_id     INTEGER REFERENCES dre_mascaras(id) ON DELETE CASCADE,
    nao_entra      BOOLEAN NOT NULL DEFAULT FALSE,
    atualizado_em  TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, sienge_id),
    CONSTRAINT dre_plano_contas_mascara_ou_nao_entra CHECK ((mascara_id IS NULL) = nao_entra),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES planos_financeiros_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE TRIGGER trg_dre_plano_contas_atualizado_em
    BEFORE UPDATE ON dre_plano_contas
    FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

-- Planos agrupadores (ver database/migrations/2026-12-01-plano-contas-grupos.sql): um plano com nome seguido
-- por vários centros. A classificação fica em dre_plano_contas_grupo_contas e é replicada na versão de cada
-- centro dele (dre_plano_contas_versoes.grupo_id + dre_plano_contas_centro).
CREATE TABLE dre_plano_contas_grupos (
    id          SERIAL PRIMARY KEY,
    empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome        VARCHAR(120) NOT NULL,
    usuario_id  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em   TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, id)
);
CREATE UNIQUE INDEX uq_dre_plano_contas_grupos_nome ON dre_plano_contas_grupos (empresa_id, lower(nome));

CREATE TABLE dre_plano_contas_grupo_contas (
    empresa_id       INTEGER NOT NULL,
    grupo_id         INTEGER NOT NULL,
    sienge_id        INTEGER NOT NULL,
    mascara_id       INTEGER REFERENCES dre_mascaras(id) ON DELETE SET NULL,
    nao_entra        BOOLEAN NOT NULL DEFAULT FALSE,
    origem_projecao  VARCHAR(40),
    atualizado_em    TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, grupo_id, sienge_id),
    CONSTRAINT dre_plano_contas_grupo_contas_mascara_ou_nao_entra CHECK (NOT (nao_entra AND mascara_id IS NOT NULL)),
    CONSTRAINT dre_plano_contas_grupo_contas_origem_projecao_valida
        CHECK (origem_projecao IN ('NAO_POSSUI', 'HORIZON_ORCAMENTO_INFORMADO', 'SIENGE_ORCAMENTO_EMPRESARIAL', 'SIENGE_AGING')),
    FOREIGN KEY (empresa_id, grupo_id) REFERENCES dre_plano_contas_grupos(empresa_id, id) ON DELETE CASCADE,
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES planos_financeiros_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE TRIGGER trg_dre_plano_contas_grupo_contas_atualizado_em
    BEFORE UPDATE ON dre_plano_contas_grupo_contas
    FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

CREATE TABLE dre_plano_contas_versoes (
    empresa_id   INTEGER NOT NULL,
    centro_id    INTEGER NOT NULL,
    usuario_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em    TIMESTAMP DEFAULT NOW(),
    -- NULL = plano próprio do centro; preenchido = o centro segue este agrupador.
    grupo_id     INTEGER,
    PRIMARY KEY (empresa_id, centro_id),
    FOREIGN KEY (centro_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE,
    CONSTRAINT dre_plano_contas_versoes_grupo_fkey
        FOREIGN KEY (empresa_id, grupo_id) REFERENCES dre_plano_contas_grupos(empresa_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_dre_plano_contas_versoes_grupo ON dre_plano_contas_versoes (empresa_id, grupo_id);

CREATE TABLE dre_plano_contas_centro (
    empresa_id     INTEGER NOT NULL,
    centro_id      INTEGER NOT NULL,
    sienge_id      INTEGER NOT NULL,
    mascara_id     INTEGER REFERENCES dre_mascaras(id) ON DELETE CASCADE,
    nao_entra      BOOLEAN NOT NULL DEFAULT FALSE,
    atualizado_em  TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, centro_id, sienge_id),
    CONSTRAINT dre_plano_contas_centro_mascara_ou_nao_entra CHECK ((mascara_id IS NULL) = nao_entra),
    FOREIGN KEY (empresa_id, centro_id) REFERENCES dre_plano_contas_versoes(empresa_id, centro_id) ON DELETE CASCADE,
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES planos_financeiros_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE TRIGGER trg_dre_plano_contas_centro_atualizado_em
    BEFORE UPDATE ON dre_plano_contas_centro
    FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

-- ─── Operações > DFC Construtoras > Parâmetros — ver database/migrations/2026-10-13-dfc-parametros.sql ───
-- Parâmetros da DFC por empreendimento (centro de custo), versionados como o Motor de Risco:
-- cada gravação é uma versão nova; a vigente é a de maior número. % Repasse Construtor não é
-- coluna (sempre 100 − pct_amortizacao_pj).
CREATE TABLE dfc_parametros_versoes (
    id                              SERIAL PRIMARY KEY,
    empresa_id                      INTEGER NOT NULL,
    sienge_id                       INTEGER NOT NULL,
    versao                          INTEGER NOT NULL,
    cto                             NUMERIC(15,2) NOT NULL,
    valor_financiamento_pj          NUMERIC(15,2) NOT NULL,
    numero_unidades                 INTEGER NOT NULL,
    ticket_medio_avaliacao_pf       NUMERIC(15,2) NOT NULL,
    pct_coeficiente_garantia        NUMERIC(7,2) NOT NULL,
    pct_amortizacao_pj              NUMERIC(5,2) NOT NULL CHECK (pct_amortizacao_pj BETWEEN 0 AND 100),
    data_demanda_minima             DATE NOT NULL,
    taxa_juros_mes                  NUMERIC(8,4) NOT NULL,
    data_inicio_ciclo               DATE NOT NULL,
    data_fim_ciclo                  DATE NOT NULL,
    -- Sim/Não; NULL só nas versões publicadas antes do parâmetro existir.
    projeta_vendas_futuras          BOOLEAN,
    -- NULL quando projeta_vendas_futuras = FALSE (só existe com Sim).
    qtd_vendas_mes                  INTEGER,
    tempo_assinatura_registro_meses INTEGER NOT NULL,
    -- MANUAL = publicada na tela; DCD / GERAL = criada sozinha ao importar o arquivo do contrato Caixa.
    origem                          VARCHAR(10) NOT NULL DEFAULT 'MANUAL' CHECK (origem IN ('MANUAL', 'DCD', 'GERAL')),
    criado_por_usuario_id           INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em                       TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE,
    UNIQUE (empresa_id, sienge_id, versao),
    CHECK (data_fim_ciclo > data_inicio_ciclo)
);

-- ─── Operações > DFC Construtoras > Plano Contas — ver database/migrations/2026-10-13-dfc-plano-contas.sql ───
-- Máscara DFC (nível 2) e Origem da Projeção de cada conta analítica do plano de contas Sienge.
CREATE TABLE dfc_plano_contas (
    empresa_id       INTEGER NOT NULL,
    sienge_id        INTEGER NOT NULL,
    -- "Projeta DFC": desmarcada, a conta não aparece no Orçamento (migration 2026-10-14-dfc-plano-contas-projeta.sql).
    projeta_dfc      BOOLEAN NOT NULL DEFAULT TRUE,
    mascara_id       INTEGER REFERENCES dfc_mascaras(id) ON DELETE SET NULL,
    origem_projecao  VARCHAR(40) CHECK (origem_projecao IN (
                         'CEF_NOVO_REGISTRO', 'CEF_MEDICAO', 'CEF_CREDITO_PJ', 'CEF_JUROS', 'CEF_AMORTIZACAO',
                         'SIENGE_ORCAMENTO_EMPRESARIAL', 'SIENGE_AGING', 'HORIZON_ORCAMENTO_INFORMADO')),
    atualizado_em    TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, sienge_id),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES planos_financeiros_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE TRIGGER trg_dfc_plano_contas_atualizado_em
    BEFORE UPDATE ON dfc_plano_contas
    FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

-- Cada origem CEF_* só em uma conta por empresa (ver migration 2026-10-14-dfc-plano-contas-cef-unica.sql).
CREATE UNIQUE INDEX uq_dfc_plano_contas_origem_cef
    ON dfc_plano_contas (empresa_id, origem_projecao)
    WHERE origem_projecao LIKE 'CEF\_%';

-- ─── Operações > DFC Construtoras > Avanços Obras — ver database/migrations/2026-10-14-dfc-avanco-manual.sql ───
-- Avanço acumulado (%) informado à mão por obra e mês (obras sem Prevision).
CREATE TABLE dfc_avanco_manual (
    empresa_id     INTEGER NOT NULL,
    sienge_id      INTEGER NOT NULL,
    mes            DATE NOT NULL CHECK (EXTRACT(DAY FROM mes) = 1),
    percentual     NUMERIC(5,2) NOT NULL CHECK (percentual BETWEEN 0 AND 100),
    usuario_id     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em  TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, sienge_id, mes),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

-- ─── Operações > DFC Construtoras > Orçamentos: Projeção CEF — ver database/migrations/2026-10-14-dfc-projecao-cef.sql ───
CREATE TABLE dfc_projecao_cef (
    empresa_id                     INTEGER NOT NULL,
    sienge_id                      INTEGER NOT NULL,
    mes                            DATE NOT NULL CHECK (EXTRACT(DAY FROM mes) = 1),
    pct_obra_executada             NUMERIC(12,8) NOT NULL,   -- D
    delta_pct_obra_mes             NUMERIC(12,8) NOT NULL,   -- F
    qtd_assinatura                 INTEGER NOT NULL,         -- G
    vgf_assinatura                 NUMERIC(18,2) NOT NULL,   -- J
    qtd_registro                   INTEGER NOT NULL,         -- K
    vgf_registro                   NUMERIC(18,2) NOT NULL,   -- N
    vgf_medicao                    NUMERIC(18,2) NOT NULL,   -- O
    novo_registro                  NUMERIC(18,2) NOT NULL,   -- P
    medicao                        NUMERIC(18,2) NOT NULL,   -- Q
    demanda_atingida               BOOLEAN NOT NULL,         -- R
    credito_pj                     NUMERIC(18,2) NOT NULL,   -- S
    juros                          NUMERIC(18,2) NOT NULL,   -- U
    novo_registro_nao_amortizacao  NUMERIC(18,2) NOT NULL,   -- V
    amortizacao                    NUMERIC(18,2) NOT NULL,   -- W
    saldo_devedor_pj               NUMERIC(18,2) NOT NULL,   -- X
    mutuario_pf                    NUMERIC(18,2) NOT NULL,   -- Y
    mutuario_pj                    NUMERIC(18,2) NOT NULL,   -- Z
    primeiro_cred_pj               BOOLEAN NOT NULL,         -- AA
    valor_maximo_pj                NUMERIC(18,2) NOT NULL,   -- AB
    exposicao_garantia             NUMERIC(18,2) NOT NULL,   -- AC
    PRIMARY KEY (empresa_id, sienge_id, mes),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

-- Última execução por obra: quando, quem, com qual versão dos Parâmetros e quantas unidades do Geral.
CREATE TABLE dfc_projecao_cef_execucao (
    empresa_id         INTEGER NOT NULL,
    sienge_id          INTEGER NOT NULL,
    versao_parametros  INTEGER NOT NULL,
    unidades           INTEGER NOT NULL,
    meses              INTEGER NOT NULL,
    usuario_id         INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em      TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, sienge_id),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

-- ─── Operações > DFC Construtoras > Repasses: mês do registro manual — ver database/migrations/2026-10-19-repasses-registro-manual.sql ───
-- Cliente sem registro no Geral: o mês informado à mão substitui assinatura + prazo dos Parâmetros na
-- Projeção CEF. Fora de extrato_unidades (a importação do Geral regrava as unidades) — nunca é desfeito
-- por uma importação; a data de registro real, quando vier, prevalece.
CREATE TABLE dfc_repasses_registro_manual (
    empresa_id               INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    contrato_empreendimento  VARCHAR(20) NOT NULL,
    numero_contrato_unidade  VARCHAR(20) NOT NULL,
    mes                      DATE NOT NULL,
    usuario_id               INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em            TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (empresa_id, contrato_empreendimento, numero_contrato_unidade)
);

-- ─── Operações > DFC Construtoras > Orçamentos: valor informado — ver database/migrations/2026-10-14-dfc-orcamento-informado.sql ───
-- Por centro, conta e mês, nas contas com Origem Projeção HORIZON_ORCAMENTO_INFORMADO.
CREATE TABLE dfc_orcamento_informado (
    empresa_id     INTEGER NOT NULL,
    centro_id      INTEGER NOT NULL,
    sienge_id      INTEGER NOT NULL,
    mes            DATE NOT NULL CHECK (EXTRACT(DAY FROM mes) = 1),
    -- NULL = valor limpo (guarda quem limpou e quando, pro log) — migration 2026-10-14-dfc-orcamento-versoes.sql.
    valor          NUMERIC(18,2),
    usuario_id     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em  TIMESTAMP DEFAULT NOW(),
    -- De onde veio: TELA (aba Orçamentos), MCP (Claude) ou PLANILHA (Planilha Orçamentária) — migration 2026-10-15-dfc-planilha-orcamentaria.sql.
    via            VARCHAR(10) NOT NULL DEFAULT 'TELA' CHECK (via IN ('TELA', 'MCP', 'PLANILHA')),
    PRIMARY KEY (empresa_id, centro_id, sienge_id, mes),
    FOREIGN KEY (centro_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

-- Importações da Planilha Orçamentária — migration 2026-10-15-dfc-planilha-orcamentaria.sql.
CREATE TABLE dfc_orcamento_importacoes (
    id           SERIAL PRIMARY KEY,
    empresa_id   INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    usuario_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    arquivo      VARCHAR(255),
    linhas       INTEGER NOT NULL,
    incluidos    INTEGER NOT NULL,
    alterados    INTEGER NOT NULL,
    limpos       INTEGER NOT NULL,
    criado_em    TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_dfc_orcamento_importacoes_empresa ON dfc_orcamento_importacoes (empresa_id, criado_em DESC);

-- ─── Operações > DFC Construtoras > Orçamentos: versões, consolidado e log — ver database/migrations/2026-10-14-dfc-orcamento-versoes.sql ───
CREATE TABLE dfc_orcamento_versoes (
    id           SERIAL PRIMARY KEY,
    empresa_id   INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    numero       INTEGER NOT NULL,
    usuario_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    -- Relógio da aplicação (o do Postgres da VPS é deslocado — ver monitor-integracoes/executor.js).
    criado_em    TIMESTAMPTZ NOT NULL,
    valores      INTEGER NOT NULL,   -- quantos valores a versão tem
    inclusoes    INTEGER NOT NULL,
    alteracoes   INTEGER NOT NULL,
    exclusoes    INTEGER NOT NULL,
    UNIQUE (empresa_id, numero)
);

-- Orçamento consolidado: os valores da última versão salva (o que a aba Orçamentos mostra).
CREATE TABLE dfc_orcamento_valores (
    empresa_id   INTEGER NOT NULL,
    centro_id    INTEGER NOT NULL,
    sienge_id    INTEGER NOT NULL,
    mes          DATE NOT NULL CHECK (EXTRACT(DAY FROM mes) = 1),
    valor        NUMERIC(18,2) NOT NULL,
    origem       VARCHAR(40),
    versao_id    INTEGER NOT NULL REFERENCES dfc_orcamento_versoes(id) ON DELETE CASCADE,
    PRIMARY KEY (empresa_id, centro_id, sienge_id, mes),
    FOREIGN KEY (centro_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

-- Log de alterações de cada valor: uma linha por valor que entrou (INCLUSAO), mudou (ALTERACAO) ou
-- saiu (EXCLUSAO) numa versão. `fonte`: MANUAL (digitado na aba), INTEGRACAO (Projeção CEF, Aging
-- do Sienge) ou PLANO (mudança no plano de contas — origem / Projeta DFC). `responsavel_*`: quem
-- fez a mudança na origem e quando (null em integração agendada); quem salvou a versão está nela.
CREATE TABLE dfc_orcamento_log (
    id               BIGSERIAL PRIMARY KEY,
    empresa_id       INTEGER NOT NULL,
    centro_id        INTEGER NOT NULL,
    sienge_id        INTEGER NOT NULL,
    mes              DATE NOT NULL,
    versao_id        INTEGER NOT NULL REFERENCES dfc_orcamento_versoes(id) ON DELETE CASCADE,
    tipo             VARCHAR(10) NOT NULL CHECK (tipo IN ('INCLUSAO', 'ALTERACAO', 'EXCLUSAO')),
    valor_anterior   NUMERIC(18,2),
    valor_novo       NUMERIC(18,2),
    origem           VARCHAR(40),
    fonte            VARCHAR(12) NOT NULL CHECK (fonte IN ('MANUAL', 'INTEGRACAO', 'PLANO')),
    fonte_descricao  VARCHAR(255),
    responsavel_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    responsavel_em   TIMESTAMPTZ
);

CREATE INDEX idx_dfc_orcamento_log_valor ON dfc_orcamento_log (empresa_id, centro_id, sienge_id, mes);

-- ─── Operações > DFC Construtoras > Plano Contas: ficha de desembolso (EMPRESARIAL DESEMBOLSO) — ver database/migrations/2026-10-14-dfc-desembolso-fichas.sql ───
CREATE TABLE dfc_desembolso_fichas (
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    sienge_id      INTEGER NOT NULL,             -- a natureza (conta do plano)
    periodo_de     DATE NOT NULL,                -- emissão dos títulos considerados
    periodo_ate    DATE NOT NULL,
    titulos        INTEGER NOT NULL,
    parcelas       INTEGER NOT NULL,
    valor          NUMERIC(18,2) NOT NULL,
    prazo_medio    NUMERIC(8,1),                 -- dias emissão -> vencimento, ponderado pelo valor ("Prazo Desembolso")
    prazo_mediano  INTEGER,
    ficha          JSONB NOT NULL,               -- o resto da ficha (distribuições, padrões, credores, curva)
    usuario_id     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    calculado_em   TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (empresa_id, sienge_id)
);

-- ─── Operações > DFC Construtoras > Centros Custos: AGRUPADORES (próprios da DFC) — ver database/migrations/2026-12-09-dfc-agrupadores.sql ───
-- Um agrupador junta centros (ex.: EASY = EASY 1 + EASY 2). "Projeta DFC" é do agrupador (gravado também em
-- centros_custo_sienge.projeta_dfc de cada centro dele). Na aba Plano Contas, os planos mostram os agrupadores.
CREATE TABLE dfc_agrupadores (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome          VARCHAR(120) NOT NULL,
    projeta_dfc   BOOLEAN NOT NULL DEFAULT TRUE,
    criado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_dfc_agrupadores_empresa ON dfc_agrupadores (empresa_id);

CREATE TABLE dfc_agrupadores_centros (
    empresa_id   INTEGER NOT NULL,
    centro_id    INTEGER NOT NULL,
    agrupador_id INTEGER NOT NULL REFERENCES dfc_agrupadores(id) ON DELETE CASCADE,
    PRIMARY KEY (empresa_id, centro_id),
    FOREIGN KEY (centro_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);
CREATE INDEX idx_dfc_agrupadores_centros_agrupador ON dfc_agrupadores_centros (agrupador_id);

-- ─── Operações > DFC Construtoras > Plano Contas: versão por centro de custo — ver database/migrations/2026-10-14-dfc-plano-contas-versoes.sql ───
-- Planos agrupadores (ver database/migrations/2026-12-01-plano-contas-grupos.sql): um plano com nome seguido
-- por vários centros. A classificação fica em dfc_plano_contas_grupo_contas e é replicada na versão de cada
-- centro dele (dfc_plano_contas_versoes.grupo_id + dfc_plano_contas_centro).
CREATE TABLE dfc_plano_contas_grupos (
    id          SERIAL PRIMARY KEY,
    empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome        VARCHAR(120) NOT NULL,
    usuario_id  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em   TIMESTAMP DEFAULT NOW(),
    UNIQUE (empresa_id, id)
);
CREATE UNIQUE INDEX uq_dfc_plano_contas_grupos_nome ON dfc_plano_contas_grupos (empresa_id, lower(nome));

CREATE TABLE dfc_plano_contas_grupo_contas (
    empresa_id       INTEGER NOT NULL,
    grupo_id         INTEGER NOT NULL,
    sienge_id        INTEGER NOT NULL,
    projeta_dfc      BOOLEAN NOT NULL DEFAULT TRUE,
    mascara_id       INTEGER REFERENCES dfc_mascaras(id) ON DELETE SET NULL,
    origem_projecao  VARCHAR(40) CHECK (origem_projecao IN (
                         'CEF_NOVO_REGISTRO', 'CEF_MEDICAO', 'CEF_CREDITO_PJ', 'CEF_JUROS', 'CEF_AMORTIZACAO',
                         'SIENGE_ORCAMENTO_EMPRESARIAL', 'SIENGE_AGING', 'HORIZON_ORCAMENTO_INFORMADO')),
    atualizado_em    TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, grupo_id, sienge_id),
    FOREIGN KEY (empresa_id, grupo_id) REFERENCES dfc_plano_contas_grupos(empresa_id, id) ON DELETE CASCADE,
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES planos_financeiros_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX uq_dfc_plano_contas_grupo_contas_origem_cef
    ON dfc_plano_contas_grupo_contas (empresa_id, grupo_id, origem_projecao)
    WHERE origem_projecao LIKE 'CEF\_%';

CREATE TRIGGER trg_dfc_plano_contas_grupo_contas_atualizado_em
    BEFORE UPDATE ON dfc_plano_contas_grupo_contas
    FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

-- Quais centros têm versão própria (grupo_id NULL) ou seguem um agrupador (grupo_id preenchido).
CREATE TABLE dfc_plano_contas_versoes (
    empresa_id   INTEGER NOT NULL,
    centro_id    INTEGER NOT NULL,
    usuario_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em    TIMESTAMP DEFAULT NOW(),
    grupo_id     INTEGER,
    PRIMARY KEY (empresa_id, centro_id),
    FOREIGN KEY (centro_id, empresa_id) REFERENCES centros_custo_sienge(sienge_id, empresa_id) ON DELETE CASCADE,
    CONSTRAINT dfc_plano_contas_versoes_grupo_fkey
        FOREIGN KEY (empresa_id, grupo_id) REFERENCES dfc_plano_contas_grupos(empresa_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_dfc_plano_contas_versoes_grupo ON dfc_plano_contas_versoes (empresa_id, grupo_id);

-- Máscara DFC / Origem Projeção de cada conta, na versão do centro (mesmos campos de dfc_plano_contas).
CREATE TABLE dfc_plano_contas_centro (
    empresa_id       INTEGER NOT NULL,
    centro_id        INTEGER NOT NULL,
    sienge_id        INTEGER NOT NULL,
    -- "Projeta DFC": desmarcada, a conta não aparece no Orçamento (migration 2026-10-14-dfc-plano-contas-projeta.sql).
    projeta_dfc      BOOLEAN NOT NULL DEFAULT TRUE,
    mascara_id       INTEGER REFERENCES dfc_mascaras(id) ON DELETE SET NULL,
    origem_projecao  VARCHAR(40) CHECK (origem_projecao IN (
                         'CEF_NOVO_REGISTRO', 'CEF_MEDICAO', 'CEF_CREDITO_PJ', 'CEF_JUROS', 'CEF_AMORTIZACAO',
                         'SIENGE_ORCAMENTO_EMPRESARIAL', 'SIENGE_AGING', 'HORIZON_ORCAMENTO_INFORMADO')),
    atualizado_em    TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, centro_id, sienge_id),
    FOREIGN KEY (empresa_id, centro_id) REFERENCES dfc_plano_contas_versoes(empresa_id, centro_id) ON DELETE CASCADE,
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES planos_financeiros_sienge(sienge_id, empresa_id) ON DELETE CASCADE
);

-- Cada origem CEF_* só em uma conta, dentro de cada versão.
CREATE UNIQUE INDEX uq_dfc_plano_contas_centro_origem_cef
    ON dfc_plano_contas_centro (empresa_id, centro_id, origem_projecao)
    WHERE origem_projecao LIKE 'CEF\_%';

CREATE TRIGGER trg_dfc_plano_contas_centro_atualizado_em
    BEFORE UPDATE ON dfc_plano_contas_centro
    FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

-- ─── MCP do DFC Construtoras: OAuth e views da SQL livre — ver database/migrations/2026-10-14-mcp-dfc-oauth.sql ───
-- Clientes OAuth registrados dinamicamente (RFC 7591) — o Claude se registra sozinho.
CREATE TABLE IF NOT EXISTS mcp_oauth_clientes (
    client_id      VARCHAR(64) PRIMARY KEY,
    client_name    VARCHAR(200),
    redirect_uris  JSONB NOT NULL,
    criado_em      TIMESTAMPTZ NOT NULL
);

-- Códigos de autorização (uso único, 5 minutos), com o desafio PKCE (S256).
CREATE TABLE IF NOT EXISTS mcp_oauth_codigos (
    code_hash       CHAR(64) PRIMARY KEY,
    client_id       VARCHAR(64) NOT NULL REFERENCES mcp_oauth_clientes(client_id) ON DELETE CASCADE,
    conector_id     INTEGER NOT NULL REFERENCES integracoes_mcp(id) ON DELETE CASCADE,
    usuario_id      INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    redirect_uri    TEXT NOT NULL,
    code_challenge  VARCHAR(128) NOT NULL,
    expira_em       TIMESTAMPTZ NOT NULL,
    usado_em        TIMESTAMPTZ
);

-- Sessões (um login no Claude): token de acesso (1 hora, renovável) e de renovação, ambos só como
-- hash SHA-256. `sessao_expira_em` = login + sessao_horas do conector: depois disso nada renova.
-- Datas gravadas com o relógio da aplicação (o do Postgres da VPS é deslocado).
CREATE TABLE IF NOT EXISTS mcp_oauth_sessoes (
    id                SERIAL PRIMARY KEY,
    conector_id       INTEGER NOT NULL REFERENCES integracoes_mcp(id) ON DELETE CASCADE,
    usuario_id        INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    client_id         VARCHAR(64) NOT NULL REFERENCES mcp_oauth_clientes(client_id) ON DELETE CASCADE,
    access_hash       CHAR(64) NOT NULL UNIQUE,
    refresh_hash      CHAR(64) NOT NULL UNIQUE,
    access_expira_em  TIMESTAMPTZ NOT NULL,
    sessao_expira_em  TIMESTAMPTZ NOT NULL,
    criado_em         TIMESTAMPTZ NOT NULL,
    ultimo_uso_em     TIMESTAMPTZ,
    revogada_em       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_sessoes_conector ON mcp_oauth_sessoes (conector_id);

-- Views da ferramenta de SQL livre do MCP do DFC (mesmo esquema das mcp_* da cobrança: cada uma filtra
-- a empresa por current_setting('app.empresa_id'), definida pela ferramenta na mesma transação).
CREATE OR REPLACE VIEW mcp_dfc_centros_custo AS
    SELECT * FROM centros_custo_sienge WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_naturezas AS
    SELECT * FROM planos_financeiros_sienge WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_mascaras AS
    SELECT * FROM dfc_mascaras WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_plano_contas AS
    SELECT * FROM dfc_plano_contas WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_plano_contas_centro AS
    SELECT * FROM dfc_plano_contas_centro WHERE empresa_id = current_setting('app.empresa_id', true)::int;
-- Com o nome da classificação (pelo id) na coluna "classificacao" — migration 2026-10-29-contas-classificacao-id.sql.
CREATE OR REPLACE VIEW mcp_dfc_contas_bancarias AS
    SELECT c.*, cb.nome AS classificacao
      FROM contas_bancarias_sienge c
      LEFT JOIN classificacoes_bancarias cb ON cb.id = c.classificacao_id
     WHERE c.empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_extrato AS
    SELECT * FROM sie_extrato_contas WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_extrato_rateio AS
    SELECT * FROM sie_extrato_contas_rateio WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_orcamento_valores AS
    SELECT * FROM dfc_orcamento_valores WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_orcamento_versoes AS
    SELECT * FROM dfc_orcamento_versoes WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_orcamento_log AS
    SELECT * FROM dfc_orcamento_log WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_orcamento_informado AS
    SELECT * FROM dfc_orcamento_informado WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_projecao_cef AS
    SELECT * FROM dfc_projecao_cef WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_parametros AS
    SELECT * FROM dfc_parametros_versoes WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_avanco_manual AS
    SELECT * FROM dfc_avanco_manual WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_unidades_caixa AS
    SELECT * FROM extrato_unidades WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_contas_pagar AS
    SELECT * FROM sie_outcome WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_contas_pagar_categorias AS
    SELECT * FROM sie_outcome_categorias WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_contas_receber AS
    SELECT * FROM sie_income WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_contas_receber_categorias AS
    SELECT * FROM sie_income_categorias WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_desembolso_fichas AS
    SELECT * FROM dfc_desembolso_fichas WHERE empresa_id = current_setting('app.empresa_id', true)::int;
CREATE OR REPLACE VIEW mcp_dfc_orcamento_empresarial AS
    SELECT b.empresa_id, b.registro_id, b.id AS orcamento_id, b.version_number, b.description AS orcamento,
           b.cost_center_id, b.cost_center_name, c.id AS natureza_id, c.description AS natureza, c.type AS tipo_linha,
           v.month_year, v.mes, v.total_price
      FROM sie_business_budget b
      JOIN sie_business_budget_categorias c ON c.registro_id = b.registro_id
      JOIN sie_business_budget_valores v ON v.categoria_id = c.categoria_id
     WHERE b.empresa_id = current_setting('app.empresa_id', true)::int;

-- ─── Dashboards: tela favorita de cada usuário — ver database/migrations/2026-10-15-dashboards-favoritos.sql ───
CREATE TABLE IF NOT EXISTS usuarios_dashboard_favoritos (
    usuario_id     INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    dashboard      VARCHAR(60) NOT NULL,   -- ex.: 'economico-financeiro'
    tela           VARCHAR(60) NOT NULL,   -- ex.: 'aging'
    atualizado_em  TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (usuario_id, dashboard)
);

-- ─── Dashboards: filtros salvos de cada usuário — ver database/migrations/2026-10-28-dashboards-filtros-salvos.sql ───
CREATE TABLE IF NOT EXISTS usuarios_dashboard_filtros (
    id             SERIAL PRIMARY KEY,
    usuario_id     INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    dashboard      VARCHAR(60) NOT NULL,
    tela           VARCHAR(60) NOT NULL,
    nome           VARCHAR(80) NOT NULL,
    filtros        JSONB NOT NULL,
    criado_em      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (usuario_id, empresa_id, dashboard, tela, nome)
);

-- ─── Operações > Cronogramas Obras > Configurações — ver database/migrations/2026-10-21-cronograma-configuracoes.sql ───
-- Regra de Atraso de Obra (fixa em meses ou pelo planejamento de um sistema) e a comunicação de
-- alteração de cronograma (conexão Z-API de disparo e destinatários, como em Repasses CEF), por empresa.
CREATE TABLE cronograma_config (
    empresa_id           INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    atraso_regra         VARCHAR(15) CHECK (atraso_regra IN ('FIXA', 'PLANEJAMENTO')),
    atraso_meses         INTEGER CHECK (atraso_meses > 0),
    atraso_sistema       VARCHAR(20) CHECK (atraso_sistema IN ('PREVISION')),
    atraso_etapa_id      INTEGER REFERENCES mascara_itens(id) ON DELETE SET NULL,   -- etapa que representa a construção
    atraso_cor           VARCHAR(7),   -- cor dos meses em atraso (NULL = padrão, vermelha)
    zapi_integracao_id   INTEGER REFERENCES integracoes_zapi(id) ON DELETE SET NULL,
    atualizado_por       INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em        TIMESTAMP DEFAULT NOW()
);

CREATE TABLE cronograma_comunicar_usuarios (
    empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    criado_em   TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (empresa_id, usuario_id)
);

-- ─── Operações > Cronogramas Obras > versões do cronograma ───
-- Alterar as datas das etapas de uma obra deixa a alteração pendente; ela só entra no Histórico de
-- Etapas (o cronograma) quando uma nova versão é gravada — e aí sai o comunicado de WhatsApp. Ver
-- database/migrations/2026-10-21-cronograma-versoes.sql.
CREATE TABLE cronograma_pendencias (
    empresa_id        INTEGER NOT NULL,
    sienge_id         INTEGER NOT NULL,
    datas             JSONB NOT NULL DEFAULT '{}'::jsonb,   -- { "<mascara_item_id>": "AAAA-MM-DD" | null }
    termino_alterado  BOOLEAN NOT NULL DEFAULT FALSE,
    data_termino      DATE,
    atualizado_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    atualizado_em     TIMESTAMP NOT NULL DEFAULT NOW(),
    PRIMARY KEY (empresa_id, sienge_id),
    FOREIGN KEY (sienge_id, empresa_id) REFERENCES centros_custo_sienge (sienge_id, empresa_id) ON DELETE CASCADE
);

CREATE TABLE cronograma_versoes (
    id            SERIAL PRIMARY KEY,
    empresa_id    INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    numero        INTEGER NOT NULL,
    observacao    TEXT,
    alteracoes    JSONB NOT NULL,   -- o que mudou, obra a obra e etapa a etapa
    cronograma    JSONB NOT NULL,   -- retrato do cronograma depois da versão (planilha de qualquer versão)
    comunicado    JSONB,            -- { status, enviados, falhas } do WhatsApp
    criado_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em     TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE (empresa_id, numero)
);

-- ─── Papel das consultas SQL do Claude (conectores MCP): só lê as views mcp_* ───
-- Ver database/migrations/2026-10-15-mcp-leitor-sql.sql (rode de novo ao criar view mcp_* nova).
DO $$
DECLARE v record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_leitor') THEN
    CREATE ROLE mcp_leitor NOLOGIN;
  END IF;
  EXECUTE format('GRANT mcp_leitor TO %I', current_user);
  GRANT USAGE ON SCHEMA public TO mcp_leitor;
  FOR v IN SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewname LIKE 'mcp\_%' LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO mcp_leitor', v.viewname);
  END LOOP;
END $$;

-- ─── API Horizon (api.horizonhub.com.br) — ver database/migrations/2026-10-28-api-horizon.sql ───
-- ---------- Chaves de API ----------
CREATE TABLE api_horizon_chaves (
    id             SERIAL PRIMARY KEY,
    usuario_id     INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,  -- dono: a API age com as permissões dele
    empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,  -- a chave só enxerga esta empresa
    prefixo        VARCHAR(16) NOT NULL,           -- início da chave, só pra reconhecer na tela
    chave_hash     CHAR(64) NOT NULL UNIQUE,       -- SHA-256 da chave (a chave em si não é guardada)
    grupos         TEXT[] NOT NULL DEFAULT '{}',   -- grupos de endpoints liberados (backend/src/modules/api-horizon/grupos.js)
    escopos        TEXT[] NOT NULL DEFAULT '{}',   -- permissões de escrita liberadas (ex.: notas:inativar)
    expira_em      TIMESTAMPTZ NOT NULL,
    ultimo_uso_em  TIMESTAMPTZ,
    revogada_em    TIMESTAMPTZ,                    -- revogada ou substituída por uma chave nova
    revogada_por   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Uma chave em uso por usuário: gerar outra revoga a anterior (ver chaves.service.js).
CREATE UNIQUE INDEX uq_api_horizon_chaves_usuario ON api_horizon_chaves (usuario_id) WHERE revogada_em IS NULL;

-- ---------- Tokens temporários (Bearer) ----------
CREATE TABLE api_horizon_tokens (
    token_hash  CHAR(64) PRIMARY KEY,
    chave_id    INTEGER NOT NULL REFERENCES api_horizon_chaves(id) ON DELETE CASCADE,
    ip          VARCHAR(64),
    criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expira_em   TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_api_horizon_tokens_expira ON api_horizon_tokens (expira_em);

-- ---------- Registro de chamadas (auditoria) ----------
CREATE TABLE api_horizon_requisicoes (
    id           BIGSERIAL PRIMARY KEY,
    chave_id     INTEGER REFERENCES api_horizon_chaves(id) ON DELETE SET NULL,
    usuario_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    metodo       VARCHAR(8) NOT NULL,
    rota         VARCHAR(300) NOT NULL,   -- caminho sem query string
    consulta     VARCHAR(1000),           -- query string (sem segredos: chave e token vão em cabeçalho)
    status       SMALLINT NOT NULL,
    ip           VARCHAR(64),
    user_agent   VARCHAR(300),
    duracao_ms   INTEGER,
    criado_em    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_api_horizon_requisicoes_chave ON api_horizon_requisicoes (chave_id, criado_em DESC);
CREATE INDEX idx_api_horizon_requisicoes_criado ON api_horizon_requisicoes (criado_em);

-- Mudança de status na própria nota (inativar/reativar, cancelamento e demais eventos fiscais).
CREATE OR REPLACE FUNCTION espiao_notas_marcar_atualizacao() RETURNS trigger AS $$
BEGIN
  IF NEW.inativa IS DISTINCT FROM OLD.inativa
     OR NEW.motivo_inativacao IS DISTINCT FROM OLD.motivo_inativacao
     OR NEW.situacao IS DISTINCT FROM OLD.situacao
     OR NEW.situacao_categoria IS DISTINCT FROM OLD.situacao_categoria
     OR NEW.apenas_resumo IS DISTINCT FROM OLD.apenas_resumo
     OR NEW.valor_total IS DISTINCT FROM OLD.valor_total THEN
    NEW.atualizado_em := NOW();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_espiao_notas_atualizacao
  BEFORE UPDATE ON espiao_notas
  FOR EACH ROW EXECUTE FUNCTION espiao_notas_marcar_atualizacao();

-- Vincular, trocar ou desfazer o vínculo com o contas a pagar também é mudança de status.
CREATE OR REPLACE FUNCTION espiao_notas_vinculos_marcar_nota() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE espiao_notas SET atualizado_em = NOW() WHERE id = OLD.nota_id;
  ELSE
    UPDATE espiao_notas SET atualizado_em = NOW() WHERE id = NEW.nota_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_espiao_notas_vinculos_atualizacao
  AFTER INSERT OR UPDATE OR DELETE ON espiao_notas_vinculos
  FOR EACH ROW EXECUTE FUNCTION espiao_notas_vinculos_marcar_nota();

-- ─── Cadastros › Novidades (ver database/migrations/2026-11-17-novidades.sql) ───
CREATE TABLE novidades (
    id             SERIAL PRIMARY KEY,
    nome           VARCHAR(150) NOT NULL,
    -- Módulo do Horizon de que trata (nome da tela, ex.: "Gestão de Cobranças"); opcional.
    modulo         VARCHAR(100),
    descricao      TEXT NOT NULL DEFAULT '',
    publico        VARCHAR(10) NOT NULL DEFAULT 'EMPRESAS' CHECK (publico IN ('TODOS', 'EMPRESAS')),
    midia          BYTEA,
    midia_tipo     VARCHAR(60),
    midia_nome     VARCHAR(255),
    midia_tamanho  INTEGER,
    -- Só aparece a partir deste dia (fuso de Brasília); é também a data "Lançada em".
    exibir_a_partir DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'America/Sao_Paulo')::date),
    -- Último dia em que aparece (NULL = sem fim); depois fica no cadastro como Encerrada.
    exibir_ate     DATE CHECK (exibir_ate IS NULL OR exibir_ate >= exibir_a_partir),
    -- Usuários cadastrados depois de exibir_a_partir também veem (false = só quem já existia).
    novos_usuarios BOOLEAN NOT NULL DEFAULT TRUE,
    criado_por     INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE novidades_empresas (
    novidade_id     INTEGER NOT NULL REFERENCES novidades(id) ON DELETE CASCADE,
    empresa_id      INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    todos_usuarios  BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (novidade_id, empresa_id)
);

CREATE TABLE novidades_usuarios (
    novidade_id  INTEGER NOT NULL,
    empresa_id   INTEGER NOT NULL,
    usuario_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    PRIMARY KEY (novidade_id, empresa_id, usuario_id),
    FOREIGN KEY (novidade_id, empresa_id) REFERENCES novidades_empresas(novidade_id, empresa_id) ON DELETE CASCADE
);
CREATE INDEX idx_novidades_usuarios_usuario ON novidades_usuarios (usuario_id);

CREATE TABLE novidades_vistas (
    novidade_id  INTEGER NOT NULL REFERENCES novidades(id) ON DELETE CASCADE,
    usuario_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    vista_em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (novidade_id, usuario_id)
);
