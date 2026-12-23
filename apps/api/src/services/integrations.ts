/**
 * Integrações: configuração (segredos cifrados) e recebimento de leads por webhook.
 * IXC: leitura de faturas e ordens de serviço (somente leitura, ver services/ixc.ts).
 */
import { randomBytes } from 'node:crypto';
import { and, eq, ilike, notInArray, or, sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { encryptSecret } from './email';

export const INTEGRATION_KINDS = ['ixc', 'zapi', 'zapsign', 'glpi', 'whatsapp', 'meta', 'site', 'youtube', 'zenith', 'openai', 'anthropic', 'wordpress', 'ga4', 'pagespeed'] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];
type Field = { key: string; label: string; secret?: boolean; hint?: string; type?: 'user' | 'text' | 'stage' | 'pem' };

/** O que cada integração pede. A tela é montada a partir daqui. */
export const INTEGRATION_SPECS: Record<IntegrationKind, { name: string; description: string; fields: Field[]; receivesLeads: boolean; status: string; webhook?: boolean }> = {
  ixc: {
    name: 'IXC Provedor',
    description: 'Faturas (contas a receber) e ordens de serviço de cada conta, em SOMENTE LEITURA: o sistema só faz consultas de listagem e recusa qualquer inclusão, alteração ou exclusão. Crie no IXC um usuário com “Permite acesso ao webservice” e informe aqui o número do usuário e o token. A conta é encontrada pelo código do IXC ou pelo CPF/CNPJ.',
    receivesLeads: false,
    status: 'Somente leitura · faturas e ordens de serviço',
    fields: [
      { key: 'baseUrl', label: 'Endereço do IXC', hint: 'Ex.: https://ixc.suaempresa.com.br' },
      { key: 'user', label: 'Usuário/ID do token', hint: 'Número (ID) do usuário do webservice no IXC, ex.: 6. Não é o login nem o e-mail.' },
      { key: 'token', label: 'Token da API', secret: true, hint: 'Cole como aparece no cadastro do usuário no IXC (ex.: 6:4dacdb8e…). Com ou sem o número na frente.' },
      { key: 'proxyUrl', label: 'Proxy de saída com IP fixo (opcional)', secret: true, hint: 'Só se o IXC exigir IP liberado: endereço do proxy (ex.: http://usuario:senha@proxy.quotaguard.com:9293). Libere no IXC os IPs fixos do proxy.' },
    ],
  },
  zapi: {
    name: 'WhatsApp (Z-API)',
    description: 'Envia propostas pelo WhatsApp da empresa conectado à Z-API e transforma cada nova conversa recebida em lead. No painel da Z-API, em Webhooks, cole o endereço abaixo em “Ao receber”.',
    receivesLeads: true,
    status: '',
    fields: [
      { key: 'instanceId', label: 'ID da instância', hint: 'Painel da Z-API → Instâncias' },
      { key: 'instanceToken', label: 'Token da instância', secret: true },
      { key: 'clientToken', label: 'Token de segurança da conta (Client-Token)', secret: true, hint: 'Painel → Segurança. Obrigatório se estiver ativado lá.' },
      { key: 'defaultOwnerId', label: 'Responsável pelos leads', type: 'user' },
      { key: 'sourceName', label: 'Canal de entrada', hint: 'Padrão: WhatsApp' },
    ],
  },
  zapsign: {
    name: 'ZapSign (assinatura eletrônica)',
    description: 'Envia contratos e aditivos para assinatura e traz o documento assinado de volta para a ficha do contrato. No painel da ZapSign, em Configurações → Integrações → Webhooks, cadastre o endereço abaixo.',
    receivesLeads: false,
    webhook: true,
    status: '',
    fields: [
      { key: 'apiToken', label: 'Token da API', secret: true, hint: 'ZapSign → Configurações → Integrações → ZAPSIGN API' },
      { key: 'environment', label: 'Ambiente', hint: 'producao ou sandbox (sandbox não tem validade jurídica)' },
    ],
  },
  youtube: {
    name: 'YouTube · Inteligência Digital e Academia',
    description: 'Lê título, duração, situação e a ordem dos vídeos das playlists para a Academia, pela YouTube Data API v3 (somente leitura). No Google Cloud Console, ative a "YouTube Data API v3" e crie uma chave de API restrita a essa API. A chave fica cifrada no servidor e nunca vai para a tela. Sem a chave, vídeos avulsos ainda funcionam (título e miniatura pelo oEmbed público e a duração lida pelo player), mas playlists não.',
    receivesLeads: false,
    status: 'Somente leitura · coleta diária automática',
    fields: [
      { key: 'apiKey', label: 'Chave da API (YouTube Data API v3)', secret: true, hint: 'Google Cloud Console → APIs e serviços → Credenciais → Criar chave de API' },
      { key:'channelRef', label:'Canal próprio (URL ou @perfil)', hint:'Informe a URL do canal ou @arroba; salve para iniciar a coleta automática. Opcional para uso exclusivo na Academia.' },
    ],
  },
  openai: {
    name: 'OpenAI (GPT)',
    description: 'Motor de interpretação da Béka para extração, classificação e resumos. A chave fica cifrada no servidor e nunca volta para a tela. Os modelos e preços são cadastrados em API e IA → Béka.',
    receivesLeads: false,
    status: 'Béka · licitações',
    fields: [{ key: 'apiKey', label: 'Chave da API (sk-…)', secret: true }, { key: 'organization', label: 'Organização (opcional)' }],
  },
  anthropic: {
    name: 'Anthropic (Claude)',
    description: 'Motor de interpretação da Béka para análises complexas, cláusulas e comparação documental. A chave fica cifrada no servidor e nunca volta para a tela.',
    receivesLeads: false,
    status: 'Béka · licitações',
    fields: [{ key: 'apiKey', label: 'Chave da API (sk-ant-…)', secret: true }],
  },
  zenith: {
    name: 'Zenith (gestão de infraestrutura)',
    description: 'Envia os contratos de serviços de telecom para o Zenith: cria ou atualiza o cliente (nome, CNPJ e ICP) e o contrato (número, alias, empresa detentora, rede gerenciada, IP público e saldos CDI/CDM). Crie no Zenith um usuário de integração com permissão para cadastrar clientes e contratos e informe aqui. O envio é feito na aba Zenith de cada contrato.',
    receivesLeads: false,
    status: 'Envio de clientes e contratos · API do Zenith 2.16',
    fields: [
      { key: 'baseUrl', label: 'Endereço do Zenith', hint: 'Ex.: https://api.zenith.bktele.com.br. O Zenith só aceita o IP de saída do servidor que estiver liberado lá.' },
      { key: 'username', label: 'Usuário de integração' },
      { key: 'password', label: 'Senha do usuário de integração', secret: true },
    ],
  },
  glpi: {
    name: 'GLPI (chamados)',
    description: 'Abre chamados no GLPI a partir da negociação e traz de volta situação, acompanhamentos, tarefas, solução e documentos. No GLPI 11: crie um cliente OAuth (Configuração → Clientes OAuth, escopo "api", concessão "Senha") e um usuário de integração com permissão para criar e ver chamados nas entidades dos clientes. Em Configuração → Webhooks, cadastre o endereço abaixo para Chamado, Acompanhamento, Solução e Tarefa de chamado (criação e atualização), com o mesmo segredo informado aqui.',
    receivesLeads: false,
    webhook: true,
    status: 'Construída e testada com GLPI simulado · validação com a instância real pendente',
    fields: [
      { key: 'baseUrl', label: 'Endereço do GLPI', hint: 'Ex.: https://glpi.suaempresa.com.br (precisa estar acessível pela internet)' },
      { key: 'clientId', label: 'ID do cliente OAuth' },
      { key: 'clientSecret', label: 'Segredo do cliente OAuth', secret: true },
      { key: 'username', label: 'Usuário de integração', hint: 'Login do usuário que abre os chamados no GLPI' },
      { key: 'password', label: 'Senha do usuário de integração', secret: true },
      { key: 'webhookSecret', label: 'Segredo do webhook', secret: true, hint: 'O mesmo segredo cadastrado no webhook do GLPI (confere a assinatura de cada aviso)' },
      { key: 'internalEntityId', label: 'Entidade interna (da própria empresa)', hint: 'Número da entidade do GLPI usada quando o chamado é interno (sem entidade de cliente). Vazio = 0, a entidade raiz' },
      { key: 'maxAttachmentMb', label: 'Tamanho máximo por anexo (MB)', hint: 'Padrão 500 MB. O servidor do GLPI também precisa aceitar: PHP upload_max_filesize e post_max_size, e o tamanho máximo de documento no GLPI' },
      { key: 'appToken', label: 'App-Token da API REST (anexos)', secret: true, hint: 'Opcional. Anexos vão pela API REST do GLPI (Configuração → Geral → API: habilite a API REST e o login com credenciais); informe o App-Token se o cliente da API exigir' },
    ],
  },
  whatsapp: {
    name: 'WhatsApp Business (Cloud API da Meta)',
    description: 'Cada nova conversa recebida vira um lead com o telefone e o nome do perfil. Configure o webhook no Meta for Developers com o endereço e o código de verificação abaixo.',
    receivesLeads: true,
    status: '',
    fields: [
      { key: 'phoneNumberId', label: 'ID do número (Phone number ID)' },
      { key: 'businessAccountId', label: 'ID da conta WhatsApp Business' },
      { key: 'accessToken', label: 'Token de acesso permanente', secret: true, hint: 'Usado para responder e enviar propostas' },
      { key: 'verifyToken', label: 'Código de verificação do webhook', secret: true, hint: 'Invente um código e use o mesmo no Meta' },
      { key: 'defaultOwnerId', label: 'Responsável pelos leads', type: 'user' },
      { key: 'sourceName', label: 'Canal de entrada', hint: 'Padrão: WhatsApp' },
    ],
  },
  meta: {
    name: 'Meta Business (formulários de anúncios)',
    description: 'Leads dos formulários do Facebook e do Instagram (Lead Ads). Assine o evento "leadgen" da página no Meta for Developers com o endereço e o código de verificação abaixo.',
    receivesLeads: true,
    status: '',
    fields: [
      { key: 'pageId', label: 'ID da página' },
      { key: 'pageAccessToken', label: 'Token de acesso da página', secret: true, hint: 'Necessário para ler os dados de cada lead' },
      { key: 'verifyToken', label: 'Código de verificação do webhook', secret: true },
      { key: 'defaultOwnerId', label: 'Responsável pelos contatos', type: 'user' },
      { key: 'sourceName', label: 'Canal de entrada', hint: 'Padrão: Instagram/Facebook' },
      { key: 'entryStage', label: 'Onde o contato entra', type: 'stage', hint: 'Lead (fila) ou uma etapa do funil' },
    ],
  },
  wordpress: {
    name: 'WordPress (conteúdo do site BKT)',
    description: 'Consulta publicações do site oficial em somente leitura. Não instala plugins, não altera posts e não envia formulários ao CRM; essa conexão continua na integração Site.',
    receivesLeads: false, status: 'Somente leitura · publicações',
    fields: [{ key: 'siteUrl', label: 'Endereço do WordPress', hint: 'https://grupobkt.com.br (ou www.grupobkt.com.br)' }],
  },
  ga4: {
    name: 'Google Analytics 4',
    description: 'Consulta o tráfego do site pela Google Analytics Data API. Configure a propriedade no Site Kit do WordPress, habilite a Data API no Google Cloud e adicione uma conta de serviço como Leitor na propriedade. A chave é armazenada cifrada e usada somente no servidor.',
    receivesLeads: false, status: 'Somente leitura · sessões, usuários e visualizações',
    fields: [
      { key: 'propertyId', label: 'ID numérico da propriedade GA4', hint: 'Não é o ID da tag G-…; Administração do GA4 → Detalhes da propriedade.' },
      { key: 'serviceAccountEmail', label: 'E-mail da conta de serviço', hint: '…@….iam.gserviceaccount.com' },
      { key: 'privateKey', label: 'Chave privada PEM da conta de serviço', secret: true, type: 'pem', hint: 'Cole apenas private_key do JSON da credencial, incluindo BEGIN e END PRIVATE KEY.' },
    ],
  },
  pagespeed: {
    name: 'PageSpeed e CrUX',
    description: 'Mede a velocidade das páginas do site no celular e no computador. Traz o teste de laboratório do PageSpeed e, quando o Google tem visitas suficientes, a experiência real dos visitantes (CrUX). A chave é gratuita e fica cifrada no servidor.',
    receivesLeads: false, status: 'Somente leitura · medição semanal e sob demanda',
    fields: [{ key: 'apiKey', label: 'Chave da API (PageSpeed Insights API)', secret: true, hint: 'Google Cloud Console → APIs e serviços → Credenciais → Criar chave de API' }],
  },
  site: {
    name: 'Site (formulário de contato)',
    description: 'O formulário do site (WordPress ou outro) envia nome, empresa, telefone, e-mail e mensagem para o endereço abaixo. O contato entra no CRM na hora: como lead ou já como oportunidade na etapa escolhida, com tarefa de retorno para o responsável.',
    receivesLeads: true,
    status: '',
    fields: [
      { key: 'defaultOwnerId', label: 'Responsável pelos contatos', type: 'user' },
      { key: 'sourceName', label: 'Canal de entrada', hint: 'Padrão: Site' },
      { key: 'entryStage', label: 'Onde o contato entra', type: 'stage', hint: 'Lead (fila) ou uma etapa do funil' },
    ],
  },
};

