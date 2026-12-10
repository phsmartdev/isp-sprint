/**
 * Acesso por IA (MCP): ChatGPT, Claude e outros clientes MCP usam a ferramenta em nome do usuário.
 *
 * Segurança:
 * - O administrador libera cada usuário (leitura ou escrita, quais IAs, validade). Sem liberação ativa, a IA não entra.
 * - OAuth 2.1: cliente público registrado dinamicamente (RFC 7591), só para endereços de retorno conhecidos
 *   (Claude, ChatGPT e localhost), PKCE S256 obrigatório, código de uso único em 10 minutos.
 * - Token de acesso de 1 hora e de renovação de 30 dias, girado a cada uso; renovação reutilizada derruba a conexão.
 *   Guardamos só os hashes. Revogar a liberação ou a conexão corta na hora.
 * - A IA age com o perfil do usuário (mesma matriz de acesso, mesmas regras), nunca administra a empresa,
 *   e com liberação de leitura não grava nada. Tudo passa pela auditoria.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineRoute } from '../http/route';
import { forbidden, notFound, unprocessable } from '../http/errors';
import { MCP_ACCESS_PREFIX, MCP_INTERNAL_KEY, resolveMcpAccess } from '../http/context';
import * as s from '../db/schema';
import { hashToken } from '../auth/password';
import { audit } from '../services/audit';

export const MCP_CLIENT_KINDS = ['claude', 'chatgpt', 'outros'] as const;
type ClientKind = (typeof MCP_CLIENT_KINDS)[number];
const KIND_LABEL: Record<ClientKind, string> = { claude: 'Claude', chatgpt: 'ChatGPT', outros: 'Outro cliente MCP (no computador do usuário)' };
const ACCESS_TTL = 60 * 60 * 1000;
const REFRESH_TTL = 30 * 24 * 60 * 60 * 1000;
const CODE_TTL = 10 * 60 * 1000;
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** Para onde a IA pode receber o código: só Claude, ChatGPT e o próprio computador (loopback). */
export function redirectKind(uri: string): ClientKind | null {
  let u: URL;
  try { u = new URL(uri); } catch { return null; }
  if (u.hash || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (u.protocol === 'http:') return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' ? 'outros' : null;
  if (u.protocol !== 'https:') return null;
  if (h === 'claude.ai' || h === 'claude.com' || h.endsWith('.claude.ai') || h.endsWith('.claude.com')) return 'claude';
  if (h === 'chatgpt.com' || h === 'chat.openai.com' || h.endsWith('.chatgpt.com') || h === 'platform.openai.com') return 'chatgpt';
  return null;
}

const originOf = (req: FastifyRequest) => `${req.protocol}://${req.host}`;
const issuerOf = (req: FastifyRequest) => `${originOf(req)}/api/oauth`;
const newSecret = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');

function oauthError(reply: FastifyReply, status: number, error: string, description: string) {
  return reply.code(status).header('cache-control', 'no-store').send({ error, error_description: description });
}

async function activeGrant(db: FastifyInstance['db'], userId: string) {
  const now = new Date();
  const [g] = await db.select().from(s.mcpGrants)
    .where(and(eq(s.mcpGrants.userId, userId), isNull(s.mcpGrants.revokedAt), sql`(${s.mcpGrants.expiresAt} is null or ${s.mcpGrants.expiresAt} > ${now})`))
    .orderBy(desc(s.mcpGrants.createdAt)).limit(1);
  return g ?? null;
}

async function issueTokens(db: FastifyInstance['db'], p: { tenantId: string; userId: string; grantId: string; clientId: string; clientKind: string; scope: string; familyId?: string }) {
  const access = newSecret(MCP_ACCESS_PREFIX);
  const refresh = newSecret('mcp_rt_');
  const now = Date.now();
  await db.insert(s.mcpTokens).values({
    tenantId: p.tenantId, userId: p.userId, grantId: p.grantId, clientId: p.clientId, clientKind: p.clientKind, familyId: p.familyId ?? randomUUID(), scope: p.scope,
    accessHash: hashToken(access), refreshHash: hashToken(refresh), accessExpiresAt: new Date(now + ACCESS_TTL), refreshExpiresAt: new Date(now + REFRESH_TTL),
  });
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope: 'revops' };
}

// ------------------------------------------------------------------------------------------- ferramentas da IA

