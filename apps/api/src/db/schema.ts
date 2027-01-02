/**
 * Modelo relacional — Fase 1 (fundação CRM).
 * Convenções (spec §7): UUID interno, tenant_id em toda tabela de negócio, timestamptz (UTC),
 * row_version para concorrência otimista, dinheiro em centavos inteiros, enums como text + CHECK
 * (mais fáceis de evoluir que tipos enum do Postgres).
 * Tabelas de IXC, propostas, contratos e analytics entram nas fases seguintes.
 */
import { sql } from 'drizzle-orm';
import {
  pgTable, uuid, text, timestamp, boolean, integer, jsonb, primaryKey, uniqueIndex, index, check, bigint, serial, date, customType, doublePrecision, foreignKey, numeric, type AnyPgColumn,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

const id = () => uuid('id').primaryKey().defaultRandom();
const tenantId = () => uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'restrict' });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow();
const rowVersion = () => integer('row_version').notNull().default(1);
const inList = (col: string, values: readonly string[]) => sql.raw(`${col} in (${values.map((v) => `'${v}'`).join(',')})`);

// --------------------------------------------------------------- tenancy & IAM

export const tenants = pgTable('tenants', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  timezone: text('timezone').notNull().default('America/Sao_Paulo'),
  /** não usado (a arte do login é sempre a animação RevOps); mantido para não exigir migração */
  loginStyle: text('login_style').notNull().default('hexagono'),
  /** Topo do organograma de acessos (quem encabeça a estrutura), editável em Usuários → Organograma */
  orgTopName: text('org_top_name'),
  orgTopTitle: text('org_top_title'),
  /** Quem pode ver o organograma (só consulta), além da Administração: pessoas e perfis autorizados */
  orgChartViewerIds: uuid('org_chart_viewer_ids').array().notNull().default(sql`'{}'::uuid[]`),
  orgChartViewerProfiles: text('org_chart_viewer_profiles').array().notNull().default(sql`'{}'::text[]`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable(
  'users',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    active: boolean('active').notNull().default(true),
    lastLoginAt: ts('last_login_at'),
    failedLogins: integer('failed_logins').notNull().default(0),
    /** pode entrar de qualquer IP, mesmo com o acesso por IP ligado na empresa (viagem, diretoria) */
    ipBypass: boolean('ip_bypass').notNull().default(false),
    /** usuário de webservice (integração): não entra pela tela, só pela API com token; acesso pelo perfil */
    service: boolean('service').notNull().default(false),
    lockedUntil: ts('locked_until'),
    /** Cargo exibido no topo (ex.: "Comercial"). */
    jobTitle: text('job_title'),
    primaryHome: text('primary_home'),
    /** WhatsApp para avisos internos (pedidos de aprovação). */
    phone: text('phone'),
    /** Usuário e grupos dela no GLPI (Dados Planejados: chamados atribuídos a ela ou aos grupos dela). */
    glpiUserId: integer('glpi_user_id'),
    glpiUserName: text('glpi_user_name'),
    glpiGroupIds: integer('glpi_group_ids').array().notNull().default(sql`'{}'::int[]`),
    glpiGroupNames: text('glpi_group_names').array().notNull().default(sql`'{}'::text[]`),
    /** Metas mensais usadas em "Meta do mês" e "Meu desempenho" no Início. */
    goalSales: integer('goal_sales').notNull().default(0),
    goalProposals: integer('goal_proposals').notNull().default(0),
    goalLeads: integer('goal_leads').notNull().default(0),
    /** Setores (Comercial, Financeiro, Jurídico...): definem quem recebe tarefas e quem conclui cada etapa dos contratos. */
    sectors: text('sectors').array().notNull().default(sql`'{}'::text[]`),
    /** true = só acompanha os setores (vê), sem atuar na operação: não recebe tarefas nem conclui etapas */
    sectorViewer: boolean('sector_viewer').notNull().default(false),
    /** cargo nos setores: observador, operador ou liderança (quem aprova) */
    sectorRole: text('sector_role').notNull().default('operador'),
    /** CSM (Sucesso do Cliente): recebe carteira e aparece nos filtros de CSM */
    isCsm: boolean('is_csm').notNull().default(false),
    /** Papéis do Playbook Comercial que a pessoa ocupa (GC, SC, ANC, ASC...): parametrizado no cadastro do usuário. */
    playbookRoles: text('playbook_roles').array().notNull().default(sql`'{}'::text[]`),
    /** Conta Google vinculada no primeiro login com Google (identificador "sub"). */
    googleSub: text('google_sub'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    // e-mail global: login sem escolher empresa. Usuário multiempresa fica para fase posterior (ver DECISIONS).
    emailUq: uniqueIndex('users_email_uq').on(sql`lower(${t.email})`),
    tenantIdx: index('users_tenant_idx').on(t.tenantId),
  }),
);

export const roles = pgTable(
  'roles',
  {
    id: id(),
    tenantId: tenantId(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('roles_tenant_key_uq').on(t.tenantId, t.key) }),
);

/** Matriz de segurança: nível de acesso de cada perfil em cada módulo. */
export const accessPolicies = pgTable(
  'access_policies',
  {
    roleId: uuid('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
    module: text('module').notNull(),
    level: text('level').notNull(),
    updatedAt: updatedAt(),
    updatedBy: uuid('updated_by'),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.roleId, t.module] }),
    moduleCk: check('access_module_ck', inList('module', ['inicio', 'leads', 'oportunidades', 'clientes', 'atividades', 'relatorios', 'campanhas', 'contratos', 'projetos', 'desempenho', 'resultados', 'inteligencia', 'email', 'orcamento', 'pessoas', 'configuracoes'])),
    levelCk: check('access_level_ck', inList('level', ['nenhum', 'proprio', 'equipe', 'total'])),
  }),
);

export const userAvatars = pgTable('user_avatars', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  data: bytea('data').notNull(),
  updatedAt: updatedAt(),
});

/** Perfil Relatórios: o que cada usuário mostra na TV da sala. */
export const reportRooms = pgTable('report_rooms', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  tenantId: tenantId(),
  screens: text('screens').array().notNull().default(sql`'{}'::text[]`),
  alerts: text('alerts').array().notNull().default(sql`'{}'::text[]`),
  message: text('message'),
  seconds: integer('seconds').notNull().default(45),
  teamIds: uuid('team_ids').array().notNull().default(sql`'{}'::uuid[]`),
  showMoney: boolean('show_money').notNull().default(false),
  updatedAt: updatedAt(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
});

/** Espaços de imagem da Personalização (logo, mascotes, banner…), por empresa. */
export const brandAssets = pgTable(
  'brand_assets',
  {
    tenantId: tenantId(),
    slot: text('slot').notNull(),
    mime: text('mime').notNull(),
    data: bytea('data').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.slot] }) }),
);

/** Catálogo de planos. Nesta fase é mantido manualmente pela gerência; a autoridade futura é o IXC. */
export const plans = pgTable(
  'plans',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    line: text('line'),
    segment: text('segment').notNull().default('empresarial'),
    priceCents: integer('price_cents').notNull(),
    /** Banda do plano (Mbps), usada nas regras de caminho de entrega. */
    speedMbps: integer('speed_mbps'),
    /** Nome do serviço como sai na fatura. */
    invoiceServiceName: text('invoice_service_name'),
    /** Documento fiscal padrão do produto (código, ex.: NFS-e); cada filial define os tributos do seu documento com esse código. */
    fiscalDocCode: text('fiscal_doc_code'),
    /** Custo mensal de parceiros cobrados por plano (ex.: PlayHub), por id do parceiro, em centavos. */
    partnerCosts: jsonb('partner_costs').$type<Record<string, number>>().notNull().default({}),
    /** Produtos que compõem o plano: nome, quantidade, valor unitário e comissão por tipo de venda. */
    products: jsonb('products').$type<{ name: string; qty: number; unitPriceCents: number; commissionAtiva: { kind: 'percent' | 'fixo'; value: number } | null; commissionReceptiva: { kind: 'percent' | 'fixo'; value: number } | null }[]>().notNull().default([]),
    active: boolean('active').notNull().default(true),
    sourceSystem: text('source_system').notNull().default('catalogo_manual'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    uq: uniqueIndex('plans_tenant_name_uq').on(t.tenantId, t.name),
    priceCk: check('plans_price_ck', sql`price_cents >= 0`),
  }),
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.roleId] }) }),
);

export const teams = pgTable(
  'teams',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    homeModel: text('home_model'),
    /** Time inativo some das escolhas (cadastro de usuário, filtros); quem já é membro continua vinculado. */
    active: boolean('active').notNull().default(true),
    /** Gestão de Resultados: unidade organizacional a que o time pertence e líder substituto */
    orgUnitId: uuid('org_unit_id'),
    substituteLeadId: uuid('substitute_lead_id'),
    /** Gestores do time (um gestor pode ter vários times; veem e acompanham só os times que gerem). */
    managerIds: uuid('manager_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** Tipo de cada gestor (organograma): hierárquico e funcional, só hierárquico ou só funcional. Ausente = os dois. */
    managerKinds: jsonb('manager_kinds').$type<Record<string, 'hierarquico_funcional' | 'hierarquico' | 'funcional'>>().notNull().default(sql`'{}'::jsonb`),
    /** Diretoria a que o time responde (topo da cadeia Diretor > Gestor > Líder > Operação). */
    directorIds: uuid('director_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** Grupo de pessoas avulsas sob a gestão funcional desta pessoa (não é um setor: só aparece no organograma em edição). */
    functionalGroupOf: uuid('functional_group_of'),
    /** Time excluído: some de todas as escolhas e listas; o histórico continua apontando para ele. */
    deletedAt: ts('deleted_at'),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('teams_tenant_name_uq').on(t.tenantId, t.name) }),
);

export const teamMemberships = pgTable(
  'team_memberships',
  {
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    isLead: boolean('is_lead').notNull().default(false),
    /** operação (faz parte do time) ou participante (colabora com o time; não entra no organograma do setor) */
    role: text('role').notNull().default('operacao'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.teamId, t.userId] }), roleCk: check('team_memberships_role_ck', sql`${t.role} in ('operacao','participante')`) }),
);

/** Redefinição de senha por e-mail: só o hash do código, uso único, expira em 1 hora. */
export const passwordResets = pgTable('password_resets', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tenantId: tenantId(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: createdAt(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    userAgent: text('user_agent'),
  },
  (t) => ({ userIdx: index('sessions_user_idx').on(t.userId) }),
);

// --------------------------------------------------------------- origem e campanhas

export const leadSources = pgTable(
  'lead_sources',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    /** excluído pela administração (ADR-150): some das telas; registros antigos guardam a origem */
    deletedAt: ts('deleted_at'),
  },
  (t) => ({ uq: uniqueIndex('lead_sources_tenant_name_uq').on(t.tenantId, t.name) }),
);

export const campaigns = pgTable(
  'campaigns',
  {
    id: id(),
    tenantId: tenantId(),
    sourceId: uuid('source_id').references(() => leadSources.id),
    name: text('name').notNull(),
    startsOn: ts('starts_on'),
    endsOn: ts('ends_on'),
    active: boolean('active').notNull().default(true),
    // concepção
    objective: text('objective'),
    audience: text('audience'),
    offer: text('offer'),
    message: text('message'),
    channels: text('channels').array().notNull().default(sql`'{}'::text[]`),
    notes: text('notes'),
    ownerId: uuid('owner_id').references(() => users.id),
    /** Orçamento total previsto, em centavos. */
    budgetCents: bigint('budget_cents', { mode: 'number' }),
    targetLeads: integer('target_leads'),
    targetSales: integer('target_sales'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({ uq: uniqueIndex('campaigns_tenant_name_uq').on(t.tenantId, t.name) }),
);

/** Gastos realizados da campanha (mídia, produção, brindes…). */
export const campaignCosts = pgTable(
  'campaign_costs',
  {
    id: id(),
    tenantId: tenantId(),
    campaignId: uuid('campaign_id').notNull().references(() => campaigns.id),
    spentOn: date('spent_on', { mode: 'string' }).notNull(),
    category: text('category').notNull(),
    description: text('description').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ byCampaign: index('campaign_costs_campaign_idx').on(t.tenantId, t.campaignId) }),
);

// --------------------------------------------------------------- pessoas e clientes

/** Pessoa/contato. Não é cliente nem lead: é quem conversa com a empresa. */
export const contacts = pgTable(
  'contacts',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    /** CPF ou CNPJ (opcional; vem do IXC ou da importação). */
    document: text('document'),
    createdBy: uuid('created_by').references(() => users.id),
    isProvisional: boolean('is_provisional').notNull().default(false),
    /** Responsável pela carteira: define o que o vendedor (nível Próprio) enxerga em Clientes. */
    ownerId: uuid('owner_id').references(() => users.id),
    segment: text('segment').notNull().default('empresarial'),
    city: text('city'),
    /** natureza da organização (pública/privada); preenchida aos poucos, sem obrigar */
    nature: text('nature'),
    sourceSystem: text('source_system').notNull().default('crm'),
    externalId: text('external_id'),
    /** Valores dos campos personalizados de cliente (definidos em customer_fields). */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
    rowVersion: rowVersion(),
  },
  (t) => ({
    segmentCk: check('contacts_segment_ck', inList('segment', ['empresarial', 'governamental', 'institucional'])),
    natureCk: check('contacts_nature_ck', sql`nature is null or nature in ('publica', 'privada')`),
    ownerIdx: index('contacts_tenant_owner_idx').on(t.tenantId, t.ownerId),
    tenantIdx: index('contacts_tenant_name_idx').on(t.tenantId, t.name),
    extUq: uniqueIndex('contacts_ext_uq').on(t.tenantId, t.sourceSystem, t.externalId),
  }),
);

/** Cliente = contato com relação contratual (atual ou passada). Vem do IXC a partir da Fase 3/4. */
export const customers = pgTable(
  'customers',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    displayName: text('display_name').notNull(),
    lifecycle: text('lifecycle').notNull().default('prospect'),
    planId: uuid('plan_id').references(() => plans.id),
    contractStart: date('contract_start', { mode: 'string' }),
    nextDueOn: date('next_due_on', { mode: 'string' }),
    /** Fim do contrato (cancelamento). Usado na vida média do LTV histórico. */
    contractEnd: date('contract_end', { mode: 'string' }),
    /** Motivo do cancelamento (vem do IXC na integração; aqui pode ser informado à mão). */
    cancelReason: text('cancel_reason'),
    /** Condomínio onde o cliente está instalado (mapa por zona e condomínio). */
    condominiumId: uuid('condominium_id'),
    sourceSystem: text('source_system').notNull().default('crm'),
    externalId: text('external_id'),
    sourceUpdatedAt: ts('source_updated_at'),
    ingestedAt: ts('ingested_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    lifecycleCk: check('customers_lifecycle_ck', inList('lifecycle', ['prospect', 'em_implantacao', 'ativo', 'inadimplente', 'suspenso', 'cancelado', 'reativado'])),
    extUq: uniqueIndex('customers_ext_uq').on(t.tenantId, t.sourceSystem, t.externalId),
    contactIdx: index('customers_contact_idx').on(t.tenantId, t.contactId),
  }),
);

export const customerExternalIds = pgTable(
  'customer_external_ids',
  {
    id: id(),
    tenantId: tenantId(),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
    system: text('system').notNull(),
    externalId: text('external_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('customer_ext_ids_uq').on(t.tenantId, t.system, t.externalId) }),
);

export const addresses = pgTable(
  'addresses',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').references(() => contacts.id),
    customerId: uuid('customer_id').references(() => customers.id),
    street: text('street'),
    number: text('number'),
    complement: text('complement'),
    district: text('district'),
    city: text('city'),
    state: text('state'),
    postalCode: text('postal_code'),
    validFrom: ts('valid_from').notNull().defaultNow(),
    validTo: ts('valid_to'),
    createdAt: createdAt(),
  },
  (t) => ({ contactIdx: index('addresses_contact_idx').on(t.tenantId, t.contactId) }),
);

// --------------------------------------------------------------- leads

export const leads = pgTable(
  'leads',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    status: text('status').notNull().default('novo'),
    sourceId: uuid('source_id').references(() => leadSources.id),
    campaignId: uuid('campaign_id').references(() => campaigns.id),
    ownerId: uuid('owner_id').references(() => users.id),
    interests: text('interests').array().notNull().default(sql`'{}'::text[]`),
    nextAction: text('next_action'),
    nextActionAt: ts('next_action_at'),
    firstContactAt: ts('first_contact_at'),
    lastContactAt: ts('last_contact_at'),
    notes: text('notes'),
    /** Canal do contato (metadado opcional) e descrição da última interação ("Formulário site"). */
    channel: text('channel'),
    lastInteractionNote: text('last_interaction_note'),
    convertedOpportunityId: uuid('converted_opportunity_id'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
    rowVersion: rowVersion(),
  },
  (t) => ({
    statusCk: check('leads_status_ck', inList('status', ['novo', 'em_contato', 'qualificado', 'convertido', 'descartado'])),
    tenantCreatedIdx: index('leads_tenant_created_idx').on(t.tenantId, t.createdAt),
    tenantOwnerIdx: index('leads_tenant_owner_idx').on(t.tenantId, t.ownerId),
  }),
);

// --------------------------------------------------------------- funil

/** Jornada de venda = um pipeline com etapas próprias. Definidas pelo modelo de instrução ativo. */
export const pipelines = pgTable(
  'pipelines',
  {
    id: id(),
    tenantId: tenantId(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    segments: text('segments').array().notNull().default(sql`'{}'::text[]`),
    isDefault: boolean('is_default').notNull().default(false),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('pipelines_uq').on(t.tenantId, t.key) }),
);

export const pipelineStages = pgTable(
  'pipeline_stages',
  {
    id: id(),
    tenantId: tenantId(),
    pipelineId: uuid('pipeline_id').notNull().references(() => pipelines.id),
    key: text('key').notNull(),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    isTerminal: boolean('is_terminal').notNull().default(false),
    /** open | won | lost — won/lost têm sempre as chaves 'ganha' / 'perdida'. */
    kind: text('kind').notNull().default('open'),
    color: text('color'),
    /** Exigências para ENTRAR na etapa: { proposta, plano, proximaAcao, respostasObrigatorias }. */
    /** tipos de venda em que a etapa aparece (vazio = todos) — ADR-150 */
    saleKinds: text('sale_kinds').array().notNull().default(sql`'{}'::text[]`),
    requirements: jsonb('requirements').$type<{ proposta?: boolean; plano?: boolean; proximaAcao?: boolean; respostasObrigatorias?: boolean }>().notNull().default({}),
    active: boolean('active').notNull().default(true),
  },
  (t) => ({
    uq: uniqueIndex('pipeline_stages_pipe_uq').on(t.pipelineId, t.key),
    kindCk: check('pipeline_stages_kind_ck', inList('kind', ['open', 'won', 'lost'])),
  }),
);

/** Filial que vende (ex.: BKT Soluções, UPNET). Lista da empresa, mantida pela gerência. */
export type BranchProposalData = { legalName?: string; ie?: string; address?: string; postalCode?: string; phone?: string; email?: string; bankName?: string; bankAgency?: string; bankAccount?: string };
export const salesBranches = pgTable('sales_branches', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  position: integer('position').notNull().default(0),
  /** Emitente: CNPJ, regime tributário e município (o contexto fiscal dos documentos da filial). */
  cnpj: text('cnpj'),
  taxRegime: text('tax_regime'),
  city: text('city'),
  state: text('state'),
  /** Tipos fiscais que a filial emite (venda, prestação de serviço, aluguel); vazio = todos. */
  fiscalKinds: text('fiscal_kinds').array().notNull().default(sql`'{}'::text[]`),
  /** Modelo de proposta padrão da filial: gerado ao entrar na etapa Proposta. */
  defaultProposalTemplateId: uuid('default_proposal_template_id'),
  /** Dados da filial nas propostas: razão social, IE, endereço, CEP, telefone, e-mail e dados bancários. */
  proposalData: jsonb('proposal_data').$type<BranchProposalData>().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('sales_branches_name_uq').on(t.tenantId, t.name),
  regimeCk: check('sales_branches_regime_ck', sql`tax_regime is null or tax_regime in ('simples_nacional','lucro_presumido','lucro_real','mei')`),
}));

/**
 * Papel timbrado da filial (Configurações → Modelos → Timbrado): página A4 em PNG, JPG ou PDF usada de fundo nos
 * documentos gerados pelo sistema (viabilidade econômica). As margens guardam a área livre do cabeçalho e do rodapé.
 */
export const branchLetterheads = pgTable('branch_letterheads', {
  id: id(),
  tenantId: tenantId(),
  branchId: uuid('branch_id').notNull().references(() => salesBranches.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull(),
  mime: text('mime').notNull(),
  data: bytea('data').notNull(),
  /** área do texto em milímetros a partir das bordas */
  topMm: integer('top_mm').notNull().default(35),
  bottomMm: integer('bottom_mm').notNull().default(25),
  sideMm: integer('side_mm').notNull().default(17),
  updatedBy: uuid('updated_by'),
  updatedAt: updatedAt(),
}, (t) => ({
  uq: uniqueIndex('branch_letterheads_branch_uq').on(t.branchId),
  mimeCk: check('branch_letterheads_mime_ck', sql`mime in ('image/png','image/jpeg','application/pdf')`),
}));

/** Documento fiscal por filial e tipo fiscal (ex.: NFS-e na prestação de serviço, NF-e na venda) com os tributos que ele gera: alíquota e/ou valor fixo, ativo e vigência. */
export const fiscalDocTypes = pgTable('fiscal_doc_types', {
  id: id(),
  tenantId: tenantId(),
  branchId: uuid('branch_id').notNull().references(() => salesBranches.id),
  /** Tipo fiscal da operação: venda (mercadoria), serviço (prestação de serviço) ou locação (aluguel). */
  fiscalKind: text('fiscal_kind').notNull().default('servico'),
  code: text('code').notNull(),
  name: text('name').notNull(),
  taxes: jsonb('taxes').$type<{ name: string; percentBp: number; fixedCents: number; active: boolean; validFrom?: string | null; validTo?: string | null }[]>().notNull().default([]),
  /** envelope temporal (Reforma Tributária): tributos por ano de vigência ({"2026": [...], "2027": [...]}); o ano corrente também fica em taxes */
  taxesByYear: jsonb('taxes_by_year').$type<Record<string, { name: string; percentBp: number; fixedCents: number; active: boolean; validFrom?: string | null; validTo?: string | null }[]>>().notNull().default({}),
  active: boolean('active').notNull().default(true),
  position: integer('position').notNull().default(0),
  updatedBy: uuid('updated_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('fiscal_doc_types_uq').on(t.tenantId, t.branchId, t.fiscalKind, t.code), kindCk: check('fiscal_doc_types_kind_ck', inList('fiscal_kind', ['venda', 'servico', 'locacao'])) }));

export const opportunities = pgTable(
  'opportunities',
  {
    id: id(),
    tenantId: tenantId(),
    /** Número sequencial legível (OP-1042). Global, mas só exibido dentro do tenant. */
    code: serial('code').notNull(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    customerId: uuid('customer_id').references(() => customers.id),
    leadId: uuid('lead_id').references(() => leads.id),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    teamId: uuid('team_id').references(() => teams.id),
    title: text('title').notNull(),
    pipelineId: uuid('pipeline_id').notNull().references(() => pipelines.id),
    /** Endereço de instalação (90% em condomínio). */
    installCep: text('install_cep'),
    installStreet: text('install_street'),
    installNumber: text('install_number'),
    installDistrict: text('install_district'),
    installCity: text('install_city'),
    condominiumId: uuid('condominium_id').references(() => condominiums.id),
    installBlock: text('install_block'),
    installUnit: text('install_unit'),
    /** Viabilidade: venda ativa/receptiva, metragem, ativação, equipamentos e caminho. */
    saleType: text('sale_type'),
    cableMeters: integer('cable_meters'),
    activationFeeCents: bigint('activation_fee_cents', { mode: 'number' }),
    equipment: jsonb('equipment').$type<{ equipmentId: string; qty: number }[] | null>(),
    routeId: uuid('route_id').references(() => deliveryRoutes.id),
    viability: jsonb('viability').$type<Record<string, unknown> | null>(),
    commissionCents: bigint('commission_cents', { mode: 'number' }),
    cacCents: bigint('cac_cents', { mode: 'number' }),
    marginCents: bigint('margin_cents', { mode: 'number' }),
    paybackMonths: text('payback_months'),
    /** Campos personalizados da jornada: { chave: valor }. */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    duplicatedFromId: uuid('duplicated_from_id'),
    /** Viabilidade da engenharia: nao_necessaria | pendente | aprovada | reprovada. */
    engineeringStatus: text('engineering_status').notNull().default('nao_necessaria'),
    /** Porta da CTO liberada (cliente cancelou). Venda fechada sem esta data ocupa uma porta do condomínio. */
    portReleasedAt: ts('port_released_at'),
    portReleaseReason: text('port_release_reason'),
    engineeringTicket: text('engineering_ticket'),
    executiveTicket: text('executive_ticket'),
    /** Tipo de venda (opção de formulário do funil): licitacao, adesao_ata, consumo_contrato, venda_consultiva. */
    saleKind: text('sale_kind'),
    referencePricing: boolean('reference_pricing'),
    /** Filial que vende a oportunidade. */
    branchId: uuid('branch_id').references(() => salesBranches.id),
    /** E-mail (conversa de qualquer caixa do CRM) que deu origem à negociação; a resposta sai por ela. */
    originMailThreadId: uuid('origin_mail_thread_id'),
    /** Licitação: lance por item ('item') ou um lance global ('global'). */
    bidMode: text('bid_mode'),
    bidGlobalCents: bigint('bid_global_cents', { mode: 'number' }),
    /** Contrato por medição de onde sai o consumo quando a venda fecha (e o valor consumido). */
    measurementContractId: uuid('measurement_contract_id'),
    measurementCents: bigint('measurement_cents', { mode: 'number' }),
    /** Ata de registro de preços de origem (não gera negócio no Sucesso do Cliente). */
    arpId: uuid('arp_id'),
    /** Pós-venda: 'sucesso_cliente' quando o contrato foi cadastrado e validado. */
    handoffStage: text('handoff_stage'),
    /** Negociação pausada (continua na etapa, fora da cobrança de próxima ação) até retomar ou até a data. */
    pausedAt: ts('paused_at'),
    pausedUntil: date('paused_until', { mode: 'string' }),
    pauseReason: text('pause_reason'),
    pausedBy: uuid('paused_by'),
    /** Chave da etapa dentro da jornada (pipeline_stages.key). 'ganha' e 'perdida' são reservadas. */
    stage: text('stage').notNull().default('novo_lead'),
    planId: uuid('plan_id').references(() => plans.id),
    proposalStatus: text('proposal_status').notNull().default('nao_criada'),
    /** Número da proposta gerada no CRM: PC AAMMDD (sufixo -2… no mesmo dia), único na empresa. */
    proposalNumber: text('proposal_number'),
    contractRequestStatus: text('contract_request_status').notNull().default('nao_solicitada'),
    coverageStatus: text('coverage_status').notNull().default('nao_consultada'),
    reasons: text('reasons').array().notNull().default(sql`'{}'::text[]`),
    channel: text('channel'),
    sourceId: uuid('source_id').references(() => leadSources.id),
    campaignId: uuid('campaign_id').references(() => campaigns.id),
    valueCents: bigint('value_cents', { mode: 'number' }),
    nextAction: text('next_action'),
    nextActionAt: ts('next_action_at'),
    notes: text('notes'),
    lossReason: text('loss_reason'),
    stageChangedAt: ts('stage_changed_at').notNull().defaultNow(),
    wonAt: ts('won_at'),
    lostAt: ts('lost_at'),
    /** Sprint: tempo acumulado de sessões ativas (Fase 2 usa estes campos). */
    sprintStartedAt: ts('sprint_started_at'),
    sprintElapsedSeconds: integer('sprint_elapsed_seconds').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
    rowVersion: rowVersion(),
  },
  (t) => ({
    pipelineIdx: index('opp_pipeline_idx').on(t.tenantId, t.pipelineId, t.stage),
    proposalCk: check('opp_proposal_ck', inList('proposal_status', ['nao_criada', 'rascunho', 'enviada', 'aceita', 'recusada', 'expirada'])),
    contractCk: check('opp_contract_ck', inList('contract_request_status', ['nao_solicitada', 'pendente', 'enviada', 'erro', 'confirmada', 'rejeitada'])),
    coverageCk: check('opp_coverage_ck', inList('coverage_status', ['nao_consultada', 'pendente', 'elegivel', 'inelegivel', 'indeterminada'])),
    valueCk: check('opp_value_ck', sql`value_cents is null or value_cents >= 0`),
    codeUq: uniqueIndex('opp_code_uq').on(t.code),
    tenantStageIdx: index('opp_tenant_stage_idx').on(t.tenantId, t.stage),
    tenantOwnerIdx: index('opp_tenant_owner_idx').on(t.tenantId, t.ownerId),
    tenantUpdatedIdx: index('opp_tenant_updated_idx').on(t.tenantId, t.updatedAt),
    contactIdx: index('opp_contact_idx').on(t.tenantId, t.contactId),
  }),
);

/** Eventos append-only: nunca atualizados nem apagados pela aplicação. */
/** Produtos e serviços da oportunidade. O total é o valor da oportunidade; cada mudança fica no histórico dela. */
export const opportunityItems = pgTable('opportunity_items', {
  id: id(),
  tenantId: tenantId(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  position: integer('position').notNull().default(0),
  description: text('description').notNull(),
  unit: text('unit').notNull().default('un'),
  qtyMilli: bigint('qty_milli', { mode: 'number' }).notNull(),
  unitCents: bigint('unit_cents', { mode: 'number' }).notNull(),
  /** Distingue valor não informado de zero explícito. */
  priceDefined: boolean('price_defined').notNull().default(true),
  linkBandwidthMilliMbps: integer('link_bandwidth_milli_mbps'),
  linkProtected: boolean('link_protected').notNull().default(false),
  basketKind: text('basket_kind'),
  referenceUnitCents: bigint('reference_unit_cents', { mode: 'number' }),
  discountCents: bigint('discount_cents', { mode: 'number' }).notNull().default(0),
  surchargeCents: bigint('surcharge_cents', { mode: 'number' }).notNull().default(0),
  notes: text('notes'),
  /** Número do item no contrato ou na ata (sai na coluna ITEM da proposta) e a unidade original (EVENTO, FOLHA, UST). */
  itemCode: text('item_code'),
  unitLabel: text('unit_label'),
  /** Licitação: valor do lance por unidade deste item. */
  bidUnitCents: bigint('bid_unit_cents', { mode: 'number' }),
  /** Licitação, resultado do pregão: nosso preço unitário final (depois da disputa de lances). */
  finalUnitCents: bigint('final_unit_cents', { mode: 'number' }),
  /** Licitação, resultado: vencemos este item. */
  winnerIsUs: boolean('winner_is_us').notNull().default(false),
  /** Licitação, resultado: empresa vencedora do item (quando não fomos nós) e o preço unitário dela. */
  winnerCompany: text('winner_company'),
  winnerUnitCents: bigint('winner_unit_cents', { mode: 'number' }),
  /** Documento fiscal do item (da filial da oportunidade): define os tributos na viabilidade econômica. */
  fiscalDocTypeId: uuid('fiscal_doc_type_id'),
  /** Tipo de negociação do item: venda (pagamento único), recorrência ou locação/aluguel (mensais). */
  dealKind: text('deal_kind').notNull().default('recorrencia'),
  /** Perfil de custo (viabilidade B2G): fornecimento (venda pura, sem rateio) ou implantação; vazio = padrão pelo tipo */
  costProfile: text('cost_profile'),
  /** Seção (tipo de negócio) do item na negociação: índice da seção na viabilidade (0 = a primeira). */
  section: integer('section').notNull().default(0),
  /** Endereço de entrega do item: um dos endereços extras da oportunidade; vazio = o endereço principal. */
  deliveryAddressId: uuid('delivery_address_id').references((): AnyPgColumn => opportunityDeliveryAddresses.id, { onDelete: 'set null' }),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ oppIdx: index('opportunity_items_opp_idx').on(t.opportunityId), unitCk: check('opportunity_items_unit_ck', sql`unit in ('un','km','rs','h')`), kindCk: check('opportunity_items_deal_kind_ck', inList('deal_kind', ['venda', 'servico', 'recorrencia', 'locacao'])) }));

/**
 * Catálogo de produtos e serviços das negociações: cada item lançado ou importado numa oportunidade fica salvo
 * (descrição, medida, último valor, tipo e documento fiscal) para ser reaproveitado nas próximas.
 */
export const productCatalog = pgTable('product_catalog', {
  id: id(),
  tenantId: tenantId(),
  description: text('description').notNull(),
  unit: text('unit').notNull().default('un'),
  lastUnitCents: bigint('last_unit_cents', { mode: 'number' }).notNull().default(0),
  lastPriceDefined: boolean('last_price_defined').notNull().default(true),
  dealKind: text('deal_kind').notNull().default('recorrencia'),
  fiscalDocTypeId: uuid('fiscal_doc_type_id'),
  timesUsed: integer('times_used').notNull().default(1),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('product_catalog_desc_uq').on(t.tenantId, sql`lower(${t.description})`) }));

/** Licitação: empresas participantes, lances por lote e vencedor(es). O ranking é calculado (menor lance). */
export const bidParticipants = pgTable('bid_participants', {
  id: id(),
  tenantId: tenantId(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  position: integer('position').notNull().default(0),
  company: text('company').notNull(),
  document: text('document'),
  lot: text('lot').notNull().default('Único'),
  bidCents: bigint('bid_cents', { mode: 'number' }),
  status: text('status').notNull().default('ativo'),
  winner: boolean('winner').notNull().default(false),
  isUs: boolean('is_us').notNull().default(false),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ oppIdx: index('bid_participants_opp_idx').on(t.opportunityId), docIdx: index('bid_participants_doc_idx').on(t.tenantId, t.document), statusCk: check('bid_participants_status_ck', sql`status in ('ativo','desclassificado','desistente')`) }));

/** Licitação: linha do tempo do pregão (append-only) — lances, recursos, impugnações, desclassificações… por empresa. */
export const bidActions = pgTable('bid_actions', {
  id: id(),
  tenantId: tenantId(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  company: text('company').notNull(),
  document: text('document'),
  isUs: boolean('is_us').notNull().default(false),
  kind: text('kind').notNull(),
  lot: text('lot'),
  amountCents: bigint('amount_cents', { mode: 'number' }),
  description: text('description'),
  occurredAt: ts('occurred_at').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ oppIdx: index('bid_actions_opp_idx').on(t.opportunityId, t.occurredAt), docIdx: index('bid_actions_doc_idx').on(t.tenantId, t.document) }));

/** Roteiro de cada tipo de tarefa; cada salvamento é uma nova versão (vale a mais recente). */
export const activityScripts = pgTable('activity_scripts', {
  id: id(),
  tenantId: tenantId(),
  type: text('type').notNull(),
  script: text('script').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ typeIdx: index('activity_scripts_type_idx').on(t.tenantId, t.type, t.createdAt) }));

export const opportunityEvents = pgTable(
  'opportunity_events',
  {
    id: id(),
    tenantId: tenantId(),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    type: text('type').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    fromValue: text('from_value'),
    toValue: text('to_value'),
    reason: text('reason'),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    rowVersion: integer('row_version'),
    sourceSystem: text('source_system').notNull().default('crm'),
    occurredAt: ts('occurred_at').notNull().defaultNow(),
    observedAt: ts('observed_at').notNull().defaultNow(),
  },
  (t) => ({ oppIdx: index('opp_events_opp_idx').on(t.tenantId, t.opportunityId, t.occurredAt) }),
);

// --------------------------------------------------------------- atividades

export const activities = pgTable(
  'activities',
  {
    id: id(),
    tenantId: tenantId(),
    type: text('type').notNull(),
    title: text('title').notNull(),
    notes: text('notes'),
    dueAt: ts('due_at'),
    priority: text('priority').notNull().default('media'),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    leadId: uuid('lead_id').references(() => leads.id),
    contactId: uuid('contact_id').references(() => contacts.id),
    contractId: uuid('contract_id'),
    completedAt: ts('completed_at'),
    completedBy: uuid('completed_by').references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
    rowVersion: rowVersion(),
    /** Sucesso do Cliente: tipo do acompanhamento (contato, visita, revisão…); a data prevista não muda com reagendamento. */
    csKind: text('cs_kind'),
    csPlannedAt: date('cs_planned_at', { mode: 'string' }),
    /** chave da cadência (idempotência: uma por conta e data) */
    csCadenceKey: text('cs_cadence_key'),
    /** peso da criticidade da conta quando o acompanhamento foi previsto (a apuração histórica mantém o peso da época) */
    csWeight: integer('cs_weight'),
    /** resultado registrado: sem resultado, a execução não conta na cobertura */
    csResult: text('cs_result'),
    csPlanId: uuid('cs_plan_id'),
    /** Projetos: tarefa pertence a um projeto, numa etapa do quadro, opcionalmente ligada a um marco */
    projectId: uuid('project_id').references((): AnyPgColumn => projects.id),
    projectStageId: uuid('project_stage_id'),
    milestoneId: uuid('milestone_id'),
    /** tarefa de projeto estruturado (licitação): etapa, área, obrigatória, entregável, critério de aceite, origem no modelo */
    spec: jsonb('spec').$type<import('@isp/domain').ProjectTaskSpec>(),
    startOn: date('start_on', { mode: 'string' }),
    position: integer('position').notNull().default(0),
    /** Tarefas (Etapa 4): situação de trabalho; concluída ⇔ completed_at preenchido */
    status: text('status').notNull().default('a_fazer'),
    parentId: uuid('parent_id').references((): AnyPgColumn => activities.id),
    checklist: jsonb('checklist').$type<import('@isp/domain').ChecklistItem[]>().notNull().default(sql`'[]'::jsonb`),
    estimateMinutes: integer('estimate_minutes'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    category: text('category'),
    participants: uuid('participants').array().notNull().default(sql`'{}'::uuid[]`),
    waitingOn: text('waiting_on'),
    recurrence: jsonb('recurrence').$type<import('@isp/domain').Recurrence>(),
    seriesId: uuid('series_id'),
    /** idempotência da recorrência: uma ocorrência por série e data */
    recurrenceKey: text('recurrence_key'),
    requiresApproval: boolean('requires_approval').notNull().default(false),
    approverId: uuid('approver_id').references(() => users.id),
    approvedAt: ts('approved_at'),
    approvedBy: uuid('approved_by').references(() => users.id),
    arpId: uuid('arp_id'),
    /** ABM Fase 6: pessoas da conta (stakeholders) com quem foi a interação */
    stakeholderIds: uuid('stakeholder_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** Jornada de pontuação: componente desta tarefa (jornada:tarefa); concluída pontua quem concluiu, excluída ou reaberta deixa de pontuar. */
    scoreComponent: text('score_component'),
    /** Qualificação opcional da tarefa da jornada pela gerência (aprovada dá bônus de aderência; reprovada não tira pontos). */
    qualification: text('qualification'),
    qualifiedBy: uuid('qualified_by').references(() => users.id),
    qualifiedAt: ts('qualified_at'),
    /** Playbook: transferência entre áreas exige aceite de quem recebe; sem aceite a demanda segue pendente com quem enviou. */
    acceptStatus: text('accept_status'),
    handoffFrom: uuid('handoff_from').references(() => users.id),
    acceptedAt: ts('accepted_at'),
    acceptedBy: uuid('accepted_by').references(() => users.id),
    returnReason: text('return_reason'),
    /** atividade da matriz RACI do Playbook (o SLA configurado dela define o prazo quando não há data) */
    raciKey: text('raci_key'),
    /** concluir exige ao menos um arquivo anexado como evidência */
    evidenceRequired: boolean('evidence_required').notNull().default(false),
    /**
     * Quadro de Tarefas (27/11/2026). Departamento executor (vazio = o quadro da equipe do responsável), categoria de
     * capacidade 70/20/10 (vazio = automática: ligada a oportunidade é comercial), esforço restante (o estimado é
     * estimate_minutes), prazo acordado, semana planejada e Sprint (em work_sprint_items), ordem na semana e compromisso
     * protegido (prazo legal, contratual ou crítico com cliente: não entra automaticamente no deslocamento por fura-fila).
     */
    boardKey: text('board_key'),
    capacityCategory: text('capacity_category'),
    remainingMinutes: integer('remaining_minutes'),
    agreedDueAt: ts('agreed_due_at'),
    plannedWeek: date('planned_week', { mode: 'string' }),
    planOrder: integer('plan_order'),
    protectedCommitment: boolean('protected_commitment').notNull().default(false),
    /** enviada por outro time: quadro de quem enviou (acompanha em "Enviadas", sem gerir), quem e quando */
    originBoard: text('origin_board'),
    sentBy: uuid('sent_by').references((): AnyPgColumn => users.id),
    sentAt: ts('sent_at'),
  },
  (t) => ({
    acceptCk: check('activities_accept_ck', sql`accept_status is null or accept_status in ('pendente','aceita','devolvida')`),
    csCadenceUq: uniqueIndex('activities_cs_cadence_uq').on(t.tenantId, t.contactId, t.csCadenceKey).where(sql`cs_cadence_key is not null`),
    csIdx: index('activities_cs_idx').on(t.tenantId, t.contactId, t.csPlannedAt),
    typeCk: check('activities_type_ck', inList('type', ['tarefa', 'ligacao', 'reuniao', 'email', 'whatsapp', 'visita'])),
    priorityCk: check('activities_priority_ck', inList('priority', ['baixa', 'media', 'alta'])),
    ownerDueIdx: index('activities_owner_due_idx').on(t.tenantId, t.ownerId, t.dueAt),
    oppIdx: index('activities_opp_idx').on(t.tenantId, t.opportunityId),
    projectIdx: index('activities_project_idx').on(t.tenantId, t.projectId, t.projectStageId, t.position),
    statusCk: check('activities_status_ck', inList('status', ['a_fazer', 'em_andamento', 'aguardando', 'em_aprovacao', 'concluida', 'cancelada'])),
    parentIdx: index('activities_parent_idx').on(t.tenantId, t.parentId),
    recurrenceUq: uniqueIndex('activities_recurrence_uq').on(t.tenantId, t.recurrenceKey).where(sql`recurrence_key is not null`),
    linksIdx: index('activities_links_idx').on(t.tenantId, t.contractId, t.arpId),
    capCk: check('activities_capacity_category_ck', sql`capacity_category is null or capacity_category in ('comercial','interno','hipotese')`),
    boardCk: check('activities_board_key_ck', sql`board_key is null or board_key in ('comercial','sucesso_cliente','produto','marketing')`),
    weekIdx: index('activities_planned_week_idx').on(t.tenantId, t.plannedWeek),
  }),
);

/** Quadros de Tarefas por departamento: equipes que formam o departamento e o limite de tarefas em execução por pessoa. */
export const taskBoards = pgTable('task_boards', {
  id: id(),
  tenantId: tenantId(),
  key: text('key').notNull(),
  teamIds: uuid('team_ids').array().notNull().default(sql`'{}'::uuid[]`),
  /** limite de tarefas em execução ao mesmo tempo por pessoa (padrão 3, como no Marketing) */
  wipLimit: integer('wip_limit').notNull().default(3),
  /** aguardando terceiros conta no limite? (o impacto no prazo aparece de qualquer jeito) */
  wipCountsWaiting: boolean('wip_counts_waiting').notNull().default(false),
  /** duração da Sprint (7, 15 ou 30 dias corridos) e o dia a partir do qual os períodos são contados */
  sprintDays: integer('sprint_days').notNull().default(7),
  sprintAnchor: date('sprint_anchor', { mode: 'string' }),
  /** pessoas escolhidas na configuração (entre as liberadas no módulo); null = automático (migração 0284) */
  memberIds: uuid('member_ids').array(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => ({ uq: uniqueIndex('task_boards_uq').on(t.tenantId, t.key), keyCk: check('task_boards_key_ck', sql`key in ('comercial','sucesso_cliente','produto','marketing')`) }));

/** Jornada de trabalho da pessoa (minutos por dia da semana) e a parte dela em cada departamento; vale a partir de uma data. */
export const workSchedules = pgTable('work_schedules', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  validFrom: date('valid_from', { mode: 'string' }).notNull(),
  minutesByWeekday: jsonb('minutes_by_weekday').$type<Record<string, number>>().notNull(),
  /** parte em cada quadro (bp); vazio = dividida igualmente entre os quadros das equipes da pessoa */
  allocations: jsonb('allocations').$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('work_schedules_idx').on(t.tenantId, t.userId, t.validFrom) }));

/** Feriados da empresa (saem da capacidade de todos). */
export const companyHolidays = pgTable('company_holidays', {
  id: id(),
  tenantId: tenantId(),
  day: date('day', { mode: 'string' }).notNull(),
  name: text('name').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('company_holidays_uq').on(t.tenantId, t.day) }));

/** Ausências, afastamentos, compromissos fixos e rotinas fora das tarefas: dia todo ou minutos por dia. */
export const workAbsences = pgTable('work_absences', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  kind: text('kind').notNull(),
  startOn: date('start_on', { mode: 'string' }).notNull(),
  endOn: date('end_on', { mode: 'string' }).notNull(),
  minutesPerDay: integer('minutes_per_day'),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  deletedAt: ts('deleted_at'),
}, (t) => ({ idx: index('work_absences_idx').on(t.tenantId, t.userId, t.startOn), kindCk: check('work_absences_kind_ck', sql`kind in ('ausencia','afastamento','compromisso_fixo','reserva_operacional')`), rangeCk: check('work_absences_range_ck', sql`end_on >= start_on`) }));

/**
 * Sprint semanal do departamento. Ao abrir, grava a fotografia imutável do planejamento original (tarefas, responsáveis,
 * esforço, prazos, capacidade e diretriz). Revisões ficam em work_sprint_events; o encerramento guarda o comparativo.
 */
export const workSprints = pgTable('work_sprints', {
  id: id(),
  tenantId: tenantId(),
  boardKey: text('board_key').notNull(),
  /** início do período da Sprint (o nome ficou da época em que toda Sprint era semanal) */
  weekStart: date('week_start', { mode: 'string' }).notNull(),
  /** duração deste período, gravada na criação (7, 15 ou 30 dias) */
  periodDays: integer('period_days').notNull().default(7),
  status: text('status').notNull().default('planejamento'),
  objective: text('objective'),
  policy: jsonb('policy').$type<Record<string, number>>(),
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>(),
  closing: jsonb('closing').$type<Record<string, unknown>>(),
  openedAt: ts('opened_at'),
  openedBy: uuid('opened_by').references(() => users.id),
  closedAt: ts('closed_at'),
  closedBy: uuid('closed_by').references(() => users.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('work_sprints_week_uq').on(t.tenantId, t.boardKey, t.weekStart).where(sql`status <> 'cancelada'`),
  statusCk: check('work_sprints_status_ck', sql`status in ('planejamento','andamento','encerrada','cancelada')`),
}));

/** Tarefas comprometidas na Sprint (plano original ou fura-fila); retirada não apaga: marca quando, quem e por quê. */
export const workSprintItems = pgTable('work_sprint_items', {
  id: id(),
  tenantId: tenantId(),
  sprintId: uuid('sprint_id').notNull().references(() => workSprints.id),
  activityId: uuid('activity_id').notNull().references(() => activities.id),
  entry: text('entry').notNull().default('plano'),
  committedMinutes: integer('committed_minutes').notNull(),
  category: text('category').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  dueAt: ts('due_at'),
  position: integer('position').notNull().default(0),
  addedAt: createdAt(),
  addedBy: uuid('added_by').references(() => users.id),
  removedAt: ts('removed_at'),
  removedBy: uuid('removed_by').references(() => users.id),
  removedReason: text('removed_reason'),
  /** fura-fila que motivou a entrada (entry fura_fila) ou a retirada desta tarefa */
  requestId: uuid('request_id'),
}, (t) => ({ uq: uniqueIndex('work_sprint_items_uq').on(t.sprintId, t.activityId).where(sql`removed_at is null`), entryCk: check('work_sprint_items_entry_ck', sql`entry in ('plano','fura_fila')`) }));

/**
 * Solicitação de fura-fila: inclusão extraordinária numa Sprint aberta. Nada muda na Sprint enquanto a decisão (e, se
 * tocar o comercial, a aprovação da gerência) não sai; a aprovação revalida a análise antes de efetivar.
 */
export const workSprintRequests = pgTable('work_sprint_requests', {
  id: id(),
  tenantId: tenantId(),
  sprintId: uuid('sprint_id').notNull().references(() => workSprints.id),
  activityId: uuid('activity_id').notNull().references(() => activities.id),
  status: text('status').notNull().default('pendente'),
  origin: text('origin').notNull(),
  justification: text('justification').notNull(),
  urgency: text('urgency').notNull(),
  consequence: text('consequence').notNull(),
  neededBy: date('needed_by', { mode: 'string' }).notNull(),
  estimateMinutes: integer('estimate_minutes').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  requestedBy: uuid('requested_by').notNull().references(() => users.id),
  /** seleção proposta pela liderança: [{ activityId, newDueOn }] e a impressão digital da análise (para revalidar) */
  selection: jsonb('selection').$type<{ activityId: string; newDueOn: string | null }[]>(),
  fingerprint: text('fingerprint'),
  analysis: jsonb('analysis').$type<Record<string, unknown>>(),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  decisionReason: text('decision_reason'),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: ts('approved_at'),
  approvalReason: text('approval_reason'),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => ({
  idx: index('work_sprint_requests_idx').on(t.tenantId, t.sprintId, t.status),
  statusCk: check('work_sprint_requests_status_ck', sql`status in ('pendente','ajustes','aguardando_gerencia','aprovada','rejeitada','mantida_backlog','cancelada')`),
}));

/** Histórico da Sprint (append-only): abertura, revisões do plano, retiradas, fura-filas, encerramento. */
export const workSprintEvents = pgTable('work_sprint_events', {
  id: id(),
  tenantId: tenantId(),
  sprintId: uuid('sprint_id').notNull().references(() => workSprints.id),
  type: text('type').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  reason: text('reason'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('work_sprint_events_idx').on(t.sprintId, t.createdAt) }));

/** Diretriz de capacidade (70/20/10) por quadro, versionada: planejamento encerrado guarda a versão que valia. */
export const capacityPolicies = pgTable('capacity_policies', {
  id: id(),
  tenantId: tenantId(),
  boardKey: text('board_key').notNull(),
  version: integer('version').notNull(),
  commercialBp: integer('commercial_bp').notNull(),
  internalBp: integer('internal_bp').notNull(),
  hypothesisBp: integer('hypothesis_bp').notNull(),
  reason: text('reason').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('capacity_policies_uq').on(t.tenantId, t.boardKey, t.version), sumCk: check('capacity_policies_sum_ck', sql`commercial_bp + internal_bp + hypothesis_bp = 10000`) }));

export const activityEvents = pgTable(
  'activity_events',
  {
    id: id(),
    tenantId: tenantId(),
    activityId: uuid('activity_id').notNull().references(() => activities.id),
    type: text('type').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    occurredAt: ts('occurred_at').notNull().defaultNow(),
  },
  (t) => ({ actIdx: index('activity_events_act_idx').on(t.tenantId, t.activityId) }),
);

// --------------------------------------------------------------- auditoria

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    tenantId: uuid('tenant_id').references(() => tenants.id),
    actorId: uuid('actor_id').references(() => users.id),
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    requestId: text('request_id'),
    ip: text('ip'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => ({ tenantIdx: index('audit_tenant_created_idx').on(t.tenantId, t.createdAt) }),
);

// --------------------------------------------------------------- modelo de instrução, roteiro, anexos, e-mail

/** Versões do modelo de instrução da inteligência do negócio. Só uma 'ativa' por empresa. */
export const businessInstructions = pgTable(
  'business_instructions',
  {
    id: id(),
    tenantId: tenantId(),
    version: integer('version').notNull(),
    status: text('status').notNull().default('rascunho'),
    content: jsonb('content').notNull(),
    changes: jsonb('changes').$type<string[]>().notNull().default([]),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    activatedBy: uuid('activated_by').references(() => users.id),
    activatedAt: ts('activated_at'),
  },
  (t) => ({
    uq: uniqueIndex('business_instructions_version_uq').on(t.tenantId, t.version),
    activeUq: uniqueIndex('business_instructions_active_uq').on(t.tenantId).where(sql`status = 'ativa'`),
    statusCk: check('business_instructions_status_ck', inList('status', ['rascunho', 'ativa', 'arquivada'])),
  }),
);

/** Respostas do roteiro do Sprint por oportunidade. */
export const opportunityAnswers = pgTable(
  'opportunity_answers',
  {
    tenantId: tenantId(),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    questionId: text('question_id').notNull(),
    answer: text('answer').notNull(),
    instructionVersion: integer('instruction_version'),
    answeredBy: uuid('answered_by').references(() => users.id),
    answeredAt: ts('answered_at').notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.opportunityId, t.questionId] }) }),
);

/**
 * Endereços de entrega além do principal (o principal fica nos campos install* da oportunidade).
 * Licitação costuma entregar em várias unidades do órgão; cada produto pode apontar o seu endereço.
 */
export const opportunityDeliveryAddresses = pgTable(
  'opportunity_delivery_addresses',
  {
    id: id(),
    tenantId: tenantId(),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    position: integer('position').notNull().default(0),
    label: text('label'),
    cep: text('cep'),
    street: text('street'),
    number: text('number'),
    district: text('district'),
    city: text('city'),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ oppIdx: index('opp_delivery_addr_opp_idx').on(t.tenantId, t.opportunityId) }),
);

/**
 * Partes de um anexo grande enviado em pedaços (a hospedagem limita cada requisição a ~4,5 MB).
 * Ao concluir, as partes viram um único anexo em opportunity_attachments e saem daqui.
 */
export const opportunityAttachmentChunks = pgTable(
  'opportunity_attachment_chunks',
  {
    tenantId: tenantId(),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    uploadId: uuid('upload_id').notNull(),
    n: integer('n').notNull(),
    data: bytea('data').notNull(),
    uploadedBy: uuid('uploaded_by').notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.uploadId, t.n] }), ageIdx: index('opp_attach_chunks_age_idx').on(t.createdAt) }),
);

/** Anexos da oportunidade (proposta e outros). Guardados no banco; os grandes chegam em partes. */
export const opportunityAttachments = pgTable(
  'opportunity_attachments',
  {
    id: id(),
    tenantId: tenantId(),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    kind: text('kind').notNull().default('proposta'),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    data: bytea('data').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: createdAt(),
    deletedAt: ts('deleted_at'),
    deletedBy: uuid('deleted_by').references(() => users.id),
  },
  (t) => ({
    oppIdx: index('opp_attach_opp_idx').on(t.tenantId, t.opportunityId),
    kindCk: check('opp_attach_kind_ck', inList('kind', ['proposta', 'outro', 'email'])),
  }),
);

/** Um SMTP independente por empresa e canal. A senha nunca volta para a tela. */
export const smtpSettings = pgTable('smtp_settings', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  channel: text('channel', { enum: ['sistema', 'comercial', 'marketing', 'sucesso'] }).notNull().default('sistema'),
  host: text('host').notNull(),
  port: integer('port').notNull(),
  secure: boolean('secure').notNull().default(false),
  username: text('username'),
  passwordEnc: text('password_enc'),
  fromName: text('from_name').notNull(),
  fromEmail: text('from_email').notNull(),
  replyTo: text('reply_to'),
  enabled: boolean('enabled').notNull().default(true),
  lastTestAt: ts('last_test_at'),
  lastTestOk: boolean('last_test_ok'),
  lastTestError: text('last_test_error'),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => ({
  pk: primaryKey({ name: 'smtp_settings_tenant_channel_pk', columns: [t.tenantId, t.channel] }),
  channelCk: check('smtp_settings_channel_ck', inList('channel', ['sistema', 'comercial', 'marketing', 'sucesso'])),
}));

/** Quais alertas automáticos por e-mail estão ligados. */
export const notificationSettings = pgTable('notification_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  activityDigest: boolean('activity_digest').notNull().default(true),
  leadAssigned: boolean('lead_assigned').notNull().default(true),
  dealWon: boolean('deal_won').notNull().default(true),
  userAccess: boolean('user_access').notNull().default(true),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});

/** Registro de cada e-mail enviado ou que falhou. */
export const emailMessages = pgTable(
  'email_messages',
  {
    id: id(),
    tenantId: tenantId(),
    kind: text('kind').notNull(),
    /** Histórico anterior à separação: null. */
    smtpChannel: text('smtp_channel', { enum: ['sistema', 'comercial', 'marketing', 'sucesso'] }),
    toAddress: text('to_address').notNull(),
    subject: text('subject').notNull(),
    status: text('status').notNull(),
    error: text('error'),
    messageId: text('message_id'),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    attachmentId: uuid('attachment_id').references(() => opportunityAttachments.id),
    contractId: uuid('contract_id'),
    ccAddress: text('cc_address'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    /** rastreio de leitura (pixel) dos e-mails enviados pela oportunidade; as aberturas ficam em email_opens */
    openToken: text('open_token'),
  },
  (t) => ({
    tenantIdx: index('email_messages_tenant_idx').on(t.tenantId, t.createdAt),
    openTokenUq: uniqueIndex('email_messages_open_token_uq').on(t.openToken),
    statusCk: check('email_messages_status_ck', inList('status', ['enviado', 'falhou', 'ignorado'])),
    smtpChannelCk: check('email_messages_smtp_channel_ck', inList('smtp_channel', ['sistema', 'comercial', 'marketing', 'sucesso'])),
  }),
);

// --------------------------------------------------------------- jornadas pelo painel

export const pipelineMembers = pgTable(
  'pipeline_members',
  {
    pipelineId: uuid('pipeline_id').notNull().references(() => pipelines.id),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (t) => ({ pk: primaryKey({ columns: [t.pipelineId, t.userId] }) }),
);

/** Campos personalizados da ficha do cliente (iguais para toda a empresa). */
export const customerFields = pgTable(
  'customer_fields',
  {
    id: id(),
    tenantId: tenantId(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    type: text('type').notNull().default('texto'),
    options: text('options').array().notNull().default(sql`'{}'::text[]`),
    required: boolean('required').notNull().default(false),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
  },
  (t) => ({
    uq: uniqueIndex('customer_fields_uq').on(t.tenantId, t.key),
    typeCk: check('customer_fields_type_ck', inList('type', ['texto', 'texto_longo', 'numero', 'moeda', 'data', 'lista', 'sim_nao'])),
  }),
);

export const pipelineFields = pgTable(
  'pipeline_fields',
  {
    id: id(),
    tenantId: tenantId(),
    pipelineId: uuid('pipeline_id').notNull().references(() => pipelines.id),
    key: text('key').notNull(),
    label: text('label').notNull(),
    type: text('type').notNull().default('texto'),
    options: text('options').array().notNull().default(sql`'{}'::text[]`),
    required: boolean('required').notNull().default(false),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
    /** Tipos de venda em que o campo aparece (vazio = todos). */
    saleKinds: text('sale_kinds').array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => ({
    uq: uniqueIndex('pipeline_fields_uq').on(t.pipelineId, t.key),
    typeCk: check('pipeline_fields_type_ck', inList('type', ['texto', 'texto_longo', 'numero', 'moeda', 'data', 'lista', 'sim_nao'])),
  }),
);

export const pipelineAutomations = pgTable(
  'pipeline_automations',
  {
    id: id(),
    tenantId: tenantId(),
    pipelineId: uuid('pipeline_id').notNull().references(() => pipelines.id),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    trigger: jsonb('trigger').$type<Record<string, unknown>>().notNull(),
    actions: jsonb('actions').$type<Record<string, unknown>[]>().notNull(),
    position: integer('position').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({ pipeIdx: index('pipeline_automations_pipe_idx').on(t.pipelineId) }),
);

export const automationRuns = pgTable(
  'automation_runs',
  {
    id: id(),
    tenantId: tenantId(),
    automationId: uuid('automation_id').notNull().references(() => pipelineAutomations.id),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    status: text('status').notNull(),
    detail: jsonb('detail').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => ({
    oppIdx: index('automation_runs_opp_idx').on(t.opportunityId, t.automationId),
    statusCk: check('automation_runs_status_ck', inList('status', ['ok', 'erro', 'ignorado'])),
  }),
);

// --------------------------------------------------------------- área de atendimento

export const regions = pgTable(
  'regions',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('regions_uq').on(t.tenantId, sql`lower(${t.name})`) }),
);

export const condominiums = pgTable(
  'condominiums',
  {
    id: id(),
    tenantId: tenantId(),
    regionId: uuid('region_id').notNull().references(() => regions.id),
    name: text('name').notNull(),
    cep: text('cep'),
    street: text('street'),
    number: text('number'),
    district: text('district'),
    city: text('city'),
    blocks: text('blocks').array().notNull().default(sql`'{}'::text[]`),
    units: integer('units'),
    hasNetwork: boolean('has_network').notNull().default(false),
    /** Total de portas da CTO que atende o condomínio. Venda fechada ocupa uma; cancelamento libera. */
    ctoPorts: integer('cto_ports'),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => ({ regionIdx: index('condominiums_region_idx').on(t.tenantId, t.regionId) }),
);

// --------------------------------------------------------------- viabilidade

/** Tributos (kind=tributo) e parceiros/fornecedores (kind=parceiro): % da mensalidade ou valor fixo mensal. */
export const viabilityDeductions = pgTable(
  'viability_deductions',
  {
    id: id(),
    tenantId: tenantId(),
    category: text('category').notNull(),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    percentBp: integer('percent_bp').notNull().default(0),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull().default(0),
    routeIds: uuid('route_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** Percentual sobre a mensalidade menos estes parceiros (ex.: ISS sobre o que sobra após a UPNET). */
    baseExcludeIds: uuid('base_exclude_ids').array().notNull().default(sql`'{}'::uuid[]`),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => ({
    catCk: check('viability_deductions_cat_ck', inList('category', ['tributo', 'parceiro'])),
    kindCk: check('viability_deductions_kind_ck', inList('kind', ['percent', 'fixed', 'per_plan'])),
  }),
);

export const equipmentItems = pgTable('equipment_items', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  costCents: bigint('cost_cents', { mode: 'number' }).notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/** Caminho de entrega: custo do cabo por metro, instalação, custo mensal e kit de equipamentos. */
export const deliveryRoutes = pgTable('delivery_routes', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  description: text('description'),
  cablePerMeterCents: bigint('cable_per_meter_cents', { mode: 'number' }).notNull().default(0),
  installCostCents: bigint('install_cost_cents', { mode: 'number' }).notNull().default(0),
  monthlyCostCents: bigint('monthly_cost_cents', { mode: 'number' }).notNull().default(0),
  requiresApproval: boolean('requires_approval').notNull().default(false),
  /** condominio | rua: caminho padrão para esse tipo de endereço. */
  appliesTo: text('applies_to'),
  kit: jsonb('kit').$type<{ equipmentId: string; qty: number }[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/** Regra de distância e banda: a primeira que casar (pela posição) escolhe o caminho. */
export const routeRules = pgTable('route_rules', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  position: integer('position').notNull().default(0),
  minMeters: integer('min_meters'),
  maxMeters: integer('max_meters'),
  minMbps: integer('min_mbps'),
  maxMbps: integer('max_mbps'),
  routeId: uuid('route_id').notNull().references(() => deliveryRoutes.id),
  active: boolean('active').notNull().default(true),
});

export const commissionRules = pgTable(
  'commission_rules',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    saleType: text('sale_type').notNull().default('qualquer'),
    minPriceCents: bigint('min_price_cents', { mode: 'number' }),
    maxPriceCents: bigint('max_price_cents', { mode: 'number' }),
    kind: text('kind').notNull(),
    percentBp: integer('percent_bp').notNull().default(0),
    multiplierX100: integer('multiplier_x100').notNull().default(0),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull().default(0),
    active: boolean('active').notNull().default(true),
  },
  (t) => ({
    saleCk: check('commission_rules_sale_ck', inList('sale_type', ['ativa', 'receptiva', 'qualquer'])),
    kindCk: check('commission_rules_kind_ck', inList('kind', ['percent', 'mensalidades', 'fixo'])),
  }),
);

export const viabilitySettings = pgTable('viability_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  defaultRouteId: uuid('default_route_id').references(() => deliveryRoutes.id),
  ltvLifetimeMonths: integer('ltv_lifetime_months'),
  monthlyChurnBp: integer('monthly_churn_bp'),
  ltvMinSample: integer('ltv_min_sample').notNull().default(30),
  maxPaybackMonths: integer('max_payback_months'),
  defaultActivationFeeCents: bigint('default_activation_fee_cents', { mode: 'number' }),
  /** Antigo lugar dos parâmetros do motor financeiro; desde a migration 0078 eles ficam em econ_settings_versions. */
  econ: jsonb('econ').$type<Record<string, unknown>>().notNull().default({}),
  /** Limite de autonomia da operação (acima: viabilidade da engenharia). */
  autonomyMaxMeters: integer('autonomy_max_meters').default(100),
  autonomyMaxMbps: integer('autonomy_max_mbps').default(500),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});

// ------------------------------------------------------------------ integrações (IXC, WhatsApp, Meta, Site)
export const integrations = pgTable(
  'integrations',
  {
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    kind: text('kind').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    /** Configuração sem segredo (endereço, ids, responsável e origem padrão dos leads). */
    config: jsonb('config').$type<Record<string, string | null>>().notNull().default({}),
    /** Segredos cifrados (AES-256-GCM), por nome. Nunca voltam para a tela. */
    secrets: jsonb('secrets').$type<Record<string, string>>().notNull().default({}),
    /** Código secreto na URL do webhook (recebimento). */
    webhookToken: text('webhook_token').notNull(),
    lastEventAt: ts('last_event_at'),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.tenantId, t.kind] }),
    tokenUq: uniqueIndex('integrations_token_uq').on(t.webhookToken),
    kindCk: check('integrations_kind_ck', inList('kind', ['ixc', 'zapi', 'zapsign', 'glpi', 'whatsapp', 'meta', 'site', 'youtube', 'zenith', 'openai', 'anthropic', 'wordpress', 'ga4', 'pagespeed'])),
  }),
);

export const integrationEvents = pgTable(
  'integration_events',
  {
    id: id(),
    tenantId: tenantId(),
    kind: text('kind').notNull(),
    /** recebido | lead_criado | duplicado | ignorado | erro */
    status: text('status').notNull(),
    summary: text('summary').notNull(),
    leadId: uuid('lead_id'),
    createdAt: createdAt(),
  },
  (t) => ({ byTenant: index('integration_events_tenant_idx').on(t.tenantId, t.createdAt) }),
);

// ------------------------------------------------------------------ modelos de proposta (arte do Canva + campos variáveis)
export type ProposalField = { id: string; page: number; x: number; y: number; w: number; size: number; color: string; align: 'left' | 'center' | 'right'; bold: boolean; text: string; strike?: boolean };
export type ProposalVariable = { key: string; label: string; type: 'texto' | 'texto_longo' | 'moeda'; default: string };
export const proposalTemplates = pgTable('proposal_templates', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  /** Tipos de deal que usam este modelo (ex.: empresarial = Yepempresa). */
  segments: text('segments').array().notNull().default(sql`'{}'::text[]`),
  fields: jsonb('fields').$type<ProposalField[]>().notNull().default([]),
  variables: jsonb('variables').$type<ProposalVariable[]>().notNull().default([]),
  /** Seções automáticas (serviços propostos, composição do investimento, condição) geradas sobre a arte de fundo. */
  sections: jsonb('sections').$type<Record<string, unknown>>(),
  /** proposta (oportunidade) ou contrato (Gestão de Contratos): mesmo editor de arte + campos. */
  purpose: text('purpose').notNull().default('proposta'),
  /** Para modelos de contrato: tipo de contrato que usa o modelo (vazio = todos). */
  billingType: text('billing_type'),
  active: boolean('active').notNull().default(true),
  /** numeração sequencial (ADR-151): última proposta gerada informada pela administração; null = número por data */
  seqLast: integer('seq_last'),
  seqPrefix: text('seq_prefix'),
  seqDigits: integer('seq_digits').notNull().default(0),
  /** Dados da empresa e bancários que saem na proposta (ADR-153); cada campo preenchido sobrepõe o da filial */
  companyData: jsonb('company_data').$type<BranchProposalData & { cnpj?: string }>().notNull().default(sql`'{}'::jsonb`),
  /** Assinatura que sai na proposta (PNG sem fundo); sem ela, vale a do assinante da filial */
  signatureData: bytea('signature_data'),
  signatureMime: text('signature_mime'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
/** Números de proposta reservados pelo modelo: confirmados na aprovação; reprovada ou perdida, voltam para a fila. */
export const proposalNumberReservations = pgTable('proposal_number_reservations', {
  id: id(),
  tenantId: tenantId(),
  templateId: uuid('template_id').notNull(),
  seq: integer('seq').notNull(),
  number: text('number').notNull(),
  opportunityId: uuid('opportunity_id'),
  status: text('status').notNull().default('reservada'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
export const proposalTemplatePages = pgTable('proposal_template_pages', {
  id: id(),
  tenantId: tenantId(),
  templateId: uuid('template_id').notNull().references(() => proposalTemplates.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  mime: text('mime').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  data: bytea('data').notNull(),
  createdAt: createdAt(),
});

// --------------------------------------------------------------- gestão de contratos

export const contractSettings = pgTable('contract_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: uuid('updated_by'),
  updatedAt: updatedAt(),
});

/** Cabeçalho do contrato. Dados contratuais ficam em contract_versions (só INSERT). Cliente vem de contacts (sem cópia). */
export const contracts = pgTable(
  'contracts',
  {
    id: id(),
    tenantId: tenantId(),
    code: serial('code').notNull(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    customerId: uuid('customer_id').references(() => customers.id),
    /** filial do contrato (emitente dos documentos: ofícios no timbrado dela); herda da negociação de origem */
    branchId: uuid('branch_id').references(() => salesBranches.id),
    /** cláusula de renovação (texto do contrato; vira variável dos ofícios) */
    renewalClause: text('renewal_clause'),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    /** Contratação decorrente de ata de registro de preços (registro jurídico próprio, vinculado à ARP). */
    arpId: uuid('arp_id'),
    kind: text('kind').notNull().default('privado'),
    legalRegime: text('legal_regime').notNull().default('privado'),
    /** Recorrente (mensalidade fixa), Frequente (lançamentos por ocorrência) ou Medição (consumo de saldo). */
    billingType: text('billing_type').notNull().default('recorrente'),
    stage: text('stage').notNull().default('cadastro_validacao'),
    stageChangedAt: ts('stage_changed_at').notNull().defaultNow(),
    currentVersion: integer('current_version').notNull().default(1),
    commercialOwnerId: uuid('commercial_owner_id').notNull().references(() => users.id),
    operationalOwnerId: uuid('operational_owner_id').references(() => users.id),
    csmId: uuid('csm_id').references(() => users.id),
    /** Playbook: responsável administrativo nominal do contrato (em aberto até ser designado). */
    adminOwnerId: uuid('admin_owner_id').references(() => users.id),
    validatedAt: ts('validated_at'),
    validatedBy: uuid('validated_by').references(() => users.id),
    erpRef: text('erp_ref'),
    renewed: boolean('renewed').notNull().default(false),
    /** Encerramento previsto (sem renovação, limite legal ou decisão registrada). Nunca encerra sozinho. */
    closureExpected: boolean('closure_expected').notNull().default(false),
    closureReason: text('closure_reason'),
    closureAt: date('closure_at', { mode: 'string' }),
    /** Limite total de vigência informado e validado por uma pessoa (sugestão pelo regime). */
    legalLimitAt: date('legal_limit_at', { mode: 'string' }),
    closedAt: ts('closed_at'),
    /** Controle de Empenhos: bloquear medição acima do saldo de empenho (padrão: permitir com pendência) */
    commitmentBlock: boolean('commitment_block').notNull().default(false),
    /** RN09: ordem de baixa entre empenhos do mesmo item. FIFO é o padrão; rateio pelas fontes exige confirmação explícita */
    commitmentAllocation: text('commitment_allocation').notNull().default('fifo'),
    commitmentAllocationBy: uuid('commitment_allocation_by'),
    commitmentAllocationAt: ts('commitment_allocation_at'),
    /** PF06/RN16: alertas parametrizáveis por contrato */
    commitmentAgingDays: integer('commitment_aging_days').notNull().default(60),
    commitmentToCommitPct: integer('commitment_to_commit_pct'),
    /** PF07: janela (meses) da média de consumo */
    commitmentWindowMonths: integer('commitment_window_months').notNull().default(3),
    archivedAt: ts('archived_at'),
    archiveLocation: text('archive_location'),
    archiveResponsibleId: uuid('archive_responsible_id').references(() => users.id),
    finalNote: text('final_note'),
    nextAction: text('next_action'),
    nextActionAt: date('next_action_at', { mode: 'string' }),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    stageCk: check('contracts_stage_ck', inList('stage', ['cadastro_validacao', 'implantacao', 'vigente', 'renovacao', 'reajuste', 'encerramento', 'arquivado'])),
    kindCk: check('contracts_kind_ck', inList('kind', ['privado', 'publico'])),
    billingCk: check('contracts_billing_ck', inList('billing_type', ['recorrente', 'frequente', 'medicao', 'hibrido'])),
    regimeCk: check('contracts_regime_ck', inList('legal_regime', ['privado', 'lei_8666', 'lei_14133', 'lei_13303', 'outro'])),
    codeUq: uniqueIndex('contracts_code_uq').on(t.code),
    oppIdx: index('contracts_opp_idx').on(t.opportunityId),
    tenantStageIdx: index('contracts_tenant_stage_idx').on(t.tenantId, t.stage),
    contactIdx: index('contracts_contact_idx').on(t.tenantId, t.contactId),
  }),
);

/** kind: recorrente (mensal), venda (única) ou consumo (estimado, sob demanda). Itens antigos podem ter só recurring. */
export type ContractItem = { planId: string | null; description: string; qty: number; unitCents: number; kind?: 'recorrente' | 'venda' | 'consumo'; recurring?: boolean;
  /** item no contrato/edital do órgão (ex.: SEED), item da ARP e unidade — levados ao Controle de Empenhos (ADR-093) */ itemNumber?: string | null; arpItemNumber?: string | null; unit?: string | null };
export type ContractGuarantee = { type: string; amountCents: number | null; insurer: string | null; policy: string | null; expiresAt: string | null; renewalAt: string | null };
export type ContractPublicTerms = { agency: string | null; processNumber: string | null; modality: string | null; commitmentNote: string | null; budgetLine: string | null; extensionMaxMonths: number | null };

/** Versões do contrato: append-only. Cada alteração relevante é um INSERT com motivo. */
export const contractVersions = pgTable(
  'contract_versions',
  {
    id: id(),
    tenantId: tenantId(),
    contractId: uuid('contract_id').notNull().references(() => contracts.id),
    version: integer('version').notNull(),
    changeKind: text('change_kind').notNull().default('cadastro'),
    reason: text('reason'),
    number: text('number').notNull(),
    object: text('object').notNull(),
    signedAt: date('signed_at', { mode: 'string' }),
    startAt: date('start_at', { mode: 'string' }),
    endAt: date('end_at', { mode: 'string' }),
    termMonths: integer('term_months'),
    activationAt: date('activation_at', { mode: 'string' }),
    billingStartAt: date('billing_start_at', { mode: 'string' }),
    renewalAt: date('renewal_at', { mode: 'string' }),
    monthlyCents: bigint('monthly_cents', { mode: 'number' }).notNull().default(0),
    /** desde quando esta versão vale (reajuste: aniversário; aditivo: assinatura). Sem data, vale desde o registro. */
    effectiveFrom: date('effective_from', { mode: 'string' }),
    totalCents: bigint('total_cents', { mode: 'number' }),
    billingDay: integer('billing_day'),
    billingTerms: text('billing_terms'),
    items: jsonb('items').$type<ContractItem[]>().notNull().default([]),
    guarantee: jsonb('guarantee').$type<ContractGuarantee | null>(),
    publicTerms: jsonb('public_terms').$type<ContractPublicTerms | null>(),
    /** Relatório mensal exigido pelo contrato (setor que envia, validador, dia do envio, antecedência do alerta). */
    reportTerms: jsonb('report_terms').$type<import('@isp/domain').ReportTerms | null>(),
    adjustmentIndex: text('adjustment_index'),
    adjustmentBaseDate: date('adjustment_base_date', { mode: 'string' }),
    adjustmentRule: text('adjustment_rule'),
    specialConditions: text('special_conditions'),
    /** Endereços de entrega (um ou vários): sequência, endereço, banda/serviço e colunas extras definidas no cadastro. */
    deliveryAddresses: jsonb('delivery_addresses').$type<import('@isp/domain').DeliveryAddresses>().notNull().default(sql`'{"columns":[],"rows":[]}'::jsonb`),
    /** Campos que o Zenith pede e o CRM não tinha (modalidade, empresa detentora, alias, saldos, SLA, contatos). */
    /** Serviço do contrato (telecom, cloud, energia…). Só telecom tem cadastro Zenith. */
    serviceType: text('service_type'),
    zenith: jsonb('zenith').$type<import('@isp/domain').ZenithContract>(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    uq: uniqueIndex('contract_versions_uq').on(t.contractId, t.version),
    changeCk: check('contract_versions_change_ck', inList('change_kind', ['cadastro', 'edicao', 'ativacao', 'renovacao', 'reajuste', 'encerramento', 'aditivo'])),
    valueCk: check('contract_versions_value_ck', sql`monthly_cents >= 0`),
  }),
);

/** Linha do tempo do contrato: append-only. */
export const contractEvents = pgTable(
  'contract_events',
  {
    id: id(),
    tenantId: tenantId(),
    contractId: uuid('contract_id').notNull().references(() => contracts.id),
    type: text('type').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    summary: text('summary').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    occurredAt: ts('occurred_at').notNull().defaultNow(),
  },
  (t) => ({ idx: index('contract_events_idx').on(t.tenantId, t.contractId, t.occurredAt) }),
);

// --------------------------------------------------------------- Playbook: papéis, SLA e Cadastro ERP

/** Titulares dos papéis do Playbook: usuário do sistema ou ator externo (nome, sem login). Sem registro = papel em aberto. */
export const playbookRoleHolders = pgTable('playbook_role_holders', {
  id: id(),
  tenantId: tenantId(),
  role: text('role').notNull(),
  userId: uuid('user_id').references(() => users.id),
  externalName: text('external_name'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({
  idx: index('playbook_role_holders_idx').on(t.tenantId, t.role),
  oneCk: check('playbook_role_holders_one_ck', sql`(user_id is null) <> (external_name is null)`),
  userUq: uniqueIndex('playbook_role_holders_user_uq').on(t.tenantId, t.role, t.userId).where(sql`user_id is not null`),
}));

/** Atores externos do Playbook (sem login): papéis que ocupam e por onde são avisados. */
export const contractExternalActors = pgTable('contract_external_actors', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  organization: text('organization'),
  email: text('email'),
  whatsapp: text('whatsapp'),
  channels: text('channels').array().notNull().default(sql`'{}'::text[]`),
  roles: text('roles').array().notNull().default(sql`'{}'::text[]`),
  notes: text('notes'),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ idx: index('contract_external_actors_idx').on(t.tenantId, t.active) }));

/**
 * Avisos de atividades de contrato por nível de responsabilidade (R/A/C/I e escalonamento), por canal.
 * Cada aviso tem um token para o botão "Confirmar recebimento" (e a resposta do ator externo).
 */
export const contractNotifications = pgTable('contract_notifications', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').references(() => contracts.id),
  activityId: uuid('activity_id').references(() => activities.id),
  event: text('event').notNull(),
  raciLetter: text('raci_letter'),
  role: text('role'),
  userId: uuid('user_id').references(() => users.id),
  actorId: uuid('actor_id').references(() => contractExternalActors.id),
  recipientName: text('recipient_name').notNull(),
  channel: text('channel').notNull(),
  toAddress: text('to_address'),
  status: text('status').notNull(),
  error: text('error'),
  token: text('token').notNull(),
  dedupeKey: text('dedupe_key').notNull(),
  title: text('title').notNull(),
  sentAt: ts('sent_at').notNull().defaultNow(),
  confirmedAt: ts('confirmed_at'),
  confirmIp: text('confirm_ip'),
  responseText: text('response_text'),
  respondedAt: ts('responded_at'),
  /** rastreio de abertura do e-mail (pixel): primeira e última abertura e quantas vezes */
  openedAt: ts('opened_at'),
  lastOpenedAt: ts('last_opened_at'),
  openCount: integer('open_count').notNull().default(0),
  openUa: text('open_ua'),
}, (t) => ({
  tokenUq: uniqueIndex('contract_notifications_token_uq').on(t.token),
  dedupeUq: uniqueIndex('contract_notifications_dedupe_uq').on(t.tenantId, t.dedupeKey),
  actIdx: index('contract_notifications_act_idx').on(t.tenantId, t.activityId),
  channelCk: check('contract_notifications_channel_ck', inList('channel', ['email', 'whatsapp', 'glpi'])),
  statusCk: check('contract_notifications_status_ck', inList('status', ['enviado', 'falhou', 'nao_configurado', 'sem_contato'])),
}));

// --------------------------------------------------------------- esteira de comunicação de contratos

/** Template de comunicação (e-mail e WhatsApp) com variáveis; publicar grava uma versão imutável. */
export const commTemplates = pgTable('comm_templates', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  channels: text('channels').array().notNull().default(sql`'{}'::text[]`),
  subject: text('subject').notNull().default(''),
  body: text('body').notNull().default(''),
  whatsapp: text('whatsapp').notNull().default(''),
  /** 'texto' (formatado, montado na moldura) ou 'html' (construído pela empresa) */
  format: text('format').notNull().default('texto'),
  /** no HTML: usar a moldura institucional (cabeçalho e rodapé) em volta */
  layout: boolean('layout').notNull().default(true),
  /** formato 'modelo': imagens de cabeçalho e rodapé e a altura (px) da área do corpo */
  headerAssetId: uuid('header_asset_id'),
  footerAssetId: uuid('footer_asset_id'),
  frameHeight: integer('frame_height').notNull().default(320),
  status: text('status').notNull().default('rascunho'),
  version: integer('version').notNull().default(0),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  rowVersion: rowVersion(),
}, (t) => ({ idx: index('comm_templates_idx').on(t.tenantId), statusCk: check('comm_templates_status_ck', inList('status', ['rascunho', 'publicado', 'arquivado'])) }));

export const commTemplateVersions = pgTable('comm_template_versions', {
  id: id(),
  tenantId: tenantId(),
  templateId: uuid('template_id').notNull().references(() => commTemplates.id),
  version: integer('version').notNull(),
  channels: text('channels').array().notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  whatsapp: text('whatsapp').notNull(),
  format: text('format').notNull().default('texto'),
  layout: boolean('layout').notNull().default(true),
  headerAssetId: uuid('header_asset_id'),
  footerAssetId: uuid('footer_asset_id'),
  frameHeight: integer('frame_height').notNull().default(320),
  publishedBy: uuid('published_by').references(() => users.id),
  publishedAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('comm_template_versions_uq').on(t.templateId, t.version) }));

/**
 * Imagens dos modelos de e-mail (cabeçalho e rodapé). Imutáveis: trocar a imagem grava outra linha, então a versão
 * publicada de um modelo continua apontando para a imagem com que foi publicada. No envio vão anexadas em linha (cid).
 */
export const commAssets = pgTable('comm_assets', {
  id: id(),
  tenantId: tenantId(),
  kind: text('kind').notNull(),
  filename: text('filename').notNull(),
  mime: text('mime').notNull(),
  data: bytea('data').notNull(),
  width: integer('width'),
  height: integer('height'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('comm_assets_idx').on(t.tenantId), kindCk: check('comm_assets_kind_ck', inList('kind', ['cabecalho', 'rodape'])) }));

/** Esteira (fluxo) desenhada pela empresa. O rascunho é editável; a versão publicada é a que roda. */
export const commFlows = pgTable('comm_flows', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  description: text('description'),
  graph: jsonb('graph').$type<import('@isp/domain').CommGraph>().notNull(),
  publishedGraph: jsonb('published_graph').$type<import('@isp/domain').CommGraph | null>(),
  version: integer('version').notNull().default(0),
  active: boolean('active').notNull().default(false),
  publishedAt: ts('published_at'),
  publishedBy: uuid('published_by').references(() => users.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  rowVersion: rowVersion(),
}, (t) => ({ idx: index('comm_flows_idx').on(t.tenantId, t.active) }));

/** Uma execução da esteira num contrato, num ciclo (a data do gatilho). */
export const commRuns = pgTable('comm_runs', {
  id: id(),
  tenantId: tenantId(),
  flowId: uuid('flow_id').notNull().references(() => commFlows.id),
  flowVersion: integer('flow_version').notNull(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  anchorDate: date('anchor_date', { mode: 'string' }).notNull(),
  status: text('status').notNull().default('ativo'),
  startedAt: createdAt(),
  finishedAt: ts('finished_at'),
}, (t) => ({
  uq: uniqueIndex('comm_runs_uq').on(t.flowId, t.contractId, t.anchorDate),
  statusCk: check('comm_runs_status_ck', inList('status', ['ativo', 'concluido', 'cancelado'])),
  ctrIdx: index('comm_runs_ctr_idx').on(t.tenantId, t.contractId),
}));

/** Cada passo da execução: espera, envio (com aprovação), condição, tarefa, fim. */
export const commRunSteps = pgTable('comm_run_steps', {
  id: id(),
  tenantId: tenantId(),
  runId: uuid('run_id').notNull().references(() => commRuns.id),
  nodeId: text('node_id').notNull(),
  nodeType: text('node_type').notNull(),
  label: text('label').notNull(),
  status: text('status').notNull().default('agendado'),
  dueOn: date('due_on', { mode: 'string' }).notNull(),
  /** envio: o que vai sair (já com as variáveis), para quem e por qual canal */
  preview: jsonb('preview').$type<{ raw?: { subject: string; body: string; whatsapp: string; format?: string; layout?: boolean; headerAssetId?: string | null; footerAssetId?: string | null; frameHeight?: number }; vars?: Record<string, string | null>; subject: string; html: string; text: string; whatsapp: string; recipients: { name: string; email: string | null; phone: string | null; kind: string; userId: string | null; actorId: string | null }[]; channels: string[]; templateId: string; templateVersion: number } | null>(),
  approverRole: text('approver_role'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  result: jsonb('result').$type<Record<string, unknown> | null>(),
  notificationIds: uuid('notification_ids').array().notNull().default(sql`'{}'::uuid[]`),
  doneAt: ts('done_at'),
  createdAt: createdAt(),
}, (t) => ({
  runIdx: index('comm_run_steps_run_idx').on(t.runId),
  pendIdx: index('comm_run_steps_pend_idx').on(t.tenantId, t.status, t.dueOn),
  statusCk: check('comm_run_steps_status_ck', inList('status', ['agendado', 'aguardando_aprovacao', 'enviado', 'rejeitado', 'concluido', 'falhou', 'cancelado'])),
}));

/** Prazo (SLA, em horas) por atividade da matriz RACI. Sem registro ou nulo = sem SLA (em aberto). */
export const raciSettings = pgTable('raci_settings', {
  tenantId: tenantId(),
  activityKey: text('activity_key').notNull(),
  slaHours: integer('sla_hours'),
  /** Responsáveis nomeados por letra (R/A/C/I): {R: [{kind:'user'|'actor', id}]}. Letra vazia = vale o papel da matriz. */
  assignees: jsonb('assignees').$type<import('@isp/domain').RaciAssignees>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => ({ pk: uniqueIndex('raci_settings_pk').on(t.tenantId, t.activityKey), slaCk: check('raci_settings_sla_ck', sql`sla_hours is null or sla_hours > 0`) }));

export type ErpItemRow = import('@isp/domain').ErpItem;
export type ErpExtraRow = import('@isp/domain').ErpExtra;

/** Cadastro ERP do contrato: um por ciclo (implantação, aditivo, reajuste, renovação). Herdados não são copiados. */
export const contractErpRecords = pgTable('contract_erp_records', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  seq: integer('seq').notNull(),
  cycle: text('cycle').notNull().default('implantacao'),
  status: text('status').notNull().default('nao_iniciado'),
  /** só valores digitados ou sobrescritos (chave do campo → texto) */
  values: jsonb('values').$type<Record<string, string | null>>().notNull().default({}),
  /** grupo C com os complementos; nulo = ainda igual aos itens da versão vigente */
  items: jsonb('items').$type<ErpItemRow[] | null>(),
  extras: jsonb('extras').$type<ErpExtraRow[]>().notNull().default([]),
  /** senha da Central do assinante, criptografada */
  secretEnc: text('secret_enc'),
  evidenceDocIds: uuid('evidence_doc_ids').array().notNull().default(sql`'{}'::uuid[]`),
  /** quem editou desde a última aprovação (nenhum deles pode aprovar) */
  editors: uuid('editors').array().notNull().default(sql`'{}'::uuid[]`),
  submittedBy: uuid('submitted_by').references(() => users.id),
  submittedAt: ts('submitted_at'),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: ts('approved_at'),
  approvedSnapshot: jsonb('approved_snapshot').$type<{ values: Record<string, string | null>; items: ErpItemRow[]; extras: ErpExtraRow[] } | null>(),
  approvedHash: text('approved_hash'),
  firstPass: boolean('first_pass'),
  launcherId: uuid('launcher_id').references(() => users.id),
  launchedBy: uuid('launched_by').references(() => users.id),
  launchedAt: ts('launched_at'),
  ixcClientId: text('ixc_client_id'),
  ixcContractId: text('ixc_contract_id'),
  checkedBy: uuid('checked_by').references(() => users.id),
  checkedAt: ts('checked_at'),
  lastCompare: jsonb('last_compare').$type<import('@isp/domain').IxcCompare[] | null>(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  rowVersion: rowVersion(),
}, (t) => ({
  uq: uniqueIndex('contract_erp_records_uq').on(t.contractId, t.seq),
  idx: index('contract_erp_records_idx').on(t.tenantId, t.status),
  statusCk: check('contract_erp_records_status_ck', inList('status', ['nao_iniciado', 'em_preenchimento', 'aguardando_conferencia', 'devolvido', 'aprovado', 'aguardando_lancamento', 'lancado', 'conferido_ixc', 'divergente'])),
  cycleCk: check('contract_erp_records_cycle_ck', inList('cycle', ['implantacao', 'aditivo', 'reajuste', 'renovacao'])),
}));

/** Histórico do Cadastro ERP (só acréscimo): cada ação com quem, quando, resultado e justificativa. */
export const contractErpEvents = pgTable('contract_erp_events', {
  id: id(),
  tenantId: tenantId(),
  recordId: uuid('record_id').notNull().references(() => contractErpRecords.id),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  action: text('action').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status'),
  actorId: uuid('actor_id').references(() => users.id),
  note: text('note'),
  data: jsonb('data').$type<Record<string, unknown>>(),
  createdAt: createdAt(),
}, (t) => ({ idx: index('contract_erp_events_idx').on(t.tenantId, t.recordId, t.createdAt) }));

export type ProcessStepState = { doneAt: string; doneBy: string; doneByName: string; note: string | null; value: unknown; skipped?: boolean };
/** Processos paralelos (implantação, renovação, reajuste, encerramento), cada um com o próprio roteiro. */
export const contractProcesses = pgTable(
  'contract_processes',
  {
    id: id(),
    tenantId: tenantId(),
    contractId: uuid('contract_id').notNull().references(() => contracts.id),
    kind: text('kind').notNull(),
    cycleKey: text('cycle_key').notNull(),
    status: text('status').notNull().default('aberto'),
    steps: jsonb('steps').$type<Record<string, ProcessStepState>>().notNull().default({}),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    ownerId: uuid('owner_id').references(() => users.id),
    dueAt: date('due_at', { mode: 'string' }),
    outcome: text('outcome'),
    openedBy: uuid('opened_by').references(() => users.id),
    openedAt: ts('opened_at').notNull().defaultNow(),
    closedAt: ts('closed_at'),
    closedBy: uuid('closed_by').references(() => users.id),
    rowVersion: rowVersion(),
  },
  (t) => ({
    uq: uniqueIndex('contract_processes_uq').on(t.contractId, t.kind, t.cycleKey),
    kindCk: check('contract_processes_kind_ck', inList('kind', ['implantacao', 'renovacao', 'reajuste', 'encerramento'])),
    statusCk: check('contract_processes_status_ck', inList('status', ['aberto', 'concluido', 'cancelado'])),
  }),
);

/** Documentos do contrato. Nova versão = novo registro no mesmo grupo; nada é sobrescrito. */
export const contractDocuments = pgTable(
  'contract_documents',
  {
    id: id(),
    tenantId: tenantId(),
    contractId: uuid('contract_id').notNull().references(() => contracts.id),
    processId: uuid('process_id').references(() => contractProcesses.id),
    groupId: uuid('group_id').notNull(),
    version: integer('version').notNull().default(1),
    category: text('category').notNull(),
    name: text('name').notNull(),
    docDate: date('doc_date', { mode: 'string' }).notNull(),
    summary: text('summary').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    data: bytea('data').notNull(),
    folder: text('folder').notNull().default('Ativos'),
    /** Setores que podem abrir. Vazio = todos com acesso ao contrato. */
    restrictedTo: text('restricted_to').array().notNull().default(sql`'{}'::text[]`),
    signed: boolean('signed').notNull().default(false),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: createdAt(),
    deletedAt: ts('deleted_at'),
    deletedBy: uuid('deleted_by'),
  },
  (t) => ({
    idx: index('contract_documents_idx').on(t.tenantId, t.contractId),
    groupUq: uniqueIndex('contract_documents_group_uq').on(t.groupId, t.version),
    folderCk: check('contract_documents_folder_ck', inList('folder', ['Ativos', 'Encerrados'])),
  }),
);

/** Alertas/notificações do contrato: um por evento (contrato + tipo + ciclo). */
export const contractAlerts = pgTable(
  'contract_alerts',
  {
    id: id(),
    tenantId: tenantId(),
    contractId: uuid('contract_id').notNull().references(() => contracts.id),
    kind: text('kind').notNull(),
    cycleKey: text('cycle_key').notNull(),
    dueAt: date('due_at', { mode: 'string' }),
    ownerId: uuid('owner_id').references(() => users.id),
    status: text('status').notNull().default('aberto'),
    detail: text('detail'),
    activityIds: uuid('activity_ids').array().notNull().default(sql`'{}'::uuid[]`),
    emails: jsonb('emails').$type<{ to: string; status: string; error: string | null }[]>().notNull().default([]),
    createdAt: createdAt(),
    resolvedAt: ts('resolved_at'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolution: text('resolution'),
  },
  (t) => ({
    uq: uniqueIndex('contract_alerts_uq').on(t.contractId, t.kind, t.cycleKey),
    statusCk: check('contract_alerts_status_ck', inList('status', ['aberto', 'concluido', 'cancelado'])),
    openIdx: index('contract_alerts_open_idx').on(t.tenantId, t.status, t.dueAt),
  }),
);

/** Extrato do contrato (append-only): créditos de saldo, consumos, estornos e lançamentos de faturamento. */
export const contractLedger = pgTable(
  'contract_ledger',
  {
    id: id(),
    tenantId: tenantId(),
    contractId: uuid('contract_id').notNull().references(() => contracts.id),
    kind: text('kind').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
    description: text('description').notNull(),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    /** Empenho (contrato público) contra o qual o consumo/lançamento foi faturado. */
    commitmentId: uuid('commitment_id'),
    reversesId: uuid('reverses_id'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    idx: index('contract_ledger_idx').on(t.tenantId, t.contractId, t.occurredOn),
    kindCk: check('contract_ledger_kind_ck', inList('kind', ['credito', 'consumo', 'estorno', 'faturamento'])),
    amountCk: check('contract_ledger_amount_ck', sql`amount_cents > 0`),
    oppIdx: index('contract_ledger_opp_idx').on(t.opportunityId),
  }),
);

/** Modelos de contrato (Word com {{variáveis}}). */
/** Termos aditivos: acréscimo, supressão, prazo, reequilíbrio. Cada um gera nova versão do contrato; não se apaga. */
export const contractAmendments = pgTable('contract_amendments', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  number: text('number').notNull(),
  kind: text('kind').notNull(),
  signedOn: date('signed_on', { mode: 'string' }).notNull(),
  valueDeltaCents: bigint('value_delta_cents', { mode: 'number' }).notNull().default(0),
  monthlyDeltaCents: bigint('monthly_delta_cents', { mode: 'number' }).notNull().default(0),
  newEndAt: date('new_end_at', { mode: 'string' }),
  reforma: boolean('reforma').notNull().default(false),
  acordo: boolean('acordo').notNull().default(false),
  description: text('description').notNull(),
  version: integer('version'),
  /** Um aditivo com várias finalidades grava uma linha por finalidade com o mesmo grupo (e a mesma versão). */
  groupId: uuid('group_id'),
  /** Reajuste aplicado neste aditivo (%, ex.: 4.5). */
  adjustmentPct: doublePrecision('adjustment_pct'),
  /** reajuste por item: [{ description, pct, fromCents, toCents }] (vazio quando o percentual vale para o contrato todo) */
  itemAdjustments: jsonb('item_adjustments').$type<{ description: string; pct: number; fromCents: number; toCents: number }[]>(),
  /** aditivo de prazo por duração: meses e dias somados ao término anterior */
  extendMonths: integer('extend_months'),
  extendDays: integer('extend_days'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ ctIdx: index('contract_amendments_ct_idx').on(t.contractId, t.signedOn), kindCk: check('contract_amendments_kind_ck', inList('kind', ['acrescimo', 'supressao', 'prazo', 'reajuste', 'reequilibrio', 'itens', 'outro'])) }));

/** Notas de empenho do contrato público: valor empenhado e saldo (faturado contra ele pelo extrato). Anulação não apaga. */
export const contractCommitments = pgTable('contract_commitments', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  number: text('number').notNull(),
  issuedOn: date('issued_on', { mode: 'string' }).notNull(),
  fiscalYear: integer('fiscal_year').notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  notes: text('notes'),
  /** fonte de receita do cliente que custeia a NE (texto livre da fase 1; a fonte cadastrada fica em sourceId) */
  source: text('source'),
  sourceId: uuid('source_id').references(() => contractRevenueSources.id),
  /** dotação orçamentária informada na nota (antes ficava no cadastro do contrato) */
  budgetLine: text('budget_line'),
  /** NE que esta substitui (virada de exercício: NE antiga → NE nova) */
  replacesId: uuid('replaces_id'),
  /** virada de exercício "seguir": o saldo continua valendo até este ano (restos a pagar) */
  carriedToYear: integer('carried_to_year'),
  /** nota de empenho original enviada pelo cliente (vai anexa no relatório mensal de medição) */
  documentId: uuid('document_id'),
  cancelledAt: ts('cancelled_at'),
  cancelledBy: uuid('cancelled_by').references(() => users.id),
  cancelReason: text('cancel_reason'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ ctIdx: index('contract_commitments_ct_idx').on(t.contractId, t.issuedOn), uq: uniqueIndex('contract_commitments_uq').on(t.contractId, t.number), amountCk: check('contract_commitments_amount_ck', sql`amount_cents > 0`) }));

// --------------------------------------------------------------- Controle de Empenhos (itens, NE, medições)
/** Item do contrato (item do órgão + item da ARP): quantidade e preço com 4 casas (×10.000). Único por contrato + itens. */
export const contractLines = pgTable('contract_lines', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  position: integer('position').notNull().default(0),
  itemNumber: text('item_number').notNull(),
  arpItemNumber: text('arp_item_number'),
  arpItemId: uuid('arp_item_id'),
  description: text('description').notNull(),
  unit: text('unit').notNull(),
  classification: text('classification').notNull().default('demanda'),
  qty4: bigint('qty4', { mode: 'number' }).notNull(),
  price4: bigint('price4', { mode: 'number' }).notNull().default(0),
  monthlyQty4: bigint('monthly_qty4', { mode: 'number' }),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  uq: uniqueIndex('contract_lines_uq').on(t.contractId, t.itemNumber, sql`coalesce(${t.arpItemNumber}, '')`),
  classCk: check('contract_lines_class_ck', inList('classification', ['demanda', 'fornecimento', 'recorrente'])),
  qtyCk: check('contract_lines_qty_ck', sql`qty4 >= 0 and price4 >= 0`),
}));

/** Item de empenho: parcela de um item do contrato coberta por uma NE, com o código do item na nota. */
export const contractCommitmentItems = pgTable('contract_commitment_items', {
  id: id(),
  tenantId: tenantId(),
  commitmentId: uuid('commitment_id').notNull().references(() => contractCommitments.id),
  lineId: uuid('line_id').notNull().references(() => contractLines.id),
  itemNumber: text('item_number'),
  code: text('code'),
  qty4: bigint('qty4', { mode: 'number' }).notNull(),
  /** preço do item na emissão da NE: o valor empenhado em R$ fica fixo mesmo depois de reajuste */
  price4: bigint('price4', { mode: 'number' }),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('contract_commitment_items_uq').on(t.commitmentId, t.lineId), qtyCk: check('contract_commitment_items_qty_ck', sql`qty4 > 0`) }));

/** Reforço e anulação parcial de item de empenho (movimentação formal com motivo; append-only). */
export const contractCommitmentMoves = pgTable('contract_commitment_moves', {
  id: id(),
  tenantId: tenantId(),
  commitmentItemId: uuid('commitment_item_id').notNull().references(() => contractCommitmentItems.id),
  kind: text('kind').notNull(),
  qty4: bigint('qty4', { mode: 'number' }).notNull(),
  /** reforço de valor (R$ ×10.000): a NE ganha valor sem mudar a quantidade (ex.: depois de reajuste) */
  value4: bigint('value4', { mode: 'number' }),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  reason: text('reason').notNull(),
  /** virada de exercício (RN10): NE nova que reempenha o saldo suprimido */
  linkedCommitmentId: uuid('linked_commitment_id'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({ kindCk: check('contract_commitment_moves_kind_ck', inList('kind', ['reforco', 'anulacao', 'supressao', 'reforco_valor'])), qtyCk: check('contract_commitment_moves_qty_ck', sql`qty4 > 0 or (kind = 'reforco_valor' and qty4 = 0 and value4 > 0)`) }));

/**
 * Conversão de itens (De/Para): o cliente alinha tirar saldo de um item para compor outro sem saldo, pelo mesmo valor
 * em R$ (o valor da proposta não muda). Diretoria aplica direto; a gestão pede e a diretoria aprova. Aplicada, vira
 * supressão/acréscimo nos itens do contrato e anulação/reforço na NE (registros com o nº da conversão).
 */
export const contractLineConversions = pgTable('contract_line_conversions', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  /** nº sequencial no contrato (CV-1, CV-2...) */
  number: integer('number').notNull(),
  fromLineId: uuid('from_line_id').notNull().references(() => contractLines.id),
  toLineId: uuid('to_line_id').notNull().references(() => contractLines.id),
  /** NE em que o saldo troca de item (sem NE: só os itens do contrato) */
  commitmentId: uuid('commitment_id').references(() => contractCommitments.id),
  fromQty4: bigint('from_qty4', { mode: 'number' }).notNull(),
  toQty4: bigint('to_qty4', { mode: 'number' }).notNull(),
  /** valor convertido (R$ ×10.000): sai igual do item de origem e entra igual no de destino */
  value4: bigint('value4', { mode: 'number' }).notNull(),
  fromPrice4: bigint('from_price4', { mode: 'number' }).notNull(),
  toPrice4: bigint('to_price4', { mode: 'number' }).notNull(),
  reason: text('reason').notNull(),
  /** demanda que pediu a conversão (chamado do GLPI marcado para faturamento), quando houver */
  ticketId: uuid('ticket_id').references(() => glpiTickets.id),
  status: text('status').notNull().default('pendente'),
  requestedBy: uuid('requested_by').notNull().references(() => users.id),
  requestedAt: ts('requested_at').notNull().defaultNow(),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('contract_line_conversions_uq').on(t.contractId, t.number),
  ctIdx: index('contract_line_conversions_ct_idx').on(t.contractId, t.status),
  statusCk: check('contract_line_conversions_status_ck', inList('status', ['pendente', 'aplicada', 'recusada', 'cancelada'])),
  qtyCk: check('contract_line_conversions_qty_ck', sql`from_qty4 > 0 and to_qty4 > 0 and value4 > 0 and from_line_id <> to_line_id`),
}));

/** Fonte de receita do cliente (RN09-a): ex. educação estadual e municipal, cada uma com empenhos próprios. */
export const contractRevenueSources = pgTable('contract_revenue_sources', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  name: text('name').notNull(),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('contract_revenue_sources_uq').on(t.contractId, sql`lower(${t.name})`) }));

/** Proporção entre as fontes, versionada: quem definiu (cliente ou sugestão da BK), a partir de qual competência e o histórico. */
export const contractSourceShares = pgTable('contract_source_shares', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  version: integer('version').notNull(),
  validFrom: text('valid_from').notNull(),
  definedBy: text('defined_by').notNull(),
  shares: jsonb('shares').$type<{ sourceId: string; ppm: number }[]>().notNull(),
  note: text('note'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('contract_source_shares_uq').on(t.contractId, t.version), byCk: check('contract_source_shares_by_ck', inList('defined_by', ['cliente', 'bk'])) }));

/** Aditivo de quantidade de um item (acréscimo ou supressão), com data de efeito e referência do termo. */
export const contractLineMoves = pgTable('contract_line_moves', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  lineId: uuid('line_id').notNull().references(() => contractLines.id),
  kind: text('kind').notNull(),
  qty4: bigint('qty4', { mode: 'number' }).notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  reason: text('reason').notNull(),
  reference: text('reference'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({ kindCk: check('contract_line_moves_kind_ck', inList('kind', ['acrescimo', 'supressao'])), qtyCk: check('contract_line_moves_qty_ck', sql`qty4 > 0`) }));

/** Reajuste por índice (PF08): fator ×10⁸, data-base e competência de início. Gera a tabela de preços e o retroativo. */
export const contractAdjustments = pgTable('contract_adjustments', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  indexName: text('index_name').notNull(),
  mode: text('mode').notNull(),
  inputText: text('input_text').notNull(),
  factor8: bigint('factor8', { mode: 'number' }).notNull(),
  baseDate: date('base_date', { mode: 'string' }).notNull(),
  startCompetence: text('start_competence').notNull(),
  note: text('note'),
  /** medições ainda não faturadas: passam ao preço novo (true) ou mantêm o preço lançado e a diferença vira retroativo (false) */
  repriceOpen: boolean('reprice_open').notNull().default(true),
  /** medições não faturadas que passaram ao preço novo (RN08) */
  repriced: jsonb('repriced').$type<{ measurementId: string; lineId: string; oldPrice4: number; newPrice4: number }[]>().notNull().default([]),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({ modeCk: check('contract_adjustments_mode_ck', inList('mode', ['fator', 'percentual'])), factorCk: check('contract_adjustments_factor_ck', sql`factor8 > 0`) }));

/** Tabela de preço reajustada por item, com a janela de vigência a partir da competência de início. */
export const contractLinePrices = pgTable('contract_line_prices', {
  id: id(),
  tenantId: tenantId(),
  adjustmentId: uuid('adjustment_id').notNull().references(() => contractAdjustments.id),
  lineId: uuid('line_id').notNull().references(() => contractLines.id),
  fromCompetence: text('from_competence').notNull(),
  previousPrice4: bigint('previous_price4', { mode: 'number' }).notNull(),
  price4: bigint('price4', { mode: 'number' }).notNull(),
}, (t) => ({ uq: uniqueIndex('contract_line_prices_uq').on(t.adjustmentId, t.lineId) }));

/** Retroativo do reajuste por medição já faturada: pendência até a NF complementar. */
export const contractAdjustmentRetros = pgTable('contract_adjustment_retros', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  adjustmentId: uuid('adjustment_id').notNull().references(() => contractAdjustments.id),
  measurementId: uuid('measurement_id').notNull().references(() => contractMeasurements.id),
  items: jsonb('items').$type<{ lineId: string; qty4: number; oldPrice4: number; newPrice4: number; diffV4: number }[]>().notNull(),
  diffV4: bigint('diff_v4', { mode: 'number' }).notNull(),
  status: text('status').notNull().default('pendente'),
  invoiceNumber: text('invoice_number'),
  invoiceDate: date('invoice_date', { mode: 'string' }),
  invoiceCents: bigint('invoice_cents', { mode: 'number' }),
  invoicedBy: uuid('invoiced_by'),
  invoicedAt: ts('invoiced_at'),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('contract_adjustment_retros_uq').on(t.adjustmentId, t.measurementId), statusCk: check('contract_adjustment_retros_status_ck', inList('status', ['pendente', 'faturado'])) }));

/** Estimativas versionadas para a projeção gerencial de uma versão contratual. */
export const businessContractEstimates = pgTable('business_contract_estimates', {
  id: id(),
  tenantId: tenantId(),
  contractVersionId: uuid('contract_version_id').notNull().references(() => contractVersions.id),
  costCents: bigint('cost_cents', { mode: 'number' }).notNull(),
  fromMonth: text('from_month').notNull(),
  toMonth: text('to_month').notNull(),
  source: text('source').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({
  idx: index('business_contract_estimates_version_idx').on(t.tenantId, t.contractVersionId, t.createdAt),
  costCk: check('business_contract_estimates_cost_ck', sql`${t.costCents} >= 0`),
  periodCk: check('business_contract_estimates_period_ck', sql`${t.fromMonth} <= ${t.toMonth}`),
}));

/** Medição (evento de consumo). Revisão cria nova versão (mesmo grupo) e a anterior fica como substituída. */
export const contractMeasurements = pgTable('contract_measurements', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  groupId: uuid('group_id').notNull(),
  version: integer('version').notNull().default(1),
  superseded: boolean('superseded').notNull().default(false),
  competence: text('competence').notNull(),
  kind: text('kind').notNull().default('avulsa'),
  title: text('title').notNull(),
  status: text('status').notNull().default('elaboracao'),
  opportunityId: uuid('opportunity_id').references(() => opportunities.id),
  revisionReason: text('revision_reason'),
  revisionNote: text('revision_note'),
  invoiceNumber: text('invoice_number'),
  invoiceDate: date('invoice_date', { mode: 'string' }),
  invoiceCents: bigint('invoice_cents', { mode: 'number' }),
  attestedAt: ts('attested_at'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  idx: index('contract_measurements_idx').on(t.contractId, t.competence),
  grpUq: uniqueIndex('contract_measurements_grp_uq').on(t.groupId, t.version),
  statusCk: check('contract_measurements_status_ck', inList('status', ['elaboracao', 'enviada', 'atestada', 'faturada', 'cancelada'])),
  kindCk: check('contract_measurements_kind_ck', inList('kind', ['mensal', 'avulsa', 'evento'])),
}));

/** Item de medição: quantidade, preço vigente e a baixa nos itens de empenho (FIFO); o descoberto é pendência. */
export const contractMeasurementItems = pgTable('contract_measurement_items', {
  id: id(),
  tenantId: tenantId(),
  measurementId: uuid('measurement_id').notNull().references(() => contractMeasurements.id),
  lineId: uuid('line_id').notNull().references(() => contractLines.id),
  qty4: bigint('qty4', { mode: 'number' }).notNull(),
  price4: bigint('price4', { mode: 'number' }).notNull(),
  allocations: jsonb('allocations').$type<{ commitmentItemId: string; qty4: number }[]>().notNull().default([]),
  uncovered4: bigint('uncovered4', { mode: 'number' }).notNull().default(0),
}, (t) => ({ uq: uniqueIndex('contract_measurement_items_uq').on(t.measurementId, t.lineId), qtyCk: check('contract_measurement_items_qty_ck', sql`qty4 > 0`) }));

/** Itens do contrato pedidos numa oportunidade da pipeline: reservam saldo; na venda ganha viram medição. */
export const contractOpportunityLines = pgTable('contract_opportunity_lines', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  lineId: uuid('line_id').notNull().references(() => contractLines.id),
  /** empenho (item da NE) escolhido na negociação; sem ele a baixa segue a regra do contrato (FIFO ou rateio) */
  commitmentItemId: uuid('commitment_item_id'),
  qty4: bigint('qty4', { mode: 'number' }).notNull(),
  status: text('status').notNull().default('reservada'),
  measurementId: uuid('measurement_id'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  uq: uniqueIndex('contract_opp_lines_uq').on(t.opportunityId, t.lineId),
  statusCk: check('contract_opp_lines_status_ck', inList('status', ['reservada', 'medida', 'liberada'])),
}));

/** Habilitação da empresa (certidões e alvarás) por filial, com validade e arquivo. Nova certidão substitui a anterior, que fica no histórico. */
export const companyDocuments = pgTable('company_documents', {
  id: id(),
  tenantId: tenantId(),
  branchId: uuid('branch_id').references(() => salesBranches.id),
  kind: text('kind').notNull(),
  label: text('label'),
  number: text('number'),
  issuedOn: date('issued_on', { mode: 'string' }),
  expiresOn: date('expires_on', { mode: 'string' }),
  filename: text('filename').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  data: bytea('data').notNull(),
  notes: text('notes'),
  supersededAt: ts('superseded_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ curIdx: index('company_documents_cur_idx').on(t.tenantId, t.branchId, t.kind) }));

/** Avisos de validade da habilitação: um por documento e marco (30, 15, 7 dias, vencida). */
export const companyDocAlerts = pgTable('company_doc_alerts', {
  id: id(),
  tenantId: tenantId(),
  documentId: uuid('document_id').notNull().references(() => companyDocuments.id),
  threshold: text('threshold').notNull(),
  activityIds: uuid('activity_ids').array().notNull().default(sql`'{}'::uuid[]`),
  emails: jsonb('emails').$type<{ to: string; status: string; error: string | null }[]>().notNull().default([]),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('company_doc_alerts_uq').on(t.documentId, t.threshold) }));

export const contractTemplates = pgTable(
  'contract_templates',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    description: text('description'),
    billingType: text('billing_type'),
    docType: text('doc_type').notNull().default('CONTRATO'),
    variables: jsonb('variables').$type<{ key: string; label: string; type: 'texto' | 'moeda' | 'data' | 'numero'; default: string }[]>().notNull().default([]),
    detected: text('detected').array().notNull().default(sql`'{}'::text[]`),
    fileName: text('file_name').notNull(),
    size: integer('size').notNull(),
    data: bytea('data').notNull(),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({ idx: index('contract_templates_idx').on(t.tenantId) }),
);

/** Envio para assinatura eletrônica (ZapSign). */
export const contractSignatures = pgTable(
  'contract_signatures',
  {
    id: id(),
    tenantId: tenantId(),
    contractId: uuid('contract_id').notNull().references(() => contracts.id),
    documentId: uuid('document_id').notNull().references(() => contractDocuments.id),
    provider: text('provider').notNull().default('zapsign'),
    providerToken: text('provider_token'),
    status: text('status').notNull().default('enviado'),
    signers: jsonb('signers').$type<{ name: string; email: string | null; phone: string | null; token: string | null; signUrl: string | null; status: string; signedAt: string | null }[]>().notNull().default([]),
    signedDocumentId: uuid('signed_document_id').references(() => contractDocuments.id),
    error: text('error'),
    sandbox: boolean('sandbox').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    idx: index('contract_signatures_idx').on(t.tenantId, t.contractId),
    tokenIdx: index('contract_signatures_token_idx').on(t.providerToken),
    statusCk: check('contract_signatures_status_ck', inList('status', ['enviado', 'assinado', 'recusado', 'cancelado', 'erro'])),
  }),
);

// --------------------------------------------------------------- análise e aprovação da negociação

/** Parâmetros das aprovações por empresa: alçadas, opções da classificação e aviso por WhatsApp/e-mail. */
export const approvalSettings = pgTable('approval_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  policy: jsonb('policy').$type<{ limits: { level: string; maxDiscountBp: number; minMarginBp: number | null }[] }>(),
  classificationOptions: jsonb('classification_options').$type<Record<string, string[]>>(),
  notifyEmail: boolean('notify_email').notNull().default(true),
  notifyWhatsapp: boolean('notify_whatsapp').notNull().default(false),
  /** Mostrar a classe estratégica no aviso por WhatsApp/e-mail. */
  notifyShowClass: boolean('notify_show_class').notNull().default(false),
  template: text('template'),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});

/** Classificação estratégica do cliente. Append-only: a vigente é a mais recente. */
export const contactClassifications = pgTable(
  'contact_classifications',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    classKey: text('class_key'),
    category: text('category'),
    profile: text('profile'),
    payerProfile: text('payer_profile'),
    potential: text('potential'),
    risk: text('risk'),
    notes: text('notes'),
    classifiedBy: uuid('classified_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('contact_classifications_idx').on(t.tenantId, t.contactId, t.createdAt) }),
);

/** Identidades possivelmente duplicadas: a decisão (mesmo cliente ou não) é de uma pessoa. Append-only; vale a mais recente. */
export const contactIdentityLinks = pgTable(
  'contact_identity_links',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    otherContactId: uuid('other_contact_id').notNull().references(() => contacts.id),
    decision: text('decision').notNull(),
    note: text('note'),
    decidedBy: uuid('decided_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    idx: index('contact_identity_links_idx').on(t.tenantId, t.contactId),
    decisionCk: check('contact_identity_links_decision_ck', inList('decision', ['mesmo', 'diferente'])),
  }),
);

/** Pedido de aprovação = uma versão da proposta. Imutável; a decisão fica em approval_decisions. */
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: id(),
    tenantId: tenantId(),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    version: integer('version').notNull(),
    requestedBy: uuid('requested_by').notNull().references(() => users.id),
    negotiationType: text('negotiation_type').notNull(),
    listMonthlyCents: bigint('list_monthly_cents', { mode: 'number' }),
    proposedMonthlyCents: bigint('proposed_monthly_cents', { mode: 'number' }).notNull(),
    discountBp: integer('discount_bp').notNull().default(0),
    activationFeeCents: bigint('activation_fee_cents', { mode: 'number' }),
    replacesMonthlyCents: bigint('replaces_monthly_cents', { mode: 'number' }).notNull().default(0),
    termMonths: integer('term_months'),
    conditions: text('conditions'),
    justification: text('justification').notNull(),
    risks: text('risks'),
    proposalAttachmentId: uuid('proposal_attachment_id'),
    proposalSha256: text('proposal_sha256'),
    requiredLevel: text('required_level').notNull(),
    exceptional: boolean('exceptional').notNull().default(false),
    /** Resumo financeiro e de contexto no momento do pedido (o que o aprovador viu). */
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    fingerprint: jsonb('fingerprint').$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    uq: uniqueIndex('approval_requests_uq').on(t.opportunityId, t.version),
    tenantIdx: index('approval_requests_tenant_idx').on(t.tenantId, t.createdAt),
    levelCk: check('approval_requests_level_ck', inList('required_level', ['supervisor', 'gerencia', 'diretoria'])),
  }),
);

/** Decisão sobre uma versão: aprovada, reprovada, correção ou substituída por nova versão. Uma por pedido; append-only. */
export const approvalDecisions = pgTable(
  'approval_decisions',
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid('request_id').notNull().references(() => approvalRequests.id),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    decision: text('decision').notNull(),
    decidedBy: uuid('decided_by').references(() => users.id),
    level: text('level'),
    comment: text('comment'),
    financialSummary: jsonb('financial_summary').$type<Record<string, unknown>>(),
    dataVersion: jsonb('data_version').$type<Record<string, unknown>>(),
    materialChanges: jsonb('material_changes').$type<string[]>().notNull().default([]),
    approvedConditions: jsonb('approved_conditions').$type<Record<string, unknown> | null>(),
    createdAt: createdAt(),
  },
  (t) => ({
    uq: uniqueIndex('approval_decisions_uq').on(t.requestId),
    oppIdx: index('approval_decisions_opp_idx').on(t.tenantId, t.opportunityId),
    decisionCk: check('approval_decisions_decision_ck', inList('decision', ['aprovada', 'reprovada', 'correcao', 'substituida'])),
  }),
);

/**
 * Encaminhamento do pedido de aprovação (30/11/2026): fluxo padrão (Gerência, e Diretoria se ninguém decidir em 24h)
 * ou aprovador escolhido (Gestão ou Diretoria); a Gestão pode escalar para a Diretoria. Append-only: vale a linha mais recente.
 */
export const approvalRoutings = pgTable(
  'approval_routings',
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid('request_id').notNull().references(() => approvalRequests.id),
    level: text('level').notNull(),
    kind: text('kind').notNull(),
    reason: text('reason'),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    reqIdx: index('approval_routings_req_idx').on(t.requestId, t.createdAt),
    levelCk: check('approval_routings_level_ck', inList('level', ['supervisor', 'gerencia', 'diretoria'])),
    kindCk: check('approval_routings_kind_ck', inList('kind', ['padrao', 'escolhido', 'escalada', 'escalada_automatica'])),
  }),
);

/** Chat da negociação: conversa interna da oportunidade (não entra no histórico do relacionamento). Append-only. */
export const negotiationMessages = pgTable(
  'negotiation_messages',
  {
    id: id(),
    tenantId: tenantId(),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    authorId: uuid('author_id').references(() => users.id),
    kind: text('kind').notNull().default('mensagem'),
    body: text('body').notNull(),
    requestId: uuid('request_id'),
    /** Usuários mencionados com @ (recebem aviso). */
    mentions: uuid('mentions').array().notNull().default(sql`'{}'::uuid[]`),
    createdAt: createdAt(),
  },
  (t) => ({
    idx: index('negotiation_messages_idx').on(t.tenantId, t.opportunityId, t.createdAt),
    kindCk: check('negotiation_messages_kind_ck', inList('kind', ['mensagem', 'sistema'])),
  }),
);

/** Até onde cada pessoa leu o chat e os comentários de cada negociação (não lidas e menções). */
/** "Limpar" do sino e das menções: o que aconteceu até esse instante some do painel (cada pessoa, cada painel). */
export const userFeedClears = pgTable(
  'user_feed_clears',
  {
    tenantId: tenantId(),
    userId: uuid('user_id').notNull().references(() => users.id),
    scope: text('scope').notNull(),
    clearedAt: ts('cleared_at').notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.scope] }), scopeCk: check('user_feed_clears_scope_ck', inList('scope', ['sino', 'mencoes'])) }),
);

export const negotiationReads = pgTable(
  'negotiation_reads',
  {
    tenantId: tenantId(),
    userId: uuid('user_id').notNull().references(() => users.id),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    lastReadAt: ts('last_read_at').notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.opportunityId] }) }),
);

// --------------------------------------------------------------- atas de registro de preços (ARP)

/** Regras legais por regime, versionadas (append-only): cada alteração é uma nova versão; decisões guardam a versão usada. */
export const arpRuleSets = pgTable(
  'arp_rule_sets',
  {
    id: id(),
    tenantId: tenantId(),
    regime: text('regime').notNull(),
    version: integer('version').notNull(),
    rules: jsonb('rules').$type<Record<string, unknown>>().notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('arp_rule_sets_uq').on(t.tenantId, t.regime, t.version) }),
);

export const arps = pgTable(
  'arps',
  {
    id: id(),
    tenantId: tenantId(),
    number: text('number').notNull(),
    object: text('object').notNull(),
    processNumber: text('process_number'),
    regime: text('regime').notNull().default('federal'),
    supplierName: text('supplier_name').notNull(),
    supplierDocument: text('supplier_document'),
    status: text('status').notNull().default('rascunho'),
    signedAt: date('signed_at', { mode: 'string' }),
    startAt: date('start_at', { mode: 'string' }),
    endAt: date('end_at', { mode: 'string' }),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    uq: uniqueIndex('arps_number_uq').on(t.tenantId, sql`lower(${t.number})`),
    statusCk: check('arps_status_ck', inList('status', ['rascunho', 'vigente', 'encerrada', 'cancelada'])),
    regimeCk: check('arps_regime_ck', inList('regime', ['federal', 'estadual', 'municipal', 'distrital', 'estatal'])),
  }),
);

export const arpAgencies = pgTable(
  'arp_agencies',
  {
    id: id(),
    tenantId: tenantId(),
    arpId: uuid('arp_id').notNull().references(() => arps.id),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    document: text('document'),
    contactId: uuid('contact_id').references(() => contacts.id),
    /** data de ingresso (participação/formalização) e de início da eficácia, quando distinta */
    joinedOn: date('joined_on', { mode: 'string' }),
    effectiveOn: date('effective_on', { mode: 'string' }),
    notes: text('notes'),
    documentId: uuid('document_id'),
    createdAt: createdAt(),
  },
  (t) => ({
    uq: uniqueIndex('arp_agencies_uq').on(t.arpId, sql`lower(${t.name})`),
    kindCk: check('arp_agencies_kind_ck', inList('kind', ['gerenciador', 'participante', 'nao_participante'])),
  }),
);

export const arpItems = pgTable(
  'arp_items',
  {
    id: id(),
    tenantId: tenantId(),
    arpId: uuid('arp_id').notNull().references(() => arps.id),
    itemNumber: text('item_number').notNull(),
    lot: text('lot'),
    code: text('code'),
    description: text('description').notNull(),
    specification: text('specification'),
    unit: text('unit').notNull(),
    /** quantidade registrada em milésimos (oficial: muda só por operação formal no ledger) */
    registeredMilli: bigint('registered_milli', { mode: 'number' }).notNull(),
    unitCents: bigint('unit_cents', { mode: 'number' }).notNull(),
    brandModel: text('brand_model'),
    notes: text('notes'),
    classification: text('classification'),
    /** versão do cadastro do item (sobe a cada alteração autorizada) */
    version: integer('version').notNull().default(1),
    extra: jsonb('extra').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    uq: uniqueIndex('arp_items_uq').on(t.arpId, sql`lower(coalesce(${t.lot}, ''))`, sql`lower(${t.itemNumber})`),
    qtyCk: check('arp_items_qty_ck', sql`registered_milli > 0 and unit_cents > 0`),
  }),
);

/** Alterações cadastrais/oficiais de item (append-only), com motivo, origem e documento. */
export const arpItemChanges = pgTable(
  'arp_item_changes',
  {
    id: id(),
    tenantId: tenantId(),
    itemId: uuid('item_id').notNull().references(() => arpItems.id),
    field: text('field').notNull(),
    fromValue: text('from_value'),
    toValue: text('to_value'),
    reason: text('reason').notNull(),
    origin: text('origin').notNull(),
    documentId: uuid('document_id'),
    operationId: uuid('operation_id'),
    version: integer('version'),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('arp_item_changes_idx').on(t.itemId, t.createdAt) }),
);

/** Distribuição inicial de quantitativos por órgão participante (o restante é do gerenciador). */
export const arpAllocations = pgTable(
  'arp_allocations',
  {
    id: id(),
    tenantId: tenantId(),
    arpId: uuid('arp_id').notNull().references(() => arps.id),
    itemId: uuid('item_id').notNull().references(() => arpItems.id),
    agencyId: uuid('agency_id').notNull().references(() => arpAgencies.id),
    qtyMilli: bigint('qty_milli', { mode: 'number' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('arp_allocations_uq').on(t.itemId, t.agencyId), qtyCk: check('arp_allocations_qty_ck', sql`qty_milli > 0`) }),
);

/** Livro de movimentações da ata: imutável, idempotente; correções são lançamentos compensatórios. */
export const arpLedger = pgTable(
  'arp_ledger',
  {
    id: id(),
    tenantId: tenantId(),
    arpId: uuid('arp_id').notNull().references(() => arps.id),
    itemId: uuid('item_id').notNull().references(() => arpItems.id),
    agencyId: uuid('agency_id').notNull().references(() => arpAgencies.id),
    kind: text('kind').notNull(),
    dir: text('dir'),
    qtyMilli: bigint('qty_milli', { mode: 'number' }).notNull(),
    unit: text('unit').notNull(),
    unitCents: bigint('unit_cents', { mode: 'number' }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    origin: text('origin').notNull(),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    contractId: uuid('contract_id').references(() => contracts.id),
    adhesionId: uuid('adhesion_id'),
    operationId: uuid('operation_id'),
    documentId: uuid('document_id'),
    actorId: uuid('actor_id').references(() => users.id),
    justification: text('justification'),
    approvalRef: text('approval_ref'),
    ruleVersion: integer('rule_version').notNull().default(0),
    reversesId: uuid('reverses_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    /** data do lançamento no sistema (sempre agora) */
    occurredAt: ts('occurred_at').notNull().defaultNow(),
    /** data de eficácia (pode ser retroativa, autorizada) */
    effectiveOn: date('effective_on', { mode: 'string' }),
  },
  (t) => ({
    idemUq: uniqueIndex('arp_ledger_idem_uq').on(t.tenantId, t.idempotencyKey),
    arpIdx: index('arp_ledger_arp_idx').on(t.arpId, t.occurredAt),
    oppIdx: index('arp_ledger_opp_idx').on(t.opportunityId),
    kindCk: check('arp_ledger_kind_ck', inList('kind', ['reserva', 'liberacao', 'consumo', 'estorno', 'remanejamento', 'conversao_proposta', 'conversao', 'ajuste', 'cancelamento', 'adesao', 'execucao', 'faturamento'])),
    dirCk: check('arp_ledger_dir_ck', sql`dir is null or dir in ('saida','entrada')`),
  }),
);

/** Itens da ata pedidos numa oportunidade (o saldo vem das reservas e consumos no ledger). */
export const arpOpportunityLines = pgTable(
  'arp_opportunity_lines',
  {
    id: id(),
    tenantId: tenantId(),
    arpId: uuid('arp_id').notNull().references(() => arps.id),
    opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
    itemId: uuid('item_id').notNull().references(() => arpItems.id),
    agencyId: uuid('agency_id').notNull().references(() => arpAgencies.id),
    qtyMilli: bigint('qty_milli', { mode: 'number' }).notNull(),
    unitCents: bigint('unit_cents', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('reservada'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    uq: uniqueIndex('arp_opp_lines_uq').on(t.opportunityId, t.itemId, t.agencyId),
    statusCk: check('arp_opp_lines_status_ck', inList('status', ['reservada', 'formalizada', 'liberada'])),
  }),
);

export const arpAdhesions = pgTable(
  'arp_adhesions',
  {
    id: id(),
    tenantId: tenantId(),
    arpId: uuid('arp_id').notNull().references(() => arps.id),
    agencyId: uuid('agency_id').notNull().references(() => arpAgencies.id),
    requestedAt: date('requested_at', { mode: 'string' }).notNull(),
    justification: text('justification').notNull(),
    items: jsonb('items').$type<{ itemId: string; qtyMilli: number; unitCents: number }[]>().notNull(),
    status: text('status').notNull().default('solicitada'),
    supplierAcceptedAt: ts('supplier_accepted_at'),
    supplierAcceptedBy: uuid('supplier_accepted_by').references(() => users.id),
    managerAuthorizedAt: ts('manager_authorized_at'),
    /** data real da autorização do gerenciador e de início da participação (podem ser retroativas) */
    authorizedOn: date('authorized_on', { mode: 'string' }),
    startOn: date('start_on', { mode: 'string' }),
    managerAuthorizationRef: text('manager_authorization_ref'),
    authorizedBy: uuid('authorized_by').references(() => users.id),
    deadlineAt: date('deadline_at', { mode: 'string' }),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    contractId: uuid('contract_id').references(() => contracts.id),
    /** limites calculados na autorização (não mudam se a regra mudar depois) */
    limitsSnapshot: jsonb('limits_snapshot').$type<Record<string, unknown>>(),
    ruleVersion: integer('rule_version'),
    /** exceção legal validada pelo Jurídico (fundamento, documento, quem e quando) */
    exception: jsonb('exception').$type<Record<string, unknown> | null>(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    idx: index('arp_adhesions_idx').on(t.arpId),
    statusCk: check('arp_adhesions_status_ck', inList('status', ['solicitada', 'aceita_fornecedor', 'autorizada', 'contratada', 'recusada', 'expirada', 'cancelada'])),
  }),
);

/** Operações entre itens: simulação não é gravada; pedido → aprovação → efetivação (gera o ledger). */
export const arpOperations = pgTable(
  'arp_operations',
  {
    id: id(),
    tenantId: tenantId(),
    arpId: uuid('arp_id').notNull().references(() => arps.id),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('solicitada'),
    input: jsonb('input').$type<Record<string, unknown>>().notNull(),
    simulation: jsonb('simulation').$type<Record<string, unknown>>().notNull(),
    justification: text('justification').notNull(),
    documentId: uuid('document_id'),
    requestedBy: uuid('requested_by').notNull().references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    effectedBy: uuid('effected_by').references(() => users.id),
    effectedAt: ts('effected_at'),
    effectiveOn: date('effective_on', { mode: 'string' }),
    ruleVersion: integer('rule_version').notNull().default(0),
    exception: jsonb('exception').$type<Record<string, unknown> | null>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    idx: index('arp_operations_idx').on(t.arpId, t.createdAt),
    kindCk: check('arp_operations_kind_ck', inList('kind', ['conversao', 'remanejamento', 'correcao', 'alteracao_preco', 'cancelamento', 'alteracao_item'])),
    statusCk: check('arp_operations_status_ck', inList('status', ['solicitada', 'aprovada', 'reprovada', 'efetivada', 'cancelada'])),
  }),
);

export const arpDocuments = pgTable(
  'arp_documents',
  {
    id: id(),
    tenantId: tenantId(),
    arpId: uuid('arp_id').notNull().references(() => arps.id),
    category: text('category').notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    data: bytea('data').notNull(),
    adhesionId: uuid('adhesion_id'),
    operationId: uuid('operation_id'),
    opportunityId: uuid('opportunity_id'),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('arp_documents_idx').on(t.arpId, t.createdAt) }),
);

export const arpEvents = pgTable(
  'arp_events',
  {
    id: id(),
    tenantId: tenantId(),
    arpId: uuid('arp_id').notNull().references(() => arps.id),
    type: text('type').notNull(),
    summary: text('summary').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    occurredAt: ts('occurred_at').notNull().defaultNow(),
  },
  (t) => ({ idx: index('arp_events_idx').on(t.arpId, t.occurredAt) }),
);

/** Modelos de mapeamento de colunas salvos para importações futuras. */
export const arpImportMappings = pgTable('arp_import_mappings', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  mapping: jsonb('mapping').$type<Record<string, string>>().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
});


// ------------------------------------------------------------------ Sucesso do Cliente

/** Configuração versionada (gatilho, modelos, Tier, IPC, saúde, criticidade, cadência, cobertura, alertas). Append-only. */
export const csSettings = pgTable('cs_settings', {
  id: id(),
  tenantId: tenantId(),
  version: integer('version').notNull(),
  config: jsonb('config').$type<Record<string, unknown>>().notNull(),
  note: text('note').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('cs_settings_uq').on(t.tenantId, t.version) }));

/** Estado atual da conta no Sucesso do Cliente (CSM, prioridade manual, último cálculo). O histórico fica em cs_assessments. */
export const csAccounts = pgTable('cs_accounts', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  csmId: uuid('csm_id').references(() => users.id),
  churnRisk: text('churn_risk'),
  manualLevel: text('manual_level'),
  manualReason: text('manual_reason'),
  manualBy: uuid('manual_by').references(() => users.id),
  manualAt: ts('manual_at'),
  manualReviewAt: date('manual_review_at', { mode: 'string' }),
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>(),
  computedAt: ts('computed_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('cs_accounts_uq').on(t.tenantId, t.contactId), csmIdx: index('cs_accounts_csm_idx').on(t.tenantId, t.csmId) }));

/** Histórico de ACV/Tier, IPC, saúde, criticidade, prioridade manual e troca de CSM. Append-only. */
export const csAssessments = pgTable('cs_assessments', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  kind: text('kind').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  score: integer('score'),
  level: text('level'),
  justification: text('justification'),
  evidence: text('evidence'),
  ruleVersion: integer('rule_version').notNull().default(0),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('cs_assessments_idx').on(t.tenantId, t.contactId, t.kind, t.createdAt) }));

export const csJourneys = pgTable('cs_journeys', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  contractId: uuid('contract_id').references(() => contracts.id),
  opportunityId: uuid('opportunity_id').references(() => opportunities.id),
  /** idempotência do gatilho: contrato:<id> (ou oportunidade:<id> sem contrato) */
  triggerKey: text('trigger_key').notNull(),
  templateKey: text('template_key').notNull(),
  templateName: text('template_name').notNull(),
  csmId: uuid('csm_id').references(() => users.id),
  isNewCustomer: boolean('is_new_customer').notNull().default(true),
  status: text('status').notNull().default('ativa'),
  startedAt: date('started_at', { mode: 'string' }).notNull(),
  ruleVersion: integer('rule_version').notNull().default(0),
  shareTokenHash: text('share_token_hash'),
  shareExpiresAt: ts('share_expires_at'),
  kickoffAt: ts('kickoff_at'),
  kickoffNotes: text('kickoff_notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('cs_journeys_trigger_uq').on(t.tenantId, t.triggerKey), contactIdx: index('cs_journeys_contact_idx').on(t.tenantId, t.contactId) }));

export const csMilestones = pgTable('cs_milestones', {
  id: id(),
  tenantId: tenantId(),
  journeyId: uuid('journey_id').notNull().references(() => csJourneys.id),
  phase: text('phase').notNull(),
  key: text('key').notNull(),
  title: text('title').notNull(),
  plannedAt: date('planned_at', { mode: 'string' }),
  doneAt: ts('done_at'),
  doneBy: uuid('done_by').references(() => users.id),
  ownerId: uuid('owner_id').references(() => users.id),
  activityId: uuid('activity_id').references(() => activities.id),
  notes: text('notes'),
  position: integer('position').notNull().default(0),
}, (t) => ({ uq: uniqueIndex('cs_milestones_uq').on(t.journeyId, t.key) }));

/** Versões da apresentação de kickoff (slides web). Append-only: a mais recente vale. */
export const csPresentations = pgTable('cs_presentations', {
  id: id(),
  tenantId: tenantId(),
  journeyId: uuid('journey_id').notNull().references(() => csJourneys.id),
  version: integer('version').notNull(),
  slides: jsonb('slides').$type<Record<string, unknown>[]>().notNull(),
  /** Marca do cliente no rodapé dos slides (opcional; imagem pequena em data URL). A marca da BK é fixa. */
  branding: jsonb('branding').$type<{ clientLogo?: string | null }>().notNull().default({}),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('cs_presentations_uq').on(t.journeyId, t.version) }));

export const csSlideTemplates = pgTable('cs_slide_templates', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  slides: jsonb('slides').$type<Record<string, unknown>[]>().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
});

/** Respostas de pesquisas (NPS, CSAT, experiência…). Append-only. */
export const csSurveys = pgTable('cs_surveys', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  kind: text('kind').notNull(),
  score: integer('score').notNull(),
  scale: integer('scale').notNull(),
  respondent: text('respondent'),
  comment: text('comment'),
  respondedAt: date('responded_at', { mode: 'string' }).notNull(),
  stakeholderId: uuid('stakeholder_id').references((): AnyPgColumn => accountStakeholders.id),
  surveyResponseId: uuid('survey_response_id').references((): AnyPgColumn => surveyResponses.id),
  followupActivityId: uuid('followup_activity_id').references(() => activities.id),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('cs_surveys_idx').on(t.tenantId, t.contactId, t.respondedAt) }));

export const csVisits = pgTable('cs_visits', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  contractIds: uuid('contract_ids').array().notNull().default(sql`'{}'::uuid[]`),
  csmId: uuid('csm_id').notNull().references(() => users.id),
  type: text('type').notNull(),
  modality: text('modality').notNull().default('presencial'),
  participants: text('participants'),
  objective: text('objective').notNull(),
  plannedAt: ts('planned_at').notNull(),
  doneAt: ts('done_at'),
  summary: text('summary'),
  demands: text('demands'),
  risks: text('risks'),
  opportunities: text('opportunities'),
  nextSteps: text('next_steps'),
  status: text('status').notNull().default('agendada'),
  activityId: uuid('activity_id').references(() => activities.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ idx: index('cs_visits_idx').on(t.tenantId, t.contactId, t.plannedAt), statusCk: check('cs_visits_status_ck', inList('status', ['agendada', 'realizada', 'cancelada'])) }));

export const csFiles = pgTable('cs_files', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  visitId: uuid('visit_id').references(() => csVisits.id),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  data: bytea('data').notNull(),
  uploadedBy: uuid('uploaded_by').references(() => users.id),
  createdAt: createdAt(),
});

/** Planos de ação e ocorrências da conta. Os passos são atividades (activities.cs_plan_id). */
export const csActionPlans = pgTable('cs_action_plans', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  kind: text('kind').notNull().default('plano'),
  severity: text('severity'),
  title: text('title').notNull(),
  reason: text('reason'),
  status: text('status').notNull().default('aberto'),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  dueAt: date('due_at', { mode: 'string' }),
  alertKey: text('alert_key'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  closedAt: ts('closed_at'),
  closedNote: text('closed_note'),
}, (t) => ({ idx: index('cs_action_plans_idx').on(t.tenantId, t.contactId, t.status), kindCk: check('cs_action_plans_kind_ck', inList('kind', ['plano', 'ocorrencia'])) }));

/** Alertas preventivos vigentes por conta (um por chave; resolvido some da lista, reaparece se voltar). */
export const csAlerts = pgTable('cs_alerts', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  key: text('key').notNull(),
  category: text('category').notNull(),
  level: text('level').notNull(),
  text: text('text').notNull(),
  firstSeenAt: ts('first_seen_at').notNull().defaultNow(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  resolvedAt: ts('resolved_at'),
  notifiedAt: ts('notified_at'),
  escalatedAt: ts('escalated_at'),
}, (t) => ({ uq: uniqueIndex('cs_alerts_uq').on(t.tenantId, t.contactId, t.key) }));

// --------------------------------------------------------------- tarefas: colaboração

export const activityDependencies = pgTable(
  'activity_dependencies',
  {
    tenantId: tenantId(),
    activityId: uuid('activity_id').notNull().references(() => activities.id),
    dependsOnId: uuid('depends_on_id').notNull().references(() => activities.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.activityId, t.dependsOnId] }), revIdx: index('activity_deps_rev_idx').on(t.dependsOnId) }),
);

/** Comentários de tarefa (append-only), com menções. */
export const activityComments = pgTable(
  'activity_comments',
  {
    id: id(),
    tenantId: tenantId(),
    activityId: uuid('activity_id').notNull().references(() => activities.id),
    authorId: uuid('author_id').references(() => users.id),
    body: text('body').notNull(),
    mentions: uuid('mentions').array().notNull().default(sql`'{}'::uuid[]`),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('activity_comments_idx').on(t.tenantId, t.activityId, t.createdAt) }),
);

/** Tempo registrado (append-only; estorno por lançamento negativo que aponta o original). */
export const activityTimeEntries = pgTable(
  'activity_time_entries',
  {
    id: id(),
    tenantId: tenantId(),
    activityId: uuid('activity_id').notNull().references(() => activities.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    minutes: integer('minutes').notNull(),
    workedOn: date('worked_on', { mode: 'string' }).notNull(),
    note: text('note'),
    reversesId: uuid('reverses_id'),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('activity_time_idx').on(t.tenantId, t.activityId), userIdx: index('activity_time_user_idx').on(t.tenantId, t.userId, t.workedOn) }),
);

/** Arquivos de tarefa ou de projeto (até 3 MB cada). */
export const workFiles = pgTable(
  'work_files',
  {
    id: id(),
    tenantId: tenantId(),
    activityId: uuid('activity_id').references(() => activities.id),
    projectId: uuid('project_id'),
    /** evidência de um cartão do Marketing */
    mktCardId: uuid('mkt_card_id'),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    data: bytea('data').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: createdAt(),
    deletedAt: ts('deleted_at'),
    deletedBy: uuid('deleted_by'),
  },
  (t) => ({ actIdx: index('work_files_act_idx').on(t.tenantId, t.activityId), projIdx: index('work_files_proj_idx').on(t.tenantId, t.projectId) }),
);

/** Última leitura de uma tarefa (comentários e avisos não lidos). */
export const activityReads = pgTable(
  'activity_reads',
  {
    userId: uuid('user_id').notNull().references(() => users.id),
    activityId: uuid('activity_id').notNull().references(() => activities.id),
    lastReadAt: ts('last_read_at').notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.activityId] }) }),
);

export const taskTemplates = pgTable(
  'task_templates',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    title: text('title').notNull(),
    notes: text('notes'),
    priority: text('priority').notNull().default('media'),
    checklist: jsonb('checklist').$type<{ text: string }[]>().notNull().default(sql`'[]'::jsonb`),
    estimateMinutes: integer('estimate_minutes'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    category: text('category'),
    requiresApproval: boolean('requires_approval').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('task_templates_idx').on(t.tenantId, t.active) }),
);

// --------------------------------------------------------------- projetos

export const projects = pgTable(
  'projects',
  {
    id: id(),
    tenantId: tenantId(),
    code: serial('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    kind: text('kind').notNull().default('interno'),
    status: text('status').notNull().default('planejamento'),
    priority: text('priority').notNull().default('media'),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    teamId: uuid('team_id'),
    startOn: date('start_on', { mode: 'string' }).notNull(),
    dueOn: date('due_on', { mode: 'string' }),
    completedAt: ts('completed_at'),
    /** vínculos (validados por empresa na API; sem FK para não travar a limpeza da base) */
    contactId: uuid('contact_id'),
    opportunityId: uuid('opportunity_id'),
    contractId: uuid('contract_id'),
    arpId: uuid('arp_id'),
    campaignId: uuid('campaign_id'),
    objective: text('objective'),
    category: text('category'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    templateKey: text('template_key'),
    /** modelo versionado de origem (cópia independente: publicar nova versão não muda o projeto) */
    templateId: uuid('template_id'),
    templateVersion: integer('template_version'),
    /** 'auto' = criado sozinho pela oportunidade de licitação (no máximo um por oportunidade); 'manual' = criado por alguém */
    origin: text('origin').notNull().default('manual'),
    /** decisão pendente (ex.: 'modalidade_alterada': a oportunidade deixou de ser licitação — continuar ou arquivar) */
    attention: text('attention'),
    /** licitação: marcos oficiais do edital (sessão e envio da proposta ficam nos campos da oportunidade; aqui a validação) */
    officialDates: jsonb('official_dates').$type<import('@isp/domain').OfficialDates>().notNull().default({}),
    /** margem de segurança (dias) antes dos marcos oficiais */
    marginDays: integer('margin_days').notNull().default(1),
    /** licitação: situação do planejamento (em_elaboracao, aguardando, aprovado, alterado, devolvido) e a decisão Go/No-Go */
    planStatus: text('plan_status').notNull().default('em_elaboracao'),
    goDecision: text('go_decision'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
    rowVersion: rowVersion(),
  },
  (t) => ({
    statusCk: check('projects_status_ck', inList('status', ['planejamento', 'em_andamento', 'pausado', 'concluido', 'cancelado'])),
    kindCk: check('projects_kind_ck', inList('kind', ['implantacao', 'comercial', 'sucesso_cliente', 'interno', 'contrato_publico', 'licitacao', 'outro'])),
    autoUq: uniqueIndex('projects_auto_opp_uq').on(t.opportunityId).where(sql`origin = 'auto' and deleted_at is null`),
    priorityCk: check('projects_priority_ck', inList('priority', ['baixa', 'media', 'alta'])),
    tenantIdx: index('projects_tenant_idx').on(t.tenantId, t.status),
    linkIdx: index('projects_links_idx').on(t.tenantId, t.contactId, t.opportunityId, t.contractId, t.arpId),
  }),
);

export const projectStages = pgTable(
  'project_stages',
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid('project_id').notNull().references(() => projects.id),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    done: boolean('done').notNull().default(false),
    wipLimit: integer('wip_limit'),
    archivedAt: ts('archived_at'),
  },
  (t) => ({ idx: index('project_stages_idx').on(t.projectId, t.position) }),
);

export const projectMilestones = pgTable(
  'project_milestones',
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid('project_id').notNull().references(() => projects.id),
    name: text('name').notNull(),
    dueOn: date('due_on', { mode: 'string' }),
    completedAt: ts('completed_at'),
    completedBy: uuid('completed_by').references(() => users.id),
    notes: text('notes'),
    position: integer('position').notNull().default(0),
    acceptanceCriteria: text('acceptance_criteria'),
    requiresHomologation: boolean('requires_homologation').notNull().default(false),
    homologatedAt: ts('homologated_at'),
    homologatedBy: uuid('homologated_by').references(() => users.id),
    deletedAt: ts('deleted_at'),
  },
  (t) => ({ idx: index('project_milestones_idx').on(t.projectId, t.dueOn) }),
);

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id').notNull().references(() => projects.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    tenantId: tenantId(),
    role: text('role').notNull().default('membro'),
    addedAt: createdAt(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.projectId, t.userId] }),
    roleCk: check('project_members_role_ck', inList('role', ['gerente', 'membro', 'observador'])),
    userIdx: index('project_members_user_idx').on(t.tenantId, t.userId),
  }),
);

export const projectTemplates = pgTable(
  'project_templates',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    description: text('description'),
    kind: text('kind').notNull().default('interno'),
    def: jsonb('def').$type<import('@isp/domain').ProjectTemplateDef>().notNull(),
    active: boolean('active').notNull().default(true),
    /** modelo estruturado (ex.: 'licitacao'): o conteúdo fica nas versões (project_template_versions) */
    key: text('key'),
    /** versão publicada em uso para novos projetos */
    publishedVersion: integer('published_version'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('project_templates_idx').on(t.tenantId, t.active) }),
);

/** Licitação: quem responde por cada área (titular, substituto, gestor) — resolve o R e o A pela área. */
export const bidAreaMembers = pgTable('bid_area_members', {
  tenantId: tenantId(),
  area: text('area').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id),
  role: text('role').notNull().default('titular'),
  createdAt: createdAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.area, t.userId] }), roleCk: check('bid_area_members_role_ck', inList('role', ['titular', 'substituto', 'gestor'])) }));

/** Licitação: quem aprova cada tipo de decisão (Accountable único). Sem regra: o gestor da Diretoria. */
export const bidApprovalRules = pgTable('bid_approval_rules', {
  tenantId: tenantId(),
  kind: text('kind').notNull(),
  approverId: uuid('approver_id').notNull().references(() => users.id),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.kind] }) }));

/** Licitação: aprovações dentro do processo comercial (plano, Go/No-Go, proposta, alteração crítica, contratação). */
export const bidApprovals = pgTable('bid_approvals', {
  id: id(),
  tenantId: tenantId(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  kind: text('kind').notNull(),
  /** número da submissão daquele tipo no projeto (1, 2, 3…): a versão aprovada fica identificada */
  version: integer('version').notNull(),
  status: text('status').notNull().default('aguardando'),
  title: text('title').notNull(),
  justification: text('justification'),
  /** o que foi submetido (plano, valores, recomendação), congelado para conferência */
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull().default({}),
  requestedBy: uuid('requested_by').notNull().references(() => users.id),
  approverId: uuid('approver_id').notNull().references(() => users.id),
  /** Go/No-Go: go, go_condicionado, no_go */
  decision: text('decision'),
  decisionNote: text('decision_note'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  taskId: uuid('task_id'),
  createdAt: createdAt(),
}, (t) => ({
  idx: index('bid_approvals_project_idx').on(t.tenantId, t.projectId, t.createdAt),
  verUq: uniqueIndex('bid_approvals_version_uq').on(t.projectId, t.kind, t.version),
  statusCk: check('bid_approvals_status_ck', inList('status', ['em_elaboracao', 'aguardando', 'aprovado', 'devolvido', 'rejeitado', 'cancelado'])),
  kindCk: check('bid_approvals_kind_ck', inList('kind', ['plano', 'go_no_go', 'proposta', 'alteracao_critica', 'contratacao'])),
}));

/** Versões do modelo estruturado: rascunho → em aprovação → publicado → arquivado. Publicada não se edita. */
export const projectTemplateVersions = pgTable(
  'project_template_versions',
  {
    id: id(),
    tenantId: tenantId(),
    templateId: uuid('template_id').notNull().references(() => projectTemplates.id),
    version: integer('version').notNull(),
    status: text('status').notNull().default('rascunho'),
    def: jsonb('def').$type<import('@isp/domain').BidModelDef>().notNull(),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    submittedAt: ts('submitted_at'),
    submittedBy: uuid('submitted_by').references(() => users.id),
    publishedAt: ts('published_at'),
    publishedBy: uuid('published_by').references(() => users.id),
    reviewNote: text('review_note'),
    rowVersion: rowVersion(),
  },
  (t) => ({
    uq: uniqueIndex('project_template_versions_uq').on(t.templateId, t.version),
    statusCk: check('project_template_versions_status_ck', inList('status', ['rascunho', 'em_aprovacao', 'publicado', 'arquivado'])),
  }),
);

/** Histórico do projeto (append-only). */
export const projectEvents = pgTable(
  'project_events',
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid('project_id').notNull().references(() => projects.id),
    type: text('type').notNull(),
    summary: text('summary').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    occurredAt: ts('occurred_at').notNull().defaultNow(),
  },
  (t) => ({ idx: index('project_events_idx').on(t.tenantId, t.projectId, t.occurredAt) }),
);

// --------------------------------------------------------------- desempenho: motor de eventos de negócio

/** Fato de negócio derivado das tabelas de origem (idempotente pela chave). Imutável, exceto a validação. */
export const businessEvents = pgTable(
  'business_events',
  {
    id: id(),
    tenantId: tenantId(),
    type: text('type').notNull(),
    module: text('module').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    ownerId: uuid('owner_id').references(() => users.id),
    participants: uuid('participants').array().notNull().default(sql`'{}'::uuid[]`),
    teamId: uuid('team_id'),
    occurredAt: ts('occurred_at').notNull(),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
    outcome: text('outcome'),
    valueCents: bigint('value_cents', { mode: 'number' }),
    quantity: integer('quantity'),
    validation: text('validation').notNull().default('valido'),
    validatedAt: ts('validated_at'),
    validatedBy: uuid('validated_by'),
    context: jsonb('context').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    idemKey: text('idem_key').notNull(),
    ruleVersion: integer('rule_version').notNull().default(0),
  },
  (t) => ({
    idemUq: uniqueIndex('business_events_idem_uq').on(t.tenantId, t.idemKey),
    typeIdx: index('business_events_type_idx').on(t.tenantId, t.type, t.occurredAt),
    ownerIdx: index('business_events_owner_idx').on(t.tenantId, t.ownerId, t.occurredAt),
    sourceIdx: index('business_events_source_idx').on(t.tenantId, t.sourceType, t.sourceId),
    validationCk: check('business_events_validation_ck', inList('validation', ['valido', 'pendente', 'invalidado'])),
  }),
);

/** Créditos de reconhecimento por evento (fixados na criação, com a versão da regra). */
export const businessEventCredits = pgTable(
  'business_event_credits',
  {
    eventId: uuid('event_id').notNull().references(() => businessEvents.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    tenantId: tenantId(),
    kind: text('kind').notNull(),
    shareBp: integer('share_bp').notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.eventId, t.userId, t.kind] }),
    userIdx: index('business_event_credits_user_idx').on(t.tenantId, t.userId),
    kindCk: check('business_event_credits_kind_ck', inList('kind', ['direto', 'participacao', 'gestao'])),
  }),
);

/** Histórico de validação dos eventos (append-only). */
export const businessEventReviews = pgTable(
  'business_event_reviews',
  {
    id: id(),
    tenantId: tenantId(),
    eventId: uuid('event_id').notNull().references(() => businessEvents.id),
    fromValidation: text('from_validation').notNull(),
    toValidation: text('to_validation').notNull(),
    reason: text('reason').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    automatic: boolean('automatic').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('business_event_reviews_idx').on(t.tenantId, t.eventId) }),
);

/** Configuração de desempenho versionada (append-only): atribuição, validação e, nas próximas etapas, pontos e níveis. */
export const performanceSettings = pgTable(
  'performance_settings',
  {
    id: id(),
    tenantId: tenantId(),
    version: integer('version').notNull(),
    config: jsonb('config').$type<import('@isp/domain').PerformanceConfig>().notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('performance_settings_uq').on(t.tenantId, t.version) }),
);

/** Última execução do projetor por empresa. */
export const businessEventSync = pgTable('business_event_sync', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  lastRunAt: ts('last_run_at').notNull(),
  stats: jsonb('stats').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
});

// --------------------------------------------------------------- desempenho: indicadores, metas/OKRs e scorecards

export const indicators = pgTable(
  'indicators',
  {
    id: id(),
    tenantId: tenantId(),
    key: text('key').notNull(),
    active: boolean('active').notNull().default(true),
    currentVersion: integer('current_version').notNull().default(1),
    /** objetivo estratégico (KPI principal) ao qual o indicador contribui */
    objectiveId: uuid('objective_id').references((): AnyPgColumn => objectives.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('indicators_key_uq').on(t.tenantId, t.key) }),
);

/** Definição do indicador por versão (append-only): mudar a fórmula não reescreve resultados já fechados. */
export const indicatorVersions = pgTable(
  'indicator_versions',
  {
    id: id(),
    tenantId: tenantId(),
    indicatorId: uuid('indicator_id').notNull().references(() => indicators.id),
    version: integer('version').notNull(),
    def: jsonb('def').$type<import('@isp/domain').IndicatorDef>().notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('indicator_versions_uq').on(t.indicatorId, t.version) }),
);

/** Objetivos estratégicos, táticos e operacionais, encadeados (OKR = objetivo + metas como resultados-chave). */
export const objectives = pgTable(
  'objectives',
  {
    id: id(),
    tenantId: tenantId(),
    title: text('title').notNull(),
    description: text('description'),
    level: text('level').notNull().default('estrategico'),
    parentId: uuid('parent_id').references((): AnyPgColumn => objectives.id),
    area: text('area'),
    teamId: uuid('team_id'),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    sponsorId: uuid('sponsor_id').references(() => users.id),
    priority: text('priority').notNull().default('media'),
    periodStart: date('period_start', { mode: 'string' }).notNull(),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    status: text('status').notNull().default('ativo'),
    /** objetivo estratégico que É um KPI principal (ficha da Inteligência): nasce e se mantém a partir dele */
    kpiIndicatorId: uuid('kpi_indicator_id').references((): AnyPgColumn => indicators.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    kpiUq: uniqueIndex('objectives_kpi_uq').on(t.tenantId, t.kpiIndicatorId).where(sql`kpi_indicator_id is not null`),
    levelCk: check('objectives_level_ck', inList('level', ['estrategico', 'tatico', 'operacional'])),
    statusCk: check('objectives_status_ck', inList('status', ['ativo', 'encerrado', 'cancelado'])),
    priorityCk: check('objectives_priority_ck', inList('priority', ['baixa', 'media', 'alta'])),
    idx: index('objectives_idx').on(t.tenantId, t.periodEnd),
  }),
);

export const goals = pgTable(
  'goals',
  {
    id: id(),
    tenantId: tenantId(),
    title: text('title').notNull(),
    scope: text('scope').notNull(),
    category: text('category').notNull().default('comercial'),
    indicatorId: uuid('indicator_id').references(() => indicators.id),
    /** meta manual (sem indicador): progresso por apontamentos; unidade livre */
    manualUnit: text('manual_unit'),
    userId: uuid('user_id').references(() => users.id),
    teamId: uuid('team_id'),
    /** meta de área/unidade (Gestão de Resultados) */
    orgUnitId: uuid('org_unit_id'),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    periodType: text('period_type').notNull(),
    /** meta mensal que se repete: cada mês é uma meta da mesma série (competências consecutivas) */
    recurring: boolean('recurring').notNull().default(false),
    seriesId: uuid('series_id'),
    /** metas da empresa/unidade nascem como proposta até a Diretoria aprovar */
    approvalStatus: text('approval_status').notNull().default('aprovada'),
    approvedBy: uuid('approved_by'),
    approvedAt: ts('approved_at'),
    periodStart: date('period_start', { mode: 'string' }).notNull(),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    target: doublePrecision('target').notNull(),
    objectiveId: uuid('objective_id').references(() => objectives.id),
    /** desdobramento em cascata: meta superior (Diretoria → Gestão → Liderança → pessoa) */
    parentGoalId: uuid('parent_goal_id').references((): AnyPgColumn => goals.id),
    weight: integer('weight').notNull().default(1),
    /** como as metas filhas consolidam nesta (nem tudo se soma) */
    consolidation: text('consolidation').notNull().default('indicador'),
    /** alvo original: alterações depois do início exigem motivo e autorização e não apagam o original */
    originalTarget: doublePrecision('original_target').notNull(),
    version: integer('version').notNull().default(1),
    notes: text('notes'),
    status: text('status').notNull().default('ativa'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    scopeCk: check('goals_scope_ck', inList('scope', ['individual', 'equipe', 'unidade', 'empresa'])),
    approvalCk: check('goals_approval_ck', inList('approval_status', ['proposta', 'aprovada', 'rejeitada'])),
    seriesUq: uniqueIndex('goals_series_uq').on(t.tenantId, t.seriesId, t.periodStart).where(sql`series_id is not null`),
    statusCk: check('goals_status_ck', inList('status', ['ativa', 'cancelada'])),
    periodCk: check('goals_period_ck', inList('period_type', ['semana', 'mes', 'trimestre', 'ano', 'personalizado'])),
    consolidationCk: check('goals_consolidation_ck', inList('consolidation', ['indicador', 'soma', 'media_ponderada', 'media_simples', 'nao_agregavel'])),
    parentIdx: index('goals_parent_idx').on(t.tenantId, t.parentGoalId),
    idx: index('goals_idx').on(t.tenantId, t.periodEnd, t.userId),
  }),
);

/** Histórico da meta (append-only): criação, alterações de alvo, cancelamento. */
export const goalEvents = pgTable(
  'goal_events',
  {
    id: id(),
    tenantId: tenantId(),
    goalId: uuid('goal_id').notNull().references(() => goals.id),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('goal_events_idx').on(t.tenantId, t.goalId) }),
);

/** Apontamentos de metas manuais (append-only). */
export const goalCheckins = pgTable(
  'goal_checkins',
  {
    id: id(),
    tenantId: tenantId(),
    goalId: uuid('goal_id').notNull().references(() => goals.id),
    value: doublePrecision('value').notNull(),
    note: text('note'),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('goal_checkins_idx').on(t.tenantId, t.goalId) }),
);

/** Resultado fechado da meta ao fim do período (append-only; uma por meta). */
export const goalResults = pgTable(
  'goal_results',
  {
    goalId: uuid('goal_id').primaryKey().references(() => goals.id),
    tenantId: tenantId(),
    value: doublePrecision('value'),
    target: doublePrecision('target').notNull(),
    attainment: doublePrecision('attainment'),
    status: text('status').notNull(),
    indicatorVersion: integer('indicator_version'),
    computedAt: createdAt(),
  },
);

export const scorecards = pgTable(
  'scorecards',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    description: text('description'),
    appliesProfiles: text('applies_profiles').array().notNull().default(sql`'{}'::text[]`),
    appliesJobTitles: text('applies_job_titles').array().notNull().default(sql`'{}'::text[]`),
    appliesTeamIds: uuid('applies_team_ids').array().notNull().default(sql`'{}'::uuid[]`),
    periodicity: text('periodicity').notNull().default('mes'),
    active: boolean('active').notNull().default(true),
    currentVersion: integer('current_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('scorecards_idx').on(t.tenantId, t.active) }),
);

export const scorecardVersions = pgTable(
  'scorecard_versions',
  {
    id: id(),
    tenantId: tenantId(),
    scorecardId: uuid('scorecard_id').notNull().references(() => scorecards.id),
    version: integer('version').notNull(),
    def: jsonb('def').$type<import('@isp/domain').ScorecardDef>().notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('scorecard_versions_uq').on(t.scorecardId, t.version) }),
);

/** Composição explícita para quem tem mais de uma função (pesos normalizados). */
export const scorecardAssignments = pgTable(
  'scorecard_assignments',
  {
    userId: uuid('user_id').notNull().references(() => users.id),
    scorecardId: uuid('scorecard_id').notNull().references(() => scorecards.id),
    tenantId: tenantId(),
    weight: integer('weight').notNull().default(100),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.scorecardId] }) }),
);

// --------------------------------------------------------------- gestão de resultados: estrutura organizacional

/**
 * Unidades acima dos times (diretoria → área → unidade). O responsável define a perspectiva
 * (Diretoria ou Gestão) e o escopo; o acesso continua pela matriz de segurança (cargo ≠ permissão).
 */
export const orgUnits = pgTable(
  'org_units',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => orgUnits.id),
    responsibleId: uuid('responsible_id').references(() => users.id),
    substituteId: uuid('substitute_id').references(() => users.id),
    /** alçada para aprovar investimentos e intervenções (em centavos; null = sem alçada) */
    approvalLimitCents: bigint('approval_limit_cents', { mode: 'number' }),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    kindCk: check('org_units_kind_ck', inList('kind', ['diretoria', 'area', 'unidade'])),
    idx: index('org_units_idx').on(t.tenantId, t.parentId),
  }),
);

/** Histórico da estrutura (append-only): quem mudou responsável, substituto, vínculo de time… */
export const orgEvents = pgTable(
  'org_events',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id'),
    teamId: uuid('team_id'),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('org_events_idx').on(t.tenantId, t.createdAt) }),
);

/** Pedido de revisão de meta feito por quem não tem alçada; o superior decide. */
export const goalRevisionRequests = pgTable(
  'goal_revision_requests',
  {
    id: id(),
    tenantId: tenantId(),
    goalId: uuid('goal_id').notNull().references(() => goals.id),
    requestedBy: uuid('requested_by').notNull().references(() => users.id),
    fromTarget: doublePrecision('from_target').notNull(),
    toTarget: doublePrecision('to_target').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pendente'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    createdAt: createdAt(),
  },
  (t) => ({ statusCk: check('goal_revision_requests_status_ck', inList('status', ['pendente', 'aprovada', 'recusada'])), idx: index('goal_revision_requests_idx').on(t.tenantId, t.status) }),
);

/**
 * Apuração oficial por meta e competência (YYYY-MM), versionada e imutável:
 * v1 consolidado (fechamento do período) → validado (gestor confirma) → retificado (valor corrigido, com motivo).
 * A versão mais alta é a vigente; parciais nunca entram aqui.
 */
export const resultClosings = pgTable(
  'result_closings',
  {
    id: id(),
    tenantId: tenantId(),
    goalId: uuid('goal_id').notNull().references(() => goals.id),
    seriesId: uuid('series_id'),
    competencia: text('competencia').notNull(),
    version: integer('version').notNull(),
    status: text('status').notNull(),
    value: doublePrecision('value'),
    target: doublePrecision('target').notNull(),
    attainment: doublePrecision('attainment'),
    color: text('color').notNull(),
    indicatorVersion: integer('indicator_version'),
    sample: integer('sample'),
    quality: text('quality').notNull().default('ok'),
    reason: text('reason'),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    uq: uniqueIndex('result_closings_uq').on(t.goalId, t.version),
    seriesIdx: index('result_closings_series_idx').on(t.tenantId, t.seriesId, t.competencia),
    statusCk: check('result_closings_status_ck', inList('status', ['consolidado', 'validado', 'retificado'])),
    colorCk: check('result_closings_color_ck', inList('color', ['verde', 'amarelo', 'vermelho', 'sem_dado'])),
  }),
);

// --------------------------------------------------------------- marketing: ABM (contas-alvo)

/** Conta-alvo do ABM: um contato/cliente existente marcado como alvo, com tier, situação, responsável e motivo. */
export const abmAccounts = pgTable(
  'abm_accounts',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    tier: text('tier').notNull().default('1_muitos'),
    status: text('status').notNull().default('candidata'),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    priority: text('priority').notNull().default('media'),
    reason: text('reason').notNull(),
    nextStep: text('next_step'),
    nextStepOn: date('next_step_on', { mode: 'string' }),
    /** de onde veio a conta (indicação, edital, evento…) e o objetivo principal do programa para ela */
    origin: text('origin'),
    objective: text('objective'),
    notes: text('notes'),
    /** motivo da última pausa/encerramento */
    statusReason: text('status_reason'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    uq: uniqueIndex('abm_accounts_contact_uq').on(t.tenantId, t.contactId),
    tierCk: check('abm_accounts_tier_ck', inList('tier', ['1_1', '1_poucos', '1_muitos'])),
    statusCk: check('abm_accounts_status_ck', inList('status', ['candidata', 'selecionada', 'em_planejamento', 'ativa', 'em_acompanhamento', 'pausada', 'encerrada'])),
    priorityCk: check('abm_accounts_priority_ck', inList('priority', ['critica', 'alta', 'media', 'baixa'])),
  }),
);

/** Histórico da conta-alvo (append-only). */
export const abmEvents = pgTable(
  'abm_events',
  {
    id: id(),
    tenantId: tenantId(),
    abmId: uuid('abm_id').notNull().references(() => abmAccounts.id),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('abm_events_idx').on(t.tenantId, t.abmId) }),
);

// ---------------------------------------------------------------- Gestão de Times — Fase 5: intervenções
export const interventions = pgTable(
  'interventions',
  {
    id: id(),
    tenantId: tenantId(),
    /** série da meta (mensal recorrente) ou a própria meta; uma intervenção aberta por série */
    seriesId: uuid('series_id'),
    /** meta ligada (opcional na intervenção manual) */
    goalId: uuid('goal_id').references(() => goals.id),
    /** indicador acompanhado (intervenção manual escolhe o indicador; a ficha mostra a evolução no escopo) */
    indicatorId: uuid('indicator_id').references(() => indicators.id),
    /** intervenção manual: o problema/oportunidade e por que foi aberta */
    title: text('title'),
    reason: text('reason'),
    createdBy: uuid('created_by').references(() => users.id),
    closingId: uuid('closing_id').references(() => resultClosings.id),
    kind: text('kind').notNull(),
    trigger: text('trigger').notNull(),
    status: text('status').notNull().default('aberta'),
    /** competências ruins que esta intervenção cobre (a primeira e as reincidências) */
    competencias: text('competencias').array().notNull(),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    subjectUserId: uuid('subject_user_id').references(() => users.id),
    teamId: uuid('team_id'),
    orgUnitId: uuid('org_unit_id'),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    escalationLevel: integer('escalation_level').notNull().default(0),
    /** cadeia de responsáveis acima do dono (calculada na abertura) e quem já foi acionado */
    escalationChain: uuid('escalation_chain').array().notNull().default(sql`'{}'::uuid[]`),
    diagnosis: text('diagnosis'),
    actionPlan: text('action_plan'),
    planDueOn: date('plan_due_on', { mode: 'string' }),
    reviewCause: text('review_cause'),
    reviewDecision: text('review_decision'),
    conclusion: text('conclusion'),
    /** Fase 7: projeto que executa o plano (opcional) */
    projectId: uuid('project_id'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolvedAt: ts('resolved_at'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    openUq: uniqueIndex('interventions_open_uq').on(t.tenantId, t.seriesId).where(sql`status in ('aberta', 'em_andamento')`),
    idx: index('interventions_idx').on(t.tenantId, t.status, t.ownerId),
    kindCk: check('interventions_kind_ck', inList('kind', ['plano', 'revisao'])),
    triggerCk: check('interventions_trigger_ck', inList('trigger', ['vermelho', 'amarelos_consecutivos', 'primeiro_amarelo', 'manual'])),
    manualCk: check('interventions_manual_ck', sql`trigger <> 'manual' or (title is not null and reason is not null)`),
    autoCk: check('interventions_auto_ck', sql`trigger = 'manual' or (series_id is not null and goal_id is not null)`),
    statusCk: check('interventions_status_ck', inList('status', ['aberta', 'em_andamento', 'concluida', 'dispensada'])),
    decisionCk: check('interventions_decision_ck', sql`review_decision is null or review_decision in ('manter', 'plano')`),
  }),
);

export const interventionEvents = pgTable(
  'intervention_events',
  {
    id: id(),
    tenantId: tenantId(),
    interventionId: uuid('intervention_id').notNull().references(() => interventions.id),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** quem deve ser avisado (aparece no sino de Menções) */
    notify: uuid('notify').array().notNull().default(sql`'{}'::uuid[]`),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('intervention_events_idx').on(t.tenantId, t.interventionId) }),
);

export const interventionReads = pgTable(
  'intervention_reads',
  {
    userId: uuid('user_id').notNull().references(() => users.id),
    interventionId: uuid('intervention_id').notNull().references(() => interventions.id),
    lastReadAt: ts('last_read_at').notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.interventionId] }) }),
);

/** Fase 6: jornada de análise da intervenção (problema, Pareto, Ishikawa, 5 Porquês, conclusão). Ações ficam em intervention_events. */
export const interventionAnalyses = pgTable(
  'intervention_analyses',
  {
    id: id(),
    tenantId: tenantId(),
    interventionId: uuid('intervention_id').notNull().references(() => interventions.id),
    status: text('status').notNull().default('rascunho'),
    content: jsonb('content').$type<import('@isp/domain').AnalysisContent>().notNull(),
    conclusion: text('conclusion'),
    concludedBy: uuid('concluded_by').references(() => users.id),
    concludedAt: ts('concluded_at'),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    uq: uniqueIndex('intervention_analyses_uq').on(t.interventionId),
    statusCk: check('intervention_analyses_status_ck', inList('status', ['rascunho', 'concluida'])),
  }),
);

/** Fase 7: ações 5W2H do plano. Cada ação nasce como tarefa (fonte da verdade de quem, quando e situação). */
export const interventionActions = pgTable(
  'intervention_actions',
  {
    id: id(),
    tenantId: tenantId(),
    interventionId: uuid('intervention_id').notNull().references(() => interventions.id),
    activityId: uuid('activity_id').notNull().references(() => activities.id),
    what: text('what').notNull(),
    why: text('why').notNull(),
    rootCause: text('root_cause'),
    where: text('where_at').notNull().default(''),
    how: text('how').notNull(),
    howMuchCents: bigint('how_much_cents', { mode: 'number' }),
    cancelReason: text('cancel_reason'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('intervention_actions_idx').on(t.tenantId, t.interventionId), actUq: uniqueIndex('intervention_actions_activity_uq').on(t.activityId) }),
);

// ---------------------------------------------------------------- Gestão de Times — Fase 8: rituais, reuniões, decisões e impedimentos
export const rituals = pgTable(
  'rituals',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    perspective: text('perspective').notNull(),
    /** escopo: time, unidade (com as filhas) ou empresa (ambos nulos) */
    teamId: uuid('team_id'),
    orgUnitId: uuid('org_unit_id'),
    cadence: text('cadence').notNull(),
    weekday: integer('weekday').notNull().default(1),
    monthDay: integer('month_day').notNull().default(1),
    time: text('time').notNull(),
    durationMin: integer('duration_min').notNull(),
    anchorOn: date('anchor_on', { mode: 'string' }).notNull(),
    facilitatorId: uuid('facilitator_id').notNull().references(() => users.id),
    participants: uuid('participants').array().notNull().default(sql`'{}'::uuid[]`),
    agenda: text('agenda').array().notNull().default(sql`'{}'::text[]`),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    idx: index('rituals_idx').on(t.tenantId, t.active),
    cadenceCk: check('rituals_cadence_ck', inList('cadence', ['diaria', 'semanal', 'quinzenal', 'mensal'])),
    perspectiveCk: check('rituals_perspective_ck', inList('perspective', ['diretoria', 'gestao', 'lideranca'])),
  }),
);

export const ritualMeetings = pgTable(
  'ritual_meetings',
  {
    id: id(),
    tenantId: tenantId(),
    ritualId: uuid('ritual_id').notNull().references(() => rituals.id),
    date: date('date', { mode: 'string' }).notNull(),
    status: text('status').notNull().default('agendada'),
    attendees: uuid('attendees').array().notNull().default(sql`'{}'::uuid[]`),
    /** anotações por item de pauta (chave = item) */
    notes: jsonb('notes').$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    minutes: text('minutes'),
    /** fotografia da pauta automática no momento da finalização */
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>(),
    activityId: uuid('activity_id').references(() => activities.id),
    cancelReason: text('cancel_reason'),
    finalizedBy: uuid('finalized_by').references(() => users.id),
    finalizedAt: ts('finalized_at'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    uq: uniqueIndex('ritual_meetings_uq').on(t.ritualId, t.date),
    idx: index('ritual_meetings_idx').on(t.tenantId, t.date),
    statusCk: check('ritual_meetings_status_ck', inList('status', ['agendada', 'realizada', 'cancelada'])),
  }),
);

export const decisions = pgTable(
  'decisions',
  {
    id: id(),
    tenantId: tenantId(),
    text: text('text').notNull(),
    rationale: text('rationale'),
    meetingId: uuid('meeting_id').references(() => ritualMeetings.id),
    interventionId: uuid('intervention_id').references(() => interventions.id),
    teamId: uuid('team_id'),
    orgUnitId: uuid('org_unit_id'),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
    followUpTaskId: uuid('follow_up_task_id').references(() => activities.id),
    status: text('status').notNull().default('vigente'),
    revokedReason: text('revoked_reason'),
    revokedBy: uuid('revoked_by').references(() => users.id),
    revokedAt: ts('revoked_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    idx: index('decisions_idx').on(t.tenantId, t.status),
    statusCk: check('decisions_status_ck', inList('status', ['vigente', 'revogada'])),
  }),
);

export const impediments = pgTable(
  'impediments',
  {
    id: id(),
    tenantId: tenantId(),
    title: text('title').notNull(),
    description: text('description'),
    severity: text('severity').notNull().default('media'),
    status: text('status').notNull().default('aberto'),
    raisedBy: uuid('raised_by').notNull().references(() => users.id),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    teamId: uuid('team_id'),
    orgUnitId: uuid('org_unit_id'),
    meetingId: uuid('meeting_id').references(() => ritualMeetings.id),
    interventionId: uuid('intervention_id').references(() => interventions.id),
    projectId: uuid('project_id').references(() => projects.id),
    milestoneId: uuid('milestone_id').references(() => projectMilestones.id),
    taskId: uuid('task_id').references(() => activities.id),
    dueOn: date('due_on', { mode: 'string' }),
    resolution: text('resolution'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolvedAt: ts('resolved_at'),
    escalations: integer('escalations').notNull().default(0),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    idx: index('impediments_idx').on(t.tenantId, t.status, t.ownerId),
    projectIdx: index('impediments_project_idx').on(t.projectId),
    statusCk: check('impediments_status_ck', inList('status', ['aberto', 'em_tratamento', 'removido', 'aceito'])),
    sevCk: check('impediments_severity_ck', inList('severity', ['alta', 'media', 'baixa'])),
  }),
);

/** histórico append-only de rituais, reuniões, decisões e impedimentos; notify alimenta o sino de Menções */
export const governanceEvents = pgTable(
  'governance_events',
  {
    id: id(),
    tenantId: tenantId(),
    entity: text('entity').notNull(),
    entityId: uuid('entity_id').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    notify: uuid('notify').array().notNull().default(sql`'{}'::uuid[]`),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('governance_events_idx').on(t.tenantId, t.entity, t.entityId) }),
);

export const governanceReads = pgTable(
  'governance_reads',
  {
    userId: uuid('user_id').notNull().references(() => users.id),
    entityId: uuid('entity_id').notNull(),
    lastReadAt: ts('last_read_at').notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.entityId] }) }),
);

// ---------------------------------------------------------------- ABM Fase 3: Conta 360 — objetivos por conta e estrutura organizacional
export const abmObjectives = pgTable(
  'abm_objectives',
  {
    id: id(),
    tenantId: tenantId(),
    abmId: uuid('abm_id').notNull().references(() => abmAccounts.id),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    dueOn: date('due_on', { mode: 'string' }),
    status: text('status').notNull().default('planejado'),
    /** como saber que foi atingido (indicador/critério) */
    successCriteria: text('success_criteria'),
    result: text('result'),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    idx: index('abm_objectives_idx').on(t.tenantId, t.abmId),
    statusCk: check('abm_objectives_status_ck', inList('status', ['planejado', 'em_andamento', 'atingido', 'nao_atingido', 'cancelado'])),
  }),
);

/** Estrutura interna da organização (unidades, secretarias, departamentos…). Pertence à conta, não ao programa ABM. */
export const accountOrgUnits = pgTable(
  'account_org_units',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    parentId: uuid('parent_id'),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    notes: text('notes'),
    /** ordem entre as unidades do mesmo nível (a do cadastro) */
    position: integer('position').notNull().default(0),
    /** quem ocupa a unidade, enquanto ainda não é stakeholder (ao marcar, vira stakeholder ligado à unidade) */
    holderName: text('holder_name'),
    holderTitle: text('holder_title'),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    idx: index('account_org_units_idx').on(t.tenantId, t.contactId),
    kindCk: check('account_org_units_kind_ck', inList('kind', ['cargo_politico', 'bloco', 'gabinete', 'secretaria', 'secretaria_especial', 'orgao', 'unidade', 'filial', 'diretoria', 'departamento', 'setor', 'equipe', 'orgao_relacionado'])),
  }),
);

// ---------------------------------------------------------------- ABM Fase 4: stakeholders (pessoas), influência manual e relações
/** Pessoa única: a mesma pessoa pode estar ligada a várias organizações. */
export const people = pgTable(
  'people',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    email: text('email'),
    phone: text('phone'),
    notes: text('notes'),
    sourceSystem: text('source_system').notNull().default('crm'),
    externalId: text('external_id'),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({ nameIdx: index('people_name_idx').on(t.tenantId, t.name), emailIdx: index('people_email_idx').on(t.tenantId, t.email) }),
);

/** Vínculo da pessoa com a conta: cargo, departamento, papéis e classificações independentes. A influência fica em stakeholder_influence. */
export const accountStakeholders = pgTable(
  'account_stakeholders',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    personId: uuid('person_id').notNull().references(() => people.id),
    title: text('title'),
    unitId: uuid('unit_id').references(() => accountOrgUnits.id),
    roles: text('roles').array().notNull().default(sql`'{}'::text[]`),
    customRoles: text('custom_roles').array().notNull().default(sql`'{}'::text[]`),
    interest: text('interest').notNull().default('desconhecido'),
    stance: text('stance').notNull().default('desconhecido'),
    relationshipStrength: text('relationship_strength').notNull().default('nao_avaliado'),
    access: text('access').notNull().default('nao_avaliado'),
    participation: text('participation').notNull().default('nao_avaliado'),
    priority: text('priority').notNull().default('media'),
    relationshipOwnerId: uuid('relationship_owner_id').references(() => users.id),
    nextInteractionOn: date('next_interaction_on', { mode: 'string' }),
    notes: text('notes'),
    /** análise de stakeholders: IA, INA, NIA, NINA (influência × autoridade) */
    powerClass: text('power_class').notNull().default('nao_avaliado'),
    /** agente oculto: influencia a decisão sem papel formal ou sem aparecer no processo */
    hiddenAgent: boolean('hidden_agent').notNull().default(false),
    /** organograma: a quem a pessoa reporta (stakeholder da mesma conta) */
    reportsToId: uuid('reports_to_id'),
    innovationOpenness: text('innovation_openness').notNull().default('nao_avaliado'),
    institutionalHistory: text('institutional_history'),
    resistancePoints: text('resistance_points'),
    /** fontes do perfil: LinkedIn, imprensa, site oficial… */
    sources: jsonb('sources').$type<{ kind: string; url: string | null; note: string | null; at?: string | null }[]>().notNull().default(sql`'[]'::jsonb`),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    powerCk: check('account_stakeholders_power_ck', inList('power_class', ['ia', 'ina', 'nia', 'nina', 'nao_avaliado'])),
    innovCk: check('account_stakeholders_innov_ck', inList('innovation_openness', ['alta', 'media', 'baixa', 'nao_avaliado'])),
    reportsFk: foreignKey({ columns: [t.reportsToId], foreignColumns: [t.id], name: 'account_stakeholders_reports_fk' }).onDelete('set null'),
    uq: uniqueIndex('account_stakeholders_uq').on(t.contactId, t.personId),
    idx: index('account_stakeholders_idx').on(t.tenantId, t.contactId),
    interestCk: check('account_stakeholders_interest_ck', inList('interest', ['alto', 'medio', 'baixo', 'desconhecido'])),
    stanceCk: check('account_stakeholders_stance_ck', inList('stance', ['defensor', 'favoravel', 'neutro', 'resistente', 'opositor', 'desconhecido'])),
    relCk: check('account_stakeholders_rel_ck', inList('relationship_strength', ['forte', 'moderado', 'fraco', 'inexistente', 'nao_avaliado'])),
    accessCk: check('account_stakeholders_access_ck', inList('access', ['direto', 'indireto', 'sem_acesso', 'nao_avaliado'])),
    partCk: check('account_stakeholders_part_ck', inList('participation', ['ativo', 'ocasional', 'inativo', 'nao_avaliado'])),
    prioCk: check('account_stakeholders_prio_ck', inList('priority', ['critica', 'alta', 'media', 'baixa'])),
  }),
);

/**
 * Estruturas: a macro entidade (programa, projeto, rede, consórcio, convênio, grupo) que reúne várias contas e
 * contratos — ex.: uma rede estadual que liga vários órgãos. Contas e contratos são vinculados a ela; desvincular
 * desativa (fica o histórico com o motivo).
 */
export const accountStructures = pgTable('account_structures', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  kind: text('kind').notNull().default('programa'),
  description: text('description'),
  ownerId: uuid('owner_id').references(() => users.id),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => ({
  nameUq: uniqueIndex('account_structures_name_uq').on(t.tenantId, sql`lower(${t.name})`),
  kindCk: check('account_structures_kind_ck', inList('kind', ['programa', 'projeto', 'rede', 'consorcio', 'convenio', 'grupo_economico', 'outro'])),
}));
export const structureMembers = pgTable('structure_members', {
  id: id(),
  tenantId: tenantId(),
  structureId: uuid('structure_id').notNull().references(() => accountStructures.id),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  role: text('role').notNull().default('participante'),
  notes: text('notes'),
  /** a conta assume o IPC da estrutura (o da conta gestora); false = IPC próprio */
  inheritsIpc: boolean('inherits_ipc').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  removedBy: uuid('removed_by').references(() => users.id),
  removedAt: ts('removed_at'),
  removedReason: text('removed_reason'),
}, (t) => ({
  uq: uniqueIndex('structure_members_uq').on(t.structureId, t.contactId).where(sql`active`),
  idx: index('structure_members_contact_idx').on(t.tenantId, t.contactId),
  roleCk: check('structure_members_role_ck', inList('role', ['gestor', 'participante', 'executor', 'financiador', 'parceiro', 'outro'])),
}));
export const structureContracts = pgTable('structure_contracts', {
  id: id(),
  tenantId: tenantId(),
  structureId: uuid('structure_id').notNull().references(() => accountStructures.id),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  notes: text('notes'),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  removedBy: uuid('removed_by').references(() => users.id),
  removedAt: ts('removed_at'),
  removedReason: text('removed_reason'),
}, (t) => ({
  uq: uniqueIndex('structure_contracts_uq').on(t.structureId, t.contractId).where(sql`active`),
  idx: index('structure_contracts_contract_idx').on(t.tenantId, t.contractId),
}));

/**
 * Relações entre contas (organizações): matriz/filial, órgão superior/vinculado, membro de consórcio, parceria,
 * fornecimento, concorrência, influência. Registradas por pessoa; remover desativa (fica o histórico com o motivo).
 */
export const accountRelations = pgTable(
  'account_relations',
  {
    id: id(),
    tenantId: tenantId(),
    fromContactId: uuid('from_contact_id').notNull().references(() => contacts.id),
    toContactId: uuid('to_contact_id').notNull().references(() => contacts.id),
    kind: text('kind').notNull(),
    notes: text('notes'),
    /** conta (uma das duas) que assume o IPC da outra (principal); null = cada uma com o próprio IPC */
    ipcFollowerId: uuid('ipc_follower_id').references(() => contacts.id),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    removedBy: uuid('removed_by').references(() => users.id),
    removedAt: ts('removed_at'),
    removedReason: text('removed_reason'),
  },
  (t) => ({
    fromIdx: index('account_relations_from_idx').on(t.tenantId, t.fromContactId),
    toIdx: index('account_relations_to_idx').on(t.tenantId, t.toContactId),
    kindCk: check('account_relations_kind_ck', inList('kind', ['matriz', 'orgao_superior', 'gestora', 'executora', 'membro', 'parceira', 'fornecedora', 'concorrente', 'influencia', 'outro'])),
    selfCk: check('account_relations_self_ck', sql`from_contact_id <> to_contact_id`),
  }),
);

/** Influência atual por contexto (conta, unidade, oportunidade, projeto, processo). Ausência = não avaliado. Só muda por ação manual. */
export const stakeholderInfluence = pgTable(
  'stakeholder_influence',
  {
    id: id(),
    tenantId: tenantId(),
    stakeholderId: uuid('stakeholder_id').notNull().references(() => accountStakeholders.id),
    contextType: text('context_type').notNull(),
    /** id do contexto; '' para a conta */
    contextKey: text('context_key').notNull().default(''),
    contextLabel: text('context_label'),
    level: text('level').notNull(),
    updatedBy: uuid('updated_by').notNull().references(() => users.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (t) => ({
    uq: uniqueIndex('stakeholder_influence_uq').on(t.stakeholderId, t.contextType, t.contextKey),
    levelCk: check('stakeholder_influence_level_ck', inList('level', ['muito_alto', 'alto', 'medio', 'baixo', 'muito_baixo', 'nao_avaliado'])),
    ctxCk: check('stakeholder_influence_ctx_ck', inList('context_type', ['conta', 'unidade', 'oportunidade', 'projeto', 'processo'])),
  }),
);

/** Auditoria append-only das avaliações de influência (aplicadas). */
export const stakeholderInfluenceHistory = pgTable(
  'stakeholder_influence_history',
  {
    id: id(),
    tenantId: tenantId(),
    stakeholderId: uuid('stakeholder_id').notNull().references(() => accountStakeholders.id),
    contextType: text('context_type').notNull(),
    contextKey: text('context_key').notNull().default(''),
    contextLabel: text('context_label'),
    fromLevel: text('from_level').notNull(),
    toLevel: text('to_level').notNull(),
    justification: text('justification').notNull(),
    evidence: text('evidence'),
    actorId: uuid('actor_id').notNull().references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('stakeholder_influence_history_idx').on(t.tenantId, t.stakeholderId) }),
);

/** Pedidos de mudança de influência quando a empresa exige aprovação. */
export const influenceChangeRequests = pgTable(
  'influence_change_requests',
  {
    id: id(),
    tenantId: tenantId(),
    stakeholderId: uuid('stakeholder_id').notNull().references(() => accountStakeholders.id),
    contextType: text('context_type').notNull(),
    contextKey: text('context_key').notNull().default(''),
    contextLabel: text('context_label'),
    fromLevel: text('from_level').notNull(),
    toLevel: text('to_level').notNull(),
    justification: text('justification').notNull(),
    evidence: text('evidence'),
    requestedBy: uuid('requested_by').notNull().references(() => users.id),
    status: text('status').notNull().default('pendente'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    createdAt: createdAt(),
  },
  (t) => ({
    idx: index('influence_change_requests_idx').on(t.tenantId, t.status),
    openUq: uniqueIndex('influence_change_requests_open_uq').on(t.stakeholderId, t.contextType, t.contextKey).where(sql`status = 'pendente'`),
    statusCk: check('influence_change_requests_status_ck', inList('status', ['pendente', 'aprovada', 'recusada'])),
  }),
);

/** Histórico append-only das demais mudanças do stakeholder (cargo, papéis, classificações…). */
export const stakeholderEvents = pgTable(
  'stakeholder_events',
  {
    id: id(),
    tenantId: tenantId(),
    stakeholderId: uuid('stakeholder_id').notNull().references(() => accountStakeholders.id),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('stakeholder_events_idx').on(t.tenantId, t.stakeholderId) }),
);

/** Relações profissionais registradas entre stakeholders da conta (nada é inferido). */
export const stakeholderRelations = pgTable(
  'stakeholder_relations',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    fromId: uuid('from_id').notNull().references(() => accountStakeholders.id),
    toId: uuid('to_id').notNull().references(() => accountStakeholders.id),
    kind: text('kind').notNull(),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    idx: index('stakeholder_relations_idx').on(t.tenantId, t.contactId),
    kindCk: check('stakeholder_relations_kind_ck', inList('kind', ['reporta_a', 'influencia', 'aliado', 'conflito', 'indicou', 'outro'])),
    selfCk: check('stakeholder_relations_self_ck', sql`from_id <> to_id`),
  }),
);

/** Configurações do ABM (versionadas, append-only): política de influência e rótulos. */
export const abmSettings = pgTable(
  'abm_settings',
  {
    id: id(),
    tenantId: tenantId(),
    version: integer('version').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('abm_settings_uq').on(t.tenantId, t.version) }),
);

// ---------------------------------------------------------------- ABM — Fase 5: plays
/** Play da empresa (cópia editável de um modelo ou criado do zero). A definição (etapas, público, critério) é versionada. */
export const abmPlays = pgTable(
  'abm_plays',
  {
    id: id(),
    tenantId: tenantId(),
    /** modelo de origem (abertura_conta…), nulo quando criado do zero */
    templateKey: text('template_key'),
    name: text('name').notNull(),
    category: text('category').notNull(),
    objective: text('objective').notNull().default(''),
    target: text('target').notNull(),
    active: boolean('active').notNull().default(true),
    currentVersion: integer('current_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    uq: uniqueIndex('abm_plays_name_uq').on(t.tenantId, t.name),
    tplUq: uniqueIndex('abm_plays_template_uq').on(t.tenantId, t.templateKey).where(sql`template_key is not null`),
    catCk: check('abm_plays_category_ck', inList('category', ['abertura', 'mapeamento', 'aproximacao', 'conversao', 'defensores', 'expansao', 'renovacao', 'reativacao', 'institucional', 'outro'])),
    targetCk: check('abm_plays_target_ck', inList('target', ['conta', 'stakeholder'])),
  }),
);
/** Versões da definição (append-only): o que estava valendo quando cada execução começou. */
export const abmPlayVersions = pgTable(
  'abm_play_versions',
  {
    id: id(),
    tenantId: tenantId(),
    playId: uuid('play_id').notNull().references(() => abmPlays.id),
    version: integer('version').notNull(),
    definition: jsonb('definition').$type<import('@isp/domain').PlayDefinition>().notNull(),
    note: text('note').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('abm_play_versions_uq').on(t.playId, t.version) }),
);
/** Execução de um play numa conta (e, se for o caso, para uma pessoa). As etapas são tarefas reais. */
export const abmPlayRuns = pgTable(
  'abm_play_runs',
  {
    id: id(),
    tenantId: tenantId(),
    playId: uuid('play_id').notNull().references(() => abmPlays.id),
    playVersion: integer('play_version').notNull(),
    abmId: uuid('abm_id').notNull().references(() => abmAccounts.id),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    stakeholderId: uuid('stakeholder_id').references(() => accountStakeholders.id),
    /** Fase 8: oportunidade da conta a que o play serve (as tarefas aparecem nela) */
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    /** Fase 3 do Playbook ABM: play do trimestre que originou esta execução */
    quarterPlayId: uuid('quarter_play_id').references((): AnyPgColumn => abmQuarterPlays.id),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    status: text('status').notNull().default('em_andamento'),
    startOn: date('start_on', { mode: 'string' }).notNull(),
    /** por que foi aplicado (motivos da sugestão ou justificativa de quem aplicou) */
    reason: text('reason').notNull(),
    fromSuggestion: boolean('from_suggestion').notNull().default(false),
    outcome: text('outcome'),
    successAchieved: boolean('success_achieved'),
    closedAt: ts('closed_at'),
    closedBy: uuid('closed_by').references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    idx: index('abm_play_runs_idx').on(t.tenantId, t.contactId),
    openUq: uniqueIndex('abm_play_runs_open_uq').on(t.playId, t.contactId, sql`coalesce(stakeholder_id, '00000000-0000-0000-0000-000000000000'::uuid)`).where(sql`status = 'em_andamento'`),
    statusCk: check('abm_play_runs_status_ck', inList('status', ['em_andamento', 'concluido', 'cancelado'])),
  }),
);
export const abmPlayRunSteps = pgTable(
  'abm_play_run_steps',
  {
    id: id(),
    tenantId: tenantId(),
    runId: uuid('run_id').notNull().references(() => abmPlayRuns.id),
    stepKey: text('step_key').notNull(),
    position: integer('position').notNull(),
    activityId: uuid('activity_id').notNull().references(() => activities.id),
  },
  (t) => ({ uq: uniqueIndex('abm_play_run_steps_uq').on(t.runId, t.stepKey), act: index('abm_play_run_steps_act_idx').on(t.activityId) }),
);

// ---------------------------------------------------------------- Funcionalidade 01: Trilha Visual da Jornada
/** Link externo da trilha: vários por jornada, com destinatário, prazo, código opcional (hash) e revogação. */
export const csJourneyLinks = pgTable(
  'cs_journey_links',
  {
    id: id(),
    tenantId: tenantId(),
    journeyId: uuid('journey_id').notNull().references(() => csJourneys.id),
    label: text('label').notNull(),
    tokenHash: text('token_hash').notNull(),
    codeHash: text('code_hash'),
    showNotes: boolean('show_notes').notNull().default(false),
    expiresAt: ts('expires_at').notNull(),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    lockedUntil: ts('locked_until'),
    accessCount: integer('access_count').notNull().default(0),
    lastAccessAt: ts('last_access_at'),
    revokedAt: ts('revoked_at'),
    revokedBy: uuid('revoked_by').references(() => users.id),
    revokeReason: text('revoke_reason'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ tokenUq: uniqueIndex('cs_journey_links_token_uq').on(t.tokenHash), idx: index('cs_journey_links_idx').on(t.tenantId, t.journeyId) }),
);
/** Registro de cada uso do link (append-only): criado, acesso, código incorreto, bloqueado, revogado. */
export const csJourneyLinkEvents = pgTable(
  'cs_journey_link_events',
  {
    id: id(),
    tenantId: tenantId(),
    linkId: uuid('link_id').notNull().references(() => csJourneyLinks.id),
    type: text('type').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('cs_journey_link_events_idx').on(t.linkId, t.createdAt), typeCk: check('cs_journey_link_events_type_ck', inList('type', ['criado', 'acesso', 'codigo_incorreto', 'bloqueado', 'revogado'])) }),
);
/** Histórico dos marcos da jornada (append-only): conclusão, reabertura, data, responsável e observações, com antes e depois. */
export const csMilestoneEvents = pgTable(
  'cs_milestone_events',
  {
    id: id(),
    tenantId: tenantId(),
    journeyId: uuid('journey_id').notNull().references(() => csJourneys.id),
    milestoneId: uuid('milestone_id').notNull().references(() => csMilestones.id),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('cs_milestone_events_idx').on(t.journeyId, t.createdAt), typeCk: check('cs_milestone_events_type_ck', inList('type', ['concluido', 'reaberto', 'reprogramado', 'responsavel', 'observacao'])) }),
);

// ---------------------------------------------------------------- ABM — Fase 8: vínculos de pessoas com oportunidades, contratos e leads
/** Pessoa da conta ligada a um registro (oportunidade, contrato ou lead) com o papel que tem nele. Remover é marcar, com motivo. */
export const stakeholderLinks = pgTable(
  'stakeholder_links',
  {
    id: id(),
    tenantId: tenantId(),
    stakeholderId: uuid('stakeholder_id').notNull().references(() => accountStakeholders.id),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    role: text('role').notNull(),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    removedAt: ts('removed_at'),
    removedBy: uuid('removed_by').references(() => users.id),
    removeReason: text('remove_reason'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (t) => ({
    activeUq: uniqueIndex('stakeholder_links_active_uq').on(t.stakeholderId, t.entityType, t.entityId).where(sql`removed_at is null`),
    entityIdx: index('stakeholder_links_entity_idx').on(t.tenantId, t.entityType, t.entityId),
    entityCk: check('stakeholder_links_entity_ck', inList('entity_type', ['oportunidade', 'contrato', 'lead'])),
  }),
);

// ---------------------------------------------------------------- Funcionalidade 02: Pesquisas por link
export const surveys = pgTable(
  'surveys',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    currentVersion: integer('current_version').notNull().default(1),
    /** página da pesquisa (landing): versão, chamada, vídeo de convite (ADR-146) */
    landing: jsonb('landing').notNull().default(sql`'{}'::jsonb`),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({ uq: uniqueIndex('surveys_name_uq').on(t.tenantId, t.name) }),
);
/** Versões da pesquisa (append-only): o convite responde sempre à versão em que foi enviado. */
export const surveyVersions = pgTable(
  'survey_versions',
  {
    id: id(),
    tenantId: tenantId(),
    surveyId: uuid('survey_id').notNull().references(() => surveys.id),
    version: integer('version').notNull(),
    definition: jsonb('definition').$type<import('@isp/domain').SurveyDefinition>().notNull(),
    note: text('note').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('survey_versions_uq').on(t.surveyId, t.version) }),
);
/** Convite individual (uma resposta por link), para uma conta e, se for o caso, uma pessoa da conta. */
export const surveyInvites = pgTable(
  'survey_invites',
  {
    id: id(),
    tenantId: tenantId(),
    surveyId: uuid('survey_id').notNull().references(() => surveys.id),
    version: integer('version').notNull(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    stakeholderId: uuid('stakeholder_id').references(() => accountStakeholders.id),
    respondentName: text('respondent_name'),
    respondentEmail: text('respondent_email'),
    tokenHash: text('token_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    openedAt: ts('opened_at'),
    respondedAt: ts('responded_at'),
    emailedAt: ts('emailed_at'),
    deliveryStatus: text('delivery_status'),
    lastSendAttemptAt: ts('last_send_attempt_at'),
    sendAttempts: integer('send_attempts').notNull().default(0),
    canceledAt: ts('canceled_at'),
    canceledBy: uuid('canceled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    /** resposta que veio por um link universal (ADR-146) */
    linkId: uuid('link_id').references((): AnyPgColumn => surveyLinks.id),
    respondentPhone: text('respondent_phone'),
    whatsappStatus: text('whatsapp_status'),
    whatsappedAt: ts('whatsapped_at'),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ tokenUq: uniqueIndex('survey_invites_token_uq').on(t.tokenHash), idx: index('survey_invites_idx').on(t.tenantId, t.surveyId), contactIdx: index('survey_invites_contact_idx').on(t.tenantId, t.contactId) }),
);
/** Resposta (append-only), uma por convite. */
export const surveyResponses = pgTable(
  'survey_responses',
  {
    id: id(),
    tenantId: tenantId(),
    inviteId: uuid('invite_id').notNull().references(() => surveyInvites.id),
    surveyId: uuid('survey_id').notNull().references(() => surveys.id),
    version: integer('version').notNull(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    stakeholderId: uuid('stakeholder_id').references(() => accountStakeholders.id),
    answers: jsonb('answers').$type<Record<string, unknown>>().notNull(),
    npsScore: integer('nps_score'),
    followupActivityId: uuid('followup_activity_id').references(() => activities.id),
    createdAt: createdAt(),
  },
  (t) => ({ inviteUq: uniqueIndex('survey_responses_invite_uq').on(t.inviteId), idx: index('survey_responses_idx').on(t.tenantId, t.surveyId) }),
);
/** O que a resposta muda no cadastro: aplicado na hora (automática) ou aguardando revisão (pendente). */
export const surveyUpdates = pgTable(
  'survey_updates',
  {
    id: id(),
    tenantId: tenantId(),
    responseId: uuid('response_id').notNull().references(() => surveyResponses.id),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    stakeholderId: uuid('stakeholder_id').references(() => accountStakeholders.id),
    destination: text('destination').notNull(),
    value: jsonb('value').notNull(),
    previous: jsonb('previous'),
    status: text('status').notNull(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => ({
    idx: index('survey_updates_idx').on(t.tenantId, t.status),
    statusCk: check('survey_updates_status_ck', inList('status', ['aplicada', 'pendente', 'rejeitada', 'sem_alvo'])),
    destCk: check('survey_updates_dest_ck', inList('destination', ['cs_nps', 'cs_csat', 'stakeholder_interesse', 'stakeholder_posicionamento', 'pessoa_email', 'pessoa_telefone'])),
  }),
);

/** Link universal da pesquisa: um endereço para várias contas; cada conta vinculada tem a própria variação rastreada. */
export const surveyLinks = pgTable('survey_links', {
  id: id(),
  tenantId: tenantId(),
  surveyId: uuid('survey_id').notNull().references(() => surveys.id),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  active: boolean('active').notNull().default(true),
  allowUnidentified: boolean('allow_unidentified').notNull().default(true),
  expiresAt: ts('expires_at'),
  openedCount: integer('opened_count').notNull().default(0),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => ({ slugUq: uniqueIndex('survey_links_slug_uq').on(t.slug) }));
export const surveyLinkAccounts = pgTable('survey_link_accounts', {
  id: id(),
  tenantId: tenantId(),
  linkId: uuid('link_id').notNull().references(() => surveyLinks.id, { onDelete: 'cascade' }),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  key: text('key').notNull(),
  openedAt: ts('opened_at'),
  openedCount: integer('opened_count').notNull().default(0),
  addedBy: uuid('added_by').references(() => users.id),
  createdAt: createdAt(),
  removedAt: ts('removed_at'),
});
export const surveyLinkUnmatched = pgTable('survey_link_unmatched', {
  id: id(),
  tenantId: tenantId(),
  linkId: uuid('link_id').notNull().references(() => surveyLinks.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  respondentName: text('respondent_name'),
  respondentEmail: text('respondent_email'),
  company: text('company'),
  document: text('document'),
  answers: jsonb('answers').$type<Record<string, unknown>>().notNull(),
  npsScore: integer('nps_score'),
  createdAt: createdAt(),
  resolvedContactId: uuid('resolved_contact_id').references(() => contacts.id),
  resolvedInviteId: uuid('resolved_invite_id').references(() => surveyInvites.id),
  resolvedBy: uuid('resolved_by').references(() => users.id),
  resolvedAt: ts('resolved_at'),
  discardedReason: text('discarded_reason'),
});

// ---------------------------------------------------------------- ABM — Fase 6: sinais, cadências e interações
/** Sinal: situação que pede ação numa conta do ABM (detectada pelos dados ou registrada pela equipe). */
export const abmSignals = pgTable(
  'abm_signals',
  {
    id: id(),
    tenantId: tenantId(),
    abmId: uuid('abm_id').notNull().references(() => abmAccounts.id),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    severity: text('severity').notNull(),
    title: text('title').notNull(),
    detail: text('detail'),
    ref: jsonb('ref').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    status: text('status').notNull().default('novo'),
    ownerId: uuid('owner_id').references(() => users.id),
    detectedAt: ts('detected_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    closedAt: ts('closed_at'),
    closedBy: uuid('closed_by').references(() => users.id),
    resolution: text('resolution'),
    suppressUntil: ts('suppress_until'),
    taskId: uuid('task_id').references(() => activities.id),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (t) => ({
    openUq: uniqueIndex('abm_signals_open_uq').on(t.abmId, t.key).where(sql`status in ('novo', 'em_analise')`),
    idx: index('abm_signals_idx').on(t.tenantId, t.status),
    statusCk: check('abm_signals_status_ck', inList('status', ['novo', 'em_analise', 'tratado', 'descartado', 'resolvido'])),
    sevCk: check('abm_signals_sev_ck', inList('severity', ['alta', 'media', 'baixa'])),
  }),
);
export const abmSignalEvents = pgTable(
  'abm_signal_events',
  {
    id: id(),
    tenantId: tenantId(),
    signalId: uuid('signal_id').notNull().references(() => abmSignals.id),
    type: text('type').notNull(),
    note: text('note'),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('abm_signal_events_idx').on(t.signalId, t.createdAt) }),
);
/** Cadência de contato com a conta ou com uma pessoa: a próxima tarefa nasce sozinha. */
export const abmCadences = pgTable(
  'abm_cadences',
  {
    id: id(),
    tenantId: tenantId(),
    abmId: uuid('abm_id').notNull().references(() => abmAccounts.id),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    stakeholderId: uuid('stakeholder_id').references(() => accountStakeholders.id),
    title: text('title').notNull(),
    type: text('type').notNull(),
    everyDays: integer('every_days').notNull(),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    startOn: date('start_on', { mode: 'string' }).notNull(),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('abm_cadences_idx').on(t.tenantId, t.contactId), typeCk: check('abm_cadences_type_ck', inList('type', ['ligacao', 'reuniao', 'visita', 'email', 'whatsapp', 'tarefa'])) }),
);
export const abmCadenceTasks = pgTable(
  'abm_cadence_tasks',
  {
    id: id(),
    tenantId: tenantId(),
    cadenceId: uuid('cadence_id').notNull().references(() => abmCadences.id),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    activityId: uuid('activity_id').notNull().references(() => activities.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('abm_cadence_tasks_uq').on(t.cadenceId, t.dueOn) }),
);

// --------------------------------------------------------------- e-mail corporativo (Gmail / Google Workspace)

/** Configuração do e-mail por empresa: domínios que podem ser conectados e quanto buscar na primeira sincronização. */
export const mailSettings = pgTable('mail_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  allowedDomains: text('allowed_domains').array().notNull().default(sql`'{}'::text[]`),
  syncDays: integer('sync_days').notNull().default(30),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});

/** Caixa do Gmail. Pessoal = só a dona vê. Compartilhada = vista por quem está nas filas dela (ou com acesso total). Tokens cifrados. */
export const mailboxes = pgTable(
  'mailboxes',
  {
    id: id(),
    tenantId: tenantId(),
    kind: text('kind').notNull(),
    address: text('address').notNull(),
    displayName: text('display_name'),
    ownerId: uuid('owner_id').references(() => users.id),
    status: text('status').notNull().default('desconectada'),
    /** excluída pela dona (some das telas; as conversas e o histórico ficam, pois o histórico é só de inclusão) */
    deletedAt: ts('deleted_at'),
    /** Como a caixa conecta: Gmail API com OAuth ('gmail_api') ou IMAP/SMTP do Gmail com senha de app ('gmail_senha'). */
    provider: text('provider').notNull().default('gmail_api'),
    /** Senha de app do Gmail, cifrada (só para provider = 'gmail_senha'). */
    appPasswordEnc: text('app_password_enc'),
    /** Servidor informado à mão (IMAP para ler, SMTP para enviar); sem ele, os servidores do Gmail. A senha fica em appPasswordEnc. */
    server: jsonb('server').$type<import('@isp/domain').MailServer>(),
    refreshTokenEnc: text('refresh_token_enc'),
    accessTokenEnc: text('access_token_enc'),
    accessExpiresAt: ts('access_expires_at'),
    grantedScopes: text('granted_scopes'),
    historyId: text('history_id'),
    lastSyncAt: ts('last_sync_at'),
    lastError: text('last_error'),
    connectedBy: uuid('connected_by').references(() => users.id),
    connectedAt: ts('connected_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    addrUq: uniqueIndex('mailboxes_addr_uq').on(t.tenantId, t.address),
    kindCk: check('mailboxes_kind_ck', inList('kind', ['pessoal', 'compartilhada'])),
    statusCk: check('mailboxes_status_ck', inList('status', ['desconectada', 'conectada', 'erro', 'pausada'])),
  }),
);

export const mailQueues = pgTable(
  'mail_queues',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    mailboxId: uuid('mailbox_id').references(() => mailboxes.id),
    routing: text('routing').notNull().default('rodizio'),
    slaHours: integer('sla_hours').notNull().default(8),
    members: uuid('members').array().notNull().default(sql`'{}'::uuid[]`),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    idx: index('mail_queues_idx').on(t.tenantId),
    routingCk: check('mail_queues_routing_ck', inList('routing', ['manual', 'rodizio', 'carteira'])),
  }),
);

export const mailRules = pgTable(
  'mail_rules',
  {
    id: id(),
    tenantId: tenantId(),
    mailboxId: uuid('mailbox_id').references(() => mailboxes.id),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    def: jsonb('def').$type<Record<string, unknown>>().notNull(),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({ idx: index('mail_rules_idx').on(t.tenantId, t.position) }),
);

export const mailThreads = pgTable(
  'mail_threads',
  {
    id: id(),
    tenantId: tenantId(),
    mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id),
    gmailThreadId: text('gmail_thread_id').notNull(),
    subject: text('subject').notNull().default(''),
    snippet: text('snippet'),
    participants: text('participants').array().notNull().default(sql`'{}'::text[]`),
    lastMessageAt: ts('last_message_at').notNull(),
    firstInboundAt: ts('first_inbound_at'),
    firstReplyAt: ts('first_reply_at'),
    firstReplyBy: uuid('first_reply_by').references(() => users.id),
    status: text('status').notNull().default('nova'),
    queueId: uuid('queue_id').references(() => mailQueues.id),
    assigneeId: uuid('assignee_id').references(() => users.id),
    assignedAt: ts('assigned_at'),
    priority: text('priority').notNull().default('normal'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    ruleId: uuid('rule_id').references(() => mailRules.id),
    contactId: uuid('contact_id').references(() => contacts.id),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    contractId: uuid('contract_id'),
    /** Pasta da caixa (null = Entrada). */
    folderId: uuid('folder_id'),
    linkSource: text('link_source'),
    linkAmbiguous: boolean('link_ambiguous').notNull().default(false),
    unread: boolean('unread').notNull().default(true),
    resolvedAt: ts('resolved_at'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    createdAt: createdAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    gUq: uniqueIndex('mail_threads_gmail_uq').on(t.mailboxId, t.gmailThreadId),
    listIdx: index('mail_threads_list_idx').on(t.tenantId, t.status, t.lastMessageAt),
    contactIdx: index('mail_threads_contact_idx').on(t.tenantId, t.contactId),
    statusCk: check('mail_threads_status_ck', inList('status', ['nova', 'em_atendimento', 'aguardando_cliente', 'resolvida', 'arquivada'])),
    prioCk: check('mail_threads_prio_ck', inList('priority', ['alta', 'normal', 'baixa'])),
  }),
);

/** Cada mensagem sincronizada (ou enviada pelo CRM). Imutável. */
/** Assinatura de e-mail de cada pessoa (texto), usada nos e-mails novos e nas respostas pelo CRM. */
export const mailSignatures = pgTable('mail_signatures', {
  userId: uuid('user_id').primaryKey().references(() => users.id),
  tenantId: tenantId(),
  text: text('text').notNull().default(''),
  /** assinatura em imagem (a mesma que se programa na caixa do Gmail); vai inline no HTML, com o texto como alternativa */
  imageMime: text('image_mime'),
  imageData: bytea('image_data'),
  imageWidth: integer('image_width'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** Pastas da caixa, com regra de armazenamento (as conversas novas que batem caem nela). */
export const mailFolders = pgTable('mail_folders', {
  id: id(),
  tenantId: tenantId(),
  mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id),
  name: text('name').notNull(),
  position: integer('position').notNull().default(0),
  def: jsonb('def').notNull().default(sql`'{"match":"todas","conditions":[]}'::jsonb`),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ boxIdx: index('mail_folders_box_idx').on(t.mailboxId, t.position) }));

export const mailMessages = pgTable(
  'mail_messages',
  {
    id: id(),
    tenantId: tenantId(),
    threadId: uuid('thread_id').notNull().references(() => mailThreads.id),
    mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id),
    gmailId: text('gmail_id').notNull(),
    rfcMessageId: text('rfc_message_id'),
    direction: text('direction').notNull(),
    fromAddr: text('from_addr').notNull(),
    fromName: text('from_name'),
    toAddrs: text('to_addrs').array().notNull().default(sql`'{}'::text[]`),
    ccAddrs: text('cc_addrs').array().notNull().default(sql`'{}'::text[]`),
    subject: text('subject').notNull().default(''),
    sentAt: ts('sent_at').notNull(),
    snippet: text('snippet'),
    bodyText: text('body_text'),
    hasAttachments: boolean('has_attachments').notNull().default(false),
    sentBy: uuid('sent_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    gUq: uniqueIndex('mail_messages_gmail_uq').on(t.mailboxId, t.gmailId),
    threadIdx: index('mail_messages_thread_idx').on(t.threadId, t.sentAt),
    dirCk: check('mail_messages_dir_ck', inList('direction', ['entrada', 'saida'])),
  }),
);

export const mailThreadEvents = pgTable(
  'mail_thread_events',
  {
    id: id(),
    tenantId: tenantId(),
    threadId: uuid('thread_id').notNull().references(() => mailThreads.id),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('mail_thread_events_idx').on(t.threadId, t.createdAt) }),
);

/** Registro de cada sincronização e conexão (auditoria técnica). */
export const mailSyncRuns = pgTable(
  'mail_sync_runs',
  {
    id: id(),
    tenantId: tenantId(),
    mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id),
    kind: text('kind').notNull(),
    ok: boolean('ok').notNull(),
    fetched: integer('fetched').notNull().default(0),
    stored: integer('stored').notNull().default(0),
    error: text('error'),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('mail_sync_runs_idx').on(t.mailboxId, t.createdAt) }),
);

// --------------------------------------------------------------- Etapa 1: módulos de negócio, liberação e ações sensíveis

/** Módulo de negócio por empresa (teto). Sem linha = ligado para todos (comportamento anterior). */
export const tenantModules = pgTable(
  'tenant_modules',
  {
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    module: text('module').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    mode: text('mode').notNull().default('todos'),
    disabledFeatures: text('disabled_features').array().notNull().default(sql`'{}'::text[]`),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.tenantId, t.module] }),
    moduleCk: check('tenant_modules_module_ck', inList('module', ['crm', 'marketing', 'produto', 'gestao_time', 'contratos', 'projetos', 'relatorios', 'orcamento', 'pessoas_cultura'])),
    modeCk: check('tenant_modules_mode_ck', inList('mode', ['todos', 'liberados'])),
  }),
);

/** Liberação ou bloqueio de um módulo para uma equipe ou uma pessoa (com motivo e validade). */
/** Ajuste de acesso por pessoa, item por item (migração 0285). */
export const userFeatureAccess = pgTable('user_feature_access', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  feature: text('feature').notNull(),
  effect: text('effect').notNull(),
  level: text('level'),
  reason: text('reason').notNull(),
  validUntil: date('valid_until'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const moduleGrants = pgTable(
  'module_grants',
  {
    id: id(),
    tenantId: tenantId(),
    module: text('module').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    effect: text('effect').notNull(),
    reason: text('reason').notNull(),
    validUntil: date('valid_until'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    uq: uniqueIndex('module_grants_uq').on(t.tenantId, t.module, t.subjectType, t.subjectId),
    subjCk: check('module_grants_subject_ck', inList('subject_type', ['equipe', 'usuario'])),
    effCk: check('module_grants_effect_ck', inList('effect', ['liberar', 'bloquear'])),
  }),
);

/** Ações sensíveis por perfil. Sem linha = padrão do perfil (DEFAULT_ACTIONS). */
export const actionPolicies = pgTable(
  'action_policies',
  {
    roleId: uuid('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    allowed: boolean('allowed').notNull(),
    updatedBy: uuid('updated_by'),
    updatedAt: updatedAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.roleId, t.action] }) }),
);

// --------------------------------------------------------------- Etapa 1 · Fase 2: homologação de marcos e riscos de projeto

/** Cada decisão de homologação (homologado ou reprovado), com quem e a evidência. Append-only. */
export const milestoneHomologations = pgTable(
  'milestone_homologations',
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid('project_id').notNull().references(() => projects.id),
    milestoneId: uuid('milestone_id').notNull().references(() => projectMilestones.id),
    decision: text('decision').notNull(),
    note: text('note').notNull(),
    actorId: uuid('actor_id').notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    idx: index('milestone_homologations_idx').on(t.milestoneId, t.createdAt),
    decCk: check('milestone_homologations_decision_ck', inList('decision', ['homologado', 'reprovado'])),
  }),
);

export const projectRisks = pgTable(
  'project_risks',
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid('project_id').notNull().references(() => projects.id),
    title: text('title').notNull(),
    description: text('description'),
    probability: text('probability').notNull(),
    impact: text('impact').notNull(),
    mitigation: text('mitigation'),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    status: text('status').notNull().default('aberto'),
    reviewOn: date('review_on', { mode: 'string' }),
    closedAt: ts('closed_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    idx: index('project_risks_idx').on(t.projectId, t.status),
    probCk: check('project_risks_prob_ck', inList('probability', ['baixa', 'media', 'alta'])),
    impCk: check('project_risks_impact_ck', inList('impact', ['baixo', 'medio', 'alto'])),
    statusCk: check('project_risks_status_ck', inList('status', ['aberto', 'em_mitigacao', 'ocorrido', 'encerrado'])),
  }),
);

// ------------------------------------------------------------------ GLPI (chamados abertos a partir da negociação)

/** Chamado aberto no GLPI a partir de uma oportunidade. O GLPI é a fonte; aqui fica o vínculo e a última leitura. */
export const glpiTickets = pgTable(
  'glpi_tickets',
  {
    id: id(),
    tenantId: tenantId(),
    /** negociação de onde o chamado saiu (chamado de conta, de orçamento ou interno não tem) */
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    customerId: uuid('customer_id').references(() => customers.id),
    /** conta do RevOps a que o chamado pertence (aba Atendimento/OS da conta) */
    contactId: uuid('contact_id').references(() => contacts.id),
    /** de onde foi aberto: oportunidade, conta, orcamento (pagamento) ou interno */
    origin: text('origin').notNull().default('oportunidade'),
    budgetLineId: uuid('budget_line_id').references(() => budgetLines.id),
    budgetPayableId: uuid('budget_payable_id').references(() => budgetPayables.id),
    templateId: uuid('template_id'),
    /** aberto para a própria empresa (entidade interna), sem entidade de cliente */
    internal: boolean('internal').notNull().default(false),
    glpiId: integer('glpi_id').notNull(),
    entityId: integer('entity_id').notNull(),
    entityName: text('entity_name'),
    categoryId: integer('category_id'),
    categoryName: text('category_name'),
    groupId: integer('group_id'),
    groupName: text('group_name'),
    type: integer('type').notNull(),
    urgency: integer('urgency').notNull(),
    title: text('title').notNull(),
    status: integer('status'),
    statusName: text('status_name'),
    solvedAt: ts('solved_at'),
    closedAt: ts('closed_at'),
    glpiUpdatedAt: text('glpi_updated_at'),
    lastSyncAt: ts('last_sync_at'),
    syncError: text('sync_error'),
    /** Retornos do GLPI ainda não vistos por quem abriu/é dono da oportunidade. */
    unseen: integer('unseen').notNull().default(0),
    /** "Para faturamento": a demanda entra na Execução do contrato da conta (entregas do mês a medir e faturar) */
    billable: boolean('billable').notNull().default(false),
    billableBy: uuid('billable_by').references(() => users.id),
    billableAt: ts('billable_at'),
    openedBy: uuid('opened_by').notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    uq: uniqueIndex('glpi_tickets_uq').on(t.tenantId, t.glpiId),
    opp: index('glpi_tickets_opp_idx').on(t.opportunityId),
    contactIdx: index('glpi_tickets_contact_idx').on(t.tenantId, t.contactId),
    budgetIdx: index('glpi_tickets_budget_idx').on(t.tenantId, t.budgetLineId),
    originCk: check('glpi_tickets_origin_ck', inList('origin', ['oportunidade', 'conta', 'orcamento', 'interno'])),
  }),
);

/** Modelos de chamado do GLPI (ex.: "Pagamento de orçamento"): título e descrição com {{variáveis}}, categoria, grupo e entidade. */
export const glpiTicketTemplates = pgTable('glpi_ticket_templates', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  /** para que serve: pagamento (orçamento), geral (qualquer origem) */
  purpose: text('purpose').notNull().default('geral'),
  title: text('title').notNull(),
  content: text('content').notNull(),
  categoryId: integer('category_id'),
  categoryName: text('category_name'),
  groupId: integer('group_id'),
  groupName: text('group_name'),
  type: integer('type').notNull().default(2),
  urgency: integer('urgency').notNull().default(3),
  /** interno = entidade da própria empresa; cliente = entidade do cliente; escolher = a pessoa escolhe */
  entityMode: text('entity_mode').notNull().default('interno'),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  idx: index('glpi_ticket_templates_idx').on(t.tenantId, t.purpose),
  purposeCk: check('glpi_ticket_templates_purpose_ck', inList('purpose', ['pagamento', 'geral'])),
  entityCk: check('glpi_ticket_templates_entity_ck', inList('entity_mode', ['interno', 'cliente', 'escolher'])),
}));

/** Anexos enviados ao GLPI com o chamado (o arquivo vai para o GLPI; aqui fica o registro e o resultado do envio). */
export const glpiTicketAttachments = pgTable('glpi_ticket_attachments', {
  id: id(),
  tenantId: tenantId(),
  ticketId: uuid('ticket_id').notNull().references(() => glpiTickets.id),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  /** documento do orçamento que foi anexado (quando veio de lá) */
  budgetDocumentId: uuid('budget_document_id'),
  glpiDocumentId: integer('glpi_document_id'),
  error: text('error'),
  /** enviando (arquivo grande segue para o GLPI em segundo plano), enviado ou erro */
  status: text('status').notNull().default('enviado'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('glpi_ticket_attachments_idx').on(t.ticketId) }));

/** Arquivo recebido em partes (8 MB cada) pela tela, guardado em disco até ir para o GLPI junto com o chamado. */
export const glpiUploads = pgTable('glpi_uploads', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  received: bigint('received', { mode: 'number' }).notNull().default(0),
  path: text('path').notNull(),
  ticketId: uuid('ticket_id'),
  createdAt: createdAt(),
  completedAt: ts('completed_at'),
}, (t) => ({ idx: index('glpi_uploads_idx').on(t.tenantId, t.userId) }));

/** Catálogo de serviços lido do GLPI (formulários do GLPI 11 por categoria, com seções, perguntas e destinos). Só inclusão. */
export const glpiCatalogSnapshots = pgTable('glpi_catalog_snapshots', {
  id: id(),
  tenantId: tenantId(),
  fetchedBy: uuid('fetched_by').references(() => users.id),
  data: jsonb('data').$type<Record<string, Record<string, unknown>[]>>().notNull(),
  errors: jsonb('errors').$type<{ kind: string; itemtype: string; message: string }[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: createdAt(),
}, (t) => ({ idx: index('glpi_catalog_snapshots_idx').on(t.tenantId, t.createdAt) }));

/** Retornos do chamado (acompanhamentos, tarefas, solução, documentos, mudanças de situação). Append-only. */
export const glpiTicketEvents = pgTable(
  'glpi_ticket_events',
  {
    id: id(),
    tenantId: tenantId(),
    ticketId: uuid('ticket_id').notNull().references(() => glpiTickets.id),
    kind: text('kind').notNull(),
    externalId: text('external_id').notNull(),
    /** saida = enviado pelo CRM; entrada = veio do GLPI. */
    direction: text('direction').notNull().default('entrada'),
    author: text('author'),
    text: text('text').notNull().default(''),
    isPrivate: boolean('is_private').notNull().default(false),
    occurredAt: ts('occurred_at').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    /** Validação (aprovação) do GLPI: id dela e situação lida (2 aguardando, 3 aprovada, 4 recusada). */
    validationId: integer('validation_id'),
    validationStatus: integer('validation_status'),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('glpi_ticket_events_uq').on(t.ticketId, t.externalId) }),
);

/**
 * Resultado informado de um KPI por competência (mês ou trimestre), enquanto a fonte não é integrada.
 * Só INSERT: corrigir grava um novo lançamento e marca o anterior como substituído.
 */
export const indicatorEntries = pgTable('indicator_entries', {
  id: id(),
  tenantId: tenantId(),
  indicatorId: uuid('indicator_id').notNull().references(() => indicators.id),
  /** competência: aaaa-mm (mensal) ou aaaa-Tn (trimestral) */
  period: text('period').notNull(),
  periodStart: date('period_start', { mode: 'string' }).notNull(),
  value: doublePrecision('value').notNull(),
  note: text('note'),
  source: text('source').notNull().default('informado'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  supersededAt: ts('superseded_at'),
  supersededBy: uuid('superseded_by'),
}, (t) => ({ idx: index('indicator_entries_idx').on(t.tenantId, t.indicatorId, t.periodStart) }));

/**
 * Quanto o contrato valia (mensal) num ano, para comparar um ano com o outro sem o efeito do reajuste.
 * Serve para contratos cadastrados no CRM já com o valor reajustado. Só INSERT: corrigir substitui.
 */
export const contractYearValues = pgTable('contract_year_values', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  year: integer('year').notNull(),
  monthlyCents: bigint('monthly_cents', { mode: 'number' }).notNull(),
  /** a diferença para o valor do ano seguinte é só reajuste (não é crescimento) */
  onlyAdjustment: boolean('only_adjustment').notNull().default(true),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  supersededAt: ts('superseded_at'),
}, (t) => ({ idx: index('contract_year_values_idx').on(t.tenantId, t.contractId, t.year) }));

/** Acesso por IP liberado: quando ligado, só entra quem está num endereço ou faixa autorizada. */
export const tenantIpPolicies = pgTable('tenant_ip_policies', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  enabled: boolean('enabled').notNull().default(false),
  rules: jsonb('rules').$type<{ cidr: string; label: string }[]>().notNull().default([]),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});
/** Resumo diário da central de atenção dos contratos: um por pessoa por dia (controle de duplicidade). */
export const contractDigests = pgTable('contract_digests', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  day: date('day', { mode: 'string' }).notNull(),
  items: integer('items').notNull().default(0),
  status: text('status').notNull(),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('contract_digests_uq').on(t.tenantId, t.userId, t.day) }));

// ---------------------------------------------------------------- Contratos fase 5: execução
/** SLA contratado (meta por métrica). Só INSERT: mudar a meta substitui e guarda a anterior. */
export const contractSlas = pgTable('contract_slas', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  metric: text('metric').notNull(),
  label: text('label').notNull(),
  target: doublePrecision('target').notNull(),
  unit: text('unit').notNull().default(''),
  direction: text('direction').notNull(),
  penaltyNote: text('penalty_note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  supersededAt: ts('superseded_at'),
}, (t) => ({ idx: index('contract_slas_idx').on(t.tenantId, t.contractId), dirCk: check('contract_slas_dir_ck', inList('direction', ['maior', 'menor'])) }));

/** SLA realizado no mês (informado ou de integração). Só INSERT: corrigir substitui. */
export const contractSlaMeasurements = pgTable('contract_sla_measurements', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  slaId: uuid('sla_id').notNull().references(() => contractSlas.id),
  period: text('period').notNull(),
  value: doublePrecision('value').notNull(),
  note: text('note'),
  source: text('source').notNull().default('informado'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  supersededAt: ts('superseded_at'),
}, (t) => ({ idx: index('contract_sla_meas_idx').on(t.tenantId, t.contractId, t.period) }));

/** Ocorrências e penalidades (só INSERT); a situação muda por atualizações registradas. */
export const contractOccurrences = pgTable('contract_occurrences', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  kind: text('kind').notNull(),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  title: text('title').notNull(),
  description: text('description'),
  amountCents: bigint('amount_cents', { mode: 'number' }),
  /** prazo para defesa/resposta ao órgão */
  responseDueAt: date('response_due_at', { mode: 'string' }),
  reference: text('reference'),
  ownerId: uuid('owner_id').references(() => users.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('contract_occurrences_idx').on(t.tenantId, t.contractId) }));
export const contractOccurrenceUpdates = pgTable('contract_occurrence_updates', {
  id: id(),
  tenantId: tenantId(),
  occurrenceId: uuid('occurrence_id').notNull().references(() => contractOccurrences.id),
  status: text('status').notNull(),
  note: text('note').notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('contract_occurrence_upd_idx').on(t.occurrenceId, t.createdAt) }));

/** Fiscal, gestor do órgão e preposto (substituir guarda o anterior). */
export const contractParties = pgTable('contract_parties', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  role: text('role').notNull(),
  name: text('name').notNull(),
  email: text('email'),
  phone: text('phone'),
  appointment: text('appointment'),
  since: date('since', { mode: 'string' }),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  supersededAt: ts('superseded_at'),
}, (t) => ({ idx: index('contract_parties_idx').on(t.tenantId, t.contractId) }));

/** Cláusulas críticas com prazo e aviso (substituir guarda a anterior). */
export const contractClauses = pgTable('contract_clauses', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  kind: text('kind').notNull(),
  reference: text('reference'),
  title: text('title').notNull(),
  excerpt: text('excerpt'),
  deadline: date('deadline', { mode: 'string' }),
  remindDays: integer('remind_days').notNull().default(15),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  supersededAt: ts('superseded_at'),
}, (t) => ({ idx: index('contract_clauses_idx').on(t.tenantId, t.contractId) }));

/** Atestados de capacidade técnica (pedido e recebimento, com o arquivo). Só INSERT: nova situação substitui. */
export const technicalCertificates = pgTable('technical_certificates', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').references(() => contracts.id),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  status: text('status').notNull(),
  issuer: text('issuer'),
  issuedOn: date('issued_on', { mode: 'string' }),
  services: text('services'),
  quantities: text('quantities'),
  note: text('note'),
  filename: text('filename'),
  mime: text('mime'),
  size: integer('size'),
  data: bytea('data'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  supersededAt: ts('superseded_at'),
}, (t) => ({ idx: index('technical_certificates_idx').on(t.tenantId, t.contactId), statusCk: check('technical_certificates_status_ck', inList('status', ['a_solicitar', 'solicitado', 'recebido', 'recusado'])) }));

// =============================================================== Recursos e Orçamento (Política de Orçamento — Anexo I)
/** Plano de contas analítico (hierarquia por conta-mãe e código 3 › 3.1 › 3.1.02). Despesa aparece negativa. */
export const budgetAccounts = pgTable('budget_accounts', {
  id: id(),
  tenantId: tenantId(),
  parentId: uuid('parent_id'),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nature: text('nature').notNull().default('despesa'),
  description: text('description'),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('budget_accounts_uq').on(t.tenantId, t.code), natureCk: check('budget_accounts_nature_ck', inList('nature', ['despesa', 'receita'])) }));

/** Centros de custo: o líder (e quem ele indicar) planeja e consome o orçamento do centro. */
export const costCenters = pgTable('cost_centers', {
  id: id(),
  tenantId: tenantId(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  leaderId: uuid('leader_id').references(() => users.id),
  memberIds: uuid('member_ids').array().notNull().default(sql`'{}'::uuid[]`),
  /** Donos do orçamento (gestores da área, um ou mais): planejam, pedem ajustes e remanejam. */
  ownerIds: uuid('owner_ids').array().notNull().default(sql`'{}'::uuid[]`),
  /** Responsáveis pela execução (supervisão ou gestão): lançam gastos, recursos e compras. */
  executorIds: uuid('executor_ids').array().notNull().default(sql`'{}'::uuid[]`),
  /** Centro de custo do time (cada time é um centro; nome e responsáveis acompanham o time). */
  teamId: uuid('team_id').references(() => teams.id),
  /** Hierarquia (15/12/2026): área (consolida) › setor › centro do time. Gestores da área e liderança do setor descem. */
  kind: text('kind').notNull().default('centro'),
  parentId: uuid('parent_id').references((): AnyPgColumn => costCenters.id),
  /** gestor superior e diretoria responsável (visão consolidada e alçada) */
  managerId: uuid('manager_id').references(() => users.id),
  directorId: uuid('director_id').references(() => users.id),
  /** limites próprios do centro (sem valor = política da empresa) e reserva do Budget Guardião */
  alertPct: integer('alert_pct'),
  blockPct: integer('block_pct'),
  guardianReserveCents: bigint('guardian_reserve_cents', { mode: 'number' }),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('cost_centers_uq').on(t.tenantId, t.code), teamUq: uniqueIndex('cost_centers_team_uq').on(t.teamId), parentIdx: index('cost_centers_parent_idx').on(t.parentId), kindCk: check('cost_centers_kind_ck', inList('kind', ['area', 'setor', 'centro'])) }));

/** Papel da pessoa no orçamento (vale só com a regra ativa em budget_access_settings). Uma Diretoria por empresa; Liderança em um centro só. */
export const budgetAccess = pgTable('budget_access', {
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  role: text('role').notNull(),
  costCenterIds: uuid('cost_center_ids').array().notNull().default(sql`'{}'::uuid[]`),
  canConfigure: boolean('can_configure').notNull().default(false),
  grantedBy: uuid('granted_by').references(() => users.id),
  grantedAt: ts('granted_at').notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.tenantId, t.userId] }), directorUq: uniqueIndex('budget_access_director_uq').on(t.tenantId).where(sql`role = 'diretoria'`), roleCk: check('budget_access_role_ck', inList('role', ['diretoria', 'gestao', 'lideranca'])),
  centersCk: check('budget_access_centers_ck', sql`case role when 'diretoria' then cardinality(cost_center_ids) = 0 when 'gestao' then cardinality(cost_center_ids) >= 1 else cardinality(cost_center_ids) = 1 and not can_configure end`),
}));
/** Sem linha ou sem enforced_at, vale a regra anterior (perfis do sistema). */
export const budgetAccessSettings = pgTable('budget_access_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  enforcedAt: ts('enforced_at'),
  enforcedBy: uuid('enforced_by').references(() => users.id),
  version: integer('version').notNull().default(0),
  updatedAt: updatedAt(),
});

/** Planejamento trimestral de um centro de custo (validado pela Diretoria). */
export const budgetPlans = pgTable('budget_plans', {
  id: id(),
  tenantId: tenantId(),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  year: integer('year').notNull(),
  quarter: integer('quarter').notNull(),
  status: text('status').notNull().default('rascunho'),
  note: text('note'),
  submittedAt: ts('submitted_at'),
  submittedBy: uuid('submitted_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  decidedBy: uuid('decided_by').references(() => users.id),
  rowVersion: rowVersion(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('budget_plans_uq').on(t.costCenterId, t.year, t.quarter), statusCk: check('budget_plans_status_ck', inList('status', ['rascunho', 'em_aprovacao', 'aprovado', 'devolvido'])), qCk: check('budget_plans_q_ck', sql`quarter between 1 and 4`) }));

/** Item planejado: o quê, como e quando (mês), em qual conta e quanto. Aprovado um a um ou pelo total do centro. */
export const budgetLines = pgTable('budget_lines', {
  id: id(),
  tenantId: tenantId(),
  planId: uuid('plan_id').notNull().references(() => budgetPlans.id),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  accountId: uuid('account_id').notNull().references(() => budgetAccounts.id),
  what: text('what').notNull(),
  how: text('how'),
  month: text('month').notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  itemType: text('item_type').notNull().default('outro'),
  supplierId: uuid('supplier_id'),
  resourceId: uuid('resource_id'),
  status: text('status').notNull().default('rascunho'),
  /** em aprovação: com quem está (a Gerência aprova o que a liderança lança e envia à Diretoria, que dá a aprovação final) */
  approvalStage: text('approval_stage'),
  decisionNote: text('decision_note'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  createdBy: uuid('created_by').references(() => users.id),
  // --- lançamento completo (um registro do planejamento ao pagamento; prompt master do Orçamento)
  code: text('code'),
  ownerId: uuid('owner_id').references(() => users.id),
  justification: text('justification'),
  objective: text('objective'),
  projectId: uuid('project_id'),
  campaignId: uuid('campaign_id'),
  giftItemId: uuid('gift_item_id'),
  /** destinação prevista do brinde (clientes, contas ABM, oportunidades, campanha, evento, ação institucional) */
  giftDestination: text('gift_destination'),
  /** origem fora do planejamento: 'concessao_nao_planejada' = criado a partir de uma concessão do Compliance de brindes sem orçamento provisionado */
  origin: text('origin'),
  /** concessão (Compliance de brindes) que originou o lançamento */
  giftRequestId: uuid('gift_request_id').references((): AnyPgColumn => giftRequests.id),
  qtyMilli: bigint('qty_milli', { mode: 'number' }).notNull().default(1000),
  unit: text('unit').notNull().default('un'),
  unitCents: bigint('unit_cents', { mode: 'number' }),
  priority: text('priority').notNull().default('media'),
  expenseType: text('expense_type').notNull().default('pontual'),
  recurrenceGroupId: uuid('recurrence_group_id'),
  plannedOn: date('planned_on', { mode: 'string' }),
  /** detalhamento da aprovação (o status acima é o resumo usado pelo planejamento trimestral) */
  approvalState: text('approval_state').notNull().default('rascunho'),
  firstApprovedCents: bigint('first_approved_cents', { mode: 'number' }),
  approvedCents: bigint('approved_cents', { mode: 'number' }),
  approvedQtyMilli: bigint('approved_qty_milli', { mode: 'number' }),
  targetUnitCents: bigint('target_unit_cents', { mode: 'number' }),
  limitCents: bigint('limit_cents', { mode: 'number' }),
  conditions: text('conditions'),
  /** execução */
  executionState: text('execution_state').notNull().default('nao_iniciada'),
  quoteCents: bigint('quote_cents', { mode: 'number' }),
  negotiatedCents: bigint('negotiated_cents', { mode: 'number' }),
  contractedCents: bigint('contracted_cents', { mode: 'number' }),
  contractedQtyMilli: bigint('contracted_qty_milli', { mode: 'number' }),
  contractedOn: date('contracted_on', { mode: 'string' }),
  poNumber: text('po_number'),
  deliveredQtyMilli: bigint('delivered_qty_milli', { mode: 'number' }),
  deliveredOn: date('delivered_on', { mode: 'string' }),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: ts('deleted_at'),
  /** cancelamento do lançamento aprovado (deleted_at marca a saída; aqui ficam autor e motivo) */
  cancelledAt: ts('cancelled_at'),
  cancelledBy: uuid('cancelled_by').references(() => users.id),
  cancelReason: text('cancel_reason'),
}, (t) => ({
  idx: index('budget_lines_idx').on(t.tenantId, t.costCenterId, t.month),
  codeUq: uniqueIndex('budget_lines_code_uq').on(t.tenantId, t.code),
  statusCk: check('budget_lines_status_ck', inList('status', ['rascunho', 'em_aprovacao', 'aprovado', 'recusado'])),
  amountCk: check('budget_lines_amount_ck', sql`amount_cents > 0`),
  approvalCk: check('budget_lines_approval_ck', inList('approval_state', ['rascunho', 'planejado', 'enviado', 'em_analise', 'questionado', 'em_revisao', 'aprovado', 'aprovado_ressalvas', 'rejeitado'])),
  execCk: check('budget_lines_exec_ck', inList('execution_state', ['nao_iniciada', 'comprometido', 'em_execucao', 'executado_parcial', 'executado', 'encerrado'])),
  qtyCk: check('budget_lines_qty_ck', sql`qty_milli > 0`),
  limitCk: check('budget_lines_limit_ck', sql`limit_cents is null or approved_cents is null or limit_cents <= approved_cents`),
}));

/** Revisão ou remanejamento do orçamento aprovado: versão numerada no ano, valores antes e depois, aprovação. O original nunca é apagado. */
export const budgetRevisions = pgTable('budget_revisions', {
  id: id(),
  tenantId: tenantId(),
  year: integer('year').notNull(),
  version: integer('version').notNull(),
  kind: text('kind').notNull(),
  status: text('status').notNull().default('pendente'),
  justification: text('justification').notNull(),
  items: jsonb('items').$type<{ lineId: string; code: string | null; costCenterId: string; accountId: string; beforeCents: number; afterCents: number }[]>().notNull(),
  requestedBy: uuid('requested_by').notNull().references(() => users.id),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('budget_revisions_uq').on(t.tenantId, t.year, t.version), kindCk: check('budget_revisions_kind_ck', inList('kind', ['revisao', 'remanejamento'])), statusCk: check('budget_revisions_status_ck', inList('status', ['pendente', 'aprovado', 'recusado'])) }));

/** Fechamento orçamentário por competência (mês): estados com governança e fotografia dos números ao fechar. */
export const budgetClosings = pgTable('budget_closings', {
  id: id(),
  tenantId: tenantId(),
  month: text('month').notNull(),
  status: text('status').notNull().default('aberto'),
  snapshot: jsonb('snapshot'),
  submittedBy: uuid('submitted_by').references(() => users.id),
  submittedAt: ts('submitted_at'),
  closedBy: uuid('closed_by').references(() => users.id),
  closedAt: ts('closed_at'),
  reopenedBy: uuid('reopened_by').references(() => users.id),
  reopenedAt: ts('reopened_at'),
  reopenReason: text('reopen_reason'),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('budget_closings_uq').on(t.tenantId, t.month), statusCk: check('budget_closings_status_ck', inList('status', ['aberto', 'em_conferencia', 'aguardando_validacao', 'fechado', 'reaberto'])) }));

/** Cada fechamento da competência (fase 5): fotografia e checklist imutáveis; reabrir anota na versão e não apaga. */
export const budgetClosingVersions = pgTable('budget_closing_versions', {
  id: id(),
  tenantId: tenantId(),
  closingId: uuid('closing_id').notNull().references(() => budgetClosings.id),
  month: text('month').notNull(),
  version: integer('version').notNull(),
  snapshot: jsonb('snapshot').notNull(),
  checklist: jsonb('checklist'),
  closedBy: uuid('closed_by').references(() => users.id),
  closedAt: ts('closed_at').notNull().defaultNow(),
  reopenedBy: uuid('reopened_by').references(() => users.id),
  reopenedAt: ts('reopened_at'),
  reopenReason: text('reopen_reason'),
}, (t) => ({ uq: uniqueIndex('budget_closing_versions_uq').on(t.closingId, t.version) }));

/** Relatório mensal por e-mail: um disparo por destinatário, com o conteúdo que ele pode ver, aprovação, tentativas e histórico. */
export const budgetReportDispatches = pgTable('budget_report_dispatches', {
  id: id(),
  tenantId: tenantId(),
  closingId: uuid('closing_id').notNull().references(() => budgetClosings.id),
  month: text('month').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id),
  email: text('email').notNull(),
  role: text('role').notNull(),
  costCenterIds: uuid('cost_center_ids').array().notNull().default(sql`'{}'::uuid[]`),
  subject: text('subject').notNull(),
  html: text('html').notNull(),
  status: text('status').notNull().default('aguardando_aprovacao'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: ts('approved_at'),
  sentAt: ts('sent_at'),
  emailMessageId: uuid('email_message_id'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('budget_report_dispatches_idx').on(t.tenantId, t.month), uq: uniqueIndex('budget_report_dispatches_uq').on(t.closingId, t.userId, t.createdAt), statusCk: check('budget_report_dispatches_status_ck', inList('status', ['aguardando_aprovacao', 'aprovado', 'enviado', 'falhou', 'cancelado'])), roleCk: check('budget_report_dispatches_role_ck', inList('role', ['responsavel', 'gestor', 'diretoria', 'financeiro'])) }));

/** Questionamento de quem aprova sobre um lançamento (ou consolidado por centro), com resposta do responsável. */
export const budgetQuestions = pgTable('budget_questions', {
  id: id(),
  tenantId: tenantId(),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  lineId: uuid('line_id').references(() => budgetLines.id),
  kind: text('kind').notNull(),
  message: text('message').notNull(),
  /** obrigatório: o lançamento não pode ser aprovado (nem em lote) enquanto estiver aberto */
  blocking: boolean('blocking').notNull().default(true),
  askedBy: uuid('asked_by').notNull().references(() => users.id),
  toUserId: uuid('to_user_id').references(() => users.id),
  status: text('status').notNull().default('aberto'),
  answer: text('answer'),
  answeredBy: uuid('answered_by').references(() => users.id),
  answeredAt: ts('answered_at'),
  resolvedBy: uuid('resolved_by').references(() => users.id),
  resolvedAt: ts('resolved_at'),
  createdAt: createdAt(),
}, (t) => ({ idx: index('budget_questions_idx').on(t.tenantId, t.lineId), statusCk: check('budget_questions_status_ck', inList('status', ['aberto', 'respondido', 'resolvido'])), kindCk: check('budget_questions_kind_ck', inList('kind', ['valor_unitario', 'quantidade', 'necessidade', 'documentos', 'outro'])) }));

/** Título a pagar (parcela) de um lançamento. external_id evita título duplicado (integração ou reenvio). */
export const budgetPayables = pgTable('budget_payables', {
  id: id(),
  tenantId: tenantId(),
  lineId: uuid('line_id').notNull().references(() => budgetLines.id),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  invoiceNumber: text('invoice_number'),
  installment: integer('installment').notNull().default(1),
  installments: integer('installments').notNull().default(1),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  competence: text('competence').notNull(),
  dueOn: date('due_on', { mode: 'string' }).notNull(),
  plannedPayOn: date('planned_pay_on', { mode: 'string' }),
  externalId: text('external_id'),
  status: text('status').notNull().default('aberto'),
  cancelReason: text('cancel_reason'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('budget_payables_idx').on(t.tenantId, t.lineId), extUq: uniqueIndex('budget_payables_ext_uq').on(t.tenantId, t.externalId), statusCk: check('budget_payables_status_ck', inList('status', ['aberto', 'cancelado'])), amountCk: check('budget_payables_amount_ck', sql`amount_cents > 0`) }));

/** Pagamento (ou estorno) confirmado pelo Financeiro. Só inclusão: estorno é um novo registro que aponta para o pagamento. */
export const budgetPayments = pgTable('budget_payments', {
  id: id(),
  tenantId: tenantId(),
  payableId: uuid('payable_id').notNull().references(() => budgetPayables.id),
  lineId: uuid('line_id').notNull().references(() => budgetLines.id),
  kind: text('kind').notNull().default('pagamento'),
  reversesId: uuid('reverses_id'),
  paidOn: date('paid_on', { mode: 'string' }).notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  interestCents: bigint('interest_cents', { mode: 'number' }).notNull().default(0),
  fineCents: bigint('fine_cents', { mode: 'number' }).notNull().default(0),
  discountCents: bigint('discount_cents', { mode: 'number' }).notNull().default(0),
  method: text('method'),
  reason: text('reason'),
  idempotencyKey: text('idempotency_key').notNull(),
  proofId: uuid('proof_id'),
  reconciledAt: ts('reconciled_at'),
  reconciledBy: uuid('reconciled_by').references(() => users.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('budget_payments_idx').on(t.tenantId, t.lineId), idemUq: uniqueIndex('budget_payments_idem_uq').on(t.tenantId, t.idempotencyKey), revUq: uniqueIndex('budget_payments_rev_uq').on(t.reversesId), kindCk: check('budget_payments_kind_ck', inList('kind', ['pagamento', 'estorno'])), amountCk: check('budget_payments_amount_ck', sql`amount_cents >= 0 and interest_cents >= 0 and fine_cents >= 0 and discount_cents >= 0`) }));

/** Documentos do lançamento: anexos do pedido, cotações, notas fiscais, comprovantes de entrega e de pagamento. */
export const budgetDocuments = pgTable('budget_documents', {
  id: id(),
  tenantId: tenantId(),
  lineId: uuid('line_id').references(() => budgetLines.id),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  /** o que o documento prova: item, gasto, pagamento ou compra */
  entity: text('entity').notNull().default('item'),
  entityId: uuid('entity_id'),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  /** nulo = arquivo guardado na própria despesa (budget_expenses.doc_data) ou exceção sem arquivo */
  data: bytea('data'),
  sha256: text('sha256'),
  version: integer('version').notNull().default(1),
  replacesId: uuid('replaces_id'),
  /** enviada, validada, recusada, substituida, excecao. O conteúdo não muda (gatilho no banco) */
  status: text('status').notNull().default('enviada'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  deletedAt: ts('deleted_at'),
}, (t) => ({ idx: index('budget_documents_idx').on(t.tenantId, t.lineId), kindCk: check('budget_documents_kind_ck', inList('kind', ['anexo', 'cotacao', 'pedido', 'nota_fiscal', 'entrega', 'comprovante', 'outro'])) }));

/** Política do orçamento (uma por empresa, versionada no histórico): alerta, bloqueio e reserva do Budget Guardião. */
export const budgetPolicies = pgTable('budget_policies', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  alertPct: integer('alert_pct'),
  blockPct: integer('block_pct'),
  reserveMode: text('reserve_mode').notNull().default('nenhuma'),
  globalReserveCents: bigint('global_reserve_cents', { mode: 'number' }),
  version: integer('version').notNull().default(1),
  /** relatório mensal por e-mail: enviar sozinho ao fechar e se precisa de aprovação antes */
  reportAutoSend: boolean('report_auto_send').notNull().default(false),
  reportRequireApproval: boolean('report_require_approval').notNull().default(true),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
}, () => ({ modeCk: check('budget_policies_mode_ck', inList('reserve_mode', ['nenhuma', 'global', 'centro', 'hibrida'])) }));

/** Budget Guardião: ajuste dentro do trimestre (até 15% com justificativa; acima, Diretoria). A decisão fica também no histórico (budget_events). */
export const budgetAdjustments = pgTable('budget_adjustments', {
  id: id(),
  tenantId: tenantId(),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  year: integer('year').notNull(),
  quarter: integer('quarter').notNull(),
  accountId: uuid('account_id').notNull().references(() => budgetAccounts.id),
  month: text('month').notNull(),
  deltaCents: bigint('delta_cents', { mode: 'number' }).notNull(),
  justification: text('justification').notNull(),
  pct: doublePrecision('pct'),
  status: text('status').notNull(),
  /** guardiao (muda o total do centro; Gerência pede, Diretoria aprova) ou remanejamento (move saldo entre contas do centro; só a Gerência) */
  kind: text('kind').notNull().default('guardiao'),
  /** remanejamento: liga a saída e a entrada */
  transferId: uuid('transfer_id'),
  /** excedente pedido por um lançamento (Budget Guardião) */
  lineId: uuid('line_id'),
  fromReserve: text('from_reserve'),
  requestedBy: uuid('requested_by').references(() => users.id),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: createdAt(),
}, (t) => ({ idx: index('budget_adjustments_idx').on(t.tenantId, t.costCenterId, t.year, t.quarter), statusCk: check('budget_adjustments_status_ck', inList('status', ['registrado', 'pendente', 'aprovado', 'recusado'])) }));

/** Gasto realizado (consumo do orçamento), com comprovante. Cancelamento exige motivo e fica registrado. */
export const budgetExpenses = pgTable('budget_expenses', {
  id: id(),
  tenantId: tenantId(),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  accountId: uuid('account_id').notNull().references(() => budgetAccounts.id),
  lineId: uuid('line_id').references(() => budgetLines.id),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  description: text('description').notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  supplierId: uuid('supplier_id'),
  paymentMethod: text('payment_method'),
  financeCheck: boolean('finance_check').notNull().default(false),
  docName: text('doc_name'),
  docMime: text('doc_mime'),
  docSize: integer('doc_size'),
  docData: bytea('doc_data'),
  resourceId: uuid('resource_id'),
  assetId: uuid('asset_id'),
  purchaseId: uuid('purchase_id'),
  /** número da nota como digitado, e a forma comparável (sem pontos nem zeros à esquerda) */
  invoiceNumber: text('invoice_number'),
  invoiceKey: text('invoice_key'),
  idempotencyKey: text('idempotency_key'),
  status: text('status').notNull().default('valido'),
  cancelReason: text('cancel_reason'),
  cancelledAt: ts('cancelled_at'),
  cancelledBy: uuid('cancelled_by').references(() => users.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('budget_expenses_idx').on(t.tenantId, t.costCenterId, t.occurredOn), statusCk: check('budget_expenses_status_ck', inList('status', ['valido', 'cancelado'])), amountCk: check('budget_expenses_amount_ck', sql`amount_cents > 0`) }));

/** Revisão mensal: justificativa de desvio por categoria (append-only; vale a última). */
export const budgetReviews = pgTable('budget_reviews', {
  id: id(),
  tenantId: tenantId(),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  month: text('month').notNull(),
  accountId: uuid('account_id').notNull().references(() => budgetAccounts.id),
  plannedCents: bigint('planned_cents', { mode: 'number' }).notNull(),
  realizedCents: bigint('realized_cents', { mode: 'number' }).notNull(),
  justification: text('justification').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('budget_reviews_idx').on(t.tenantId, t.costCenterId, t.month) }));

/** Histórico do módulo (append-only): tudo o que foi planejado, aprovado, ajustado e gasto, para reportar à Diretoria. */
export const budgetEvents = pgTable('budget_events', {
  id: id(),
  tenantId: tenantId(),
  costCenterId: uuid('cost_center_id'),
  entity: text('entity').notNull(),
  entityId: uuid('entity_id'),
  action: text('action').notNull(),
  summary: text('summary').notNull(),
  /** campo, antes, depois e justificativa (auditoria do lançamento) */
  data: jsonb('data'),
  actorId: uuid('actor_id').references(() => users.id),
  /** papel da pessoa no orçamento na hora do fato e a requisição que o gerou */
  actorRole: text('actor_role'),
  requestId: text('request_id'),
  createdAt: createdAt(),
}, (t) => ({ idx: index('budget_events_idx').on(t.tenantId, t.createdAt), entIdx: index('budget_events_ent_idx').on(t.entity, t.entityId) }));

export const suppliers = pgTable('suppliers', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  document: text('document'),
  category: text('category'),
  email: text('email'),
  phone: text('phone'),
  notes: text('notes'),
  /** vantagens e condições comerciais (prazo de pagamento, frete, garantia, atendimento): o que a equipe registra */
  advantages: text('advantages'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ idx: index('suppliers_idx').on(t.tenantId, t.name) }));

/** Ferramentas e equipamentos do comercial (patrimônio), com responsável e depreciação linear. */
export const resourceAssets = pgTable('resource_assets', {
  id: id(),
  tenantId: tenantId(),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  accountId: uuid('account_id').references(() => budgetAccounts.id),
  name: text('name').notNull(),
  tag: text('tag'),
  serial: text('serial'),
  category: text('category').notNull().default('outro'),
  holderId: uuid('holder_id').references(() => users.id),
  supplierId: uuid('supplier_id'),
  acquiredOn: date('acquired_on', { mode: 'string' }).notNull(),
  valueCents: bigint('value_cents', { mode: 'number' }).notNull(),
  usefulLifeMonths: integer('useful_life_months'),
  status: text('status').notNull().default('em_uso'),
  notes: text('notes'),
  expenseId: uuid('expense_id'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ idx: index('resource_assets_idx').on(t.tenantId, t.costCenterId), statusCk: check('resource_assets_status_ck', inList('status', ['em_uso', 'estoque', 'manutencao', 'baixado'])) }));

/** Softwares e licenças, contratos de serviço e assinaturas. Credenciais ficam só no cofre (Vault): aqui, a referência. */
export const resourceContracts = pgTable('resource_contracts', {
  id: id(),
  tenantId: tenantId(),
  kind: text('kind').notNull(),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  accountId: uuid('account_id').references(() => budgetAccounts.id),
  supplierId: uuid('supplier_id'),
  name: text('name').notNull(),
  object: text('object'),
  seats: integer('seats'),
  currency: text('currency').notNull().default('BRL'),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  fxRate: doublePrecision('fx_rate'),
  period: text('period').notNull().default('mensal'),
  startOn: date('start_on', { mode: 'string' }).notNull(),
  endOn: date('end_on', { mode: 'string' }),
  renewalOn: date('renewal_on', { mode: 'string' }),
  paymentDay: integer('payment_day'),
  paymentMethod: text('payment_method'),
  vaultRegistered: boolean('vault_registered').notNull().default(false),
  vaultRef: text('vault_ref'),
  ownerId: uuid('owner_id').references(() => users.id),
  legalReviewed: boolean('legal_reviewed').notNull().default(false),
  directorSigned: boolean('director_signed').notNull().default(false),
  status: text('status').notNull().default('ativo'),
  reviewOn: date('review_on', { mode: 'string' }),
  notes: text('notes'),
  cancelReason: text('cancel_reason'),
  cancelledAt: ts('cancelled_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  idx: index('resource_contracts_idx').on(t.tenantId, t.kind, t.costCenterId),
  kindCk: check('resource_contracts_kind_ck', inList('kind', ['software', 'contrato', 'assinatura'])),
  statusCk: check('resource_contracts_status_ck', inList('status', ['ativo', 'suspenso', 'cancelado'])),
  curCk: check('resource_contracts_currency_ck', inList('currency', ['BRL', 'USD'])),
  periodCk: check('resource_contracts_period_ck', inList('period', ['mensal', 'trimestral', 'anual', 'unico'])),
}));

/** Compras: bens de consumo (Compras cota) ou específicas/grande escala (negociação, Jurídico e assinatura da Diretoria). */
export const purchaseRequests = pgTable('purchase_requests', {
  id: id(),
  tenantId: tenantId(),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  accountId: uuid('account_id').references(() => budgetAccounts.id),
  lineId: uuid('line_id').references(() => budgetLines.id),
  title: text('title').notNull(),
  specification: text('specification').notNull(),
  kind: text('kind').notNull().default('consumo'),
  estimatedCents: bigint('estimated_cents', { mode: 'number' }).notNull(),
  neededBy: date('needed_by', { mode: 'string' }),
  quotes: jsonb('quotes').$type<{ supplier: string; amountCents: number; deliveryDays: number | null; note: string | null; chosen: boolean }[]>().notNull().default([]),
  supplierId: uuid('supplier_id'),
  status: text('status').notNull().default('solicitado'),
  financeCheck: boolean('finance_check').notNull().default(false),
  legalReview: boolean('legal_review').notNull().default(false),
  directorSigned: boolean('director_signed').notNull().default(false),
  directorRelease: text('director_release'),
  expenseId: uuid('expense_id'),
  /** Pedido aberto a partir de uma play ABM do trimestre (dimensão analítica; não muda o fluxo da compra). */
  quarterPlayId: uuid('quarter_play_id'),
  requestedBy: uuid('requested_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  idx: index('purchase_requests_idx').on(t.tenantId, t.costCenterId, t.status),
  kindCk: check('purchase_requests_kind_ck', inList('kind', ['consumo', 'especifica'])),
  statusCk: check('purchase_requests_status_ck', inList('status', ['solicitado', 'em_cotacao', 'aprovado', 'comprado', 'recebido', 'cancelado'])),
}));

/** Reserva de saldo da compra aprovada: consome com as despesas da compra; ao encerrar ou cancelar, o resto volta ao disponível. */
export const budgetReservations = pgTable('budget_reservations', {
  id: id(),
  tenantId: tenantId(),
  purchaseId: uuid('purchase_id').notNull().references(() => purchaseRequests.id),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id),
  accountId: uuid('account_id').notNull().references(() => budgetAccounts.id),
  month: text('month').notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  status: text('status').notNull().default('ativa'),
  closeReason: text('close_reason'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  closedBy: uuid('closed_by').references(() => users.id),
  closedAt: ts('closed_at'),
}, (t) => ({ purchaseUq: uniqueIndex('budget_reservations_purchase_uq').on(t.purchaseId), statusCk: check('budget_reservations_status_ck', inList('status', ['ativa', 'encerrada', 'cancelada'])) }));

/** Conferências da compra (só inclusão): quem conferiu, com que papel e sobre qual valor. */
export const purchaseChecks = pgTable('purchase_checks', {
  id: id(),
  tenantId: tenantId(),
  purchaseId: uuid('purchase_id').notNull().references(() => purchaseRequests.id),
  kind: text('kind').notNull(),
  decision: text('decision').notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  note: text('note'),
  role: text('role'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: ts('created_at').notNull().default(sql`clock_timestamp()`),
}, (t) => ({ idx: index('purchase_checks_idx').on(t.purchaseId, t.createdAt) }));

// ------------------------------------------------------------------ viabilidade econômica (motor financeiro)
/** Entradas e o último resultado da viabilidade econômica de cada oportunidade. */
export const opportunityEconomics = pgTable('opportunity_economics', {
  opportunityId: uuid('opportunity_id').primaryKey().references(() => opportunities.id),
  tenantId: tenantId(),
  input: jsonb('input').$type<Record<string, unknown>>().notNull(),
  result: jsonb('result').$type<Record<string, unknown>>().notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: updatedAt(),
});
/** Fotografia auditável de cada cálculo salvo (append-only): entradas, parâmetros, tributos e avisos da época. */
export const opportunityEconomicsSnapshots = pgTable('opportunity_economics_snapshots', {
  id: id(),
  tenantId: tenantId(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  input: jsonb('input').$type<Record<string, unknown>>().notNull(),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull(),
  result: jsonb('result').$type<Record<string, unknown>>().notNull(),
  reason: text('reason').notNull().default('salvo'),
  /** Versão do motor, versão dos parâmetros e SHA-256 do conteúdo (entradas, parâmetros, resultado): prova de que o cálculo não mudou. Nulos = cálculos anteriores, não verificados. */
  engineVersion: text('engine_version'),
  settingsVersionId: uuid('settings_version_id'),
  sha256: text('sha256'),
  actorId: uuid('actor_id'),
  createdAt: createdAt(),
}, (t) => ({ oppIdx: index('opp_econ_snap_idx').on(t.opportunityId, t.createdAt) }));

/**
 * Parâmetros do motor financeiro com vigência (append-only): vale a versão de maior "valid_from" até hoje.
 * Margem mínima, TMA, comissão padrão, glosa por segmento, contingências e payback máximo. Sem versão = não calcula.
 */
export const econSettingsVersions = pgTable('econ_settings_versions', {
  id: id(),
  tenantId: tenantId(),
  values: jsonb('values').$type<Record<string, unknown>>().notNull(),
  validFrom: date('valid_from').notNull(),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({ idx: index('econ_settings_versions_idx').on(t.tenantId, t.validFrom, t.createdAt) }));

/**
 * Envelope fiscal por vigência (Reforma Tributária): DRE (alíquota efetiva sobre o lucro) e retenções na fonte de
 * cada empresa (filial) por ano — Filiais → Documentos fiscais. Os tributos da nota ficam nos documentos, por ano.
 * Append-only: cada publicação é uma nova linha e vale a mais recente de cada (filial, ano).
 */
export const fiscalEnvelopes = pgTable('fiscal_envelopes', {
  id: id(),
  tenantId: tenantId(),
  branchId: uuid('branch_id').notNull().references(() => salesBranches.id),
  year: integer('year').notNull(),
  values: jsonb('values').$type<Record<string, unknown>>().notNull(),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({
  idx: index('fiscal_envelopes_idx').on(t.tenantId, t.branchId, t.year, t.createdAt),
  yearCk: check('fiscal_envelopes_year_ck', sql`year between 2020 and 2100`),
}));

/** Versões dos tributos de cada documento fiscal (append-only): cada mudança gera a próxima; o cálculo guarda a versão usada. */
export const fiscalDocVersions = pgTable('fiscal_doc_versions', {
  id: id(),
  tenantId: tenantId(),
  docId: uuid('doc_id').notNull().references(() => fiscalDocTypes.id),
  version: integer('version').notNull(),
  taxes: jsonb('taxes').$type<Record<string, unknown>[]>().notNull(),
  /** ano de vigência dos tributos desta versão (null = cadastro sem ano) */
  year: integer('year'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('fiscal_doc_versions_uq').on(t.docId, t.version) }));

/** Catálogo de custos da viabilidade: materiais e equipamentos (investimento) e custos recorrentes (mensal). */
export const costItems = pgTable('cost_items', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  unit: text('unit').notNull().default('un'),
  /** "Impacta o quê?" (material, serviço, custo operacional, entrega, taxa fixa de venda): o motor aprende pela descrição + unidade */
  impact: text('impact'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  /** chave do item: descrição + unidade (mesma descrição em outra unidade é outro item) */
  uq: uniqueIndex('cost_items_uq').on(t.tenantId, t.kind, sql`lower(${t.name})`, sql`lower(${t.unit})`),
  impactCk: check('cost_items_impact_ck', sql`impact is null or impact in ('material','servico','operacional','entrega','taxa_venda','parceiro')`),
  kindCk: check('cost_items_kind_ck', inList('kind', ['investimento', 'mensal'])),
}));

/** Preço de custo do item do catálogo com vigência (append-only): vale o de maior vigência até a data. */
export const costItemPrices = pgTable('cost_item_prices', {
  id: id(),
  tenantId: tenantId(),
  itemId: uuid('item_id').notNull().references(() => costItems.id),
  unitCents: bigint('unit_cents', { mode: 'number' }).notNull(),
  validFrom: date('valid_from').notNull(),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({ idx: index('cost_item_prices_idx').on(t.itemId, t.validFrom, t.createdAt) }));

/** Decisão da viabilidade (append-only), presa à fotografia analisada: enviada → aprovada ou devolvida (com motivo). */
export const opportunityEconDecisions = pgTable('opportunity_econ_decisions', {
  id: id(),
  tenantId: tenantId(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  snapshotId: uuid('snapshot_id').notNull().references(() => opportunityEconomicsSnapshots.id),
  action: text('action').notNull(),
  reason: text('reason'),
  actorId: uuid('actor_id'),
  createdAt: createdAt(),
}, (t) => ({
  oppIdx: index('opp_econ_decision_idx').on(t.opportunityId, t.createdAt),
  actionCk: check('opp_econ_decision_action_ck', inList('action', ['enviada', 'aprovada', 'devolvida'])),
}));

// --------------------------------------------------------------- Financial Studio (fórmulas do motor financeiro)

/** Fórmula personalizada criada pela diretoria (as do sistema ficam no código, em packages/domain/src/financeModel.ts). */
export const financialFormulas = pgTable('financial_formulas', {
  id: id(),
  tenantId: tenantId(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  category: text('category').notNull().default('personalizadas'),
  unit: text('unit').notNull(),
  description: text('description'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('financial_formulas_uq').on(t.tenantId, t.code) }));

/**
 * Versão de uma fórmula (do sistema ou personalizada): rascunho → simulada → em validação → validada → aprovada → publicada
 * (ou devolvida para ajuste). Só rascunho, simulada e devolvida mudam; publicada nunca é sobrescrita (vale pela vigência).
 */
export const financialFormulaVersions = pgTable('financial_formula_versions', {
  id: id(),
  tenantId: tenantId(),
  code: text('code').notNull(),
  version: integer('version').notNull(),
  expression: text('expression').notNull(),
  status: text('status').notNull().default('rascunho'),
  justification: text('justification'),
  /** variáveis e fórmulas que a expressão usa (grafo de dependências) */
  refs: text('refs').array().notNull().default(sql`'{}'::text[]`),
  baseVersionId: uuid('base_version_id'),
  restoredFromId: uuid('restored_from_id'),
  /** última simulação: resultado anterior e novo, indicadores impactados e efeito na viabilidade */
  simulation: jsonb('simulation').$type<Record<string, unknown>>(),
  validFrom: date('valid_from'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  submittedBy: uuid('submitted_by'), submittedAt: ts('submitted_at'),
  validatedBy: uuid('validated_by'), validatedAt: ts('validated_at'),
  approvedBy: uuid('approved_by'), approvedAt: ts('approved_at'),
  publishedBy: uuid('published_by'), publishedAt: ts('published_at'),
}, (t) => ({
  uq: uniqueIndex('financial_formula_versions_uq').on(t.tenantId, t.code, t.version),
  idx: index('financial_formula_versions_idx').on(t.tenantId, t.code, t.status),
  statusCk: check('financial_formula_versions_status_ck', inList('status', ['rascunho', 'simulada', 'em_validacao', 'validada', 'aprovada', 'publicada', 'devolvida'])),
}));

/** Histórico da governança das fórmulas (append-only): criação, simulação, envio, validação, aprovação, publicação, devolução e restauração. */
export const financialFormulaEvents = pgTable('financial_formula_events', {
  id: id(),
  tenantId: tenantId(),
  versionId: uuid('version_id').notNull().references(() => financialFormulaVersions.id),
  code: text('code').notNull(),
  action: text('action').notNull(),
  note: text('note'),
  actorId: uuid('actor_id'),
  createdAt: createdAt(),
}, (t) => ({ idx: index('financial_formula_events_idx').on(t.tenantId, t.code, t.createdAt) }));

// ---------------------------------------------------------------- Gestão de Times → Férias
/** Regras de férias da empresa (versões append-only; vale a de maior versão). */
export const vacationSettings = pgTable('vacation_settings', {
  id: id(),
  tenantId: tenantId(),
  version: integer('version').notNull(),
  config: jsonb('config').$type<Record<string, unknown>>().notNull(),
  note: text('note').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('vacation_settings_uq').on(t.tenantId, t.version) }));

/** Admissão da pessoa (base dos períodos aquisitivos). */
export const vacationPeople = pgTable('vacation_people', {
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  admissionDate: date('admission_date', { mode: 'string' }).notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.userId] }) }));

/** Blocos de férias: sugerida (automática) → programada (confirmada pela liderança); cancelada fica guardada. Histórico em governance_events (entity = 'ferias'). */
export const vacations = pgTable('vacations', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** início do período aquisitivo a que o bloco pertence */
  periodStart: date('period_start', { mode: 'string' }).notNull(),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  days: integer('days').notNull(),
  status: text('status').notNull().default('sugerida'),
  source: text('source').notNull().default('manual'),
  note: text('note'),
  /** aviso de N dias antes já enviado (pessoa e liderança) */
  alertedAt: ts('alerted_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  idx: index('vacations_tenant_idx').on(t.tenantId, t.startDate),
  statusCk: check('vacations_status_ck', sql`status in ('sugerida','programada','cancelada')`),
  daysCk: check('vacations_days_ck', sql`days between 1 and 60`),
}));

// ---------------------------------------------------------------- Gestão de Times → Gamificação colaborativa
/**
 * Regras da gamificação (pontos por evento, pesos por hierarquia, faixas de dispersão, níveis) — versões append-only.
 * Cada versão nasce proposta; só vale depois de aprovada (por quem administra e não propôs). Vale a aprovada mais recente.
 */
export const gamificationSettings = pgTable('gamification_settings', {
  id: id(),
  tenantId: tenantId(),
  version: integer('version').notNull(),
  config: jsonb('config').$type<Record<string, unknown>>().notNull(),
  note: text('note').notNull(),
  status: text('status').notNull().default('proposta'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('gamification_settings_uq').on(t.tenantId, t.version),
  statusCk: check('gamification_settings_status_ck', sql`status in ('proposta','aprovada','recusada')`),
}));

// ---------------------------------------------------------------- Marketing → Brindes
export const giftKitCategories = pgTable('gift_kit_categories', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('gift_kit_categories_uq').on(t.tenantId, t.name) }));

/** Item de brinde: custo por unidade (médio ponderado pelas entradas) e estoque atual (os movimentos guardam o histórico). */
export const giftItems = pgTable('gift_items', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  unitCostCents: integer('unit_cost_cents').notNull().default(0),
  stock: integer('stock').notNull().default(0),
  minStock: integer('min_stock').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('gift_items_uq').on(t.tenantId, t.name), stockCk: check('gift_items_stock_ck', sql`${t.stock} >= 0`) }));

export const giftKits = pgTable('gift_kits', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  categoryId: uuid('category_id').references(() => giftKitCategories.id),
  items: jsonb('items').$type<{ itemId: string; qty: number }[]>().notNull().default(sql`'[]'::jsonb`),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('gift_kits_uq').on(t.tenantId, t.name) }));

/** Envio para a conta (e stakeholders que receberam): itens e custos congelados no dia. Cancelar devolve ao estoque; nada é apagado. */
export const giftDeliveries = pgTable('gift_deliveries', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').references(() => contacts.id),
  /** para que foi: relacionamento com a conta, ABM, oportunidade, campanha, evento ou ação institucional */
  purpose: text('purpose').notNull().default('relacionamento'),
  opportunityId: uuid('opportunity_id').references(() => opportunities.id),
  campaignId: uuid('campaign_id').references(() => campaigns.id),
  eventName: text('event_name'),
  kitId: uuid('kit_id').references(() => giftKits.id),
  kitName: text('kit_name'),
  categoryName: text('category_name'),
  kits: integer('kits').notNull().default(0),
  items: jsonb('items').$type<{ itemId: string; name: string; qty: number; unitCostCents: number }[]>().notNull(),
  totalCents: integer('total_cents').notNull(),
  stakeholderIds: uuid('stakeholder_ids').array().notNull().default(sql`'{}'::uuid[]`),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  cancelledAt: ts('cancelled_at'),
  cancelledBy: uuid('cancelled_by').references(() => users.id),
  cancelReason: text('cancel_reason'),
}, (t) => ({ idx: index('gift_deliveries_idx').on(t.tenantId, t.contactId, t.occurredOn), purposeCk: check('gift_deliveries_purpose_ck', inList('purpose', ['relacionamento', 'abm', 'oportunidade', 'campanha', 'evento', 'institucional'])), targetCk: check('gift_deliveries_target_ck', sql`contact_id is not null or purpose in ('campanha', 'evento', 'institucional')`) }));

/** Movimentos de estoque (append-only): entrada (compra, com fornecedor e custo), saída (envio), devolução (envio cancelado) e ajuste. */
export const giftMovements = pgTable('gift_movements', {
  id: id(),
  tenantId: tenantId(),
  itemId: uuid('item_id').notNull().references(() => giftItems.id),
  kind: text('kind').notNull(),
  qty: integer('qty').notNull(),
  unitCostCents: integer('unit_cost_cents').notNull(),
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  deliveryId: uuid('delivery_id').references(() => giftDeliveries.id),
  /** recebimento de uma compra planejada no orçamento (não gera despesa nova: a despesa é a do lançamento) */
  lineId: uuid('line_id').references(() => budgetLines.id),
  note: text('note'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('gift_movements_idx').on(t.tenantId, t.itemId, t.createdAt), kindCk: check('gift_movements_kind_ck', inList('kind', ['entrada', 'saida', 'devolucao', 'ajuste'])) }));

// ---------------------------------------------------------------- Pedido de Apoio
/** Pedido de apoio ao time (grupo) ou a um colega, ligado (opcionalmente) ao item onde a pessoa estava. Histórico em support_request_events. */
export const supportRequests = pgTable('support_requests', {
  id: id(),
  tenantId: tenantId(),
  requesterId: uuid('requester_id').notNull().references(() => users.id),
  teamId: uuid('team_id').references(() => teams.id),
  targetUserId: uuid('target_user_id').references(() => users.id),
  title: text('title').notNull(),
  description: text('description'),
  dueOn: date('due_on', { mode: 'string' }),
  entityType: text('entity_type'),
  entityId: uuid('entity_id'),
  entityLabel: text('entity_label'),
  /** pontos da tarefa (jornada) ligada, congelados na abertura; sem tarefa com pontos: null (vale a base) */
  taskPoints: integer('task_points'),
  status: text('status').notNull().default('aberto'),
  helperId: uuid('helper_id').references(() => users.id),
  acceptedAt: ts('accepted_at'),
  doneAt: ts('done_at'),
  doneNote: text('done_note'),
  confirmedAt: ts('confirmed_at'),
  confirmedOn: date('confirmed_on', { mode: 'string' }),
  cancelledAt: ts('cancelled_at'),
  cancelReason: text('cancel_reason'),
  createdAt: createdAt(),
}, (t) => ({
  idx: index('support_requests_idx').on(t.tenantId, t.status),
  statusCk: check('support_requests_status_ck', inList('status', ['aberto', 'assumido', 'atendido', 'confirmado', 'cancelado'])),
  targetCk: check('support_requests_target_ck', sql`(${t.teamId} is not null) <> (${t.targetUserId} is not null)`),
}));

export const supportRequestEvents = pgTable('support_request_events', {
  id: id(),
  tenantId: tenantId(),
  requestId: uuid('request_id').notNull().references(() => supportRequests.id),
  type: text('type').notNull(),
  note: text('note'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('support_request_events_idx').on(t.requestId, t.createdAt) }));

/**
 * Setores da Gestão de Contratos por empresa: os do sistema (renomeáveis; os que têm etapas do processo não podem ser excluídos)
 * e os criados pela empresa. Sem linha = setor do sistema com o nome padrão.
 */
export const contractSectors = pgTable('contract_sectors', {
  id: id(),
  tenantId: tenantId(),
  key: text('key').notNull(),
  label: text('label').notNull(),
  system: boolean('system').notNull().default(false),
  deletedAt: ts('deleted_at'),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('contract_sectors_uq').on(t.tenantId, t.key) }));

// ---------------------------------------------------------------- Central de Playbooks
/** Categorias da biblioteca (prefixo do código, ícone, alçada de aprovação). */
export const playbookCategories = pgTable('playbook_categories', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  prefix: text('prefix').notNull(),
  icon: text('icon').notNull().default('book'),
  description: text('description'),
  approval: jsonb('approval').$type<{ gerencia: boolean; diretoria: boolean }>().notNull().default(sql`'{"gerencia":true,"diretoria":true}'::jsonb`),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('playbook_categories_uq').on(t.tenantId, t.name) }));

export const playbookSettings = pgTable('playbook_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  codePattern: text('code_pattern').notNull().default('{CAT}-PB-{NUM}'),
  alertDays: integer('alert_days').array().notNull().default(sql`'{30,15,7,0}'::int[]`),
  updatedAt: updatedAt(),
});

/** Playbook: identidade (código, categoria, dono) e o retrato da versão vigente (para busca e permissão). */
export const playbooks = pgTable('playbooks', {
  id: id(),
  tenantId: tenantId(),
  code: text('code').notNull(),
  categoryId: uuid('category_id').notNull().references(() => playbookCategories.id),
  title: text('title').notNull(),
  description: text('description'),
  ownerTeamId: uuid('owner_team_id').references(() => teams.id),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  maintainerId: uuid('maintainer_id').references(() => users.id),
  visibility: text('visibility').notNull().default('corporativo'),
  teamIds: uuid('team_ids').array().notNull().default(sql`'{}'::uuid[]`),
  costCenterIds: uuid('cost_center_ids').array().notNull().default(sql`'{}'::uuid[]`),
  profiles: text('profiles').array().notNull().default(sql`'{}'::text[]`),
  userIds: uuid('user_ids').array().notNull().default(sql`'{}'::uuid[]`),
  reviewPeriod: text('review_period').notNull().default('anual'),
  reviewCustomDays: integer('review_custom_days'),
  lastReviewOn: date('last_review_on', { mode: 'string' }),
  nextReviewOn: date('next_review_on', { mode: 'string' }),
  requiresAck: boolean('requires_ack').notNull().default(false),
  status: text('status').notNull().default('ativo'),
  suspendedReason: text('suspended_reason'),
  suspendedBy: uuid('suspended_by').references(() => users.id),
  suspendedAt: ts('suspended_at'),
  currentVersionId: uuid('current_version_id'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('playbooks_code_uq').on(t.tenantId, t.code), statusCk: check('playbooks_status_ck', inList('status', ['ativo', 'suspenso'])) }));

/** Versões: rascunho editável; a partir do envio o conteúdo trava; publicada é imutável. Metadados (título, público, revisão) viajam com a versão. */
export const playbookVersions = pgTable('playbook_versions', {
  id: id(),
  tenantId: tenantId(),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  number: text('number').notNull(),
  status: text('status').notNull().default('rascunho'),
  meta: jsonb('meta').$type<Record<string, unknown>>().notNull(),
  content: jsonb('content').$type<{ blocks: unknown[] }>().notNull(),
  searchText: text('search_text').notNull().default(''),
  changeSummary: text('change_summary'),
  relevant: boolean('relevant').notNull().default(false),
  stages: text('stages').array().notNull().default(sql`'{}'::text[]`),
  basedOnVersionId: uuid('based_on_version_id'),
  authorId: uuid('author_id').references(() => users.id),
  submittedAt: ts('submitted_at'),
  submittedBy: uuid('submitted_by').references(() => users.id),
  managerApprovedBy: uuid('manager_approved_by').references(() => users.id),
  managerApprovedAt: ts('manager_approved_at'),
  directorApprovedBy: uuid('director_approved_by').references(() => users.id),
  directorApprovedAt: ts('director_approved_at'),
  effectiveFrom: date('effective_from', { mode: 'string' }),
  publishedAt: ts('published_at'),
  validTo: ts('valid_to'),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  idx: index('playbook_versions_idx').on(t.playbookId, t.status),
  statusCk: check('playbook_versions_status_ck', inList('status', ['rascunho', 'revisao_gerencia', 'homologacao_diretoria', 'aprovada', 'vigente', 'encerrada', 'rejeitada', 'descartada'])),
  oneLive: uniqueIndex('playbook_versions_one_live').on(t.playbookId).where(sql`status = 'vigente'`),
  oneOpen: uniqueIndex('playbook_versions_one_open').on(t.playbookId).where(sql`status in ('rascunho','revisao_gerencia','homologacao_diretoria','aprovada')`),
}));

/** Decisões e comentários do fluxo (append-only). */
export const playbookDecisions = pgTable('playbook_decisions', {
  id: id(),
  tenantId: tenantId(),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  versionId: uuid('version_id').notNull().references(() => playbookVersions.id),
  stage: text('stage').notNull(),
  decision: text('decision').notNull(),
  note: text('note'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('playbook_decisions_idx').on(t.versionId) }));

/** Histórico do playbook (criação, edição, envio, decisões, publicação, suspensão, revisões, alertas). */
export const playbookEvents = pgTable('playbook_events', {
  id: id(),
  tenantId: tenantId(),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  versionId: uuid('version_id'),
  type: text('type').notNull(),
  note: text('note'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('playbook_events_idx').on(t.playbookId, t.createdAt) }));

export const playbookFiles = pgTable('playbook_files', {
  id: id(),
  tenantId: tenantId(),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  data: bytea('data').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
});

export const playbookFavorites = pgTable('playbook_favorites', {
  userId: uuid('user_id').notNull().references(() => users.id),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  createdAt: createdAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.playbookId] }) }));

/** Leitura: visualizações e progresso (abrir não é ciência). */
export const playbookReads = pgTable('playbook_reads', {
  userId: uuid('user_id').notNull().references(() => users.id),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  versionId: uuid('version_id').notNull(),
  views: integer('views').notNull().default(1),
  progress: jsonb('progress').$type<{ section?: string | null; checks?: string[]; done?: string[] }>().notNull().default(sql`'{}'::jsonb`),
  firstAt: createdAt(),
  lastAt: ts('last_at').notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.playbookId] }) }));

/** Ciência por versão (append-only). */
export const playbookAcks = pgTable('playbook_acks', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  versionId: uuid('version_id').notNull().references(() => playbookVersions.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('playbook_acks_uq').on(t.userId, t.versionId) }));

export const playbookSuggestions = pgTable('playbook_suggestions', {
  id: id(),
  tenantId: tenantId(),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  versionId: uuid('version_id').references(() => playbookVersions.id),
  authorId: uuid('author_id').notNull().references(() => users.id),
  kind: text('kind').notNull().default('melhoria'),
  description: text('description').notNull(),
  excerpt: text('excerpt'),
  reason: text('reason'),
  fileId: uuid('file_id').references(() => playbookFiles.id),
  status: text('status').notNull().default('recebida'),
  response: text('response'),
  decidedBy: uuid('decided_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ statusCk: check('playbook_suggestions_status_ck', inList('status', ['recebida', 'em_analise', 'aceita', 'rejeitada', 'incorporada'])) }));

/** Alertas de revisão já enviados (um por playbook, data de revisão e antecedência). */
export const playbookAlerts = pgTable('playbook_alerts', {
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  dueOn: date('due_on', { mode: 'string' }).notNull(),
  days: integer('days').notNull(),
  createdAt: createdAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.playbookId, t.dueOn, t.days] }) }));

export const playbookTemplates = pgTable('playbook_templates', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  description: text('description'),
  content: jsonb('content').$type<{ blocks: unknown[] }>().notNull(),
  system: boolean('system').notNull().default(false),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('playbook_templates_uq').on(t.tenantId, t.name) }));

// ------------------------------------------------------------------ Data Import Engine (infraestrutura administrativa, separada do CRM)
/** Fontes de dados. Credenciais cifradas (AES-256-GCM) ficam aqui, nunca nos modelos. */
export const importConnectors = pgTable('import_connectors', {
  id: id(),
  tenantId: tenantId(),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
  secrets: jsonb('secrets').$type<Record<string, string>>().notNull().default({}),
  status: text('status').notNull().default('nao_testado'),
  lastTestAt: ts('last_test_at'),
  lastTestResult: text('last_test_result'),
  archivedAt: ts('archived_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  kindCk: check('import_connectors_kind_ck', inList('kind', ['rdstation_crm', 'csv'])),
  statusCk: check('import_connectors_status_ck', inList('status', ['nao_testado', 'ok', 'falhou'])),
  nameUq: uniqueIndex('import_connectors_name_uq').on(t.tenantId, t.name),
}));
/** Arquivos enviados a um conector CSV (cada arquivo = uma entidade de origem). */
export const importSourceFiles = pgTable('import_source_files', {
  id: id(),
  tenantId: tenantId(),
  connectorId: uuid('connector_id').notNull().references(() => importConnectors.id),
  entity: text('entity').notNull(),
  name: text('name').notNull(),
  idColumn: text('id_column'),
  content: text('content').notNull(),
  rows: integer('rows').notNull(),
  uploadedBy: uuid('uploaded_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('import_source_files_uq').on(t.connectorId, t.entity) }));

/** Biblioteca permanente de modelos. A lógica fica nas versões (imutáveis depois de usadas). */
export const importTemplates = pgTable('import_templates', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  description: text('description'),
  source: text('source').notNull(),
  connectorId: uuid('connector_id').references(() => importConnectors.id),
  currentVersionId: uuid('current_version_id'),
  archivedAt: ts('archived_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ nameUq: uniqueIndex('import_templates_name_uq').on(t.tenantId, t.name) }));
export const importTemplateVersions = pgTable('import_template_versions', {
  id: id(),
  tenantId: tenantId(),
  templateId: uuid('template_id').notNull().references(() => importTemplates.id),
  number: text('number').notNull(),
  config: jsonb('config').$type<import('@isp/domain').ImportConfig>().notNull(),
  justification: text('justification').notNull(),
  /** rascunho (editável) → aprovada (usável em execução) → substituida; usada em execução = travada */
  status: text('status').notNull().default('rascunho'),
  basedOnVersionId: uuid('based_on_version_id'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: ts('approved_at'),
  lockedAt: ts('locked_at'),
  rowVersion: integer('row_version').notNull().default(1),
}, (t) => ({
  uq: uniqueIndex('import_template_versions_uq').on(t.templateId, t.number),
  statusCk: check('import_template_versions_status_ck', inList('status', ['rascunho', 'aprovada', 'substituida'])),
}));

/** Execução (simulação ou importação) com retrato imutável da configuração usada. */
export const importRuns = pgTable('import_runs', {
  id: id(),
  tenantId: tenantId(),
  code: serial('code').notNull(),
  mode: text('mode').notNull(),
  templateId: uuid('template_id').references(() => importTemplates.id),
  templateVersionId: uuid('template_version_id').references(() => importTemplateVersions.id),
  /** alterações temporárias desta execução não mudam o modelo */
  temporaryChanges: boolean('temporary_changes').notNull().default(false),
  configSnapshot: jsonb('config_snapshot').$type<import('@isp/domain').ImportConfig>().notNull(),
  configHash: text('config_hash').notNull(),
  connectorId: uuid('connector_id').notNull().references(() => importConnectors.id),
  source: text('source').notNull(),
  scope: jsonb('scope').$type<import('@isp/domain').ImportScope>().notNull(),
  scopeHash: text('scope_hash').notNull(),
  /** importação: a simulação válida em que se baseia */
  simulationRunId: uuid('simulation_run_id'),
  status: text('status').notNull().default('na_fila'),
  phase: text('phase').notNull().default('extracao'),
  counters: jsonb('counters').$type<import('@isp/domain').RunCounters>().notNull(),
  checkpoint: jsonb('checkpoint').$type<Record<string, unknown>>().notNull().default({}),
  warnings: jsonb('warnings').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  error: text('error'),
  startedBy: uuid('started_by').references(() => users.id),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: ts('approved_at'),
  largeVolumeBy: uuid('large_volume_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  finishedAt: ts('finished_at'),
  lockedUntil: ts('locked_until'),
}, (t) => ({
  modeCk: check('import_runs_mode_ck', inList('mode', ['simulacao', 'importacao'])),
  statusCk: check('import_runs_status_ck', inList('status', ['na_fila', 'em_andamento', 'pausada', 'cancelada', 'concluida', 'concluida_com_pendencias', 'falhou'])),
  phaseCk: check('import_runs_phase_ck', inList('phase', ['extracao', 'processamento', 'fim'])),
  tenantIdx: index('import_runs_tenant_idx').on(t.tenantId, t.createdAt),
}));
/** Fila de buscas na origem (paginação, dependências, retentativas). */
export const importFetchJobs = pgTable('import_fetch_jobs', {
  id: id(),
  runId: uuid('run_id').notNull().references(() => importRuns.id, { onDelete: 'cascade' }),
  seq: serial('seq').notNull(),
  job: jsonb('job').$type<Record<string, unknown>>().notNull(),
  dedupeKey: text('dedupe_key').notNull(),
  status: text('status').notNull().default('pendente'),
  attempts: integer('attempts').notNull().default(0),
  notBefore: ts('not_before'),
  lastError: text('last_error'),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('import_fetch_jobs_uq').on(t.runId, t.dedupeKey),
  pendIdx: index('import_fetch_jobs_pend_idx').on(t.runId, t.status, t.seq),
  statusCk: check('import_fetch_jobs_status_ck', inList('status', ['pendente', 'feito', 'falhou'])),
}));
/** Dado bruto da origem, como veio (separado dos dados operacionais). */
export const importRawRecords = pgTable('import_raw_records', {
  id: id(),
  tenantId: tenantId(),
  runId: uuid('run_id').notNull().references(() => importRuns.id, { onDelete: 'cascade' }),
  seq: serial('seq').notNull(),
  entity: text('entity').notNull(),
  sourceId: text('source_id').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  /** por que entrou: selecionado ou dependência (de qual registro) */
  reason: text('reason').notNull().default('selecionado'),
  fetchedAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('import_raw_records_uq').on(t.runId, t.entity, t.sourceId), seqIdx: index('import_raw_records_seq_idx').on(t.runId, t.seq) }));
/** Resultado por registro: original → transformado → destino, com pendências e legado. */
export const importRecordResults = pgTable('import_record_results', {
  id: id(),
  tenantId: tenantId(),
  runId: uuid('run_id').notNull().references(() => importRuns.id, { onDelete: 'cascade' }),
  rawId: uuid('raw_id').notNull().references(() => importRawRecords.id, { onDelete: 'cascade' }),
  sourceEntity: text('source_entity').notNull(),
  sourceId: text('source_id').notNull(),
  targetEntity: text('target_entity').notNull(),
  action: text('action').notNull(),
  targetId: uuid('target_id'),
  values: jsonb('values').$type<Record<string, unknown>>().notNull(),
  originals: jsonb('originals').$type<Record<string, unknown>>().notNull(),
  converted: text('converted').array().notNull().default(sql`'{}'::text[]`),
  issues: jsonb('issues').$type<import('@isp/domain').Issue[]>().notNull(),
  legacy: jsonb('legacy').$type<Record<string, unknown>>().notNull().default({}),
  reason: text('reason'),
  duplicate: boolean('duplicate').notNull().default(false),
  /** chave alternativa (ex.: nome da negociação + empresa) para outras entidades acharem este registro */
  altKey: text('alt_key'),
  /** decisão administrativa de um registro em revisão */
  decision: text('decision'),
  decidedBy: uuid('decided_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('import_record_results_uq').on(t.runId, t.targetEntity, t.sourceEntity, t.sourceId),
  actionCk: check('import_record_results_action_ck', inList('action', ['criar', 'atualizar', 'ignorar', 'revisar', 'erro'])),
  runIdx: index('import_record_results_run_idx').on(t.runId, t.action),
}));
/** Correspondência permanente origem → BKT RevOps (impede duplicar em importações sucessivas). */
export const importLinks = pgTable('import_links', {
  id: id(),
  tenantId: tenantId(),
  source: text('source').notNull(),
  sourceEntity: text('source_entity').notNull(),
  sourceId: text('source_id').notNull(),
  targetEntity: text('target_entity').notNull(),
  targetId: uuid('target_id').notNull(),
  firstRunId: uuid('first_run_id').notNull().references(() => importRuns.id),
  lastRunId: uuid('last_run_id').notNull().references(() => importRuns.id),
  /** quando o motor gravou por último: se o registro mudou depois, foi alteração manual → revisão */
  lastWrittenAt: ts('last_written_at').notNull(),
  altKey: text('alt_key'),
  legacy: jsonb('legacy').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('import_links_uq').on(t.tenantId, t.source, t.targetEntity, t.sourceEntity, t.sourceId),
  targetIdx: index('import_links_target_idx').on(t.tenantId, t.targetEntity, t.targetId),
  altIdx: index('import_links_alt_idx').on(t.tenantId, t.source, t.targetEntity, t.altKey),
}));

/** Relatório de Medição: contas com obrigação de envio (dia previsto, destinatários e textos do e-mail). */
export const measurementReportSettings = pgTable('measurement_report_settings', {
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  enabled: boolean('enabled').notNull().default(false),
  dueDay: integer('due_day').notNull().default(5),
  toAddress: text('to_address'),
  ccAddress: text('cc_address'),
  texts: jsonb('texts').$type<{ greeting: string; intro: string; closing: string }>(),
  /** junta ao relatório as mensalidades (itens recorrentes) dos contratos vigentes no mês */
  includeRecurring: boolean('include_recurring').notNull().default(true),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => ({ pk: uniqueIndex('measurement_report_settings_pk').on(t.tenantId, t.contactId), dayCk: check('measurement_report_settings_day_ck', sql`due_day between 1 and 31`) }));

/** Relatório de Medição do mês (rascunho gerado automaticamente; enviado fica congelado). */
export const measurementReports = pgTable('measurement_reports', {
  id: id(),
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  referenceMonth: text('reference_month').notNull(),
  dueOn: date('due_on', { mode: 'string' }).notNull(),
  status: text('status').notNull().default('rascunho'),
  /** Snapshot: propostas (com inclusão), itens consolidados e textos. */
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  subject: text('subject').notNull(),
  generatedBy: uuid('generated_by').references(() => users.id),
  generatedAt: ts('generated_at').notNull().defaultNow(),
  sentAt: ts('sent_at'),
  sentBy: uuid('sent_by').references(() => users.id),
  sentTo: text('sent_to'),
  sentCc: text('sent_cc'),
  emailMessageId: uuid('email_message_id'),
  error: text('error'),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('measurement_reports_uq').on(t.tenantId, t.contactId, t.referenceMonth), statusCk: check('measurement_reports_status_ck', inList('status', ['rascunho', 'enviado'])) }));

/** Fila de gatilhos que chegam de fora (retorno de chamado GLPI/IXC/e-mail, leitura de e-mail); idempotente pela chave. */
export const automationQueue = pgTable('automation_queue', {
  id: id(),
  tenantId: tenantId(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  event: jsonb('event').$type<Record<string, unknown>>().notNull(),
  dedupeKey: text('dedupe_key').notNull(),
  createdAt: createdAt(),
  processedAt: ts('processed_at'),
  error: text('error'),
}, (t) => ({ uq: uniqueIndex('automation_queue_uq').on(t.tenantId, t.dedupeKey), pending: index('automation_queue_pending_idx').on(t.tenantId, t.processedAt) }));

/** Última situação vista das ordens de serviço do IXC por conta (para perceber retorno). */
export const ixcOsWatch = pgTable('ixc_os_watch', {
  tenantId: tenantId(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  osId: text('os_id').notNull(),
  status: text('status').notNull(),
  fingerprint: text('fingerprint').notNull(),
  seenAt: ts('seen_at').notNull().defaultNow(),
}, (t) => ({ pk: uniqueIndex('ixc_os_watch_pk').on(t.tenantId, t.contactId, t.osId) }));

/** Aberturas (pixel) dos e-mails enviados pela oportunidade: uma linha por abertura (histórico só cresce). */
export const emailOpens = pgTable('email_opens', {
  id: id(),
  tenantId: tenantId(),
  emailMessageId: uuid('email_message_id').notNull().references(() => emailMessages.id),
  userAgent: text('user_agent'),
  openedAt: ts('opened_at').notNull().defaultNow(),
}, (t) => ({ msg: index('email_opens_msg_idx').on(t.emailMessageId, t.openedAt) }));

/** Últimas escolhas da proposta da oportunidade (modelo, campos, serviços, fotos, prazo): editar e gerar de novo. */
export const proposalDrafts = pgTable('proposal_drafts', {
  tenantId: tenantId(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  templateId: uuid('template_id').notNull(),
  values: jsonb('values').$type<Record<string, string>>().notNull().default({}),
  servicesText: text('services_text').notNull().default(''),
  photos: jsonb('photos').$type<{ data: string; mime: string }[]>().notNull().default([]),
  validityDays: integer('validity_days'),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => ({ pk: uniqueIndex('proposal_drafts_pk').on(t.opportunityId) }));

/** Certificados de cursos complementares (pontos extras da gamificação depois de validados pela liderança). */
export const gamificationCertificates = pgTable('gamification_certificates', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  title: text('title').notNull(),
  institution: text('institution').notNull(),
  area: text('area').notNull(),
  hours: integer('hours').notNull(),
  completedOn: date('completed_on', { mode: 'string' }).notNull(),
  /** curso (certificado) ou livro lido — ADR-150 */
  kind: text('kind').notNull().default('curso'),
  author: text('author'),
  pages: integer('pages'),
  /** como o conteúdo soma às funções ou habilidades da pessoa para o negócio */
  relevance: text('relevance'),
  fileName: text('file_name'),
  mime: text('mime'),
  data: bytea('data'),
  status: text('status').notNull().default('pendente'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  approvedOn: date('approved_on', { mode: 'string' }),
  decisionNote: text('decision_note'),
  createdAt: createdAt(),
}, (t) => ({ user: index('gamification_certificates_user_idx').on(t.tenantId, t.userId), statusCk: check('gamification_certificates_status_ck', inList('status', ['pendente', 'aprovado', 'recusado'])) }));

// ---------------------------------------------------------------- provas e certificados dos treinamentos (Central de Playbooks)
export const trainingExams = pgTable('training_exams', {
  id: id(),
  tenantId: tenantId(),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  config: jsonb('config').$type<Record<string, unknown>>().notNull(),
  version: integer('version').notNull().default(1),
  active: boolean('active').notNull().default(true),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => ({ pb: uniqueIndex('training_exams_playbook_uq').on(t.playbookId) }));

export const trainingAttempts = pgTable('training_attempts', {
  id: id(),
  tenantId: tenantId(),
  examId: uuid('exam_id').notNull().references(() => trainingExams.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  examVersion: integer('exam_version').notNull(),
  answers: jsonb('answers').$type<Record<string, string[]>>().notNull(),
  scoreBp: integer('score_bp').notNull(),
  passed: boolean('passed').notNull(),
  createdAt: createdAt(),
}, (t) => ({ user: index('training_attempts_user_idx').on(t.examId, t.userId) }));

export const trainingCertificates = pgTable('training_certificates', {
  id: id(),
  tenantId: tenantId(),
  examId: uuid('exam_id').notNull().references(() => trainingExams.id),
  playbookId: uuid('playbook_id').notNull().references(() => playbooks.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  attemptId: uuid('attempt_id').notNull().references(() => trainingAttempts.id),
  code: text('code').notNull(),
  title: text('title').notNull(),
  hours: integer('hours').notNull(),
  scoreBp: integer('score_bp').notNull(),
  issuedOn: date('issued_on', { mode: 'string' }).notNull(),
  data: bytea('data').notNull(),
  gamificationCertificateId: uuid('gamification_certificate_id').references(() => gamificationCertificates.id),
  createdAt: createdAt(),
}, (t) => ({ one: uniqueIndex('training_certificates_user_uq').on(t.examId, t.userId), code: uniqueIndex('training_certificates_code_uq').on(t.tenantId, t.code) }));

// ---------------------------------------------------------------- Ocorrências da conta (evolução do relacionamento)
/** Fatos registrados pela equipe que ajudam a analisar a conta: notificação, elogio, mudança na negociação… Nada é inferido. */
export const accountOccurrences = pgTable(
  'account_occurrences',
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    kind: text('kind').notNull(),
    occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
    title: text('title').notNull(),
    description: text('description'),
    impact: text('impact').notNull().default('neutro'),
    channel: text('channel'),
    /** só para mudança na negociação: o que mudou */
    aspects: text('aspects').array().notNull().default(sql`'{}'::text[]`),
    stakeholderId: uuid('stakeholder_id').references(() => accountStakeholders.id),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id),
    contractId: uuid('contract_id').references(() => contracts.id),
    responseDueOn: date('response_due_on', { mode: 'string' }),
    respondedOn: date('responded_on', { mode: 'string' }),
    responseNote: text('response_note'),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    removedAt: ts('removed_at'),
    removedBy: uuid('removed_by').references(() => users.id),
    removedReason: text('removed_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    idx: index('account_occurrences_idx').on(t.tenantId, t.contactId, t.occurredOn),
    kindCk: check('account_occurrences_kind_ck', inList('kind', ['notificacao', 'reclamacao', 'feedback_positivo', 'mudanca_negociacao', 'mudanca_gestao', 'reuniao_decisao', 'marco', 'outro'])),
    impactCk: check('account_occurrences_impact_ck', inList('impact', ['positivo', 'neutro', 'negativo'])),
  }),
);


// =============================================================== Pessoas & Cultura (experiência do colaborador)
/**
 * Perfil social: só o que a pessoa escolhe mostrar. Nome, foto, cargo, área e unidade NÃO ficam aqui:
 * vêm do cadastro de usuários e da estrutura organizacional (times → unidades), sem cadastro paralelo.
 */
export const peopleProfiles = pgTable(
  'people_profiles',
  {
    userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
    tenantId: tenantId(),
    bio: text('bio'),
    interests: text('interests').array().notNull().default(sql`'{}'::text[]`),
    skills: text('skills').array().notNull().default(sql`'{}'::text[]`),
    /** contatos que a própria pessoa autorizou mostrar a colegas */
    showEmail: boolean('show_email').notNull().default(false),
    showPhone: boolean('show_phone').notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => ({ tenantIdx: index('people_profiles_tenant_idx').on(t.tenantId) }),
);

/** Parâmetros funcionais do módulo por empresa (papéis por setor, limites de envio…), versionados no próprio registro. */
export const peopleSettings = pgTable('people_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});

/**
 * Publicações do feed. Tipo e público preparados para as próximas etapas (comunidade, reconhecimento, comunicado);
 * "institucional" = em nome da empresa, só com o papel de Comunicação. Rascunho fica só para o autor.
 * Contadores de reações e comentários ficam na própria publicação (o feed não conta a cada página).
 */
export const peoplePosts = pgTable(
  'people_posts',
  {
    id: id(),
    tenantId: tenantId(),
    authorId: uuid('author_id').notNull().references(() => users.id),
    kind: text('kind').notNull().default('social'),
    audience: text('audience').notNull().default('organizacao'),
    /** comunidade de destino (Etapa 3) */
    communityId: uuid('community_id').references((): AnyPgColumn => peopleCommunities.id),
    body: text('body').notNull().default(''),
    mentions: uuid('mentions').array().notNull().default(sql`'{}'::uuid[]`),
    status: text('status').notNull().default('publicado'),
    reactionCount: integer('reaction_count').notNull().default(0),
    commentCount: integer('comment_count').notNull().default(0),
    publishedAt: ts('published_at'),
    editedAt: ts('edited_at'),
    /** fixada no topo da comunidade (responsável ou moderador) */
    pinnedAt: ts('pinned_at'),
    /** dados da conquista/reconhecimento para o cartão animado (pontos, badges, categoria…) — nunca valores de venda */
    meta: jsonb('meta').$type<Record<string, unknown>>(),
    /** origem automática (ex.: venda:<id>, badge:<pessoa>:<badge>:<ano>:<faixa>): evita publicar duas vezes */
    sourceKey: text('source_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
    deletedBy: uuid('deleted_by').references(() => users.id),
  },
  (t) => ({
    communityIdx: index('people_posts_community_idx').on(t.tenantId, t.communityId, t.status, t.publishedAt),
    sourceUq: uniqueIndex('people_posts_source_uq').on(t.tenantId, t.sourceKey).where(sql`source_key is not null`),
    feedIdx: index('people_posts_feed_idx').on(t.tenantId, t.status, t.publishedAt, t.id),
    authorIdx: index('people_posts_author_idx').on(t.tenantId, t.authorId, t.publishedAt),
    kindCk: check('people_posts_kind_ck', inList('kind', ['social', 'institucional', 'conquista', 'reconhecimento', 'comunidade', 'comunicado'])),
    audienceCk: check('people_posts_audience_ck', inList('audience', ['organizacao', 'comunidade', 'segmentado'])),
    statusCk: check('people_posts_status_ck', inList('status', ['rascunho', 'publicado', 'oculto', 'removido'])),
  }),
);

/**
 * Mídias e anexos: o tipo é conferido pelos bytes (nunca pela extensão); executável, SVG e HTML não entram.
 * Sem publicação = enviada e ainda não publicada (só o dono vê; some se não for usada em 1 dia).
 */
export const peopleMedia = pgTable(
  'people_media',
  {
    id: id(),
    tenantId: tenantId(),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    postId: uuid('post_id').references(() => peoplePosts.id, { onDelete: 'cascade' }),
    /** capa ou avatar de comunidade (visível a quem usa o módulo, como o nome e a descrição) */
    communityId: uuid('community_id'),
    /** imagem ou anexo de comunicado oficial (visível a quem é do público do comunicado) */
    announcementId: uuid('announcement_id'),
    kind: text('kind').notNull(),
    mime: text('mime').notNull(),
    filename: text('filename').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    /** dimensões da imagem (proporção do cartão no feed, como no Instagram) */
    width: integer('width'),
    height: integer('height'),
    sha256: text('sha256').notNull(),
    data: bytea('data').notNull(),
    position: integer('position').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => ({
    postIdx: index('people_media_post_idx').on(t.postId, t.position),
    ownerIdx: index('people_media_owner_idx').on(t.tenantId, t.ownerId, t.createdAt),
    kindCk: check('people_media_kind_ck', inList('kind', ['imagem', 'video', 'arquivo'])),
  }),
);

/** Partes de uma mídia grande (vídeo) enviada em pedaços; viram uma linha de people_media ao concluir. */
export const peopleMediaChunks = pgTable(
  'people_media_chunks',
  {
    tenantId: tenantId(),
    uploadId: uuid('upload_id').notNull(),
    n: integer('n').notNull(),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    data: bytea('data').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.uploadId, t.n] }), ageIdx: index('people_media_chunks_age_idx').on(t.createdAt) }),
);

/** Comentários (um nível de resposta: parentId aponta para o comentário principal). */
export const peopleComments = pgTable(
  'people_comments',
  {
    id: id(),
    tenantId: tenantId(),
    postId: uuid('post_id').notNull().references(() => peoplePosts.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').notNull().references(() => users.id),
    parentId: uuid('parent_id').references((): AnyPgColumn => peopleComments.id),
    body: text('body').notNull(),
    mentions: uuid('mentions').array().notNull().default(sql`'{}'::uuid[]`),
    status: text('status').notNull().default('publicado'),
    editedAt: ts('edited_at'),
    createdAt: createdAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => ({
    postIdx: index('people_comments_post_idx').on(t.postId, t.createdAt),
    statusCk: check('people_comments_status_ck', inList('status', ['publicado', 'oculto', 'removido'])),
  }),
);

/** Uma reação por pessoa por publicação (trocar o tipo substitui). */
export const peopleReactions = pgTable(
  'people_reactions',
  {
    postId: uuid('post_id').notNull().references(() => peoplePosts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id),
    tenantId: tenantId(),
    kind: text('kind').notNull().default('curtir'),
    createdAt: createdAt(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.postId, t.userId] }),
    kindCk: check('people_reactions_kind_ck', inList('kind', ['curtir', 'celebrar', 'apoiar', 'inspirador'])),
  }),
);

export const peopleSavedPosts = pgTable(
  'people_saved_posts',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    postId: uuid('post_id').notNull().references(() => peoplePosts.id, { onDelete: 'cascade' }),
    tenantId: tenantId(),
    createdAt: createdAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.postId] }), userIdx: index('people_saved_user_idx').on(t.userId, t.createdAt) }),
);

/**
 * Comunidades. Pública interna: quem usa o módulo vê e participa. Privada: só membros veem o conteúdo; entra por
 * convite ou pedido aprovado. Institucional: todos veem; só responsável e moderadores publicam.
 * Nome, descrição, categoria e capa de qualquer comunidade ativa aparecem na lista (para pedir participação).
 */
export const peopleCommunities = pgTable(
  'people_communities',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    description: text('description'),
    rules: text('rules'),
    category: text('category'),
    kind: text('kind').notNull().default('publica'),
    status: text('status').notNull().default('ativa'),
    coverMediaId: uuid('cover_media_id'),
    avatarMediaId: uuid('avatar_media_id'),
    memberCount: integer('member_count').notNull().default(0),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: ts('archived_at'),
  },
  (t) => ({
    nameUq: uniqueIndex('people_communities_name_uq').on(t.tenantId, sql`lower(${t.name})`),
    listIdx: index('people_communities_list_idx').on(t.tenantId, t.status, t.name),
    kindCk: check('people_communities_kind_ck', inList('kind', ['publica', 'privada', 'institucional'])),
    statusCk: check('people_communities_status_ck', inList('status', ['ativa', 'arquivada'])),
  }),
);

export const peopleCommunityMembers = pgTable(
  'people_community_members',
  {
    communityId: uuid('community_id').notNull().references(() => peopleCommunities.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tenantId: tenantId(),
    role: text('role').notNull().default('membro'),
    joinedAt: createdAt(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.communityId, t.userId] }),
    userIdx: index('people_community_members_user_idx').on(t.tenantId, t.userId),
    roleCk: check('people_community_members_role_ck', inList('role', ['responsavel', 'moderador', 'membro'])),
  }),
);

/** Pedidos de participação (da pessoa) e convites (de responsável/moderador), com a decisão registrada. */
export const peopleCommunityRequests = pgTable(
  'people_community_requests',
  {
    id: id(),
    tenantId: tenantId(),
    communityId: uuid('community_id').notNull().references(() => peopleCommunities.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('pendente'),
    message: text('message'),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    createdAt: createdAt(),
  },
  (t) => ({
    pendingUq: uniqueIndex('people_community_requests_pending_uq').on(t.communityId, t.userId).where(sql`status = 'pendente'`),
    userIdx: index('people_community_requests_user_idx').on(t.tenantId, t.userId, t.status),
    kindCk: check('people_community_requests_kind_ck', inList('kind', ['pedido', 'convite'])),
    statusCk: check('people_community_requests_status_ck', inList('status', ['pendente', 'aprovado', 'recusado', 'cancelado'])),
  }),
);

/** Faixas de badge já alcançadas (por ano): a celebração sai uma vez só, quando a faixa é alcançada. */
export const peopleBadgeAwards = pgTable(
  'people_badge_awards',
  {
    tenantId: tenantId(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    badgeKey: text('badge_key').notNull(),
    year: integer('year').notNull(),
    tierIndex: integer('tier_index').notNull(),
    tierName: text('tier_name').notNull(),
    /** registrada na implantação (já existia antes): não gera celebração */
    silent: boolean('silent').notNull().default(false),
    postId: uuid('post_id'),
    awardedAt: createdAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.badgeKey, t.year, t.tierIndex] }), tenantIdx: index('people_badge_awards_tenant_idx').on(t.tenantId, t.awardedAt) }),
);

/** Categorias de reconhecimento entre colegas (configuráveis; no futuro, ligadas aos valores da empresa). */
export const peopleRecognitionCategories = pgTable(
  'people_recognition_categories',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    description: text('description'),
    emoji: text('emoji').notNull().default('⭐'),
    active: boolean('active').notNull().default(true),
    position: integer('position').notNull().default(0),
    /** ponto de extensão: valor oficial da empresa ao qual a categoria se liga */
    valueKey: text('value_key'),
    createdAt: createdAt(),
  },
  (t) => ({ nameUq: uniqueIndex('people_recognition_categories_uq').on(t.tenantId, sql`lower(${t.name})`) }),
);

/**
 * Reconhecimento entre colegas. Sem pontos nesta fase e sem uso como indicador de desempenho individual.
 * Visibilidade pública = vai para o feed (da empresa ou de uma comunidade); privada = só quem envia e quem recebe.
 */
export const peopleRecognitions = pgTable(
  'people_recognitions',
  {
    id: id(),
    tenantId: tenantId(),
    fromUserId: uuid('from_user_id').notNull().references(() => users.id),
    toUserId: uuid('to_user_id').notNull().references(() => users.id),
    categoryId: uuid('category_id').notNull().references(() => peopleRecognitionCategories.id),
    message: text('message').notNull(),
    visibility: text('visibility').notNull().default('publica'),
    postId: uuid('post_id').references(() => peoplePosts.id),
    status: text('status').notNull().default('valido'),
    createdAt: createdAt(),
  },
  (t) => ({
    toIdx: index('people_recognitions_to_idx').on(t.tenantId, t.toUserId, t.createdAt),
    fromIdx: index('people_recognitions_from_idx').on(t.tenantId, t.fromUserId, t.createdAt),
    visCk: check('people_recognitions_vis_ck', inList('visibility', ['publica', 'privada'])),
    statusCk: check('people_recognitions_status_ck', inList('status', ['valido', 'oculto', 'removido'])),
  }),
);

/**
 * Comunicados oficiais: segmentados (empresa, unidade/área, cargo, time, pessoas), com prioridade, vigência e
 * confirmação de leitura opcional. Mudança no conteúdo de um publicado sobe a versão (confirmação vale por versão).
 */
export const peopleAnnouncements = pgTable(
  'people_announcements',
  {
    id: id(),
    tenantId: tenantId(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    category: text('category'),
    priority: text('priority').notNull().default('informativo'),
    audience: jsonb('audience').$type<{ all: boolean; orgUnitIds: string[]; jobTitles: string[]; teamIds: string[]; userIds: string[] }>().notNull(),
    publishAt: ts('publish_at'),
    expiresAt: ts('expires_at'),
    requireAck: boolean('require_ack').notNull().default(false),
    pinned: boolean('pinned').notNull().default(true),
    status: text('status').notNull().default('rascunho'),
    version: integer('version').notNull().default(1),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    closedAt: ts('closed_at'),
  },
  (t) => ({
    listIdx: index('people_announcements_list_idx').on(t.tenantId, t.status, t.publishAt),
    priorityCk: check('people_announcements_priority_ck', inList('priority', ['informativo', 'importante', 'urgente'])),
    statusCk: check('people_announcements_status_ck', inList('status', ['rascunho', 'publicado', 'encerrado'])),
  }),
);

/** Visualização e confirmação de leitura (por versão). Confirmação de leitura não é aceite formal de política. */
export const peopleAnnouncementReads = pgTable(
  'people_announcement_reads',
  {
    announcementId: uuid('announcement_id').notNull().references(() => peopleAnnouncements.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tenantId: tenantId(),
    viewedAt: ts('viewed_at').notNull().defaultNow(),
    ackVersion: integer('ack_version'),
    acknowledgedAt: ts('acknowledged_at'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.announcementId, t.userId] }) }),
);

/**
 * Pessoas & Cultura · Etapa 5 — denúncias. O moderador vê só o item denunciado (cópia do conteúdo no momento da
 * denúncia), nunca a comunidade privada inteira. Quem denunciou não é revelado a quem publicou.
 */
export const peopleReports = pgTable(
  'people_reports',
  {
    id: id(),
    tenantId: tenantId(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    /** publicação de contexto (a própria, a do comentário ou a do reconhecimento público) */
    postId: uuid('post_id').references(() => peoplePosts.id, { onDelete: 'set null' }),
    communityId: uuid('community_id').references(() => peopleCommunities.id, { onDelete: 'set null' }),
    /** autor do conteúdo denunciado */
    authorId: uuid('author_id').notNull().references(() => users.id),
    reporterId: uuid('reporter_id').notNull().references(() => users.id),
    reason: text('reason').notNull(),
    details: text('details'),
    /** cópia do conteúdo denunciado (texto, quando foi publicado) */
    snapshot: jsonb('snapshot').$type<{ body: string; createdAt: string | null; kind?: string }>().notNull(),
    status: text('status').notNull().default('aberta'),
    assigneeId: uuid('assignee_id').references(() => users.id),
    measure: text('measure'),
    justification: text('justification'),
    forwardedTo: text('forwarded_to'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    reviewRequestedBy: uuid('review_requested_by').references(() => users.id),
    reviewRequestedAt: ts('review_requested_at'),
    reviewReason: text('review_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    queueIdx: index('people_reports_queue_idx').on(t.tenantId, t.status, t.createdAt),
    targetIdx: index('people_reports_target_idx').on(t.tenantId, t.targetType, t.targetId),
    oneOpenUq: uniqueIndex('people_reports_open_uq').on(t.targetType, t.targetId, t.reporterId).where(sql`status in ('aberta', 'em_analise')`),
    targetCk: check('people_reports_target_ck', inList('target_type', ['publicacao', 'comentario', 'reconhecimento'])),
    reasonCk: check('people_reports_reason_ck', inList('reason', ['inadequado', 'ofensivo', 'exposicao', 'assedio', 'spam', 'outro'])),
    statusCk: check('people_reports_status_ck', inList('status', ['aberta', 'em_analise', 'decidida', 'em_revisao', 'revisada'])),
    measureCk: check('people_reports_measure_ck', sql`measure is null or measure in ('manter', 'ocultar', 'remover', 'solicitar_edicao', 'encaminhar')`),
  }),
);

/** Trilha da moderação: cada passo (triagem, decisão, revisão, ação direta, edição do autor) com quem e por quê. */
export const peopleModerationActions = pgTable(
  'people_moderation_actions',
  {
    id: id(),
    tenantId: tenantId(),
    reportId: uuid('report_id').references(() => peopleReports.id, { onDelete: 'cascade' }),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    action: text('action').notNull(),
    measure: text('measure'),
    note: text('note'),
    actorId: uuid('actor_id').notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({
    targetIdx: index('people_moderation_actions_target_idx').on(t.tenantId, t.targetType, t.targetId, t.createdAt),
    reportIdx: index('people_moderation_actions_report_idx').on(t.reportId, t.createdAt),
  }),
);

/**
 * Notificações internas (genéricas, reaproveitáveis por outros módulos): aparecem no ícone de avisos do topo.
 * dedupeKey evita avisar duas vezes o mesmo evento à mesma pessoa.
 */
export const userNotifications = pgTable(
  'user_notifications',
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    module: text('module').notNull(),
    event: text('event').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    link: text('link').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    dedupeKey: text('dedupe_key').notNull(),
    readAt: ts('read_at'),
    createdAt: createdAt(),
  },
  (t) => ({
    inboxIdx: index('user_notifications_inbox_idx').on(t.tenantId, t.userId, t.createdAt),
    dedupeUq: uniqueIndex('user_notifications_dedupe_uq').on(t.tenantId, t.userId, t.dedupeKey),
  }),
);

/** Rastreabilidade: cada canal tentado para cada aviso (interna, e-mail, WhatsApp) com o resultado. */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: id(),
    tenantId: tenantId(),
    notificationId: uuid('notification_id').notNull().references(() => userNotifications.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    status: text('status').notNull(),
    detail: text('detail'),
    createdAt: createdAt(),
  },
  (t) => ({
    notifIdx: index('notification_deliveries_notif_idx').on(t.notificationId),
    channelCk: check('notification_deliveries_channel_ck', inList('channel', ['interna', 'email', 'whatsapp'])),
    statusCk: check('notification_deliveries_status_ck', inList('status', ['entregue', 'enviado', 'falhou', 'nao_configurado', 'sem_contato', 'desativado'])),
  }),
);

/** Preferências individuais: desligar um canal de um evento não obrigatório. Sem linha = segue o padrão da empresa. */
export const userNotificationPrefs = pgTable(
  'user_notification_prefs',
  {
    tenantId: tenantId(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    channel: text('channel').notNull(),
    enabled: boolean('enabled').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.event, t.channel] }) }),
);

/** Dias em que a pessoa usou o módulo: só para indicadores agregados (adoção), nunca por pessoa. */
export const peopleActivityDays = pgTable(
  'people_activity_days',
  {
    tenantId: tenantId(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.day, t.userId] }) }),
);

/**
 * Pessoas & Cultura — mensagens diretas entre colegas. Só quem participa da conversa lê; nenhum papel
 * (gestão, administração, moderação) abre conversas de outras pessoas.
 */
export const peopleConversations = pgTable(
  'people_conversations',
  {
    id: id(),
    tenantId: tenantId(),
    /** direta (duas pessoas) ou grupo */
    kind: text('kind').notNull().default('direta'),
    /** nome do grupo */
    title: text('title'),
    createdBy: uuid('created_by').references(() => users.id),
    /** conversa direta: os dois ids em ordem, para não abrir duas conversas com a mesma pessoa (grupo: vazio) */
    pairKey: text('pair_key'),
    lastMessageAt: ts('last_message_at'),
    createdAt: createdAt(),
  },
  (t) => ({ pairUq: uniqueIndex('people_conversations_pair_uq').on(t.tenantId, t.pairKey) }),
);

export const peopleConversationMembers = pgTable(
  'people_conversation_members',
  {
    conversationId: uuid('conversation_id').notNull().references(() => peopleConversations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tenantId: tenantId(),
    lastReadAt: ts('last_read_at'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.conversationId, t.userId] }), userIdx: index('people_conversation_members_user_idx').on(t.tenantId, t.userId) }),
);

export const peopleMessages = pgTable(
  'people_messages',
  {
    id: id(),
    tenantId: tenantId(),
    conversationId: uuid('conversation_id').notNull().references(() => peopleConversations.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').notNull().references(() => users.id),
    body: text('body').notNull(),
    /** publicação enviada na conversa (quem não pode vê-la recebe só o aviso de indisponível) */
    postId: uuid('post_id').references(() => peoplePosts.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => ({ convIdx: index('people_messages_conv_idx').on(t.conversationId, t.createdAt) }),
);

// ================================================================== Pessoas & Gestão — Desempenho & Desenvolvimento

/**
 * Vínculo de liderança com vigência (quem lidera quem e desde quando). É derivado dos times e das unidades
 * (não é cadastro paralelo): a sincronização fecha o vínculo que deixou de existir e abre o novo.
 * Troca de liderança não dá à nova liderança acesso ao que foi registrado antes.
 */
export const reportingLines = pgTable(
  'reporting_lines',
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    managerId: uuid('manager_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** time = líder do time da pessoa; gestao = gestor do time ou responsável da unidade acima (para líderes) */
    source: text('source').notNull(),
    teamId: uuid('team_id'),
    orgUnitId: uuid('org_unit_id'),
    validFrom: ts('valid_from').notNull().defaultNow(),
    validTo: ts('valid_to'),
  },
  (t) => ({
    openUq: uniqueIndex('reporting_lines_open_uq').on(t.tenantId, t.userId, t.managerId).where(sql`valid_to is null`),
    userIdx: index('reporting_lines_user_idx').on(t.tenantId, t.userId, t.validFrom),
    managerIdx: index('reporting_lines_manager_idx').on(t.tenantId, t.managerId, t.validFrom),
    sourceCk: check('reporting_lines_source_ck', inList('source', ['time', 'gestao'])),
  }),
);

/** Política de desenvolvimento (feedback, 1:1, metas…), versionada: a versão vigente vale; as anteriores ficam. */
export const devPolicies = pgTable(
  'dev_policies',
  {
    id: id(),
    tenantId: tenantId(),
    version: integer('version').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull(),
    note: text('note'),
    effectiveFrom: ts('effective_from').notNull().defaultNow(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('dev_policies_uq').on(t.tenantId, t.version) }),
);

/**
 * Feedback situacional (Situação–Comportamento–Impacto). Descendente (liderança → liderado) ou ascendente
 * (liderado → liderança). Ascendente confidencial vai primeiro ao RH, que media e repassa só uma síntese.
 */
export const peopleFeedbacks = pgTable(
  'people_feedbacks',
  {
    id: id(),
    tenantId: tenantId(),
    senderId: uuid('sender_id').notNull().references(() => users.id),
    recipientId: uuid('recipient_id').notNull().references(() => users.id),
    direction: text('direction').notNull(),
    modality: text('modality').notNull(),
    mode: text('mode').notNull().default('identificado'),
    occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
    situation: text('situation').notNull(),
    behavior: text('behavior').notNull(),
    impact: text('impact').notNull(),
    guidance: text('guidance'),
    nextSteps: text('next_steps'),
    /** competência relacionada (biblioteca de competências chega na F3) */
    competencyId: uuid('competency_id'),
    status: text('status').notNull().default('rascunho'),
    policyVersion: integer('policy_version').notNull().default(0),
    sentAt: ts('sent_at'),
    /** ciência do destinatário (não é concordância) e manifestação dele */
    acknowledgedAt: ts('acknowledged_at'),
    response: text('response'),
    respondedAt: ts('responded_at'),
    /** mediação do RH (ascendente confidencial) */
    mediatorId: uuid('mediator_id').references(() => users.id),
    synthesis: text('synthesis'),
    mediationNote: text('mediation_note'),
    mediatedAt: ts('mediated_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    recipientIdx: index('people_feedbacks_recipient_idx').on(t.tenantId, t.recipientId, t.sentAt),
    senderIdx: index('people_feedbacks_sender_idx').on(t.tenantId, t.senderId, t.createdAt),
    statusIdx: index('people_feedbacks_status_idx').on(t.tenantId, t.status),
    directionCk: check('people_feedbacks_direction_ck', inList('direction', ['descendente', 'ascendente'])),
    modalityCk: check('people_feedbacks_modality_ck', inList('modality', ['reconhecimento', 'orientacao', 'melhoria', 'reforco', 'desenvolvimento', 'alinhamento'])),
    modeCk: check('people_feedbacks_mode_ck', inList('mode', ['identificado', 'confidencial'])),
    statusCk: check('people_feedbacks_status_ck', inList('status', ['rascunho', 'enviado', 'ciente', 'em_mediacao', 'repassado', 'tratado_sem_repasse'])),
  }),
);

/** Histórico do feedback (append-only): criado, enviado, ciência, manifestação, mediação… */
export const peopleFeedbackEvents = pgTable(
  'people_feedback_events',
  {
    id: id(),
    tenantId: tenantId(),
    feedbackId: uuid('feedback_id').notNull().references(() => peopleFeedbacks.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    actorId: uuid('actor_id').notNull().references(() => users.id),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('people_feedback_events_idx').on(t.feedbackId, t.createdAt) }),
);

/**
 * Eventos de domínio (outbox): gravados na mesma transação da mudança e despachados depois (assinantes internos,
 * webhooks e conectores). Payload mínimo — nunca texto de feedback. Idempotente por (tenant, chave).
 */
export const domainEvents = pgTable(
  'domain_events',
  {
    id: id(),
    tenantId: tenantId(),
    type: text('type').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    version: integer('version').notNull().default(1),
    source: text('source').notNull(),
    correlationId: uuid('correlation_id'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    idemKey: text('idem_key').notNull(),
    status: text('status').notNull().default('pendente'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    occurredAt: ts('occurred_at').notNull().defaultNow(),
    processedAt: ts('processed_at'),
  },
  (t) => ({
    idemUq: uniqueIndex('domain_events_idem_uq').on(t.tenantId, t.idemKey),
    pendingIdx: index('domain_events_pending_idx').on(t.status, t.occurredAt),
    typeIdx: index('domain_events_type_idx').on(t.tenantId, t.type, t.occurredAt),
    statusCk: check('domain_events_status_ck', inList('status', ['pendente', 'processado', 'falhou'])),
  }),
);

// ================================================================== Ofícios (Configurações → Modelos → Ofícios)

/** Bloco posicionado na página A4 (em mm a partir do canto superior esquerdo). Texto com {{variáveis}} e **negrito**, __sublinhado__, _itálico_. */
export type OfficeBlock = { id: string; kind: 'texto' | 'assinatura'; label?: string; x: number; y: number; w: number; align: 'left' | 'right' | 'center' | 'justify'; size: number; lineGap: number; indent: number; paraGap: number; text: string;
  /** assinatura digitalizada inserida no bloco (data URL PNG/JPG); sem ela, a da filial. Altura e deslocamento em mm. */
  sigImage?: string | null; sigH?: number; sigDx?: number; sigDy?: number };

/** Modelo de ofício: quantos a empresa quiser; vale para todas as filiais ou só para algumas (o fundo é o timbrado da filial). */
export const officeTemplates = pgTable('office_templates', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  description: text('description'),
  /** filiais que usam o modelo; vazio = todas */
  branchIds: uuid('branch_ids').array().notNull().default(sql`'{}'::uuid[]`),
  blocks: jsonb('blocks').$type<OfficeBlock[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  version: integer('version').notNull().default(1),
  createdBy: uuid('created_by').references(() => users.id),
  updatedBy: uuid('updated_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ idx: index('office_templates_idx').on(t.tenantId, t.active) }));

/** Quem assina os ofícios da filial: razão social, assinante e imagem da assinatura (PNG/JPG). */
export const branchSigners = pgTable('branch_signers', {
  branchId: uuid('branch_id').primaryKey().references(() => salesBranches.id, { onDelete: 'cascade' }),
  tenantId: tenantId(),
  legalName: text('legal_name'),
  signerName: text('signer_name'),
  signerRole: text('signer_role'),
  signatureMime: text('signature_mime'),
  signatureData: bytea('signature_data'),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});

/** Numeração dos ofícios por filial e ano (o próximo número a emitir). */
export const officeLetterSeq = pgTable('office_letter_seq', {
  tenantId: tenantId(),
  branchId: uuid('branch_id').notNull().references(() => salesBranches.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  nextNumber: integer('next_number').notNull().default(1),
}, (t) => ({ pk: primaryKey({ columns: [t.branchId, t.year] }) }));

/** Ofício emitido: número, os valores usados, o texto como saiu (fotografia) e o PDF. Não se altera depois de emitido. */
/** Passo de aplicação no contrato e a conferência logo depois (quem, quando, resultado). */
export type OfficeApplyState = { appliedAt?: string; appliedBy?: string; appliedByName?: string; version?: number; checkedAt?: string; checkedBy?: string; checkedByName?: string; checkOk?: boolean; checkNote?: string | null };
export type OfficeAdjustment = OfficeApplyState & { anniversary: string; index: string | null; pct: number; items: { description: string; qty: number; unitCents: number; pct: number; newUnitCents: number }[]; currentMonthlyCents: number; newMonthlyCents: number };
export type OfficeRenewal = OfficeApplyState & { fromEndAt: string | null; startAt: string; endAt: string; termMonths: number };
export const officeLetters = pgTable('office_letters', {
  id: id(),
  tenantId: tenantId(),
  branchId: uuid('branch_id').notNull().references(() => salesBranches.id),
  templateId: uuid('template_id').references(() => officeTemplates.id, { onDelete: 'set null' }),
  templateVersion: integer('template_version'),
  opportunityId: uuid('opportunity_id').references(() => opportunities.id),
  contractId: uuid('contract_id').references(() => contracts.id),
  year: integer('year').notNull(),
  number: integer('number').notNull(),
  label: text('label').notNull(),
  subject: text('subject'),
  vars: jsonb('vars').$type<Record<string, string>>().notNull().default({}),
  blocks: jsonb('blocks').$type<OfficeBlock[]>().notNull().default([]),
  pdf: bytea('pdf').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  /** reajuste proposto no ofício (por item) e, depois, a aplicação no contrato e a conferência */
  adjustment: jsonb('adjustment').$type<OfficeAdjustment | null>(),
  /** renovação proposta no ofício (nova vigência) e, depois, a aplicação e a conferência */
  renewal: jsonb('renewal').$type<OfficeRenewal | null>(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  sentTo: text('sent_to'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({
  numUq: uniqueIndex('office_letters_number_uq').on(t.tenantId, t.branchId, t.year, t.number),
  oppIdx: index('office_letters_opp_idx').on(t.tenantId, t.opportunityId, t.createdAt),
}));

// ---------------------------------------------------------------- Marketing: quadro de tarefas (Sprint quinzenal, fura-fila, etiquetas)
export const mktSprints = pgTable('mkt_sprints', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  startOn: date('start_on', { mode: 'string' }).notNull(),
  endOn: date('end_on', { mode: 'string' }).notNull(),
  objective: text('objective'),
  highlights: text('highlights'),
  /** planejamento → aberta (escopo congelado) → encerrada */
  status: text('status').notNull().default('planejamento'),
  openedAt: ts('opened_at'),
  openedBy: uuid('opened_by').references(() => users.id),
  closedAt: ts('closed_at'),
  closedBy: uuid('closed_by').references(() => users.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('mkt_sprints_idx').on(t.tenantId, t.startOn) }));

export const mktCards = pgTable('mkt_cards', {
  id: id(),
  tenantId: tenantId(),
  code: integer('code').notNull(),
  title: text('title').notNull(),
  briefing: text('briefing'),
  column: text('column').notNull().default('backlog'),
  position: integer('position').notNull().default(0),
  /** sempre um responsável; os demais acompanham como observadores */
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  observerIds: uuid('observer_ids').array().notNull().default(sql`'{}'::uuid[]`),
  dueOn: date('due_on', { mode: 'string' }),
  priority: text('priority').notNull().default('media'),
  verticals: text('verticals').array().notNull().default(sql`'{}'::text[]`),
  allocation: text('allocation'),
  requester: text('requester'),
  sprintId: uuid('sprint_id').references(() => mktSprints.id),
  /** entrou depois da Sprint aberta: precisa de aprovação da liderança */
  furaFila: boolean('fura_fila').notNull().default(false),
  furaFilaStatus: text('fura_fila_status'),
  furaFilaCriterion: text('fura_fila_criterion'),
  furaFilaReason: text('fura_fila_reason'),
  furaFilaDecidedBy: uuid('fura_fila_decided_by').references(() => users.id),
  furaFilaDecidedAt: ts('fura_fila_decided_at'),
  /** consumo de orçamento: linha planejada do centro de custo e valor previsto */
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  budgetLineId: uuid('budget_line_id').references(() => budgetLines.id),
  budgetCents: integer('budget_cents'),
  /** brindes previstos para a ação */
  gifts: jsonb('gifts').$type<{ itemId: string; name: string; qty: number; unitCostCents: number }[]>().notNull().default(sql`'[]'::jsonb`),
  /** o que fazer, com responsável, prazo, custo previsto e realizado e situação de cada item */
  checklist: jsonb('checklist').$type<import('@isp/domain').ChecklistItem[]>().notNull().default(sql`'[]'::jsonb`),
  completedAt: ts('completed_at'),
  archivedAt: ts('archived_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  /** a tarefa do motor comum dos quadros (sincronizada nos dois sentidos por gatilho, migração 0283) */
  activityId: uuid('activity_id'),
  rowVersion: integer('row_version').notNull().default(1),
}, (t) => ({ idx: index('mkt_cards_idx').on(t.tenantId, t.column, t.position), code: uniqueIndex('mkt_cards_code_uq').on(t.tenantId, t.code) }));

export const mktTags = pgTable('mkt_tags', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  color: text('color').notNull().default('#2F5986'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('mkt_tags_uq').on(t.tenantId, t.name) }));

export const mktCardTags = pgTable('mkt_card_tags', {
  tenantId: tenantId(),
  cardId: uuid('card_id').notNull().references(() => mktCards.id, { onDelete: 'cascade' }),
  tagId: uuid('tag_id').notNull().references(() => mktTags.id, { onDelete: 'cascade' }),
}, (t) => ({ pk: uniqueIndex('mkt_card_tags_pk').on(t.cardId, t.tagId) }));

/** Atividades da ferramenta relacionadas a uma etiqueta ou a uma tarefa do Marketing. */
export const mktLinks = pgTable('mkt_links', {
  id: id(),
  tenantId: tenantId(),
  tagId: uuid('tag_id').references(() => mktTags.id, { onDelete: 'cascade' }),
  cardId: uuid('card_id').references(() => mktCards.id, { onDelete: 'cascade' }),
  entityType: text('entity_type').notNull(),
  entityId: uuid('entity_id').notNull(),
  label: text('label').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ ent: index('mkt_links_entity_idx').on(t.tenantId, t.entityType, t.entityId), tagUq: uniqueIndex('mkt_links_tag_uq').on(t.tagId, t.entityType, t.entityId), cardUq: uniqueIndex('mkt_links_card_uq').on(t.cardId, t.entityType, t.entityId) }));

export const mktCardEvents = pgTable('mkt_card_events', {
  id: id(),
  tenantId: tenantId(),
  cardId: uuid('card_id').notNull().references(() => mktCards.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  text: text('text'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('mkt_card_events_idx').on(t.cardId, t.createdAt) }));

// ---------------------------------------------------------------- Compliance de brindes, apoios e patrocínios
/** Diretrizes versionadas: editar cria nova versão (as anteriores ficam, as decisões apontam para a versão usada). */
export const giftComplianceRules = pgTable('gift_compliance_rules', {
  id: id(),
  tenantId: tenantId(),
  ruleKey: text('rule_key').notNull(),
  version: integer('version').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  param: text('param').notNull(),
  controlType: text('control_type').notNull(),
  approverLevel: text('approver_level').notNull().default('gerencia'),
  limitValue: integer('limit_value'),
  windowDays: integer('window_days'),
  allowedKitIds: uuid('allowed_kit_ids').array().notNull().default(sql`'{}'::uuid[]`),
  allowedItemIds: uuid('allowed_item_ids').array().notNull().default(sql`'{}'::uuid[]`),
  kinds: text('kinds').array().notNull().default(sql`'{}'::text[]`),
  natures: text('natures').array().notNull().default(sql`'{}'::text[]`),
  segments: text('segments').array().notNull().default(sql`'{}'::text[]`),
  purposes: text('purposes').array().notNull().default(sql`'{}'::text[]`),
  kitCategories: text('kit_categories').array().notNull().default(sql`'{}'::text[]`),
  validFrom: date('valid_from', { mode: 'string' }).notNull(),
  validTo: date('valid_to', { mode: 'string' }),
  active: boolean('active').notNull().default(true),
  changeNote: text('change_note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('gift_compliance_rules_uq').on(t.tenantId, t.ruleKey, t.version),
  paramCk: check('gift_compliance_rules_param_ck', inList('param', ['valor_por_kit', 'matriz_stakeholder', 'situacao_atencao', 'valor_por_concessao', 'valor_acumulado_conta', 'valor_periodo', 'quantidade_itens', 'composicao_kit', 'frequencia_conta', 'orcamento_disponivel', 'condicao'])),
  ctrlCk: check('gift_compliance_rules_ctrl_ck', inList('control_type', ['orientativa', 'autorizacao', 'restricao'])),
  levelCk: check('gift_compliance_rules_level_ck', inList('approver_level', ['gerencia', 'diretoria'])),
}));

/** Ajustes do compliance por empresa: segregação de funções, alçada das conformes e canais de aviso. */
export const giftComplianceSettings = pgTable('gift_compliance_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  segregation: boolean('segregation').notNull().default(true),
  conformingLevel: text('conforming_level').notNull().default('gerencia'),
  channels: jsonb('channels').$type<Record<string, { email?: boolean; whatsapp?: boolean }>>().notNull().default(sql`'{}'::jsonb`),
  policyNote: text('policy_note'),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => ({ levelCk: check('gift_compliance_settings_level_ck', inList('conforming_level', ['gerencia', 'diretoria'])) }));

/** Solicitação de concessão (brinde, kit, material, apoio, patrocínio): planejada, avaliada, autorizada, executada. Nada é apagado. */
export const giftRequests = pgTable('gift_requests', {
  id: id(),
  tenantId: tenantId(),
  code: text('code').notNull(),
  requesterId: uuid('requester_id').notNull().references(() => users.id),
  orgUnitId: uuid('org_unit_id').references(() => orgUnits.id),
  kind: text('kind').notNull(),
  purpose: text('purpose').notNull().default('relacionamento'),
  /** sem conta: ação institucional classificada e justificada */
  institutionalClass: text('institutional_class'),
  campaignId: uuid('campaign_id').references(() => campaigns.id),
  opportunityId: uuid('opportunity_id').references(() => opportunities.id),
  eventName: text('event_name'),
  description: text('description').notNull(),
  justification: text('justification').notNull(),
  plannedOn: date('planned_on', { mode: 'string' }).notNull(),
  kitId: uuid('kit_id').references(() => giftKits.id),
  kits: integer('kits').notNull().default(0),
  items: jsonb('items').$type<{ itemId: string; qty: number }[]>().notNull().default(sql`'[]'::jsonb`),
  /** categoria do kit pela política (A, B, C, D) */
  kitCategory: text('kit_category'),
  /** destinatários com a classificação e o cargo da época (o registro não muda se o stakeholder mudar depois) */
  recipients: jsonb('recipients').$type<{ stakeholderId: string; contactId: string; name: string; title: string | null; powerClass: string }[]>().notNull().default(sql`'[]'::jsonb`),
  /** entrega coletiva (evento, treinamento…): controle consolidado pelo grupo */
  collective: boolean('collective').notNull().default(false),
  audience: text('audience'),
  /** situações de atenção declaradas por quem solicita */
  attention: text('attention').array().notNull().default(sql`'{}'::text[]`),
  estimatedCents: integer('estimated_cents').notNull(),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  budgetLineId: uuid('budget_line_id').references(() => budgetLines.id),
  state: text('state').notNull().default('solicitado'),
  evaluation: jsonb('evaluation').$type<Record<string, unknown>>().notNull(),
  outcome: text('outcome').notNull(),
  /** alçada que decide: a maior entre a das diretrizes e o nível acima de quem solicitou (guardada na solicitação) */
  approvalLevel: text('approval_level'),
  approvedCents: integer('approved_cents'),
  exception: boolean('exception').notNull().default(false),
  reservedAt: ts('reserved_at'),
  executedOn: date('executed_on', { mode: 'string' }),
  executedCents: integer('executed_cents'),
  executorId: uuid('executor_id').references(() => users.id),
  deliveryId: uuid('delivery_id').references(() => giftDeliveries.id),
  cancelReason: text('cancel_reason'),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  codeUq: uniqueIndex('gift_requests_code_uq').on(t.tenantId, t.code),
  deliveryUq: uniqueIndex('gift_requests_delivery_uq').on(t.deliveryId),
  idx: index('gift_requests_idx').on(t.tenantId, t.state, t.plannedOn),
  kindCk: check('gift_requests_kind_ck', inList('kind', ['brinde', 'kit', 'material', 'apoio_evento', 'patrocinio_financeiro', 'patrocinio_produto', 'outro'])),
  purposeCk: check('gift_requests_purpose_ck', inList('purpose', ['relacionamento', 'abm', 'oportunidade', 'campanha', 'evento', 'institucional'])),
  stateCk: check('gift_requests_state_ck', inList('state', ['solicitado', 'ajustes', 'aprovado', 'reservado', 'executado', 'rejeitado', 'cancelado'])),
  outcomeCk: check('gift_requests_outcome_ck', inList('outcome', ['conforme', 'autorizacao', 'excecao', 'impedido'])),
  valueCk: check('gift_requests_value_ck', sql`${t.estimatedCents} >= 0`),
  catCk: check('gift_requests_cat_ck', sql`${t.kitCategory} is null or ${t.kitCategory} in ('A', 'B', 'C', 'D')`),
}));

/** Contas beneficiadas e o rateio (a soma das partes é o valor da concessão: o total entra uma vez no consolidado). */
export const giftRequestAccounts = pgTable('gift_request_accounts', {
  id: id(),
  requestId: uuid('request_id').notNull().references(() => giftRequests.id),
  contactId: uuid('contact_id').notNull().references(() => contacts.id),
  shareCents: integer('share_cents').notNull(),
}, (t) => ({ uq: uniqueIndex('gift_request_accounts_uq').on(t.requestId, t.contactId), contactIdx: index('gift_request_accounts_contact_idx').on(t.contactId), shareCk: check('gift_request_accounts_share_ck', sql`${t.shareCents} >= 0`) }));

/** Decisões (append-only): quem, com qual perfil e alçada, a diretriz e o parâmetro excedido, fundamentação e condições. */
export const giftRequestDecisions = pgTable('gift_request_decisions', {
  id: id(),
  tenantId: tenantId(),
  requestId: uuid('request_id').notNull().references(() => giftRequests.id),
  decision: text('decision').notNull(),
  deciderId: uuid('decider_id').notNull().references(() => users.id),
  profile: text('profile').notNull(),
  level: text('level').notNull(),
  outcome: text('outcome').notNull(),
  findings: jsonb('findings').$type<unknown[]>().notNull(),
  requesterJustification: text('requester_justification').notNull(),
  reason: text('reason'),
  conditions: text('conditions'),
  amountCents: integer('amount_cents').notNull(),
  requestVersion: integer('request_version').notNull(),
  createdAt: createdAt(),
}, (t) => ({ idx: index('gift_request_decisions_idx').on(t.requestId, t.createdAt), decisionCk: check('gift_request_decisions_ck', inList('decision', ['aprovar', 'aprovar_excecao', 'ajustes', 'rejeitar'])) }));

/** Histórico da solicitação (append-only): criação, alterações, avaliações, reserva, execução, cancelamento, estorno. */
export const giftRequestEvents = pgTable('gift_request_events', {
  id: id(),
  tenantId: tenantId(),
  requestId: uuid('request_id').notNull().references(() => giftRequests.id),
  type: text('type').notNull(),
  text: text('text').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>(),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('gift_request_events_idx').on(t.requestId, t.createdAt) }));

/** Evidências e comprovantes da concessão (nunca apagados: só retirados de uso). */
export const giftRequestDocuments = pgTable('gift_request_documents', {
  id: id(),
  tenantId: tenantId(),
  requestId: uuid('request_id').notNull().references(() => giftRequests.id),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  data: bytea('data').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('gift_request_documents_idx').on(t.requestId), kindCk: check('gift_request_documents_kind_ck', inList('kind', ['evidencia', 'comprovante', 'autorizacao', 'entrega', 'outro'])) }));

/**
 * Medidas de melhoria do compliance: a providência para uma pendência de controle (ou uma fragilidade apontada pela gestão),
 * com responsável, prazo e situação. Entram na seção 6 da prestação de contas. Nada é apagado: concluir ou cancelar fica no histórico.
 */
export const giftComplianceMeasures = pgTable('gift_compliance_measures', {
  id: id(),
  tenantId: tenantId(),
  /** pendência calculada a que responde (concessão:tipo); null = fragilidade geral apontada pela gestão */
  pendencyKey: text('pendency_key'),
  requestId: uuid('request_id').references(() => giftRequests.id),
  fragility: text('fragility').notNull(),
  action: text('action').notNull(),
  responsibleId: uuid('responsible_id').notNull().references(() => users.id),
  dueOn: date('due_on', { mode: 'string' }),
  status: text('status').notNull().default('aberta'),
  outcomeNote: text('outcome_note'),
  concludedAt: ts('concluded_at'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  idx: index('gift_compliance_measures_idx').on(t.tenantId, t.status),
  statusCk: check('gift_compliance_measures_status_ck', inList('status', ['aberta', 'em_andamento', 'concluida', 'cancelada'])),
}));

/** Prestações de contas emitidas: o PDF e as referências ficam guardados (o documento apresentado não muda depois). */
export const giftComplianceReports = pgTable('gift_compliance_reports', {
  id: id(),
  tenantId: tenantId(),
  code: text('code').notNull(),
  version: integer('version').notNull(),
  periodFrom: date('period_from', { mode: 'string' }).notNull(),
  periodTo: date('period_to', { mode: 'string' }).notNull(),
  filters: jsonb('filters').$type<Record<string, unknown>>().notNull(),
  analysis: text('analysis'),
  conclusion: text('conclusion'),
  refs: jsonb('refs').$type<{ id: string; code: string; rowVersion: number }[]>().notNull(),
  totals: jsonb('totals').$type<Record<string, unknown>>().notNull(),
  letterhead: boolean('letterhead').notNull().default(false),
  pdf: bytea('pdf').notNull(),
  sha256: text('sha256').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ codeUq: uniqueIndex('gift_compliance_reports_code_uq').on(t.tenantId, t.code) }));

// ---------------------------------------------------------------- Apresentação institucional
/** Selos e certificações da apresentação institucional: um arquivo por selo, em fila na ordem definida. */
export const institutionalSeals = pgTable('institutional_seals', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  position: integer('position').notNull().default(0),
  mime: text('mime').notNull(),
  data: bytea('data').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text('sha256').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('institutional_seals_idx').on(t.tenantId, t.position) }));

/** Layout de cada slide da apresentação institucional (posição e tamanho dos blocos e os textos), por empresa. */
export const institutionalLayouts = pgTable('institutional_layouts', {
  tenantId: tenantId(),
  slide: text('slide').notNull(),
  layout: jsonb('layout').$type<Record<string, unknown>>().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.slide] }) }));

/** Link público da apresentação institucional: quem tem o link vê a apresentação sem login. Só o hash do token é guardado. */
export const institutionalShareLinks = pgTable('institutional_share_links', {
  id: id(),
  tenantId: tenantId(),
  tokenHash: text('token_hash').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  revokedAt: ts('revoked_at'),
  revokedBy: uuid('revoked_by').references(() => users.id),
  accessCount: integer('access_count').notNull().default(0),
  lastAccessAt: ts('last_access_at'),
}, (t) => ({ tok: uniqueIndex('institutional_share_links_token_idx').on(t.tokenHash), ten: index('institutional_share_links_tenant_idx').on(t.tenantId) }));


/** Tokens de acesso dos usuários de webservice (API de integração). Guardamos só o hash; o token aparece uma vez. */
export const apiTokens = pgTable('api_tokens', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull(),
  /** últimos 4 caracteres, para reconhecer o token na lista */
  last4: text('last4').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  expiresAt: ts('expires_at'),
  revokedAt: ts('revoked_at'),
  revokedBy: uuid('revoked_by').references(() => users.id),
  lastUsedAt: ts('last_used_at'),
  lastUsedIp: text('last_used_ip'),
}, (t) => ({ tok: uniqueIndex('api_tokens_hash_idx').on(t.tokenHash), usr: index('api_tokens_user_idx').on(t.userId) }));

// ---------------------------------------------------------------- Academia RevOps (Central de Playbooks): trilhas, cursos, módulos, aulas e progresso
/** Trilha de aprendizagem: dados, público (as mesmas regras do Playbook), regras de progresso e governança. */
export const academyTracks = pgTable('academy_tracks', {
  id: id(),
  tenantId: tenantId(),
  title: text('title').notNull(),
  description: text('description'),
  /** capa enviada (imagem); sem capa, a tela usa a miniatura da primeira aula */
  coverMime: text('cover_mime'),
  cover: bytea('cover'),
  objectives: text('objectives').array().notNull().default(sql`'{}'::text[]`),
  competencies: text('competencies').array().notNull().default(sql`'{}'::text[]`),
  ownerTeamId: uuid('owner_team_id').references(() => teams.id),
  curatorId: uuid('curator_id').references(() => users.id),
  visibility: text('visibility').notNull().default('corporativo'),
  teamIds: uuid('team_ids').array().notNull().default(sql`'{}'::uuid[]`),
  costCenterIds: uuid('cost_center_ids').array().notNull().default(sql`'{}'::uuid[]`),
  profiles: text('profiles').array().notNull().default(sql`'{}'::text[]`),
  userIds: uuid('user_ids').array().notNull().default(sql`'{}'::uuid[]`),
  mode: text('mode').notNull().default('livre'),
  level: text('level').notNull().default('basico'),
  /** carga horária informada (minutos); sem ela vale a soma das durações */
  workloadMinutes: integer('workload_minutes'),
  /** prazo para concluir, em dias a partir da inscrição ou atribuição */
  dueDays: integer('due_days'),
  prerequisiteIds: uuid('prerequisite_ids').array().notNull().default(sql`'{}'::uuid[]`),
  minWatchPct: integer('min_watch_pct').notNull().default(90),
  progressMethod: text('progress_method').notNull().default('quantidade'),
  sequential: boolean('sequential').notNull().default(false),
  /** fase 2: certificado, validade e reciclagem (guardados desde já) */
  certificate: boolean('certificate').notNull().default(false),
  validityMonths: integer('validity_months'),
  recycleMonths: integer('recycle_months'),
  /** prova ao final (cópia de trabalho): perguntas, alternativa certa, explicação, nota mínima e tentativas; vai para a versão nas regras */
  quiz: jsonb('quiz').$type<Record<string, unknown>>(),
  status: text('status').notNull().default('rascunho'),
  currentVersionId: uuid('current_version_id'),
  createdBy: uuid('created_by').references(() => users.id),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  idx: index('academy_tracks_idx').on(t.tenantId, t.status),
  modeCk: check('academy_tracks_mode_ck', inList('mode', ['livre', 'obrigatoria', 'atribuida'])),
  levelCk: check('academy_tracks_level_ck', inList('level', ['basico', 'intermediario', 'avancado'])),
  methodCk: check('academy_tracks_method_ck', inList('progress_method', ['quantidade', 'duracao'])),
  statusCk: check('academy_tracks_status_ck', inList('status', ['rascunho', 'revisao_gerencia', 'homologacao_diretoria', 'publicada', 'arquivada'])),
  visCk: check('academy_tracks_visibility_ck', inList('visibility', ['corporativo', 'compartilhado', 'restrito'])),
  pctCk: check('academy_tracks_pct_ck', sql`min_watch_pct between 1 and 100`),
}));

/** Conteúdo reutilizável: vídeo do YouTube (código, título, duração, miniatura, situação) ou link. */
export const academyContents = pgTable('academy_contents', {
  id: id(),
  tenantId: tenantId(),
  kind: text('kind').notNull(),
  externalId: text('external_id'),
  url: text('url'),
  title: text('title').notNull(),
  description: text('description'),
  durationSeconds: integer('duration_seconds'),
  /** de onde veio a duração: a Data API (cadastro) ou o player (primeira reprodução) */
  durationSource: text('duration_source'),
  thumbnailUrl: text('thumbnail_url'),
  channel: text('channel'),
  state: text('state').notNull().default('desconhecido'),
  lastSyncedAt: ts('last_synced_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({
  ext: uniqueIndex('academy_contents_ext_uq').on(t.tenantId, t.kind, t.externalId).where(sql`external_id is not null`),
  kindCk: check('academy_contents_kind_ck', inList('kind', ['youtube_video', 'link'])),
  stateCk: check('academy_contents_state_ck', inList('state', ['disponivel', 'indisponivel', 'privado', 'removido', 'sem_incorporacao', 'desconhecido'])),
}));

/** Playlist do YouTube importada: vídeos na ordem original e última sincronização. */
export const academyPlaylists = pgTable('academy_playlists', {
  id: id(),
  tenantId: tenantId(),
  playlistId: text('playlist_id').notNull(),
  title: text('title').notNull(),
  channel: text('channel'),
  videoIds: text('video_ids').array().notNull().default(sql`'{}'::text[]`),
  lastSyncedAt: ts('last_synced_at').notNull().defaultNow(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('academy_playlists_uq').on(t.tenantId, t.playlistId) }));

export const academyCourses = pgTable('academy_courses', {
  id: id(),
  tenantId: tenantId(),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description'),
  position: integer('position').notNull(),
  minWatchPct: integer('min_watch_pct'),
  createdAt: createdAt(),
}, (t) => ({ idx: index('academy_courses_idx').on(t.trackId, t.position) }));

export const academyModules = pgTable('academy_modules', {
  id: id(),
  tenantId: tenantId(),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id, { onDelete: 'cascade' }),
  courseId: uuid('course_id').notNull().references(() => academyCourses.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  position: integer('position').notNull(),
  playlistId: uuid('playlist_id').references(() => academyPlaylists.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('academy_modules_idx').on(t.courseId, t.position) }));

/** Aula = conteúdo colocado num módulo. O progresso é por aula (não por conteúdo): reutilizar não mistura registros. */
export const academyLessons = pgTable('academy_lessons', {
  id: id(),
  tenantId: tenantId(),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id, { onDelete: 'cascade' }),
  moduleId: uuid('module_id').notNull().references(() => academyModules.id, { onDelete: 'cascade' }),
  contentId: uuid('content_id').notNull().references(() => academyContents.id),
  title: text('title'),
  description: text('description'),
  position: integer('position').notNull(),
  required: boolean('required').notNull().default(true),
  minWatchPct: integer('min_watch_pct'),
  createdAt: createdAt(),
}, (t) => ({ idx: index('academy_lessons_idx').on(t.moduleId, t.position) }));

/** Versão publicada (fotografia da estrutura) e o caminho da aprovação. */
export const academyTrackVersions = pgTable('academy_track_versions', {
  id: id(),
  tenantId: tenantId(),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id),
  number: integer('number').notNull(),
  status: text('status').notNull().default('revisao_gerencia'),
  structure: jsonb('structure').$type<Record<string, unknown>>().notNull(),
  meta: jsonb('meta').$type<Record<string, unknown>>().notNull(),
  stages: text('stages').array().notNull().default(sql`'{}'::text[]`),
  submittedBy: uuid('submitted_by').references(() => users.id),
  submittedAt: ts('submitted_at'),
  publishedAt: ts('published_at'),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('academy_track_versions_uq').on(t.trackId, t.number),
  statusCk: check('academy_track_versions_status_ck', inList('status', ['revisao_gerencia', 'homologacao_diretoria', 'publicada', 'substituida', 'rejeitada', 'ajustes'])),
  oneOpen: uniqueIndex('academy_track_versions_one_open').on(t.trackId).where(sql`status in ('revisao_gerencia','homologacao_diretoria')`),
}));

/** Histórico da trilha (criação, edição, envio, decisões, publicação, atribuições), só acrescentado. */
export const academyTrackEvents = pgTable('academy_track_events', {
  id: id(),
  tenantId: tenantId(),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id),
  versionId: uuid('version_id'),
  type: text('type').notNull(),
  note: text('note'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('academy_track_events_idx').on(t.trackId, t.createdAt) }));

/** Inscrição (livre) ou atribuição (obrigatória ou individual), presa à versão em que a pessoa entrou. */
export const academyEnrollments = pgTable('academy_enrollments', {
  id: id(),
  tenantId: tenantId(),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id),
  versionId: uuid('version_id').notNull().references(() => academyTrackVersions.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  source: text('source').notNull(),
  assignedBy: uuid('assigned_by').references(() => users.id),
  dueOn: date('due_on', { mode: 'string' }),
  startedAt: ts('started_at'),
  completedAt: ts('completed_at'),
  lastLessonId: uuid('last_lesson_id'),
  createdAt: createdAt(),
}, (t) => ({
  uq: uniqueIndex('academy_enrollments_uq').on(t.trackId, t.userId),
  user: index('academy_enrollments_user_idx').on(t.tenantId, t.userId),
  srcCk: check('academy_enrollments_source_ck', inList('source', ['livre', 'obrigatoria', 'atribuida'])),
}));

/** Sessão do player (uma por aba/aparelho): o código vem do navegador; a sequência dos envios evita duplicar. */
export const academyPlaySessions = pgTable('academy_play_sessions', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  /** aula da versão publicada (a fotografia é a fonte; a cópia de trabalho pode mudar) */
  lessonId: uuid('lesson_id').notNull(),
  clientSessionId: text('client_session_id').notNull(),
  device: text('device'),
  lastSeq: integer('last_seq').notNull().default(0),
  startedAt: createdAt(),
  lastBeatAt: ts('last_beat_at'),
}, (t) => ({ uq: uniqueIndex('academy_play_sessions_uq').on(t.userId, t.lessonId, t.clientSessionId) }));

/** Cada envio do player (trechos, posição, crédito), só acrescentado: a trilha de auditoria do progresso. */
export const academyWatchBeats = pgTable('academy_watch_beats', {
  id: id(),
  tenantId: tenantId(),
  sessionId: uuid('session_id').notNull().references(() => academyPlaySessions.id),
  seq: integer('seq').notNull(),
  intervals: jsonb('intervals').$type<[number, number][]>().notNull(),
  position: integer('position_ms'),
  creditedMs: integer('credited_ms').notNull().default(0),
  rejectedMs: integer('rejected_ms').notNull().default(0),
  receivedAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('academy_watch_beats_uq').on(t.sessionId, t.seq) }));

/** Progresso por pessoa e aula: trechos unidos, segundos assistidos, percentual, última posição e conclusão. */
export const academyLessonProgress = pgTable('academy_lesson_progress', {
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  lessonId: uuid('lesson_id').notNull(),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id),
  intervals: jsonb('intervals').$type<[number, number][]>().notNull().default(sql`'[]'::jsonb`),
  watchedMs: integer('watched_ms').notNull().default(0),
  durationSeconds: integer('duration_seconds'),
  lastPositionMs: integer('last_position_ms').notNull().default(0),
  completedAt: ts('completed_at'),
  lastCreditAt: ts('last_credit_at'),
  updatedAt: updatedAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.lessonId] }), track: index('academy_lesson_progress_track_idx').on(t.trackId, t.userId) }));

/** Certificado da trilha: emitido na conclusão; a carga horária é a soma da duração das aulas que a pessoa concluiu. O PDF é guardado. */
export const academyCertificates = pgTable('academy_certificates', {
  id: id(),
  tenantId: tenantId(),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id),
  versionId: uuid('version_id').notNull().references(() => academyTrackVersions.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  code: text('code').notNull(),
  title: text('title').notNull(),
  seconds: integer('seconds').notNull(),
  lessons: integer('lessons').notNull(),
  /** nota na prova (melhor tentativa aprovada), quando a trilha tem prova */
  scorePct: integer('score_pct'),
  issuedOn: date('issued_on', { mode: 'string' }).notNull(),
  data: bytea('data').notNull(),
  createdAt: createdAt(),
}, (t) => ({ one: uniqueIndex('academy_certificates_user_uq').on(t.trackId, t.userId), code: uniqueIndex('academy_certificates_code_uq').on(t.tenantId, t.code) }));

/** Tentativa na prova da trilha: respostas, acertos, nota e aprovação, presa à versão em que a pessoa está. Só acrescentada. */
export const academyQuizAttempts = pgTable('academy_quiz_attempts', {
  id: id(),
  tenantId: tenantId(),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id),
  versionId: uuid('version_id').notNull().references(() => academyTrackVersions.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  answers: jsonb('answers').$type<Record<string, number>>().notNull(),
  correct: integer('correct').notNull(),
  total: integer('total').notNull(),
  scorePct: integer('score_pct').notNull(),
  passed: boolean('passed').notNull(),
  createdAt: createdAt(),
}, (t) => ({ mine: index('academy_quiz_attempts_user_idx').on(t.trackId, t.userId, t.versionId), pct: check('academy_quiz_attempts_pct_ck', sql`score_pct between 0 and 100`) }));

/** Anotação pessoal numa aula, presa a um ponto do vídeo (segundos). Só a própria pessoa vê. */
export const academyNotes = pgTable('academy_notes', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  trackId: uuid('track_id').notNull().references(() => academyTracks.id),
  lessonId: uuid('lesson_id').notNull(),
  positionSeconds: integer('position_seconds').notNull(),
  text: text('text').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ mine: index('academy_notes_user_idx').on(t.userId, t.trackId), pos: check('academy_notes_pos_ck', sql`${t.positionSeconds} >= 0`) }));

// ------------------------------------------------------------------ Dados Planejados (SLA dos chamados do GLPI)

/** Chamados do GLPI atribuídos aos grupos ou às pessoas mapeadas no cadastro de usuários. Espelho lido do GLPI. */
export const glpiQueueTickets = pgTable(
  'glpi_queue_tickets',
  {
    id: id(),
    tenantId: tenantId(),
    glpiId: integer('glpi_id').notNull(),
    entityId: integer('entity_id'),
    entityName: text('entity_name'),
    title: text('title').notNull(),
    categoryName: text('category_name'),
    /** Descrição do chamado ao abrir (texto, sem HTML, até 4000 caracteres): vai no aviso de chamado novo. */
    content: text('content'),
    requesterName: text('requester_name'),
    status: integer('status'),
    statusName: text('status_name'),
    priority: integer('priority'),
    openedAt: ts('opened_at').notNull(),
    /** prazo para solucionar (SLA/OLA do GLPI) e para assumir */
    dueSolveAt: ts('due_solve_at'),
    dueOwnAt: ts('due_own_at'),
    takenAt: ts('taken_at'),
    solvedAt: ts('solved_at'),
    closedAt: ts('closed_at'),
    groupIds: integer('group_ids').array().notNull().default(sql`'{}'::int[]`),
    groupNames: text('group_names').array().notNull().default(sql`'{}'::text[]`),
    glpiUserIds: integer('glpi_user_ids').array().notNull().default(sql`'{}'::int[]`),
    glpiUserNames: text('glpi_user_names').array().notNull().default(sql`'{}'::text[]`),
    /** pessoas do RevOps atribuídas (pelo usuário do GLPI no cadastro) */
    userIds: uuid('user_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** 1º atendimento: primeira mensagem (acompanhamento, tarefa ou solução) de uma pessoa do Comercial ligada ao GLPI */
    firstResponseAt: ts('first_response_at'),
    firstResponseBy: text('first_response_by'),
    /** menções (@) às pessoas do Comercial na descrição e na linha do tempo; a mais recente de cada pessoa */
    mentions: jsonb('mentions').$type<{ userId: string; name: string; by: string | null; at: string | null; answeredAt: string | null }[]>().notNull().default([]),
    /** pedidos de aprovação (validação) para pessoas ou grupos do Comercial; status 2 = aguardando, 3 = aprovado, 4 = recusado */
    approvals: jsonb('approvals').$type<{ validationId: number; userId: string | null; groupId: number | null; name: string; requester: string | null; at: string | null; status: number; decidedAt: string | null }[]>().notNull().default([]),
    /** pessoas do RevOps que abriram o chamado (requerentes no GLPI): visão "Requisitados" */
    requesterUserIds: uuid('requester_user_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** pessoas do RevOps citadas ou chamadas a aprovar (para quem vê só os seus) */
    relatedUserIds: uuid('related_user_ids').array().notNull().default(sql`'{}'::uuid[]`),
    glpiUpdatedAt: text('glpi_updated_at'),
    /** visto pela primeira vez pelo monitoramento (o aviso "chegou" só vale para o que chegou depois de ligar) */
    firstSeenAt: ts('first_seen_at').notNull().defaultNow(),
    lastSyncAt: ts('last_sync_at').notNull().defaultNow(),
    /** a integração atual não enxerga mais o chamado (404/403 na conferência): fora da lista e dos avisos; volta se aparecer de novo */
    removedAt: ts('removed_at'),
    removedReason: text('removed_reason'),
  },
  (t) => ({
    uq: uniqueIndex('glpi_queue_tickets_uq').on(t.tenantId, t.glpiId),
    open: index('glpi_queue_tickets_open_idx').on(t.tenantId, t.status),
    opened: index('glpi_queue_tickets_opened_idx').on(t.tenantId, t.openedAt),
  }),
);

/** Avisos enviados (um por chave, pessoa e canal: nunca repete o mesmo aviso). Append-only. */
export const glpiSlaAlerts = pgTable(
  'glpi_sla_alerts',
  {
    id: id(),
    tenantId: tenantId(),
    ticketId: uuid('ticket_id').references(() => glpiQueueTickets.id),
    /** ex.: "48213:venceu:1" ou "resumo:2026-11-25" */
    alertKey: text('alert_key').notNull(),
    stage: text('stage').notNull(),
    userId: uuid('user_id').notNull().references(() => users.id),
    channel: text('channel').notNull(),
    ok: boolean('ok').notNull(),
    error: text('error'),
    sentAt: ts('sent_at').notNull().defaultNow(),
  },
  (t) => ({
    uq: uniqueIndex('glpi_sla_alerts_uq').on(t.tenantId, t.alertKey, t.userId, t.channel),
    ticket: index('glpi_sla_alerts_ticket_idx').on(t.ticketId),
  }),
);

/** Régua, metas e responsáveis pelos avisos; estado da leitura do GLPI. */
export const glpiSlaSettings = pgTable('glpi_sla_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  enabled: boolean('enabled').notNull().default(false),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  /** líderes de cada grupo do GLPI: { "<glpiGroupId>": [userId…] } */
  groupLeaders: jsonb('group_leaders').$type<Record<string, string[]>>().notNull().default({}),
  /** gestão: recebe o escalonamento e o resumo geral */
  managerIds: uuid('manager_ids').array().notNull().default(sql`'{}'::uuid[]`),
  /** entidade raiz da leitura (com as subentidades) */
  rootEntityId: integer('root_entity_id').notNull().default(0),
  /** setores da área comercial (Comercial, Marketing, Sucesso do Cliente, Produto…): nome + grupos do GLPI de cada um */
  sectors: jsonb('sectors').$type<{ name: string; groupIds: number[]; groupNames: string[] }[]>().notNull().default([]),
  lastSyncAt: ts('last_sync_at'),
  lastRunAt: ts('last_run_at'),
  lastError: text('last_error'),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------- Acesso por IA (MCP): ChatGPT, Claude e outros clientes MCP entram com OAuth em nome do usuário
/** Liberação do administrador: só quem tem liberação ativa autoriza uma IA. Revogar corta todas as conexões do usuário. */
export const mcpGrants = pgTable('mcp_grants', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  /** leitura: só consulta; escrita: também cria tarefas e registra atividades */
  scope: text('scope').notNull().default('leitura'),
  /** clientes permitidos: claude, chatgpt, outros (Claude Code/desktop e afins pelo localhost) */
  clients: text('clients').array().notNull(),
  expiresAt: ts('expires_at'),
  note: text('note'),
  grantedBy: uuid('granted_by').references(() => users.id),
  createdAt: createdAt(),
  revokedAt: ts('revoked_at'),
  revokedBy: uuid('revoked_by').references(() => users.id),
}, (t) => ({
  usr: index('mcp_grants_user_idx').on(t.userId),
  scopeCk: check('mcp_grants_scope_ck', sql`${t.scope} in ('leitura', 'escrita')`),
}));

/** Clientes OAuth registrados dinamicamente (RFC 7591) pelo ChatGPT/Claude: públicos, sem segredo, PKCE obrigatório. */
export const mcpClients = pgTable('mcp_clients', {
  id: id(),
  clientId: text('client_id').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  redirectUris: text('redirect_uris').array().notNull(),
  createdAt: createdAt(),
  lastUsedAt: ts('last_used_at'),
}, (t) => ({ cid: uniqueIndex('mcp_clients_client_id_idx').on(t.clientId) }));

/** Pedido de autorização (tela de consentimento) e o código emitido: uso único, 10 minutos. */
export const mcpAuthRequests = pgTable('mcp_auth_requests', {
  id: id(),
  clientId: text('client_id').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  state: text('state'),
  resource: text('resource'),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  userId: uuid('user_id').references(() => users.id),
  grantId: uuid('grant_id').references(() => mcpGrants.id),
  scope: text('scope'),
  codeHash: text('code_hash'),
  createdAt: createdAt(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
}, (t) => ({ code: uniqueIndex('mcp_auth_requests_code_idx').on(t.codeHash) }));

/** Conexão de uma IA: token de acesso (1 h) e de renovação (30 dias, girado a cada uso). Guardamos só os hashes. */
export const mcpTokens = pgTable('mcp_tokens', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id').notNull().references(() => users.id),
  grantId: uuid('grant_id').notNull().references(() => mcpGrants.id),
  clientId: text('client_id').notNull(),
  clientKind: text('client_kind').notNull(),
  /** família de renovação: refresh reutilizado derruba a família inteira */
  familyId: uuid('family_id').notNull(),
  scope: text('scope').notNull(),
  accessHash: text('access_hash').notNull(),
  refreshHash: text('refresh_hash').notNull(),
  accessExpiresAt: ts('access_expires_at').notNull(),
  refreshExpiresAt: ts('refresh_expires_at').notNull(),
  createdAt: createdAt(),
  rotatedAt: ts('rotated_at'),
  lastUsedAt: ts('last_used_at'),
  lastUsedIp: text('last_used_ip'),
  revokedAt: ts('revoked_at'),
  revokedBy: uuid('revoked_by').references(() => users.id),
}, (t) => ({
  acc: uniqueIndex('mcp_tokens_access_idx').on(t.accessHash),
  ref: uniqueIndex('mcp_tokens_refresh_idx').on(t.refreshHash),
  usr: index('mcp_tokens_user_idx').on(t.userId),
  fam: index('mcp_tokens_family_idx').on(t.familyId),
}));

/**
 * Importação preparada (ADR-094): a IA do usuário (Claude/ChatGPT via MCP) lê o documento do lado dela e manda os itens
 * estruturados; nada é gravado no contrato até a pessoa conferir e confirmar na tela (Resumo ou Controle de Empenhos).
 */
export const importDrafts = pgTable('import_drafts', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  /** itens_contrato (Produtos e serviços do Resumo) · notas_empenho (relação de itens por NE) */
  target: text('target').notNull(),
  documentName: text('document_name'),
  /** de onde veio: ia_mcp, colagem… */
  source: text('source').notNull().default('ia_mcp'),
  rows: jsonb('rows').$type<Record<string, unknown>[]>().notNull(),
  notes: text('notes'),
  status: text('status').notNull().default('pendente'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  resolvedAt: ts('resolved_at'),
  resolvedBy: uuid('resolved_by').references(() => users.id),
  result: jsonb('result').$type<Record<string, unknown>>(),
}, (t) => ({
  ctIdx: index('import_drafts_contract_idx').on(t.contractId, t.status),
  st: check('import_drafts_status_chk', sql`${t.status} in ('pendente','confirmado','descartado')`),
  tg: check('import_drafts_target_chk', sql`${t.target} in ('itens_contrato','notas_empenho')`),
}));

// ------------------------------------------------------------------------------------------------ MyMind (ADR-096)
/**
 * MyMind: memória privada de gestão de UMA pessoa autorizada pela identidade (lista MYMIND_OWNERS no ambiente), não pelo
 * perfil. Toda tabela leva tenant + owner e toda consulta filtra pelos dois; nada daqui entra em busca global, painel,
 * notificação ou na auditoria corporativa (há auditoria própria, privada).
 */
export const mymindEvents = pgTable('mymind_events', {
  id: id(),
  tenantId: tenantId(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  title: text('title').notNull(),
  /** problema · ganho · decisao · risco · aprendizado · marco · oportunidade · intervencao · compromisso · percepcao · reflexao · observacao */
  category: text('category').notNull().default('observacao'),
  extraCategories: text('extra_categories').array().notNull().default(sql`'{}'::text[]`),
  /** dentro · fora · compartilhada · externo · nao_identificada */
  sphere: text('sphere').notNull().default('nao_identificada'),
  /** aberto · acompanhando · resolvido · arquivado */
  status: text('status').notNull().default('aberto'),
  criticality: text('criticality').notNull().default('media'),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  identifiedOn: date('identified_on', { mode: 'string' }),
  /** ciclo mensal de origem (AAAA-MM) */
  cycle: text('cycle').notNull(),
  summary: text('summary'),
  /** minha percepção: privada, fora das exportações por padrão */
  note: text('note'),
  originArea: text('origin_area'),
  impactedAreas: text('impacted_areas').array().notNull().default(sql`'{}'::text[]`),
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  watching: boolean('watching').notNull().default(false),
  dueOn: date('due_on', { mode: 'string' }),
  resolvedOn: date('resolved_on', { mode: 'string' }),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => ({
  own: index('mymind_events_owner_idx').on(t.tenantId, t.ownerId, t.cycle),
  st: check('mymind_events_status_chk', sql`${t.status} in ('aberto','acompanhando','resolvido','arquivado')`),
}));

/** Linha do tempo interna do acontecimento: esclarecimentos, evidências, decisões, resolução, aprendizado (append-only). */
export const mymindUpdates = pgTable('mymind_updates', {
  id: id(),
  tenantId: tenantId(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  eventId: uuid('event_id').notNull().references(() => mymindEvents.id),
  kind: text('kind').notNull(),
  body: text('body'),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  createdAt: createdAt(),
}, (t) => ({ ev: index('mymind_updates_event_idx').on(t.eventId) }));

/** Fonte capturada do RevOps: referência dinâmica (tipo + id + link) e snapshot imutável do momento da captura. */
export const mymindSources = pgTable('mymind_sources', {
  id: id(),
  tenantId: tenantId(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  eventId: uuid('event_id').notNull().references(() => mymindEvents.id),
  updateId: uuid('update_id').references(() => mymindUpdates.id),
  kind: text('kind').notNull(),
  entityId: text('entity_id'),
  module: text('module').notNull(),
  title: text('title').notNull(),
  url: text('url').notNull(),
  snapshot: jsonb('snapshot').$type<{ status?: string | null; fields: { key: string; label: string; value: string }[]; filters?: Record<string, string> }>().notNull(),
  capturedAt: ts('captured_at').notNull().defaultNow(),
}, (t) => ({ ev: index('mymind_sources_event_idx').on(t.eventId), ent: index('mymind_sources_entity_idx').on(t.ownerId, t.kind, t.entityId) }));

export const mymindEvidences = pgTable('mymind_evidences', {
  id: id(),
  tenantId: tenantId(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  eventId: uuid('event_id').notNull().references(() => mymindEvents.id),
  updateId: uuid('update_id').references(() => mymindUpdates.id),
  name: text('name').notNull(),
  mime: text('mime'),
  data: bytea('data'),
  link: text('link'),
  createdAt: createdAt(),
}, (t) => ({ ev: index('mymind_evidences_event_idx').on(t.eventId) }));

/** Grafo: acontecimento → acontecimento (causa, consequência, dependência, recorrência, resolução…). */
export const mymindLinks = pgTable('mymind_links', {
  id: id(),
  tenantId: tenantId(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  fromId: uuid('from_id').notNull().references(() => mymindEvents.id),
  toId: uuid('to_id').notNull().references(() => mymindEvents.id),
  kind: text('kind').notNull(),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('mymind_links_uq').on(t.fromId, t.toId, t.kind) }));

/** Auditoria privada do MyMind (não vai para a auditoria corporativa, que administradores leem). */
export const mymindAudit = pgTable('mymind_audit', {
  id: id(),
  tenantId: tenantId(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  action: text('action').notNull(),
  targetId: uuid('target_id'),
  at: ts('at').notNull().defaultNow(),
});

// --------------------------------------------------------------- jornadas de qualquer objeto (05/12/2026)
// Leads, contratos, atividades, contas do Sucesso do Cliente e chamados do GLPI. As jornadas de venda (oportunidades)
// continuam em `pipelines`; estas têm tabelas próprias para não mudar nada nas telas de oportunidade.

export const objectJourneys = pgTable(
  'object_journeys',
  {
    id: id(),
    tenantId: tenantId(),
    object: text('object').notNull(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    /** todo objeto novo entra na primeira etapa */
    autoEnter: boolean('auto_enter').notNull().default(false),
    active: boolean('active').notNull().default(true),
    position: integer('position').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    uq: uniqueIndex('object_journeys_uq').on(t.tenantId, t.key),
    objectIdx: index('object_journeys_object_idx').on(t.tenantId, t.object),
    objectCk: check('object_journeys_object_ck', inList('object', ['lead', 'contrato', 'atividade', 'conta', 'chamado'])),
  }),
);

export const objectJourneyStages = pgTable(
  'object_journey_stages',
  {
    id: id(),
    tenantId: tenantId(),
    journeyId: uuid('journey_id').notNull().references(() => objectJourneys.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    name: text('name').notNull(),
    /** open | done | canceled */
    kind: text('kind').notNull().default('open'),
    color: text('color'),
    position: integer('position').notNull(),
    active: boolean('active').notNull().default(true),
  },
  (t) => ({
    uq: uniqueIndex('object_journey_stages_uq').on(t.journeyId, t.key),
    kindCk: check('object_journey_stages_kind_ck', inList('kind', ['open', 'done', 'canceled'])),
  }),
);

export const objectJourneyAutomations = pgTable(
  'object_journey_automations',
  {
    id: id(),
    tenantId: tenantId(),
    journeyId: uuid('journey_id').notNull().references(() => objectJourneys.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    trigger: jsonb('trigger').$type<Record<string, unknown>>().notNull(),
    actions: jsonb('actions').$type<Record<string, unknown>[]>().notNull(),
    position: integer('position').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({ journeyIdx: index('object_journey_automations_journey_idx').on(t.journeyId) }),
);

/** Cada objeto dentro de uma jornada: em que etapa está e desde quando. */
export const objectJourneyItems = pgTable(
  'object_journey_items',
  {
    id: id(),
    tenantId: tenantId(),
    journeyId: uuid('journey_id').notNull().references(() => objectJourneys.id),
    object: text('object').notNull(),
    objectId: uuid('object_id').notNull(),
    stageKey: text('stage_key').notNull(),
    stageChangedAt: ts('stage_changed_at').notNull().defaultNow(),
    addedBy: uuid('added_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    removedAt: ts('removed_at'),
  },
  (t) => ({
    uq: uniqueIndex('object_journey_items_uq').on(t.journeyId, t.objectId),
    objIdx: index('object_journey_items_obj_idx').on(t.tenantId, t.object, t.objectId),
  }),
);

/** Histórico de etapas de cada item (quem moveu, de onde para onde, por quê). */
export const objectJourneyItemEvents = pgTable(
  'object_journey_item_events',
  {
    id: id(),
    tenantId: tenantId(),
    itemId: uuid('item_id').notNull().references(() => objectJourneyItems.id),
    fromStage: text('from_stage'),
    toStage: text('to_stage'),
    actorId: uuid('actor_id').references(() => users.id),
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => ({ itemIdx: index('object_journey_item_events_item_idx').on(t.itemId, t.createdAt) }),
);

/** Execuções das automações (o que cada uma fez e se deu certo). */
export const objectJourneyRuns = pgTable(
  'object_journey_runs',
  {
    id: id(),
    tenantId: tenantId(),
    automationId: uuid('automation_id').notNull().references(() => objectJourneyAutomations.id),
    object: text('object').notNull(),
    objectId: uuid('object_id').notNull(),
    status: text('status').notNull(),
    /** gatilhos agendados: evita disparar duas vezes pela mesma condição (ex.: "vencendo:2026-12-31") */
    dedupeKey: text('dedupe_key'),
    detail: jsonb('detail').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => ({
    autoIdx: index('object_journey_runs_auto_idx').on(t.automationId, t.objectId),
    dedupeUq: uniqueIndex('object_journey_runs_dedupe_uq').on(t.automationId, t.objectId, t.dedupeKey),
    statusCk: check('object_journey_runs_status_ck', inList('status', ['ok', 'erro', 'ignorado'])),
  }),
);

/**
 * Fila de eventos (outbox): os módulos gravam o evento na mesma transação da mudança; o processamento roda logo
 * depois da resposta e também a cada 5 minutos. Assim um rollback nunca dispara e-mail ou tarefa.
 */
export const objectJourneyEvents = pgTable(
  'object_journey_events',
  {
    id: id(),
    tenantId: tenantId(),
    object: text('object').notNull(),
    objectId: uuid('object_id').notNull(),
    type: text('type').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
    processedAt: ts('processed_at'),
    error: text('error'),
  },
  (t) => ({ pendingIdx: index('object_journey_events_pending_idx').on(t.tenantId, t.processedAt, t.createdAt) }),
);

/** Modelos de WhatsApp com escalonamento por nível (05/12/2026): um por empresa e tipo de aviso; configuração validada no domínio. */
export const waTemplates = pgTable(
  'wa_templates',
  {
    tenantId: tenantId(),
    event: text('event').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.event] }), eventCk: check('wa_templates_event_ck', inList('event', ['glpi_chamado', 'contrato_alerta', 'contrato_atividade', 'aprovacao'])) }),
);

/** Envios do escalonamento: um por pendência, nível e pessoa (reservado antes de enviar: nunca repete). Append-only. */
export const waEscalationSends = pgTable(
  'wa_escalation_sends',
  {
    id: id(),
    tenantId: tenantId(),
    event: text('event').notNull(),
    subjectId: text('subject_id').notNull(),
    subjectLabel: text('subject_label'),
    level: text('level').notNull(),
    userId: uuid('user_id').notNull().references(() => users.id),
    phone: text('phone'),
    status: text('status').notNull().default('reservado'),
    error: text('error'),
    message: text('message'),
    sentAt: createdAt(),
  },
  (t) => ({
    uq: uniqueIndex('wa_escalation_sends_uq').on(t.tenantId, t.event, t.subjectId, t.level, t.userId),
    recentIdx: index('wa_escalation_sends_recent_idx').on(t.tenantId, t.sentAt),
    statusCk: check('wa_escalation_sends_status_ck', inList('status', ['reservado', 'enviado', 'falhou', 'sem_contato', 'nao_configurado'])),
    levelCk: check('wa_escalation_sends_level_ck', inList('level', ['operador', 'lideranca', 'gestao', 'diretoria', 'abertura'])),
  }),
);

// ------------------------------------------------------------------------------------------------ Zenith (ADR-097)
/** Envios do contrato ao Zenith (append-only): o último com sucesso guarda os ids do cliente e do contrato no Zenith. */
export const zenithSyncs = pgTable('zenith_syncs', {
  id: id(),
  tenantId: tenantId(),
  contractId: uuid('contract_id').notNull().references(() => contracts.id),
  versionId: uuid('version_id'),
  /** ok · erro */
  status: text('status').notNull(),
  /** criado · atualizado · vinculado (encontrado no Zenith pelo número/CNPJ) */
  action: text('action'),
  zenithClienteId: integer('zenith_cliente_id'),
  zenithContratoId: integer('zenith_contrato_id'),
  message: text('message').notNull(),
  /** o que foi enviado (sem segredos), para conferência */
  payload: jsonb('payload'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({
  byContract: index('zenith_syncs_contract_idx').on(t.contractId, t.createdAt),
  st: check('zenith_syncs_status_ck', sql`${t.status} in ('ok','erro')`),
}));

// ------------------------------------------------------------------------------------------------ Béka / IA (ADR-099)
/** Modelos de IA cadastrados pelo administrador (nome de modelo nunca fica no código). */
export const aiModels = pgTable('ai_models', {
  id: id(),
  tenantId: tenantId(),
  provider: text('provider').notNull(),
  modelId: text('model_id').notNull(),
  label: text('label').notNull(),
  /** economico · avancado */
  tier: text('tier').notNull().default('economico'),
  contextTokens: integer('context_tokens'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('ai_models_uq').on(t.tenantId, t.provider, t.modelId), pv: check('ai_models_provider_ck', sql`${t.provider} in ('openai','anthropic')`) }));

/** Preços em US$ por 1 milhão de tokens, versionados (append-only): o custo de cada execução usa o preço vigente na hora. */
export const aiModelPrices = pgTable('ai_model_prices', {
  id: id(),
  tenantId: tenantId(),
  modelRef: uuid('model_ref').notNull().references(() => aiModels.id),
  inputPerM: text('input_per_m').notNull(),
  outputPerM: text('output_per_m').notNull(),
  cacheReadPerM: text('cache_read_per_m'),
  validFrom: ts('valid_from').notNull().defaultNow(),
  createdBy: uuid('created_by').references(() => users.id),
}, (t) => ({ byModel: index('ai_model_prices_model_idx').on(t.modelRef, t.validFrom) }));

/** Configuração de IA do tenant: roteamento, limites financeiros e câmbio. */
export const aiSettings = pgTable('ai_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  config: jsonb('config').$type<{ routes?: import('@isp/domain').AiRoute[]; budget?: import('@isp/domain').AiBudget; usdBrl?: number; enabled?: boolean }>().notNull().default(sql`'{}'::jsonb`),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by').references(() => users.id),
});

/** Skill (competência da Béka). A configuração operacional fica aqui, separada dos arquivos importados. */
export const aiSkills = pgTable('ai_skills', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  displayName: text('display_name').notNull(),
  category: text('category').notNull().default('licitacoes'),
  status: text('status').notNull().default('importada'),
  /** bk (pacote próprio da BK) · importada */
  origin: text('origin').notNull().default('importada'),
  currentVersionId: uuid('current_version_id'),
  config: jsonb('config').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => ({ uq: uniqueIndex('ai_skills_uq').on(t.tenantId, t.name) }));

/** Versão imutável de uma Skill: arquivos originais, hash, frontmatter e resultado das validações. */
export const aiSkillVersions = pgTable('ai_skill_versions', {
  id: id(),
  tenantId: tenantId(),
  skillId: uuid('skill_id').notNull().references(() => aiSkills.id),
  version: integer('version').notNull(),
  hash: text('hash').notNull(),
  /** arquivos do pacote: caminho relativo, tamanho, tipo e conteúdo em base64 */
  files: jsonb('files').$type<{ path: string; size: number; kind: string; b64: string }[]>().notNull(),
  frontmatter: jsonb('frontmatter').$type<Record<string, unknown>>().notNull(),
  body: text('body').notNull(),
  validation: jsonb('validation').$type<import('@isp/domain').SkillValidation>().notNull(),
  compatibility: text('compatibility').notNull(),
  source: text('source').notNull(),
  importedBy: uuid('imported_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('ai_skill_versions_uq').on(t.skillId, t.version), byHash: index('ai_skill_versions_hash_idx').on(t.tenantId, t.hash) }));

/** Histórico da Skill (append-only): importação, mudanças de status, configuração, rollback. */
export const aiSkillEvents = pgTable('ai_skill_events', {
  id: id(),
  tenantId: tenantId(),
  skillId: uuid('skill_id').notNull().references(() => aiSkills.id),
  versionId: uuid('version_id'),
  action: text('action').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status'),
  note: text('note'),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ bySkill: index('ai_skill_events_skill_idx').on(t.skillId, t.createdAt) }));

/** Cada execução de IA (ou bloqueio/cache): base do controle de consumo, custos e auditoria. */
export const aiRuns = pgTable('ai_runs', {
  id: id(),
  tenantId: tenantId(),
  skillId: uuid('skill_id').references(() => aiSkills.id),
  skillVersionId: uuid('skill_version_id').references(() => aiSkillVersions.id),
  opportunityId: uuid('opportunity_id').references(() => opportunities.id),
  /** producao · teste (teste nunca altera dados) */
  mode: text('mode').notNull().default('producao'),
  activity: text('activity').notNull(),
  event: text('event'),
  provider: text('provider'),
  modelId: text('model_id'),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
  costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }),
  costBrlCents: integer('cost_brl_cents'),
  durationMs: integer('duration_ms').notNull().default(0),
  /** ok · erro · bloqueado · cache · sem_llm */
  status: text('status').notNull(),
  error: text('error'),
  retries: integer('retries').notNull().default(0),
  escalation: text('escalation'),
  cacheHit: boolean('cache_hit').notNull().default(false),
  actorId: uuid('actor_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ month: index('ai_runs_month_idx').on(t.tenantId, t.createdAt), byOpp: index('ai_runs_opp_idx').on(t.opportunityId), bySkill: index('ai_runs_skill_idx').on(t.skillId) }));

/** Cache de resultados: a chave inclui Skill, versão, documentos, schema, regras e modelo. */
export const aiCache = pgTable('ai_cache', {
  tenantId: tenantId(),
  key: text('key').notNull(),
  skillVersionId: uuid('skill_version_id'),
  result: jsonb('result').notNull(),
  hits: integer('hits').notNull().default(0),
  createdAt: createdAt(),
}, (t) => ({ pk: uniqueIndex('ai_cache_pk').on(t.tenantId, t.key) }));

// ---------------------------------------------------------------- ABM — plano trimestral (Playbook ABM, fase 1)
/** Plano do trimestre: a gestão escolhe as contas-alvo; a pirâmide mostra só essas. Encerrado = congelado. */
export const abmQuarterPlans = pgTable(
  'abm_quarter_plans',
  {
    id: id(),
    tenantId: tenantId(),
    year: integer('year').notNull(),
    quarter: integer('quarter').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    status: text('status').notNull().default('rascunho'),
    objective: text('objective'),
    ownerId: uuid('owner_id').notNull().references(() => users.id),
    /** capacidade por Tier definida pela gestão ({ "1": 5, "2": 15, "3": 40 }); vazio = sem limite informado */
    capacity: jsonb('capacity').$type<Partial<Record<'1' | '2' | '3', number>>>().notNull().default(sql`'{}'::jsonb`),
    /** faixas de Tier usadas, gravadas na aprovação */
    bands: jsonb('bands').$type<{ tier1Above: number; tier2From: number; version: number } | null>(),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: ts('approved_at'),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: ts('closed_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    rowVersion: rowVersion(),
  },
  (t) => ({
    uq: uniqueIndex('abm_quarter_plans_uq').on(t.tenantId, t.year, t.quarter),
    qCk: check('abm_quarter_plans_q_ck', sql`${t.quarter} between 1 and 4`),
    statusCk: check('abm_quarter_plans_status_ck', inList('status', ['rascunho', 'aprovado', 'em_execucao', 'encerrado'])),
  }),
);
/** Conta-alvo do trimestre (ID canônico do CRM). Remoção é lógica, com motivo; o fechamento congela score, Tier e classe. */
export const abmQuarterAccounts = pgTable(
  'abm_quarter_accounts',
  {
    id: id(),
    tenantId: tenantId(),
    planId: uuid('plan_id').notNull().references(() => abmQuarterPlans.id),
    contactId: uuid('contact_id').notNull().references(() => contacts.id),
    justification: text('justification'),
    selectedBy: uuid('selected_by').references(() => users.id),
    selectedAt: ts('selected_at').notNull().defaultNow(),
    tierOverride: integer('tier_override'),
    tierOverrideReason: text('tier_override_reason'),
    frozen: jsonb('frozen').$type<{ score: number | null; tier: number | null; classKey: string | null; assessedAt: string | null; overridden: boolean } | null>(),
    removedAt: ts('removed_at'),
    removedBy: uuid('removed_by').references(() => users.id),
    removedReason: text('removed_reason'),
  },
  (t) => ({
    uq: uniqueIndex('abm_quarter_accounts_uq').on(t.planId, t.contactId).where(sql`removed_at is null`),
    idx: index('abm_quarter_accounts_idx').on(t.tenantId, t.contactId),
    tierCk: check('abm_quarter_accounts_tier_ck', sql`${t.tierOverride} is null or ${t.tierOverride} between 1 and 3`),
  }),
);
/** Trilha do plano (append-only): criação, inclusões, remoções, aprovação, início, fechamento, ajuste de Tier. */
export const abmQuarterEvents = pgTable(
  'abm_quarter_events',
  {
    id: id(),
    tenantId: tenantId(),
    planId: uuid('plan_id').notNull().references(() => abmQuarterPlans.id),
    contactId: uuid('contact_id').references(() => contacts.id),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => ({ idx: index('abm_quarter_events_idx').on(t.tenantId, t.planId, t.createdAt) }),
);

// ---------------------------------------------------------------- ABM — clusters, ficha da conta e canais (Playbook ABM, fase 2)
export const abmClusters = pgTable('abm_clusters', {
  id: id(), tenantId: tenantId(), name: text('name').notNull(), problem: text('problem'), active: boolean('active').notNull().default(true), sort: integer('sort').notNull().default(0),
  createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => ({ uq: uniqueIndex('abm_clusters_uq').on(t.tenantId, sql`lower(${t.name})`) }));
export const abmAccountClusters = pgTable('abm_account_clusters', {
  id: id(), tenantId: tenantId(), contactId: uuid('contact_id').notNull().references(() => contacts.id), clusterId: uuid('cluster_id').notNull().references(() => abmClusters.id),
  createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('abm_account_clusters_uq').on(t.contactId, t.clusterId), idx: index('abm_account_clusters_idx').on(t.tenantId, t.clusterId) }));
/** Atributos ABM da conta (só o que não existe no CRM): hipótese, receita potencial, portfólio e próxima ação. */
export const abmAccountProfiles = pgTable('abm_account_profiles', {
  id: id(), tenantId: tenantId(), contactId: uuid('contact_id').notNull().references(() => contacts.id),
  hypothesis: text('hypothesis'), potentialRevenueCents: bigint('potential_revenue_cents', { mode: 'number' }), portfolio: text('portfolio'),
  nextAction: text('next_action'), nextActionOn: date('next_action_on', { mode: 'string' }),
  updatedBy: uuid('updated_by').references(() => users.id), updatedAt: updatedAt(), rowVersion: rowVersion(),
}, (t) => ({ uq: uniqueIndex('abm_account_profiles_uq').on(t.tenantId, t.contactId) }));
/** Evidência da conta: origem, link http(s), data, observação e grau de validação. Arquivar, nunca apagar. */
export const abmEvidences = pgTable('abm_evidences', {
  id: id(), tenantId: tenantId(), contactId: uuid('contact_id').notNull().references(() => contacts.id),
  origin: text('origin').notNull(), url: text('url'), observedOn: date('observed_on', { mode: 'string' }).notNull(), note: text('note').notNull(), validation: text('validation').notNull().default('hipotese'),
  createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(), archivedAt: ts('archived_at'), archivedBy: uuid('archived_by').references(() => users.id),
}, (t) => ({ idx: index('abm_evidences_idx').on(t.tenantId, t.contactId), valCk: check('abm_evidences_val_ck', inList('validation', ['hipotese', 'em_validacao', 'validada'])) }));
/** Catálogo de canais (o meio). Ativo exige responsável; nenhuma plataforma é ativada por aqui. */
export const abmChannels = pgTable('abm_channels', {
  id: id(), tenantId: tenantId(), group: text('group').notNull(), name: text('name').notNull(), status: text('status').notNull().default('em_avaliacao'),
  ownerId: uuid('owner_id').references(() => users.id), audience: text('audience'), format: text('format'), frequency: text('frequency'), kpi: text('kpi'),
  plannedCostCents: bigint('planned_cost_cents', { mode: 'number' }), rules: text('rules'), integration: text('integration'), sort: integer('sort').notNull().default(0),
  createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(), updatedAt: updatedAt(), rowVersion: rowVersion(),
}, (t) => ({ uq: uniqueIndex('abm_channels_uq').on(t.tenantId, sql`lower(${t.name})`) }));
/** Trilha das mudanças de clusters, ficha, evidências e canais (append-only). */
export const abmChangeLog = pgTable('abm_change_log', {
  id: id(), tenantId: tenantId(), entity: text('entity').notNull(), entityId: uuid('entity_id'), contactId: uuid('contact_id').references(() => contacts.id),
  type: text('type').notNull(), payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`), actorId: uuid('actor_id').references(() => users.id), createdAt: createdAt(),
}, (t) => ({ idx: index('abm_change_log_idx').on(t.tenantId, t.contactId, t.createdAt) }));

// ---------------------------------------------------------------- ABM — play do trimestre (Playbook ABM, fase 3)
/** Modelo da biblioteca executado nas contas-alvo de um plano: dono, prazo, plano de medição e ciclo de vida. */
export const abmQuarterPlays = pgTable('abm_quarter_plays', {
  id: id(), tenantId: tenantId(), planId: uuid('plan_id').notNull().references(() => abmQuarterPlans.id), playId: uuid('play_id').notNull().references(() => abmPlays.id),
  playVersion: integer('play_version').notNull(), title: text('title').notNull(), market: text('market').notNull().default('ambos'), clusterId: uuid('cluster_id').references(() => abmClusters.id),
  ownerId: uuid('owner_id').references(() => users.id), validatorId: uuid('validator_id').references(() => users.id),
  startOn: date('start_on', { mode: 'string' }), deadlineOn: date('deadline_on', { mode: 'string' }), status: text('status').notNull().default('rascunho'), statusReason: text('status_reason'),
  measurement: jsonb('measurement').$type<import('@isp/domain').MeasurementPlan>().notNull(),
  approvedBy: uuid('approved_by').references(() => users.id), approvedAt: ts('approved_at'), startedAt: ts('started_at'), closedAt: ts('closed_at'),
  zeroCostValidatedBy: uuid('zero_cost_validated_by').references(() => users.id), zeroCostValidatedAt: ts('zero_cost_validated_at'),
  createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(), updatedAt: updatedAt(), rowVersion: rowVersion(),
}, (t) => ({ idx: index('abm_quarter_plays_idx').on(t.tenantId, t.planId, t.status) }));
export const abmQuarterPlayAccounts = pgTable('abm_quarter_play_accounts', {
  id: id(), tenantId: tenantId(), quarterPlayId: uuid('quarter_play_id').notNull().references(() => abmQuarterPlays.id), contactId: uuid('contact_id').notNull().references(() => contacts.id),
  runId: uuid('run_id').references(() => abmPlayRuns.id), createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('abm_quarter_play_accounts_uq').on(t.quarterPlayId, t.contactId), idx: index('abm_quarter_play_accounts_contact_idx').on(t.tenantId, t.contactId) }));

// ---------------------------------------------------------------- ABM — avaliação da play do trimestre (Playbook ABM, fase 4)
/** Resultado por conta: valor ou evento, engajamento e evidência. Só o validado entra na consolidação. */
export const abmQplayResults = pgTable('abm_qplay_results', {
  id: id(), tenantId: tenantId(), quarterPlayId: uuid('quarter_play_id').notNull().references(() => abmQuarterPlays.id), contactId: uuid('contact_id').notNull().references(() => contacts.id),
  value: numeric('value', { precision: 18, scale: 2 }), event: boolean('event'), engaged: boolean('engaged').notNull().default(false), engagementKind: text('engagement_kind'),
  evidenceSource: text('evidence_source'), evidenceRef: text('evidence_ref'), evidenceUrl: text('evidence_url'), observedOn: date('observed_on', { mode: 'string' }), note: text('note'),
  status: text('status').notNull().default('informado'), informedBy: uuid('informed_by').references(() => users.id), informedAt: ts('informed_at').notNull().defaultNow(),
  validatedBy: uuid('validated_by').references(() => users.id), validatedAt: ts('validated_at'), returnReason: text('return_reason'), rowVersion: rowVersion(),
}, (t) => ({ uq: uniqueIndex('abm_qplay_results_uq').on(t.quarterPlayId, t.contactId) }));
/** Avaliação versionada: o dono envia, a gestão (ou o validador) valida ou devolve; reabrir cria nova versão. */
export const abmQplayEvaluations = pgTable('abm_qplay_evaluations', {
  id: id(), tenantId: tenantId(), quarterPlayId: uuid('quarter_play_id').notNull().references(() => abmQuarterPlays.id), version: integer('version').notNull(),
  status: text('status').notNull().default('rascunho'), result: text('result'), early: boolean('early').notNull().default(false),
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  learnings: text('learnings'), reason: text('reason'), recommendation: text('recommendation'), nextAction: text('next_action'),
  submittedBy: uuid('submitted_by').references(() => users.id), submittedAt: ts('submitted_at'), validatedBy: uuid('validated_by').references(() => users.id), validatedAt: ts('validated_at'),
  returnReason: text('return_reason'), reopenReason: text('reopen_reason'), createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(), rowVersion: rowVersion(),
}, (t) => ({ uq: uniqueIndex('abm_qplay_evaluations_uq').on(t.quarterPlayId, t.version) }));

/** ABM fase 5: investimento e retorno da play do trimestre (dimensão analítica do orçamento; nada aqui lança dinheiro). */
export const abmQplayEstimates = pgTable('abm_qplay_estimates', {
  id: id(), tenantId: tenantId(), quarterPlayId: uuid('quarter_play_id').notNull().references(() => abmQuarterPlays.id), description: text('description').notNull(),
  competence: text('competence').notNull(), qty: integer('qty').notNull().default(1), unitCents: bigint('unit_cents', { mode: 'number' }).notNull(),
  costCenterId: uuid('cost_center_id').notNull().references(() => costCenters.id), accountId: uuid('account_id').notNull().references(() => budgetAccounts.id),
  lineId: uuid('line_id').references(() => budgetLines.id), createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(), deletedAt: ts('deleted_at'),
});
export const abmQplayAllocations = pgTable('abm_qplay_allocations', {
  id: id(), tenantId: tenantId(), quarterPlayId: uuid('quarter_play_id').notNull().references(() => abmQuarterPlays.id), lineId: uuid('line_id').notNull().references(() => budgetLines.id),
  capCents: bigint('cap_cents', { mode: 'number' }).notNull(), status: text('status').notNull().default('proposta'), version: integer('version').notNull().default(1), note: text('note'),
  requestedBy: uuid('requested_by').references(() => users.id), requestedAt: ts('requested_at').notNull().defaultNow(), decidedBy: uuid('decided_by').references(() => users.id), decidedAt: ts('decided_at'), decisionNote: text('decision_note'),
});
export const abmQplayCostLinks = pgTable('abm_qplay_cost_links', {
  id: id(), tenantId: tenantId(), quarterPlayId: uuid('quarter_play_id').notNull().references(() => abmQuarterPlays.id), factType: text('fact_type').notNull(), factId: uuid('fact_id').notNull(),
  shareCents: bigint('share_cents', { mode: 'number' }).notNull(), criterion: text('criterion').notNull(), status: text('status').notNull().default('ativo'),
  createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(), revertedBy: uuid('reverted_by').references(() => users.id), revertedAt: ts('reverted_at'), revertReason: text('revert_reason'),
});
export const abmQplayAttributions = pgTable('abm_qplay_attributions', {
  id: id(), tenantId: tenantId(), quarterPlayId: uuid('quarter_play_id').notNull().references(() => abmQuarterPlays.id), opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  kind: text('kind').notNull(), sharePct: integer('share_pct').notNull(), eventOn: date('event_on', { mode: 'string' }).notNull(), evidence: text('evidence').notNull(),
  revenueCents: bigint('revenue_cents', { mode: 'number' }), variableCostCents: bigint('variable_cost_cents', { mode: 'number' }), revenuePeriod: text('revenue_period'),
  status: text('status').notNull().default('informado'), createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(),
  reviewedBy: uuid('reviewed_by').references(() => users.id), reviewedAt: ts('reviewed_at'), reviewNote: text('review_note'),
});

/** Entidade do GLPI ligada à conta (contractId nulo) ou a um contrato dela: de onde vêm os chamados lidos por entidade. */
export const glpiEntityLinks = pgTable('glpi_entity_links', {
  id: id(), tenantId: tenantId(), contactId: uuid('contact_id').notNull().references(() => contacts.id), contractId: uuid('contract_id').references(() => contracts.id),
  entityId: integer('entity_id').notNull(), entityName: text('entity_name'), createdBy: uuid('created_by').references(() => users.id), createdAt: createdAt(),
  removedBy: uuid('removed_by').references(() => users.id), removedAt: ts('removed_at'),
});
/** Chamados do GLPI lidos por entidade vinculada (todos os chamados da entidade, não só os da fila da equipe). */
export const glpiEntityTickets = pgTable('glpi_entity_tickets', {
  id: id(), tenantId: tenantId(), glpiId: integer('glpi_id').notNull(), entityId: integer('entity_id').notNull(), entityName: text('entity_name'), title: text('title').notNull(),
  categoryName: text('category_name'), status: integer('status'), priority: integer('priority'), openedAt: ts('opened_at').notNull(), dueSolveAt: ts('due_solve_at'),
  solvedAt: ts('solved_at'), closedAt: ts('closed_at'), glpiUpdatedAt: text('glpi_updated_at'), lastSyncAt: ts('last_sync_at').notNull().defaultNow(),
}, (t) => ({ uq: uniqueIndex('glpi_entity_tickets_uq').on(t.tenantId, t.glpiId) }));
export const glpiEntitySync = pgTable('glpi_entity_sync', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id), entityId: integer('entity_id').notNull(), lastSyncAt: ts('last_sync_at'), lastError: text('last_error'),
}, (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.entityId] }) }));

// ---------------------------------------------------------------- Evidências e setores marcados nos cartões (tarefas e Marketing)
/** Evidência em vínculo de um cartão: endereço externo, negociação, tarefa ou cartão do Marketing. */
export const cardLinks = pgTable('card_links', {
  id: id(),
  tenantId: tenantId(),
  cardType: text('card_type').notNull(),
  cardId: uuid('card_id').notNull(),
  kind: text('kind').notNull(),
  url: text('url'),
  targetId: uuid('target_id'),
  label: text('label').notNull(),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  removedBy: uuid('removed_by').references(() => users.id),
  removedAt: ts('removed_at'),
}, (t) => ({ card: index('card_links_card_idx').on(t.tenantId, t.cardType, t.cardId) }));

/** Setor marcado num cartão: há dependência dele; o cartão aparece no quadro desse setor. */
export const cardSectorMarks = pgTable('card_sector_marks', {
  id: id(),
  tenantId: tenantId(),
  cardType: text('card_type').notNull(),
  cardId: uuid('card_id').notNull(),
  board: text('board').notNull(),
  reason: text('reason'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  removedBy: uuid('removed_by').references(() => users.id),
  removedAt: ts('removed_at'),
}, (t) => ({ board: index('card_sector_marks_board_idx').on(t.tenantId, t.board) }));

/** Modelo do pacto de compromisso da Sprint (e-mail do planejamento) por quadro; cada versão é uma linha, vale a mais recente. */
export const sprintPactTemplates = pgTable('sprint_pact_templates', {
  id: id(),
  tenantId: tenantId(),
  boardKey: text('board_key').notNull(),
  template: jsonb('template').$type<import('@isp/domain').SprintPactTemplate>().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ idx: index('sprint_pact_templates_idx').on(t.tenantId, t.boardKey, t.createdAt) }));

/** Imagem da assinatura no rodapé do e-mail do pacto, por quadro (ADR-147). Sem ela, vale a imagem da assinatura de e-mail de quem envia. */
export const sprintPactSignatures = pgTable('sprint_pact_signatures', {
  tenantId: tenantId(),
  boardKey: text('board_key').notNull(),
  mime: text('mime').notNull(),
  data: bytea('data').notNull(),
  width: integer('width').notNull().default(400),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.boardKey] }) }));

// --------------------------------------------------------------- central de notificações (ADR-145)
/** Regra da Central para um aviso (chave do catálogo): desligado, pausado até uma data ou só em alguns dias da semana. Sem linha = segue normal. */
export const notificationRules = pgTable(
  'notification_rules',
  {
    tenantId: tenantId(),
    key: text('key').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    pausedUntil: ts('paused_until'),
    /** dias da semana em que pode sair (0 = domingo); null = todos */
    weekdays: integer('weekdays').array(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.key] }) }),
);

/** Quantos avisos a Central barrou, por chave e dia. */
export const notificationSuppressions = pgTable(
  'notification_suppressions',
  { tenantId: tenantId(), key: text('key').notNull(), day: date('day').notNull(), count: integer('count').notNull().default(0) },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.key, t.day] }) }),
);

/** Notificações criadas na Central: mensagem, público, canais e programação. */
export const notificationCustom = pgTable('notification_custom', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  title: text('title').notNull(),
  body: text('body'),
  link: text('link').notNull().default('/'),
  channels: text('channels').array().notNull(),
  everyone: boolean('everyone').notNull().default(false),
  userIds: uuid('user_ids').array().notNull().default(sql`'{}'::uuid[]`),
  sectors: text('sectors').array().notNull().default(sql`'{}'::text[]`),
  schedule: jsonb('schedule').notNull(),
  active: boolean('active').notNull().default(true),
  nextRunAt: ts('next_run_at'),
  lastRunAt: ts('last_run_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const notificationCustomRuns = pgTable('notification_custom_runs', {
  id: id(),
  tenantId: tenantId(),
  customId: uuid('custom_id').notNull().references(() => notificationCustom.id, { onDelete: 'cascade' }),
  ranAt: ts('ran_at').notNull().defaultNow(),
  manual: boolean('manual').notNull().default(false),
  recipients: integer('recipients').notNull().default(0),
  result: jsonb('result').notNull().default(sql`'{}'::jsonb`),
});

// --------------------------------------------------------------- RevOps Gestão no celular (ADR-148)
/** Trava de duplo envio das respostas a chamados do GLPI feitas pelo celular (sem o texto). */
export const mobileGlpiActions = pgTable('mobile_glpi_actions', {
  id: id(),
  tenantId: tenantId(),
  idempotencyKey: uuid('idempotency_key').notNull(),
  queueTicketId: uuid('queue_ticket_id').notNull().references(() => glpiQueueTickets.id),
  glpiId: integer('glpi_id').notNull(),
  kind: text('kind').notNull(),
  isPrivate: boolean('is_private').notNull().default(false),
  status: text('status').notNull().default('enviando'),
  externalId: text('external_id'),
  error: text('error'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Chamado do GLPI vinculado a oportunidades (ADR-149): quanto o chamado vale para a BK. */
export const glpiTicketOpportunities = pgTable('glpi_ticket_opportunities', {
  id: id(),
  tenantId: tenantId(),
  glpiId: integer('glpi_id').notNull(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  note: text('note'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('glpi_ticket_opportunities_uq').on(t.tenantId, t.glpiId, t.opportunityId) }));

/** Motivos de perda cadastráveis pela empresa (ADR-150). A chave fica na oportunidade; o rótulo pode mudar. */
export const lossReasons = pgTable('loss_reasons', {
  id: id(),
  tenantId: tenantId(),
  key: text('key').notNull(),
  label: text('label').notNull(),
  position: integer('position').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => ({ uq: uniqueIndex('loss_reasons_tenant_key_uq').on(t.tenantId, t.key) }));

/** Medidas próprias da empresa para os itens (ex.: UST), além de Un, Km, R$ e H (ADR-150). */
export const itemUnits = pgTable('item_units', {
  id: id(),
  tenantId: tenantId(),
  label: text('label').notNull(),
  description: text('description'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  deletedAt: ts('deleted_at'),
});