const newToken = () => randomBytes(24).toString('base64url');

export async function integrationRow(db: DbOrTx, tenantId: string, kind: IntegrationKind) {
  const [r] = await db.select().from(s.integrations).where(and(eq(s.integrations.tenantId, tenantId), eq(s.integrations.kind, kind))).limit(1);
  if (r) return r;
  const [created] = await db.insert(s.integrations).values({ tenantId, kind, webhookToken: newToken() }).onConflictDoNothing().returning();
  return created ?? (await db.select().from(s.integrations).where(and(eq(s.integrations.tenantId, tenantId), eq(s.integrations.kind, kind))).limit(1))[0]!;
}

export async function saveIntegration(db: DbOrTx, tenantId: string, kind: IntegrationKind, userId: string, body: { enabled: boolean; config: Record<string, string | null>; secrets: Record<string, string> }) {
  const cur = await integrationRow(db, tenantId, kind);
  const spec = INTEGRATION_SPECS[kind];
  const config: Record<string, string | null> = {};
  const secrets: Record<string, string> = { ...cur.secrets };
  for (const f of spec.fields) {
    if (f.secret) {
      const v = body.secrets[f.key];
      if (v === undefined) continue;
      if (v === '') delete secrets[f.key];
      else secrets[f.key] = encryptSecret(v);
    } else config[f.key] = body.config[f.key]?.trim() || null;
  }
  await db.update(s.integrations).set({ enabled: body.enabled, config, secrets, updatedBy: userId, updatedAt: new Date() }).where(and(eq(s.integrations.tenantId, tenantId), eq(s.integrations.kind, kind)));
}