/** write: grava direto (só com liberação de escrita) · proposal: só prepara algo que a pessoa confere e confirma na tela (vale também na leitura) */
type Tool = { name: string; title: string; description: string; write?: boolean; proposal?: boolean; inputSchema: Record<string, unknown>; run: (a: Record<string, unknown>, call: Caller, ctx: { origin: string }) => Promise<unknown> };
type Caller = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const q = (o: Record<string, unknown>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v)); const t = p.toString(); return t ? `?${t}` : ''; };
const obj = (props: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const uuidArg = (d: string) => ({ type: 'string', format: 'uuid', description: d });

const TOOLS: Tool[] = [
  {
    name: 'search', title: 'Buscar na ferramenta', description: 'Busca contas (clientes), oportunidades e contratos pelo nome, número ou texto. Devolve ids para usar em fetch.',
    inputSchema: obj({ query: { type: 'string', description: 'Texto a buscar' } }, ['query']),
    run: async (a, call) => {
      const t = str(a.query).slice(0, 100);
      const [contas, opps, ctrs] = await Promise.all([
        (t.length >= 2 ? call('GET', `/contacts${q({ q: t })}`) : Promise.resolve({ items: [] })).catch(() => ({ items: [] })),
        call('GET', `/opportunities${q({ q: t, status: 'todas', pageSize: 8 })}`).catch(() => ({ items: [] })),
        call('GET', `/contracts${q({ q: t, pageSize: 8 })}`).catch(() => ({ items: [] })),
      ]) as { items: Record<string, unknown>[] }[];
      const results = [
        ...(contas!.items ?? []).map((c) => ({ id: `conta:${c.id}`, title: `Conta · ${c.name}`, url: `/customers/${c.id}` })),
        ...(opps!.items ?? []).map((o) => ({ id: `oportunidade:${o.id}`, title: `Oportunidade · ${o.title} (${o.contactName ?? ''})`, url: `/opportunities/${o.id}` })),
        ...(ctrs!.items ?? []).map((c) => ({ id: `contrato:${c.id}`, title: `Contrato · ${c.number ?? ''} ${c.contactName ?? ''}`.trim(), url: `/contracts/${c.id}` })),
      ];
      return { results };
    },
  },
  {
    name: 'fetch', title: 'Abrir registro', description: 'Abre um registro devolvido pelo search (id no formato conta:<id>, oportunidade:<id> ou contrato:<id>).',
    inputSchema: obj({ id: { type: 'string', description: 'Id devolvido pelo search' } }, ['id']),
    run: async (a, call) => {
      const [kind, id] = str(a.id).split(':');
      if (!id || !/^[0-9a-f-]{36}$/i.test(id)) throw new ToolError('Id inválido: use o formato devolvido pelo search.');
      const path = kind === 'conta' ? `/contacts/${id}` : kind === 'oportunidade' ? `/opportunities/${id}` : kind === 'contrato' ? `/contracts/${id}` : null;
      if (!path) throw new ToolError('Tipo de registro desconhecido.');
      const data = await call('GET', path);
      return { id: a.id, title: str(a.id), text: JSON.stringify(data), metadata: { tipo: kind } };
    },
  },
  {
    name: 'buscar_contas', title: 'Buscar contas', description: 'Lista contas (clientes) pelo nome, telefone, e-mail ou documento (ao menos 2 letras).',
    inputSchema: obj({ texto: { type: 'string', minLength: 2 } }, ['texto']),
    run: (a, call) => { const t = str(a.texto).slice(0, 100); if (t.length < 2) throw new ToolError('Informe ao menos 2 letras.'); return call('GET', `/contacts${q({ q: t })}`); },
  },
  { name: 'detalhar_conta', title: 'Detalhar conta', description: 'Resumo da conta: dados, tier, valor anual, oportunidades, contratos e endereços.', inputSchema: obj({ conta_id: uuidArg('Id da conta') }, ['conta_id']), run: (a, call) => call('GET', `/contacts/${str(a.conta_id)}`) },
  { name: 'contratos_da_conta', title: 'Contratos da conta', description: 'Valor global, recorrente, venda, consumo, empenhado e consumido por contrato e item da conta.', inputSchema: obj({ conta_id: uuidArg('Id da conta') }, ['conta_id']), run: (a, call) => call('GET', `/contacts/${str(a.conta_id)}/contract-values`) },
  {
    name: 'listar_oportunidades', title: 'Listar oportunidades', description: 'Oportunidades (negociações) com filtros: texto, conta, situação, produto e período.',
    inputSchema: obj({ texto: { type: 'string' }, conta_id: uuidArg('Conta'), situacao: { type: 'string', enum: ['abertas', 'ganhas', 'perdidas', 'todas'] }, produto: { type: 'string' }, de: { type: 'string', format: 'date' }, ate: { type: 'string', format: 'date' }, pagina: { type: 'integer', minimum: 1 } }),
    run: (a, call) => call('GET', `/opportunities${q({ q: str(a.texto), contactId: a.conta_id, status: a.situacao ?? 'abertas', product: str(a.produto), from: a.de, to: a.ate, page: a.pagina, pageSize: 25 })}`),
  },
  { name: 'detalhar_oportunidade', title: 'Detalhar oportunidade', description: 'Dados completos de uma oportunidade.', inputSchema: obj({ oportunidade_id: uuidArg('Id da oportunidade') }, ['oportunidade_id']), run: (a, call) => call('GET', `/opportunities/${str(a.oportunidade_id)}`) },
  {
    name: 'listar_contratos', title: 'Listar contratos', description: 'Contratos com vigência, valor, dias restantes e pendências.',
    inputSchema: obj({ texto: { type: 'string' }, conta_id: uuidArg('Conta'), pagina: { type: 'integer', minimum: 1 } }),
    run: (a, call) => call('GET', `/contracts${q({ q: str(a.texto), contactId: a.conta_id, page: a.pagina, pageSize: 25 })}`),
  },
  {
    name: 'detalhar_contrato', title: 'Detalhar contrato', description: 'Contrato com versão vigente e o Controle de Empenhos (itens, notas de empenho, medições e saldos).',
    inputSchema: obj({ contrato_id: uuidArg('Id do contrato') }, ['contrato_id']),
    run: async (a, call) => { const id = str(a.contrato_id); const [contrato, empenhos] = await Promise.all([call('GET', `/contracts/${id}`), call('GET', `/contracts/${id}/commitment-control`).catch(() => null)]); return { contrato, empenhos }; },
  },
  { name: 'funil_sucesso_cliente', title: 'Funil de Sucesso do Cliente', description: 'Contas no funil de CS por etapa, com saúde, MRR, IPC e KPIs.', inputSchema: obj({}), run: (_a, call) => call('GET', '/cs/funnel') },
  {
    name: 'minhas_tarefas', title: 'Minhas tarefas', description: 'Tarefas do usuário (hoje, próximas, atrasadas, aguardando).',
    inputSchema: obj({ texto: { type: 'string' } }),
    run: (a, call) => call('GET', `/tasks${q({ view: 'minhas', q: str(a.texto) })}`),
  },
  {
    name: 'itens_do_contrato', title: 'Itens do contrato', description: 'Lista enxuta dos itens do Controle de Empenhos do contrato (nº do item do órgão, ARP, especificação, unidade, preço, contratado e quanto falta empenhar no ano). Use antes de preparar uma importação, para casar com o que já existe.',
    inputSchema: obj({ contrato_id: uuidArg('Id do contrato') }, ['contrato_id']),
    run: async (a, call) => {
      const d = await call('GET', `/contracts/${str(a.contrato_id)}/commitment-control`) as { lines: { itemNumber: string; arpItemNumber: string | null; description: string; unit: string; price4: number; balance: { contracted4: number; toCommit4: number } }[]; commitments: { number: string; fiscalYear: number; cancelledAt: string | null }[] };
      return {
        itens: d.lines.map((l) => ({ item: l.itemNumber, arp: l.arpItemNumber, especificacao: l.description, unidade: l.unit, valor_unitario: l.price4 / 10_000, contratado: l.balance.contracted4 / 10_000, falta_empenhar: Math.max(0, l.balance.toCommit4) / 10_000 })),
        notas_de_empenho: d.commitments.filter((c) => !c.cancelledAt).map((c) => ({ numero: c.number, exercicio: c.fiscalYear })),
      };
    },
  },
  {
    name: 'preparar_itens_contrato', title: 'Preparar itens do contrato para conferência', proposal: true,
    description: 'Envia ao RevOps os produtos/serviços que você extraiu de um documento (edital, termo de referência, ARP, contrato, proposta) para entrarem em Produtos e serviços do contrato. NÃO grava: cria uma importação que a pessoa confere, corrige e confirma na tela; devolva a ela o link "conferir". Copie a especificação integralmente, sem resumir; não invente valores — omita campos ilegíveis e diga quais ficaram em dúvida em "observacao".',
    inputSchema: obj({
      contrato_id: uuidArg('Id do contrato'), documento: { type: 'string', description: 'Nome do arquivo ou do documento de origem' }, observacao: { type: 'string', description: 'Dúvidas, páginas ilegíveis, totais que não bateram' },
      itens: { type: 'array', minItems: 1, maxItems: 2000, items: obj({
        item: { type: 'string', description: 'Nº do item no documento do órgão' }, arp: { type: 'string', description: 'Nº do item na ARP, se houver' },
        especificacao: { type: 'string', description: 'Especificação completa, como no documento' }, unidade: { type: 'string', description: 'Unidade (UN, METRO, EVENTO, FOLHA…)' },
        quantidade: { type: 'number', exclusiveMinimum: 0, description: 'Quantidade contratada (recorrente: quantidade mensal)' }, valor_unitario: { type: 'number', minimum: 0, description: 'Valor unitário em reais, como está no documento (ex.: 344.07). Recorrente: valor por unidade por mês; nunca divida pela vigência' },
        tipo: { type: 'string', enum: ['venda', 'consumo', 'recorrente'], description: 'venda = fornecimento/CAPEX; consumo = serviço sob demanda; recorrente = mensal' }, pagina: { type: 'integer', minimum: 1, description: 'Página de origem no documento' }, observacao: { type: 'string' },
      }, ['especificacao', 'quantidade', 'valor_unitario']) },
    }, ['contrato_id', 'itens']),
    run: async (a, call, ctx) => {
      const r = await call('POST', `/contracts/${str(a.contrato_id)}/import-drafts`, { alvo: 'itens_contrato', documento: str(a.documento) || undefined, observacao: str(a.observacao) || undefined, itens: a.itens }) as { id: string; linhas: number; conferir: string };
      return { importacao_id: r.id, linhas: r.linhas, conferir: `${ctx.origin}${r.conferir}`, aviso: 'Nada foi gravado no contrato. Peça para a pessoa abrir o link, conferir e confirmar.' };
    },
  },
  {
    name: 'preparar_notas_empenho', title: 'Preparar notas de empenho para conferência', proposal: true,
    description: 'Envia ao RevOps a relação de itens por nota de empenho (NE) que você extraiu de um documento (NE, relação de itens, planilha de empenho). Uma linha por item de cada NE. NÃO grava: abre a conferência da relação de itens no Controle de Empenhos, onde a pessoa casa com os itens do contrato, ajusta preço, quantidade e saldo e confirma. Devolva o link "conferir". Não invente valores.',
    inputSchema: obj({
      contrato_id: uuidArg('Id do contrato'), documento: { type: 'string' }, observacao: { type: 'string' },
      itens: { type: 'array', minItems: 1, maxItems: 2000, items: obj({
        numero_ne: { type: 'string', description: 'Número da nota de empenho (ex.: 2026NE017384)' }, codigo_item: { type: 'string', description: 'Código do item na NE' },
        item: { type: 'string', description: 'Nº do item do órgão (ex.: item da SEED)' }, arp: { type: 'string' }, especificacao: { type: 'string' }, unidade: { type: 'string' },
        valor_unitario: { type: 'number', minimum: 0 }, quantidade: { type: 'number', exclusiveMinimum: 0, description: 'Quantidade empenhada' }, saldo: { type: 'number', minimum: 0, description: 'Saldo que ainda resta no item da NE, se o documento informar' },
        emissao: { type: 'string', format: 'date' }, fonte: { type: 'string' }, dotacao: { type: 'string' }, pagina: { type: 'integer', minimum: 1 },
      }, ['numero_ne', 'quantidade']) },
    }, ['contrato_id', 'itens']),
    run: async (a, call, ctx) => {
      const r = await call('POST', `/contracts/${str(a.contrato_id)}/import-drafts`, { alvo: 'notas_empenho', documento: str(a.documento) || undefined, observacao: str(a.observacao) || undefined, itens: a.itens }) as { id: string; linhas: number; conferir: string };
      return { importacao_id: r.id, linhas: r.linhas, conferir: `${ctx.origin}${r.conferir}`, aviso: 'Nada foi gravado. Peça para a pessoa abrir o link, conferir e confirmar.' };
    },
  },
  {
    name: 'criar_tarefa', title: 'Criar tarefa', write: true, description: 'Cria uma tarefa para o usuário (ou para outra pessoa, se o perfil permitir), opcionalmente ligada a conta, oportunidade ou contrato.',
    inputSchema: obj({ titulo: { type: 'string', minLength: 2, maxLength: 200 }, notas: { type: 'string' }, prazo: { type: 'string', format: 'date' }, responsavel_id: uuidArg('Responsável (padrão: o usuário)'), conta_id: uuidArg('Conta'), oportunidade_id: uuidArg('Oportunidade'), contrato_id: uuidArg('Contrato') }, ['titulo']),
    run: (a, call) => call('POST', '/tasks', { title: str(a.titulo), notes: str(a.notas) || null, dueOn: a.prazo ?? null, ownerId: a.responsavel_id ?? undefined, contactId: a.conta_id ?? null, opportunityId: a.oportunidade_id ?? null, contractId: a.contrato_id ?? null }),
  },
];

class ToolError extends Error {}

function toolList(scope: string) {
  return TOOLS.filter((t) => scope === 'escrita' || !t.write).map((t) => ({
    name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
    annotations: { title: t.title, readOnlyHint: !t.write && !t.proposal, destructiveHint: false, openWorldHint: false },
  }));
}

/** Resposta da API interna em texto para a IA (limite de tamanho para não estourar o contexto). */
function asContent(data: unknown) {
  let text = JSON.stringify(data, null, 1);
  if (text.length > 60_000) text = `${text.slice(0, 60_000)}\n… (resposta cortada: use filtros ou abra um registro específico)`;
  return [{ type: 'text', text }];
}

// ------------------------------------------------------------------------------------------- rotas fora do /api/v1

export function registerMcp(app: FastifyInstance) {
  // emissor em /api/oauth: a Vercel só encaminha /api para a função; a descoberta fica em <emissor>/.well-known/… (MCP 2025-06-18)
  const asMeta = (req: FastifyRequest) => {
    const o = originOf(req);
    return {
      issuer: issuerOf(req), authorization_endpoint: `${o}/api/oauth/authorize`, token_endpoint: `${o}/api/oauth/token`, registration_endpoint: `${o}/api/oauth/register`, revocation_endpoint: `${o}/api/oauth/revoke`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'], scopes_supported: ['revops'],
      service_documentation: `${o}/settings/ia`,
    };
  };
  const prMeta = (req: FastifyRequest) => { const o = originOf(req); return { resource: `${o}/api/mcp`, authorization_servers: [issuerOf(req)], bearer_methods_supported: ['header'], scopes_supported: ['revops'], resource_name: 'RevOps' }; };
  for (const p of ['/api/oauth/.well-known/openid-configuration', '/api/oauth/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/api/oauth', '/.well-known/openid-configuration/api/oauth', '/.well-known/oauth-authorization-server', '/.well-known/openid-configuration'])
    app.get(p, async (req) => asMeta(req));
  for (const p of ['/api/oauth/protected-resource', '/api/mcp/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-protected-resource'])
    app.get(p, async (req) => prMeta(req));

  const limited = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  // registro dinâmico (RFC 7591): só endereços de retorno do Claude, do ChatGPT ou do próprio computador
  app.post('/api/oauth/register', limited, async (req, reply) => {
    const b = (req.body ?? {}) as { redirect_uris?: unknown; client_name?: unknown; token_endpoint_auth_method?: unknown };
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.filter((x): x is string => typeof x === 'string').slice(0, 10) : [];
    if (!uris.length) return oauthError(reply, 400, 'invalid_redirect_uri', 'Informe redirect_uris.');
    const kinds = uris.map(redirectKind);
    if (kinds.some((k) => !k)) return oauthError(reply, 400, 'invalid_redirect_uri', 'Endereço de retorno não autorizado: a ferramenta aceita só Claude, ChatGPT ou localhost.');
    if (new Set(kinds).size > 1) return oauthError(reply, 400, 'invalid_redirect_uri', 'Os endereços de retorno precisam ser do mesmo cliente.');
    const kind = kinds[0]!;
    const clientId = `mcp_${randomBytes(16).toString('hex')}`;
    const name = (typeof b.client_name === 'string' && b.client_name.trim() ? b.client_name.trim() : KIND_LABEL[kind]).slice(0, 80);
    await app.db.insert(s.mcpClients).values({ clientId, name, kind, redirectUris: uris });
    return reply.code(201).send({ client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' });
  });

  // pedido de autorização: confere cliente, retorno e PKCE e manda o navegador para a tela de consentimento
  app.get('/api/oauth/authorize', limited, async (req, reply) => {
    const p = req.query as Record<string, string | undefined>;
    const [cl] = p.client_id ? await app.db.select().from(s.mcpClients).where(eq(s.mcpClients.clientId, p.client_id)).limit(1) : [];
    if (!cl) return reply.code(400).type('text/plain; charset=utf-8').send('Cliente não registrado.');
    if (!p.redirect_uri || !cl.redirectUris.includes(p.redirect_uri)) return reply.code(400).type('text/plain; charset=utf-8').send('Endereço de retorno não confere com o cliente registrado.');
    const back = (error: string, description: string) => { const u = new URL(p.redirect_uri!); u.searchParams.set('error', error); u.searchParams.set('error_description', description); if (p.state) u.searchParams.set('state', p.state); return reply.redirect(u.toString()); };
    if (p.response_type !== 'code') return back('unsupported_response_type', 'Só response_type=code.');
    if (!p.code_challenge || p.code_challenge_method !== 'S256' || !/^[\w-]{43,128}$/.test(p.code_challenge)) return back('invalid_request', 'PKCE S256 é obrigatório.');
    const [r] = await app.db.insert(s.mcpAuthRequests).values({ clientId: cl.clientId, redirectUri: p.redirect_uri, codeChallenge: p.code_challenge, state: p.state?.slice(0, 500) ?? null, resource: p.resource?.slice(0, 300) ?? null, expiresAt: new Date(Date.now() + CODE_TTL) }).returning({ id: s.mcpAuthRequests.id });
    return reply.redirect(`/mcp/autorizar?pedido=${r!.id}`);
  });

  app.post('/api/oauth/token', limited, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, string | undefined>;
    const now = new Date();
    if (b.grant_type === 'authorization_code') {
      if (!b.code || !b.code_verifier || !b.client_id) return oauthError(reply, 400, 'invalid_request', 'Faltam code, code_verifier ou client_id.');
      const [r] = await app.db.select().from(s.mcpAuthRequests).where(eq(s.mcpAuthRequests.codeHash, hashToken(b.code))).limit(1);
      if (!r || r.usedAt || r.expiresAt <= now || !r.userId || !r.grantId || !r.tenantId) return oauthError(reply, 400, 'invalid_grant', 'Código inválido, vencido ou já usado.');
      // marca uso antes de emitir: um segundo uso do mesmo código nunca recebe token
      const used = await app.db.update(s.mcpAuthRequests).set({ usedAt: now }).where(and(eq(s.mcpAuthRequests.id, r.id), isNull(s.mcpAuthRequests.usedAt))).returning({ id: s.mcpAuthRequests.id });
      if (!used.length) return oauthError(reply, 400, 'invalid_grant', 'Código já usado.');
      if (r.clientId !== b.client_id || (b.redirect_uri && b.redirect_uri !== r.redirectUri)) return oauthError(reply, 400, 'invalid_grant', 'Cliente ou endereço de retorno não confere.');
      if (s256(b.code_verifier) !== r.codeChallenge) return oauthError(reply, 400, 'invalid_grant', 'code_verifier não confere (PKCE).');
      const g = await activeGrant(app.db, r.userId);
      const [cl] = await app.db.select().from(s.mcpClients).where(eq(s.mcpClients.clientId, r.clientId)).limit(1);
      if (!g || g.id !== r.grantId || !cl || !g.clients.includes(cl.kind)) return oauthError(reply, 400, 'invalid_grant', 'A liberação desta IA foi retirada.');
      await app.db.update(s.mcpClients).set({ lastUsedAt: now }).where(eq(s.mcpClients.clientId, cl.clientId));
      return reply.header('cache-control', 'no-store').send(await issueTokens(app.db, { tenantId: r.tenantId, userId: r.userId, grantId: g.id, clientId: cl.clientId, clientKind: cl.kind, scope: g.scope }));
    }
    if (b.grant_type === 'refresh_token') {
      if (!b.refresh_token) return oauthError(reply, 400, 'invalid_request', 'Falta refresh_token.');
      const [t] = await app.db.select().from(s.mcpTokens).where(eq(s.mcpTokens.refreshHash, hashToken(b.refresh_token))).limit(1);
      if (!t) return oauthError(reply, 400, 'invalid_grant', 'Renovação inválida.');
      if (t.revokedAt || t.rotatedAt) {
        // renovação reutilizada: possível vazamento, derruba a conexão inteira
        await app.db.update(s.mcpTokens).set({ revokedAt: now }).where(and(eq(s.mcpTokens.familyId, t.familyId), isNull(s.mcpTokens.revokedAt)));
        return oauthError(reply, 400, 'invalid_grant', 'Renovação já usada: a conexão foi encerrada por segurança. Conecte de novo.');
      }
      if (t.refreshExpiresAt <= now || (b.client_id && b.client_id !== t.clientId)) return oauthError(reply, 400, 'invalid_grant', 'Renovação vencida ou de outro cliente.');
      const g = await activeGrant(app.db, t.userId);
      const [u] = await app.db.select({ active: s.users.active }).from(s.users).where(eq(s.users.id, t.userId)).limit(1);
      if (!g || !u?.active || !g.clients.includes(t.clientKind)) {
        await app.db.update(s.mcpTokens).set({ revokedAt: now }).where(eq(s.mcpTokens.familyId, t.familyId));
        return oauthError(reply, 400, 'invalid_grant', 'A liberação desta IA foi retirada.');
      }
      const rot = await app.db.update(s.mcpTokens).set({ rotatedAt: now, revokedAt: now }).where(and(eq(s.mcpTokens.id, t.id), isNull(s.mcpTokens.rotatedAt))).returning({ id: s.mcpTokens.id });
      if (!rot.length) return oauthError(reply, 400, 'invalid_grant', 'Renovação já usada.');
      return reply.header('cache-control', 'no-store').send(await issueTokens(app.db, { tenantId: t.tenantId, userId: t.userId, grantId: g.id, clientId: t.clientId, clientKind: t.clientKind, scope: g.scope, familyId: t.familyId }));
    }
    return oauthError(reply, 400, 'unsupported_grant_type', 'Use authorization_code ou refresh_token.');
  });

  app.post('/api/oauth/revoke', limited, async (req, reply) => {
    const token = String((req.body as Record<string, unknown> | null)?.token ?? '');
    if (token) {
      const h = hashToken(token);
      const [t] = await app.db.select({ familyId: s.mcpTokens.familyId }).from(s.mcpTokens).where(sql`${s.mcpTokens.accessHash} = ${h} or ${s.mcpTokens.refreshHash} = ${h}`).limit(1);
      if (t) await app.db.update(s.mcpTokens).set({ revokedAt: new Date() }).where(and(eq(s.mcpTokens.familyId, t.familyId), isNull(s.mcpTokens.revokedAt)));
    }
    return reply.code(200).send({});
  });

  // ---------------------------------------------------------------- servidor MCP (Streamable HTTP, sem sessão; respostas JSON)
  const challenge = (req: FastifyRequest, reply: FastifyReply, detail: string) =>
    reply.code(401).header('www-authenticate', `Bearer resource_metadata="${originOf(req)}/api/oauth/protected-resource", error="invalid_token", error_description="${detail}"`).send({ error: 'invalid_token', error_description: detail });

  app.get('/api/mcp', async (req, reply) => {
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return challenge(req, reply, 'Conecte a IA pela autorização OAuth.');
    return reply.code(405).header('allow', 'POST').send({ error: 'Use POST (o servidor não abre fluxo SSE).' });
  });
  app.delete('/api/mcp', async (_req, reply) => reply.code(405).header('allow', 'POST').send({}));

  app.post('/api/mcp', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async (req, reply) => {
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    const auth = token ? await resolveMcpAccess(app.db, token, req.ip) : null;
    if (!auth) return challenge(req, reply, token ? 'Token inválido, vencido ou liberação retirada.' : 'Conecte a IA pela autorização OAuth.');
    const call: Caller = async (method, path, body) => {
      const r = await app.inject({ method, url: `/api/v1${path}`, headers: { authorization: `Bearer ${token}`, 'x-mcp-internal': MCP_INTERNAL_KEY, ...(body ? { 'content-type': 'application/json' } : {}) }, payload: body ? JSON.stringify(body) : undefined });
      const data = r.body ? (() => { try { return JSON.parse(r.body); } catch { return r.body; } })() : null;
      if (r.statusCode >= 400) throw new ToolError((data as { detail?: string; title?: string } | null)?.detail ?? (data as { title?: string } | null)?.title ?? `Erro ${r.statusCode}`);
      return data;
    };
    const handle = async (m: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }) => {
      const id = m.id ?? null;
      const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
      const err = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
      if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return err(-32600, 'Requisição JSON-RPC inválida');
      if (m.id === undefined) return null; // notificação
      switch (m.method) {
        case 'initialize': {
          const asked = String(m.params?.protocolVersion ?? '');
          return ok({
            protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'revops', title: 'RevOps', version: '1.0.0' },
            instructions: `Você acessa a ferramenta RevOps em nome de ${auth.name} (${auth.tenantName}), com o perfil dele${auth.mcpScope === 'leitura' ? ', só para consulta' : ''}. Valores em centavos (Cents) e quantidades com 4 casas (…4 = ×10.000). Use search/fetch ou as ferramentas específicas.`,
          });
        }
        case 'ping': return ok({});
        case 'tools/list': return ok({ tools: toolList(auth.mcpScope) });
        case 'tools/call': {
          const name = String(m.params?.name ?? '');
          const tool = TOOLS.find((t) => t.name === name);
          if (!tool) return err(-32602, `Ferramenta desconhecida: ${name}`);
          if (tool.write && auth.mcpScope !== 'escrita') return ok({ content: [{ type: 'text', text: 'A liberação desta IA é só de leitura.' }], isError: true });
          try {
            const data = await tool.run((m.params?.arguments ?? {}) as Record<string, unknown>, call, { origin: originOf(req) });
            if (tool.write || tool.proposal) await audit(app.db, req, { action: `mcp.${tool.name}`, entityType: 'user', entityId: auth.userId, tenantId: auth.tenantId, actorId: auth.userId, metadata: { connection: auth.mcpTokenId, ai: true } }).catch(() => undefined);
            return ok({ content: asContent(data), structuredContent: data && typeof data === 'object' && !Array.isArray(data) ? data : { data } });
          } catch (e) {
            return ok({ content: [{ type: 'text', text: e instanceof Error ? e.message : 'Falha ao executar.' }], isError: true });
          }
        }
        default: return err(-32601, `Método não suportado: ${m.method}`);
      }
    };
    const body = req.body as unknown;
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map((x) => handle(x as never)))).filter(Boolean);
      return out.length ? reply.send(out) : reply.code(202).send();
    }
    if (!body || typeof body !== 'object') return reply.code(400).send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } });
    const r = await handle(body as never);
    return r ? reply.header('content-type', 'application/json').send(r) : reply.code(202).send();
  });
}