export async function rotateToken(db: DbOrTx, tenantId: string, kind: IntegrationKind) {
  await integrationRow(db, tenantId, kind);
  await db.update(s.integrations).set({ webhookToken: newToken(), updatedAt: new Date() }).where(and(eq(s.integrations.tenantId, tenantId), eq(s.integrations.kind, kind)));
}

export async function logEvent(db: DbOrTx, tenantId: string, kind: IntegrationKind, status: string, summary: string, leadId: string | null = null) {
  await db.insert(s.integrationEvents).values({ tenantId, kind, status, summary: summary.slice(0, 500), leadId });
  await db.update(s.integrations).set({ lastEventAt: new Date() }).where(and(eq(s.integrations.tenantId, tenantId), eq(s.integrations.kind, kind)));
}

const DEFAULT_SOURCE: Record<IntegrationKind, string> = { openai: 'OpenAI', anthropic: 'Anthropic', zenith: 'Zenith', youtube: 'YouTube', ixc: 'IXC', zapi: 'WhatsApp', zapsign: 'ZapSign', glpi: 'GLPI', whatsapp: 'WhatsApp', meta: 'Instagram/Facebook', site: 'Site', wordpress: 'WordPress', ga4: 'GA4', pagespeed: 'PageSpeed' };
const clean = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const digits = (v: string | null) => (v ? v.replace(/\D/g, '') : '');