// ------------------------------------------------------------------------------------------- consentimento e administração

const notAi = (sessionId: string) => { if (sessionId.startsWith('mcp:') || sessionId.startsWith('api:')) throw forbidden('Só a pessoa, logada na ferramenta, autoriza uma IA.'); };
const ADMIN = { tag: 'IA (MCP)', module: 'configuracoes' as const, min: 'total' as const };
const GrantBody = z.object({
  scope: z.enum(['leitura', 'escrita']),
  clients: z.array(z.enum(MCP_CLIENT_KINDS)).min(1).max(3),
  expiresAt: z.string().date().nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
});

export const mcpRoutes = [
  defineRoute({
    method: 'GET', url: '/mcp/tools', summary: 'Catálogo das ferramentas que a IA (Claude, ChatGPT) usa via MCP: nome, o que faz, se grava e os parâmetros (documentação do módulo API e IA)', tag: 'IA (MCP)', anyAuthenticated: true,
    handler: async ({ req, app, auth }) => {
      const [g] = await app.db.select({ scope: s.mcpGrants.scope, clients: s.mcpGrants.clients, expiresAt: s.mcpGrants.expiresAt }).from(s.mcpGrants).where(and(eq(s.mcpGrants.tenantId, auth.tenantId), eq(s.mcpGrants.userId, auth.userId), isNull(s.mcpGrants.revokedAt))).limit(1);
      return {
        server: `${originOf(req)}/api/mcp`,
        myGrant: g ?? null,
        tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, kind: t.write ? 'escrita' : t.proposal ? 'conferencia' : 'leitura', inputSchema: t.inputSchema })),
      };
    },
  }),
  defineRoute({
    method: 'GET', url: '/mcp/consent/:id', summary: 'Tela de autorização da IA: quem pede, o que poderá fazer e se o usuário tem liberação', tag: 'IA (MCP)', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid() }),
    handler: async ({ app, auth, params }) => {
      notAi(auth.sessionId);
      const [r] = await app.db.select().from(s.mcpAuthRequests).where(eq(s.mcpAuthRequests.id, params.id)).limit(1);
      if (!r || r.codeHash || r.expiresAt <= new Date()) throw notFound('Pedido de autorização vencido ou já usado. Volte à IA e conecte de novo.');
      const [cl] = await app.db.select().from(s.mcpClients).where(eq(s.mcpClients.clientId, r.clientId)).limit(1);
      const g = await activeGrant(app.db, auth.userId);
      const kind = (cl?.kind ?? 'outros') as ClientKind;
      const allowed = !!g && g.clients.includes(kind);
      return {
        client: { name: cl?.name ?? 'Cliente MCP', kind, kindLabel: KIND_LABEL[kind], redirectHost: new URL(r.redirectUri).host },
        user: { name: auth.name, email: auth.email, tenant: auth.tenantName },
        grant: g ? { scope: g.scope, clients: g.clients, expiresAt: g.expiresAt } : null,
        allowed, reason: !g ? 'O administrador ainda não liberou o acesso por IA para você.' : !allowed ? `Sua liberação não inclui ${KIND_LABEL[kind]}.` : null,
      };
    },
  }),
  defineRoute({
    method: 'POST', url: '/mcp/consent/:id', summary: 'Autoriza (ou recusa) a IA; devolve o endereço de retorno com o código', tag: 'IA (MCP)', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid() }), body: z.object({ approve: z.boolean() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      notAi(auth.sessionId);
      const [r] = await tx.select().from(s.mcpAuthRequests).where(eq(s.mcpAuthRequests.id, params.id)).limit(1).for('update');
      if (!r || r.codeHash || r.expiresAt <= new Date()) throw notFound('Pedido de autorização vencido ou já usado. Volte à IA e conecte de novo.');
      const u = new URL(r.redirectUri);
      if (r.state) u.searchParams.set('state', r.state);
      if (!body.approve) {
        await tx.update(s.mcpAuthRequests).set({ codeHash: `recusado:${r.id}`, usedAt: new Date() }).where(eq(s.mcpAuthRequests.id, r.id));
        u.searchParams.set('error', 'access_denied');
        return { redirectTo: u.toString() };
      }
      const [cl] = await tx.select().from(s.mcpClients).where(eq(s.mcpClients.clientId, r.clientId)).limit(1);
      const g = await activeGrant(tx as never, auth.userId);
      if (!cl || !g || !g.clients.includes(cl.kind)) throw forbidden('Você não tem liberação do administrador para esta IA.');
      const code = newSecret('mcp_code_');
      await tx.update(s.mcpAuthRequests).set({ codeHash: hashToken(code), tenantId: auth.tenantId, userId: auth.userId, grantId: g.id, scope: g.scope, expiresAt: new Date(Date.now() + CODE_TTL) }).where(eq(s.mcpAuthRequests.id, r.id));
      await audit(tx, req, { action: 'mcp.authorize', entityType: 'user', entityId: auth.userId, metadata: { client: cl.name, kind: cl.kind, scope: g.scope } });
      u.searchParams.set('code', code);
      u.searchParams.set('iss', issuerOf(req));
      return { redirectTo: u.toString() };
    }),
  }),
  defineRoute({
    method: 'GET', url: '/admin/mcp', summary: 'Acesso por IA: liberações por usuário e conexões ativas', ...ADMIN,
    handler: async ({ app, auth }) => {
      const now = new Date();
      const users = await app.db.select({ id: s.users.id, name: s.users.name, email: s.users.email, jobTitle: s.users.jobTitle, active: s.users.active })
        .from(s.users).where(and(eq(s.users.tenantId, auth.tenantId), eq(s.users.service, false), eq(s.users.active, true))).orderBy(s.users.name);
      const grants = await app.db.select().from(s.mcpGrants).where(and(eq(s.mcpGrants.tenantId, auth.tenantId), isNull(s.mcpGrants.revokedAt)));
      const tokens = await app.db.select({ id: s.mcpTokens.id, userId: s.mcpTokens.userId, familyId: s.mcpTokens.familyId, clientKind: s.mcpTokens.clientKind, clientId: s.mcpTokens.clientId, createdAt: s.mcpTokens.createdAt, lastUsedAt: s.mcpTokens.lastUsedAt, lastUsedIp: s.mcpTokens.lastUsedIp, refreshExpiresAt: s.mcpTokens.refreshExpiresAt, clientName: s.mcpClients.name })
        .from(s.mcpTokens).leftJoin(s.mcpClients, eq(s.mcpClients.clientId, s.mcpTokens.clientId))
        .where(and(eq(s.mcpTokens.tenantId, auth.tenantId), isNull(s.mcpTokens.revokedAt), gt(s.mcpTokens.refreshExpiresAt, now))).orderBy(desc(s.mcpTokens.createdAt));
      return {
        users: users.map((u) => {
          const g = grants.filter((x) => x.userId === u.id).sort((a, b) => +b.createdAt - +a.createdAt)[0] ?? null;
          return { ...u, grant: g ? { id: g.id, scope: g.scope, clients: g.clients, expiresAt: g.expiresAt, note: g.note, createdAt: g.createdAt, expired: !!g.expiresAt && g.expiresAt <= now } : null, connections: tokens.filter((t) => t.userId === u.id) };
        }),
        clientKinds: MCP_CLIENT_KINDS.map((k) => ({ key: k, label: KIND_LABEL[k] })),
      };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/mcp/users/:id', summary: 'Libera (ou ajusta) o acesso por IA de um usuário: leitura/escrita, quais IAs e validade', ...ADMIN,
    params: z.object({ id: z.string().uuid() }), body: GrantBody,
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const [u] = await tx.select({ id: s.users.id, name: s.users.name, service: s.users.service }).from(s.users).where(and(eq(s.users.id, params.id), eq(s.users.tenantId, auth.tenantId))).limit(1);
      if (!u) throw notFound('Usuário não encontrado.');
      if (u.service) throw unprocessable('Usuário de webservice usa o token da API, não o acesso por IA.');
      const expiresAt = body.expiresAt ? new Date(`${body.expiresAt}T23:59:59-03:00`) : null;
      if (expiresAt && expiresAt <= new Date()) throw unprocessable('A validade precisa ser uma data futura.');
      const [cur] = await tx.select().from(s.mcpGrants).where(and(eq(s.mcpGrants.userId, u.id), isNull(s.mcpGrants.revokedAt))).limit(1);
      if (cur) await tx.update(s.mcpGrants).set({ scope: body.scope, clients: body.clients, expiresAt, note: body.note ?? null, grantedBy: auth.userId }).where(eq(s.mcpGrants.id, cur.id));
      else await tx.insert(s.mcpGrants).values({ tenantId: auth.tenantId, userId: u.id, scope: body.scope, clients: body.clients, expiresAt, note: body.note ?? null, grantedBy: auth.userId });
      // tirar uma IA da liberação encerra as conexões dela
      if (cur) await tx.update(s.mcpTokens).set({ revokedAt: new Date(), revokedBy: auth.userId }).where(and(eq(s.mcpTokens.userId, u.id), isNull(s.mcpTokens.revokedAt), sql`not (${s.mcpTokens.clientKind} = any(${sql`array[${sql.join(body.clients.map((c) => sql`${c}`), sql`, `)}]::text[]`}))`));
      await audit(tx, req, { action: cur ? 'mcp.grant_update' : 'mcp.grant', entityType: 'user', entityId: u.id, metadata: { name: u.name, scope: body.scope, clients: body.clients, expiresAt: body.expiresAt ?? null } });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'DELETE', url: '/admin/mcp/users/:id', summary: 'Retira o acesso por IA do usuário e encerra todas as conexões dele', ...ADMIN,
    params: z.object({ id: z.string().uuid() }),
    handler: async ({ app, auth, params, req }) => app.db.transaction(async (tx) => {
      const r = await tx.update(s.mcpGrants).set({ revokedAt: new Date(), revokedBy: auth.userId }).where(and(eq(s.mcpGrants.userId, params.id), eq(s.mcpGrants.tenantId, auth.tenantId), isNull(s.mcpGrants.revokedAt))).returning({ id: s.mcpGrants.id });
      if (!r.length) throw notFound('Este usuário não tem acesso por IA liberado.');
      await tx.update(s.mcpTokens).set({ revokedAt: new Date(), revokedBy: auth.userId }).where(and(eq(s.mcpTokens.userId, params.id), isNull(s.mcpTokens.revokedAt)));
      await audit(tx, req, { action: 'mcp.revoke_grant', entityType: 'user', entityId: params.id });
      return { ok: true };
    }),
  }),
  defineRoute({
    method: 'DELETE', url: '/admin/mcp/connections/:id', summary: 'Encerra uma conexão de IA (a IA precisa autorizar de novo)', ...ADMIN,
    params: z.object({ id: z.string().uuid() }),
    handler: async ({ app, auth, params, req }) => {
      const [t] = await app.db.select({ familyId: s.mcpTokens.familyId, userId: s.mcpTokens.userId }).from(s.mcpTokens).where(and(eq(s.mcpTokens.id, params.id), eq(s.mcpTokens.tenantId, auth.tenantId))).limit(1);
      if (!t) throw notFound('Conexão não encontrada.');
      await app.db.update(s.mcpTokens).set({ revokedAt: new Date(), revokedBy: auth.userId }).where(and(eq(s.mcpTokens.familyId, t.familyId), isNull(s.mcpTokens.revokedAt)));
      await audit(app.db, req, { action: 'mcp.revoke_connection', entityType: 'user', entityId: t.userId, metadata: { connection: params.id } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'GET', url: '/me/mcp', summary: 'Minhas conexões de IA e a liberação que tenho', tag: 'IA (MCP)', anyAuthenticated: true,
    handler: async ({ app, auth }) => {
      notAi(auth.sessionId);
      const g = await activeGrant(app.db, auth.userId);
      const conns = await app.db.select({ id: s.mcpTokens.id, clientKind: s.mcpTokens.clientKind, clientName: s.mcpClients.name, createdAt: s.mcpTokens.createdAt, lastUsedAt: s.mcpTokens.lastUsedAt })
        .from(s.mcpTokens).leftJoin(s.mcpClients, eq(s.mcpClients.clientId, s.mcpTokens.clientId))
        .where(and(eq(s.mcpTokens.userId, auth.userId), isNull(s.mcpTokens.revokedAt), gt(s.mcpTokens.refreshExpiresAt, new Date()))).orderBy(desc(s.mcpTokens.createdAt));
      return { grant: g ? { scope: g.scope, clients: g.clients, expiresAt: g.expiresAt } : null, connections: conns };
    },
  }),
  defineRoute({
    method: 'DELETE', url: '/me/mcp/connections/:id', summary: 'Encerra uma conexão minha de IA', tag: 'IA (MCP)', anyAuthenticated: true,
    params: z.object({ id: z.string().uuid() }),
    handler: async ({ app, auth, params, req }) => {
      notAi(auth.sessionId);
      const [t] = await app.db.select({ familyId: s.mcpTokens.familyId }).from(s.mcpTokens).where(and(eq(s.mcpTokens.id, params.id), eq(s.mcpTokens.userId, auth.userId))).limit(1);
      if (!t) throw notFound('Conexão não encontrada.');
      await app.db.update(s.mcpTokens).set({ revokedAt: new Date(), revokedBy: auth.userId }).where(and(eq(s.mcpTokens.familyId, t.familyId), isNull(s.mcpTokens.revokedAt)));
      await audit(app.db, req, { action: 'mcp.revoke_connection', entityType: 'user', entityId: auth.userId, metadata: { connection: params.id } });
      return { ok: true };
    },
  }),
];