/**
 * Cria o lead recebido por uma integração. Se o mesmo telefone ou e-mail já tem lead aberto,
 * só registra a nova interação no lead existente (não duplica).
 */
export async function ingestLead(
  db: DbOrTx,
  integ: typeof s.integrations.$inferSelect,
  data: { name?: unknown; phone?: unknown; email?: unknown; message?: unknown; interest?: unknown; company?: unknown; document?: unknown; city?: unknown; sector?: unknown; extra?: Record<string, unknown> },
) {
  const kind = integ.kind as IntegrationKind;
  const person = clean(data.name, 120);
  const company = clean(data.company, 160);
  const name = person ?? clean(data.phone, 40) ?? clean(data.email, 120);
  const phone = clean(data.phone, 40);
  const email = clean(data.email, 200)?.toLowerCase() ?? null;
  if (!name || (!phone && !email)) {
    await logEvent(db, integ.tenantId, kind, 'ignorado', 'Recebido sem nome/telefone/e-mail suficientes.');
    return { status: 'ignorado' as const, leadId: null };
  }
  const message = clean(data.message, 2000);
  return db.transaction(async (tx) => {
    // já existe lead aberto com este telefone ou e-mail?
    const phoneDigits = digits(phone);
    const match = await tx
      .select({ leadId: s.leads.id, notes: s.leads.notes })
      .from(s.leads)
      .innerJoin(s.contacts, eq(s.contacts.id, s.leads.contactId))
      .where(and(
        eq(s.leads.tenantId, integ.tenantId),
        notInArray(s.leads.status, ['convertido', 'descartado', 'perdido']),
        or(
          phoneDigits.length >= 8 ? sql`regexp_replace(coalesce(${s.contacts.phone}, ''), '[^0-9]', '', 'g') like ${'%' + phoneDigits.slice(-8)}` : undefined,
          email ? eq(s.contacts.email, email) : undefined,
        ),
      ))
      .limit(1);
    const note = `${DEFAULT_SOURCE[kind]}: ${message ?? 'novo contato'}`;
    if (match[0]) {
      await tx.update(s.leads).set({ lastInteractionNote: note.slice(0, 300), updatedAt: new Date() }).where(eq(s.leads.id, match[0].leadId));
      await logEvent(tx, integ.tenantId, kind, 'duplicado', `${name}: já tinha lead aberto; interação registrada.`, match[0].leadId);
      return { status: 'duplicado' as const, leadId: match[0].leadId };
    }
    const sourceName = integ.config.sourceName || DEFAULT_SOURCE[kind];
    let [src] = await tx.select({ id: s.leadSources.id }).from(s.leadSources).where(and(eq(s.leadSources.tenantId, integ.tenantId), ilike(s.leadSources.name, sourceName))).limit(1);
    if (!src) [src] = await tx.insert(s.leadSources).values({ tenantId: integ.tenantId, name: sourceName }).returning({ id: s.leadSources.id });
    let ownerId = integ.config.defaultOwnerId || null;
    if (ownerId) {
      const [u] = await tx.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.id, ownerId), eq(s.users.tenantId, integ.tenantId), eq(s.users.active, true))).limit(1);
      if (!u) ownerId = null;
    }
    // formulário de empresa (B2B): a conta é a empresa; quem preencheu fica nas anotações
    const doc = digits(clean(data.document, 30));
    // "Setor público" / "Setor privado" (ou só "público"/"privado"): natureza e segmento da conta
    const sectorTxt = (clean(data.sector, 60) ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const nature = /public|govern|prefeit|orgao/.test(sectorTxt) ? 'publica' : /privad|empresa/.test(sectorTxt) ? 'privada' : null;
    const [contact] = await tx.insert(s.contacts).values({
      tenantId: integ.tenantId, name: company ?? name, phone, email, ownerId, sourceSystem: `integracao_${kind}`,
      document: doc.length === 11 || doc.length === 14 ? doc : null, city: clean(data.city, 80),
      ...(nature ? { nature, segment: nature === 'publica' ? 'governamental' : 'empresarial' } : {}),
    }).returning({ id: s.contacts.id });
    const lines = [company && person ? `Contato: ${person}` : null, clean(data.sector, 60) ? `Setor: ${clean(data.sector, 60)}` : null, clean(data.interest, 60) ? `Interesse: ${clean(data.interest, 60)}` : null, ...Object.entries(data.extra ?? {}).map(([k, v]) => `${k}: ${String(v).slice(0, 200)}`)].filter(Boolean);
    const extra = lines.length ? `\n${lines.join('\n')}` : '';
    const [lead] = await tx
      .insert(s.leads)
      .values({ tenantId: integ.tenantId, contactId: contact!.id, ownerId, sourceId: src!.id, channel: sourceName, interests: clean(data.interest, 60) ? [clean(data.interest, 60)!] : [], lastInteractionNote: note.slice(0, 300), notes: `${message ?? ''}${extra}`.trim() || null })
      .returning({ id: s.leads.id });
    await logEvent(tx, integ.tenantId, kind, 'lead_criado', `${company ? `${company} · ` : ''}${name}${phone ? ` · ${phone}` : ''}${email ? ` · ${email}` : ''}`, lead!.id);
    return { status: 'lead_criado' as const, leadId: lead!.id, contactId: contact!.id, ownerId, sourceId: src!.id, channel: sourceName, title: company ?? name, notes: `${message ?? ''}${extra}`.trim() || null,
      person: company && person ? { name: person, email, phone } : null, interest: clean(data.interest, 80), sector: clean(data.sector, 60) };
  });
}
