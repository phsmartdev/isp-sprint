/** Configurações: modelo de instrução, jornadas, SMTP, notificações, registro de e-mails e agendamento. */
import { zenithDailySweep } from '../services/zenithSync';
import { checkBadges } from '../services/people/achievements';
import { announcementRoutine } from '../services/people/notify';
import { syncReportingLines } from '../services/people/reporting';
import { dispatchDomainEvents } from '../services/domainEvents';
import { syncOpenTickets } from '../services/glpi';
import { syncTenantMail } from '../services/gmail';
import { runMeasurementDrafts } from '../services/measurementReports';
import { runMarketingDueAlerts } from './marketingBoard';
import { collectCompetitorsDaily } from '../services/marketingCompetitors';
import { collectAdsDaily } from '../services/adTraffic';
import { collectOwnInstagramPostsDaily } from '../services/marketingCollect';
import { usersWithModule } from '../services/moduleAccess';
import { collectMarketingDaily } from '../services/marketingSocialCron';
import { runBudgetReports } from './budgetClosing';
import { runBudgetPaymentAlerts } from '../services/budgetClosing';
import { runBudgetAutomations } from '../services/budgetAutomations';
import { ensureTeamCostCenters } from '../services/budget';
import { drainAutomationQueue, pollIxcReturns } from '../services/automationQueue';
import { timingSafeEqual } from 'node:crypto';
import { runAbmDaily } from '../services/abmFollowup';
import { and, desc, eq, max, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ACCESS_EMAIL_BODIES, defaultInstruction, diffInstruction, EMAIL_TEMPLATE_KEYS, EMAIL_TEMPLATE_LABELS, EMAIL_VARIABLES, EmailTemplateSchema, emailTemplateOf, InstructionUpload, renderTemplate, type EmailTemplateKey, NotificationUpdate, parseInstruction, SmtpChannel, SmtpTest, SmtpUpdate, type Instruction } from '@isp/shared';
import { defineRoute, IdParams } from '../http/route';
import { notFound, unauthorized, unprocessable, AppError } from '../http/errors';
import * as s from '../db/schema';
import { runCsDaily } from '../services/cs';
import { performanceConfig, syncBusinessEvents } from '../services/businessEvents';
import { closeDueGoals, rollRecurringGoals } from '../services/indicators';
import { syncInterventions } from '../services/interventions';
import { applyJourneys, exportable, getActiveInstruction, journeyBlockers, pipelinesOf } from '../services/instructions';
import { encryptSecret, notificationsOf, sendEmail, smtpConfig } from '../services/email';
import { publicLink, sendActivityDigests } from '../services/alerts';
import { brandForKind, brandMailHtml, emailMetrics } from '../services/emailBrand';
import { accessEmailHtml } from '../services/accessEmail';
import { brandLogoDataUri } from '../services/brandLogo';
import { signatureHtml, signatureOf } from '../services/mailSignature';
import { runIdleAutomations } from '../services/automations';
import { runObjectJourneyRoutine } from '../services/objectJourneys';
import { runWaEscalationsAll } from '../services/waEscalation';
import { runContractAlerts } from '../services/contractAlerts';
import { runContractTaskNotices } from '../services/contractNotify';
import { runCommFlows } from '../services/commFlow';
import { sendContractDigests } from '../services/contractAttention';
import { audit } from '../services/audit';
import { runApprovalEscalations } from './approvals';

const ADMIN = { module: 'configuracoes' as const, min: 'total' as const };

export const settingsRoutes = [
  // ------------------------------------------------------------------ modelo de instrução
  defineRoute({
    method: 'GET',
    url: '/admin/instructions',
    summary: 'Versões do modelo de instrução (ativa, rascunhos e arquivadas)',
    tag: 'Modelo de instrução',
    ...ADMIN,
    handler: async ({ app, auth }) => {
      const active = await getActiveInstruction(app.db, auth.tenantId);
      const creator = sql<string | null>`(select name from users u where u.id = ${s.businessInstructions.createdBy})`;
      const activator = sql<string | null>`(select name from users u where u.id = ${s.businessInstructions.activatedBy})`;
      const versions = await app.db
        .select({ id: s.businessInstructions.id, version: s.businessInstructions.version, status: s.businessInstructions.status, changes: s.businessInstructions.changes, notes: s.businessInstructions.notes, createdAt: s.businessInstructions.createdAt, createdByName: creator, activatedAt: s.businessInstructions.activatedAt, activatedByName: activator })
        .from(s.businessInstructions)
        .where(eq(s.businessInstructions.tenantId, auth.tenantId))
        .orderBy(desc(s.businessInstructions.version))
        .limit(50);
      const j = active.content.jornadas;
      return {
        active: { id: active.id, version: active.version, journeys: j.length, stages: j.reduce((a, x) => a + x.etapas.length, 0), questions: j.reduce((a, x) => a + x.etapas.reduce((b, e) => b + e.perguntas.length, 0), 0), objections: active.content.objecoes.length },
        versions,
      };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/admin/instructions/export',
    summary: 'Baixa o modelo de instrução (ativo ou uma versão) em JSON para adaptar',
    tag: 'Modelo de instrução',
    ...ADMIN,
    query: z.object({ version: z.coerce.number().int().min(1).optional() }),
    handler: async ({ app, auth, query, reply, req }) => {
      let content: unknown;
      let version: number;
      if (query.version) {
        const [r] = await app.db.select().from(s.businessInstructions).where(and(eq(s.businessInstructions.tenantId, auth.tenantId), eq(s.businessInstructions.version, query.version))).limit(1);
        if (!r) throw notFound('Versão não encontrada.');
        content = r.content;
        version = r.version;
      } else {
        const a = await getActiveInstruction(app.db, auth.tenantId);
        content = a.content;
        version = a.version;
      }
      await audit(app.db, req, { action: 'instruction.export', entityType: 'instruction', entityId: String(version), metadata: { version } });
      reply.header('content-type', 'application/json; charset=utf-8').header('content-disposition', `attachment; filename="modelo-instrucao-v${version}.json"`);
      return JSON.stringify(exportable(content as Instruction, version), null, 2);
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/admin/instructions',
    summary: 'Envia uma nova instrução: valida, calcula a prévia e guarda como rascunho (não ativa)',
    tag: 'Modelo de instrução',
    ...ADMIN,
    body: InstructionUpload,
    bodyLimit: 2_000_000,
    handler: async ({ app, auth, body, reply, req }) => {
      const parsed = parseInstruction(body.content);
      if (!parsed.ok) throw unprocessable(`O modelo tem ${parsed.issues.length} problema(s). Corrija e envie de novo.`, parsed.issues.slice(0, 50));
      const active = await getActiveInstruction(app.db, auth.tenantId);
      const changes = diffInstruction(active.content, parsed.value);
      const blockers = await journeyBlockers(app.db, auth.tenantId, parsed.value.jornadas);
      const content = { ...parsed.value, _leia_me: undefined, versao: undefined };
      const row = await app.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'instr:' + auth.tenantId}))`);
        const [m] = await tx.select({ v: max(s.businessInstructions.version) }).from(s.businessInstructions).where(eq(s.businessInstructions.tenantId, auth.tenantId));
        const [r] = await tx
          .insert(s.businessInstructions)
          .values({ tenantId: auth.tenantId, version: (m?.v ?? 0) + 1, status: 'rascunho', content, changes, notes: body.notes ?? null, createdBy: auth.userId })
          .returning({ id: s.businessInstructions.id, version: s.businessInstructions.version });
        return r!;
      });
      await audit(app.db, req, { action: 'instruction.upload', entityType: 'instruction', entityId: String(row.version), metadata: { version: row.version, changes: changes.length } });
      reply.code(201);
      return { id: row.id, version: row.version, changes, blockers };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/admin/instructions/:id/activate',
    summary: 'Ativa uma versão (rascunho ou anterior): aplica jornadas, roteiro, insights e e-mails',
    tag: 'Modelo de instrução',
    ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, req }) => {
      const result = await app.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'instr:' + auth.tenantId}))`);
        const [r] = await tx.select().from(s.businessInstructions).where(and(eq(s.businessInstructions.id, params.id), eq(s.businessInstructions.tenantId, auth.tenantId))).limit(1);
        if (!r) throw notFound('Versão não encontrada.');
        if (r.status === 'ativa') throw unprocessable('Esta versão já está ativa.');
        const parsed = parseInstruction(r.content);
        if (!parsed.ok) throw unprocessable('Esta versão não é mais válida.', parsed.issues);
        await applyJourneys(tx, auth.tenantId, parsed.value.jornadas);
        await tx.update(s.businessInstructions).set({ status: 'arquivada' }).where(and(eq(s.businessInstructions.tenantId, auth.tenantId), eq(s.businessInstructions.status, 'ativa')));
        await tx.update(s.businessInstructions).set({ status: 'ativa', activatedAt: new Date(), activatedBy: auth.userId }).where(eq(s.businessInstructions.id, r.id));
        return { version: r.version };
      });
      await audit(app.db, req, { action: 'instruction.activate', entityType: 'instruction', entityId: String(result.version), metadata: { version: result.version } });
      return { ok: true, version: result.version };
    },
  }),

  // ------------------------------------------------------------------ modelos de e-mail do sistema (edição na tela)
  defineRoute({
    method: 'GET', url: '/admin/email-brand/preview',
    summary: 'Prévia das identidades interna e externa, sem enviar mensagens', tag: 'Modelo de instrução', ...ADMIN,
    handler: async ({ app }) => ({
      internal: { subject: 'Dados Planejados · Suas prioridades de hoje', html: brandMailHtml({
        audience: 'interno', module: 'Dados Planejados', subject: 'Dados Planejados · Suas prioridades de hoje', title: 'Suas prioridades de hoje', inline: true,
        bodyHtml: '<p>Bom dia, Mariana.</p><p>Confira suas pendências para hoje.</p>' + emailMetrics([{ label: 'Em atraso', value: 3, tone: 'danger' }, { label: 'A vencer', value: 4, tone: 'warning' }, { label: 'Sem responsável', value: 2 }, { label: 'Menções sem resposta', value: 1 }, { label: 'Aprovações pendentes', value: 2 }]),
        cta: { label: 'Acessar minhas pendências', href: publicLink(app.config, '/dados-planejados') },
      }) },
      external: { subject: 'Queremos ouvir você', html: brandMailHtml({
        audience: 'externo', module: 'Sucesso do Cliente', subject: 'Queremos ouvir você', title: 'Sua experiência importa para nós.', inline: true,
        text: 'Olá, Ana.\n\nQueremos entender como está sendo sua experiência com as nossas soluções e com o nosso atendimento. Seu feedback nos ajuda a melhorar nossos serviços.\n\nObrigado pela confiança.\nTime de Sucesso do Cliente | BKT',
        cta: { label: 'Responder à pesquisa', href: 'https://example.invalid/pesquisa' },
      }) },
    }),
  }),


  defineRoute({
    method: 'GET',
    url: '/admin/email-templates',
    summary: 'Modelos de e-mail do sistema (assunto e texto), com as variáveis de cada um e o texto padrão',
    tag: 'Modelo de instrução',
    ...ADMIN,
    handler: async ({ app, auth }) => {
      const active = await getActiveInstruction(app.db, auth.tenantId);
      const def = defaultInstruction();
      return {
        version: active.version,
        items: EMAIL_TEMPLATE_KEYS.map((key) => ({ key, label: EMAIL_TEMPLATE_LABELS[key], ...emailTemplateOf(active.content, key), variables: EMAIL_VARIABLES[key], default: def.emails.modelos[key], accessBox: key in ACCESS_EMAIL_BODIES })),
      };
    },
  }),

  defineRoute({
    method: 'PUT',
    url: '/admin/email-templates/:key',
    summary: 'Salva um modelo de e-mail: gera e ativa uma nova versão do modelo de instrução só com essa mudança (a anterior fica no histórico)',
    tag: 'Modelo de instrução',
    ...ADMIN,
    params: z.object({ key: z.enum(EMAIL_TEMPLATE_KEYS) }),
    body: EmailTemplateSchema,
    handler: async ({ app, auth, params, body, req }) => {
      const result = await app.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'instr:' + auth.tenantId}))`);
        const active = await getActiveInstruction(tx, auth.tenantId);
        const next = { ...active.content, emails: { modelos: { ...active.content.emails.modelos, [params.key]: { assunto: body.assunto, corpo: body.corpo } } } };
        const parsed = parseInstruction(next);
        if (!parsed.ok) throw unprocessable(parsed.issues[0]?.message ?? 'Modelo inválido.', parsed.issues.slice(0, 20));
        const changes = diffInstruction(active.content, parsed.value);
        if (!changes.length) return { version: active.version, changed: false };
        const [m] = await tx.select({ v: max(s.businessInstructions.version) }).from(s.businessInstructions).where(eq(s.businessInstructions.tenantId, auth.tenantId));
        await tx.update(s.businessInstructions).set({ status: 'arquivada' }).where(and(eq(s.businessInstructions.tenantId, auth.tenantId), eq(s.businessInstructions.status, 'ativa')));
        const [r] = await tx.insert(s.businessInstructions)
          .values({ tenantId: auth.tenantId, version: (m?.v ?? 0) + 1, status: 'ativa', content: { ...parsed.value, _leia_me: undefined, versao: undefined }, changes, notes: `Modelo de e-mail “${EMAIL_TEMPLATE_LABELS[params.key]}” editado na tela`, createdBy: auth.userId, activatedAt: new Date(), activatedBy: auth.userId })
          .returning({ version: s.businessInstructions.version });
        return { version: r!.version, changed: true };
      });
      await audit(app.db, req, { action: 'email_template.update', entityType: 'instruction', entityId: String(result.version), metadata: { key: params.key, ...result } });
      return { ok: true, ...result };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/admin/email-templates/:key/preview',
    summary: 'Pré-visualiza um modelo de e-mail com dados fictícios (nada é enviado)',
    tag: 'Modelo de instrução',
    ...ADMIN,
    params: z.object({ key: z.enum(EMAIL_TEMPLATE_KEYS) }),
    body: EmailTemplateSchema,
    handler: async ({ app, auth, params, body }) => {
      const loginUrl = publicLink(app.config, '/login'), wikiUrl = publicLink(app.config, '/playbooks');
      const [t] = await app.db.select({ name: s.tenants.name }).from(s.tenants).where(eq(s.tenants.id, auth.tenantId)).limit(1);
      const sample: Record<string, string> = {
        'usuario.nome': 'Maria Exemplo', 'usuario.email': 'maria.exemplo@empresa.example', senha_temporaria: 'Exemplo-1234', link: loginUrl, link_wiki: wikiUrl, 'empresa.nome': t?.name ?? 'Empresa',
        'cliente.nome': 'Cliente Exemplo', 'vendedor.nome': auth.name, 'vendedor.email': 'vendedor@empresa.example', 'plano.nome': 'Plano Exemplo 500 Mega', 'plano.valor': 'R$ 99,90',
        quantidade: '3', lista: '• Ligar para Cliente Exemplo (hoje, 10:00)\n• Enviar proposta (vencida)', 'lead.nome': 'Lead Exemplo', 'lead.telefone': '79 90000-0000', atribuido_por: auth.name,
        'chamado.numero': '10234', 'chamado.titulo': 'Link sem sinal na unidade Centro', 'chamado.cliente': 'Cliente Exemplo', 'chamado.grupo': 'Suporte N2', 'chamado.responsavel': 'Pessoa Exemplo', 'chamado.falta': 'solucionar', 'chamado.prazo': '23/12, 14:00', 'prazo.situacao': 'venceu há 2 h', link_glpi: 'https://glpi.exemplo/front/ticket.form.php?id=10234', atrasados: '2', a_vencer: '1', sem_responsavel: '1', mencoes: '0', aprovacoes: '1',
      };
      const subject = renderTemplate(body.assunto, sample), text = renderTemplate(body.corpo, sample);
      if (!(params.key in ACCESS_EMAIL_BODIES)) {
        const brand = brandForKind(params.key);
        const actions = { alerta_atividades: { label: 'Acessar minhas atividades', href: publicLink(app.config, '/activities') }, alerta_lead_atribuido: { label: 'Acessar leads', href: publicLink(app.config, '/leads') }, alerta_venda_fechada: { label: 'Ver oportunidade', href: publicLink(app.config, '/opportunities') }, alerta_chamado_escalado: { label: 'Abrir no GLPI', href: 'https://glpi.exemplo/front/ticket.form.php?id=10234' }, resumo_chamados: { label: 'Acessar minhas pendências', href: publicLink(app.config, '/dados-planejados') } } as Record<string, { label: string; href: string }>;
        return { subject, text, html: brand ? brandMailHtml({ ...brand, subject, text, cta: actions[params.key], inline: true }) : null };
      }
      const sig = await signatureOf(app.db, auth.userId);
      const sigImg = sig.image ? `<img src="data:${sig.image.mime};base64,${sig.image.data.toString('base64')}" width="${sig.image.width}" alt="Assinatura" style="display:block;border:0;max-width:100%">` : '';
      const html = accessEmailHtml({ kind: params.key as Extract<EmailTemplateKey, 'convite_usuario' | 'nova_senha'>, name: sample['usuario.nome']!, email: sample['usuario.email']!, password: sample.senha_temporaria!, loginUrl, wikiUrl, logoUrl: brandLogoDataUri(), company: sample['empresa.nome']!, message: text, signatureHtml: sigImg || signatureHtml({ ...sig, image: null }) || undefined });
      return { subject, text, html };
    },
  }),

  defineRoute({
    method: 'DELETE',
    url: '/admin/instructions/:id',
    summary: 'Descarta um rascunho',
    tag: 'Modelo de instrução',
    ...ADMIN,
    params: IdParams,
    handler: async ({ app, auth, params, reply }) => {
      const r = await app.db
        .delete(s.businessInstructions)
        .where(and(eq(s.businessInstructions.id, params.id), eq(s.businessInstructions.tenantId, auth.tenantId), eq(s.businessInstructions.status, 'rascunho')))
        .returning({ id: s.businessInstructions.id });
      if (!r.length) throw unprocessable('Só rascunhos podem ser descartados.');
      return reply.code(204).send();
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/admin/pipelines',
    summary: 'Jornadas e etapas ativas, com contagem de oportunidades abertas',
    tag: 'Modelo de instrução',
    ...ADMIN,
    handler: async ({ app, auth }) => {
      await getActiveInstruction(app.db, auth.tenantId);
      const pipes = await pipelinesOf(app.db, auth.tenantId);
      const counts = await app.db
        .select({ pipelineId: s.opportunities.pipelineId, stage: s.opportunities.stage, n: sql<number>`count(*)::int` })
        .from(s.opportunities)
        .where(and(eq(s.opportunities.tenantId, auth.tenantId), sql`${s.opportunities.deletedAt} is null`))
        .groupBy(s.opportunities.pipelineId, s.opportunities.stage);
      return {
        items: pipes.map((p) => ({ ...p, stages: p.stages.map((st) => ({ ...st, count: counts.find((c) => c.pipelineId === p.id && c.stage === st.key)?.n ?? 0 })) })),
      };
    },
  }),

  // ------------------------------------------------------------------ SMTP
  defineRoute({
    method: 'GET',
    url: '/admin/smtp',
    summary: 'Configuração do SMTP por área (sem a senha)',
    tag: 'E-mail',
    ...ADMIN,
    query: z.object({ channel: SmtpChannel.default('sistema') }),
    handler: async ({ app, auth, query }) => {
      const c = await smtpConfig(app.db, auth.tenantId, query.channel);
      if (!c) return { configured: false };
      const { passwordEnc, tenantId: _t, updatedBy: _u, ...rest } = c;
      return { configured: true, ...rest, hasPassword: !!passwordEnc };
    },
  }),

  defineRoute({
    method: 'PUT',
    url: '/admin/smtp',
    summary: 'Salva o SMTP. A senha é cifrada no servidor e nunca volta para a tela.',
    tag: 'E-mail',
    ...ADMIN,
    body: SmtpUpdate,
    handler: async ({ app, auth, body, req }) => {
      const cur = await smtpConfig(app.db, auth.tenantId, body.channel);
      const passwordEnc = body.password === undefined ? (cur?.passwordEnc ?? null) : body.password === '' ? null : encryptSecret(body.password);
      const values = { host: body.host, port: body.port, secure: body.secure, username: body.username, passwordEnc, fromName: body.fromName, fromEmail: body.fromEmail, replyTo: body.replyTo ?? null, enabled: body.enabled, updatedBy: auth.userId, updatedAt: new Date() };
      await app.db.insert(s.smtpSettings).values({ tenantId: auth.tenantId, channel: body.channel, ...values }).onConflictDoUpdate({ target: [s.smtpSettings.tenantId, s.smtpSettings.channel], set: { ...values, lastTestAt: null, lastTestOk: null, lastTestError: null } });
      await audit(app.db, req, { action: 'smtp.update', entityType: 'smtp', entityId: auth.tenantId, metadata: { channel: body.channel, host: body.host, port: body.port, passwordChanged: body.password !== undefined } });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'POST',
    url: '/admin/smtp/test',
    summary: 'Envia um e-mail de teste com a configuração salva',
    tag: 'E-mail',
    ...ADMIN,
    body: SmtpTest,
    rateLimit: () => ({ max: 10, timeWindow: '1 minute' }),
    handler: async ({ app, auth, body }) => {
      if (!(await smtpConfig(app.db, auth.tenantId, body.channel))) throw unprocessable('Salve a configuração do SMTP desta área antes de testar.');
      const r = await sendEmail(app.db, { tenantId: auth.tenantId, kind: 'teste', channel: body.channel, to: body.to, subject: 'Teste de e-mail do RevOps', text: `Olá!\n\nSe você recebeu esta mensagem, o envio de e-mail está funcionando.\n\nEnviado por ${auth.name}.`, createdBy: auth.userId });
      await app.db.update(s.smtpSettings).set({ lastTestAt: new Date(), lastTestOk: r.ok, lastTestError: r.ok ? null : r.error }).where(and(eq(s.smtpSettings.tenantId, auth.tenantId), eq(s.smtpSettings.channel, body.channel)));
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/admin/notifications',
    summary: 'Alertas automáticos por e-mail ligados ou desligados',
    tag: 'E-mail',
    ...ADMIN,
    handler: async ({ app, auth }) => {
      const n = await notificationsOf(app.db, auth.tenantId);
      return { activityDigest: n.activityDigest, leadAssigned: n.leadAssigned, dealWon: n.dealWon, userAccess: n.userAccess, smtpConfigured: !!(await smtpConfig(app.db, auth.tenantId))?.enabled, cronConfigured: !!app.config.cronSecret };
    },
  }),

  defineRoute({
    method: 'PUT',
    url: '/admin/notifications',
    summary: 'Liga ou desliga os alertas automáticos',
    tag: 'E-mail',
    ...ADMIN,
    body: NotificationUpdate,
    handler: async ({ app, auth, body, req }) => {
      const values = { ...body, updatedBy: auth.userId, updatedAt: new Date() };
      await app.db.insert(s.notificationSettings).values({ tenantId: auth.tenantId, ...values }).onConflictDoUpdate({ target: s.notificationSettings.tenantId, set: values });
      await audit(app.db, req, { action: 'notifications.update', entityType: 'notifications', entityId: auth.tenantId, metadata: body });
      return { ok: true };
    },
  }),

  defineRoute({
    method: 'GET',
    url: '/admin/emails',
    summary: 'Registro de e-mails enviados, com falhas',
    tag: 'E-mail',
    ...ADMIN,
    query: z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }),
    handler: async ({ app, auth, query }) => {
      const where = and(eq(s.emailMessages.tenantId, auth.tenantId), ne(s.emailMessages.kind, '__never__'));
      const [items, [{ total } = { total: 0 }]] = await Promise.all([
        app.db
          .select({ id: s.emailMessages.id, kind: s.emailMessages.kind, smtpChannel: s.emailMessages.smtpChannel, to: s.emailMessages.toAddress, subject: s.emailMessages.subject, status: s.emailMessages.status, error: s.emailMessages.error, createdAt: s.emailMessages.createdAt, createdByName: s.users.name })
          .from(s.emailMessages)
          .leftJoin(s.users, eq(s.users.id, s.emailMessages.createdBy))
          .where(where)
          .orderBy(desc(s.emailMessages.createdAt))
          .limit(query.pageSize)
          .offset((query.page - 1) * query.pageSize),
        app.db.select({ total: sql<number>`count(*)::int` }).from(s.emailMessages).where(where),
      ]);
      return { items, page: query.page, pageSize: query.pageSize, total };
    },
  }),

  // ------------------------------------------------------------------ agendamento (Vercel Cron)
  defineRoute({
    method: 'GET',
    url: '/cron/alerts',
    summary: 'Rotina diária: resumo de atividades, automações paradas e monitoramento de contratos. Exige Authorization: Bearer CRON_SECRET.',
    tag: 'E-mail',
    public: true,
    handler: async ({ app, req }) => {
      const secret = app.config.cronSecret;
      if (!secret) throw new AppError(503, 'Agendamento desligado', 'Defina CRON_SECRET para ativar o resumo diário.');
      const given = Buffer.from(String(req.headers.authorization ?? ''));
      const expected = Buffer.from(`Bearer ${secret}`);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized();
      const digests = await sendActivityDigests(app.db, app.config);
      const idle = await runIdleAutomations(app.db, app.config);
      const contracts = await runContractAlerts(app.db, app.config);
      const approvalEscalations = await runApprovalEscalations(app).catch((e) => ({ error: (e as Error).message }));
      const contractNotices = await runContractTaskNotices(app.db, app.config).catch((e) => ({ error: (e as Error).message }));
      const commFlows = await runCommFlows(app.db, app.config).catch((e) => ({ error: (e as Error).message }));
      const contractDigests = await sendContractDigests(app.db, app.config).catch((e) => ({ error: (e as Error).message }));
      const tenants = await app.db.select({ id: s.tenants.id }).from(s.tenants);
      const cs: Record<string, unknown> = {};
      for (const t of tenants) cs[t.id] = await runCsDaily(app.db, app.config, t.id).catch((e) => ({ error: (e as Error).message }));
      const events: Record<string, unknown> = {};
      for (const t of tenants) events[t.id] = await syncBusinessEvents(app.db, t.id).catch((e) => ({ error: (e as Error).message }));
      // Zenith: reenvia os contratos já enviados que mudaram (inclusive por fora: Score IPC, filial, CNPJ)
      const zenith: Record<string, unknown> = {};
      for (const t of tenants) zenith[t.id] = await zenithDailySweep(app.db, t.id).catch((e) => ({ error: (e as Error).message }));
      // anexos grandes do GLPI que não viraram chamado em 24 h
      await import('../services/glpiUploads').then((m) => m.sweepUploads(app.db)).catch(() => null);
      // Relatório de Medição: rascunho do mês fechado nas contas com envio obrigatório
      const measurement: Record<string, unknown> = {};
      for (const t of tenants) {
        try {
          const [tz] = await app.db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, t.id)).limit(1);
          measurement[t.id] = await runMeasurementDrafts(app.db, t.id, new Intl.DateTimeFormat('en-CA', { timeZone: tz?.tz ?? 'America/Sao_Paulo' }).format(new Date()));
        } catch (e) { measurement[t.id] = { error: (e as Error).message }; }
      }
      // Quadro do Marketing: aviso de tarefa atrasada ou que vence hoje/amanhã (uma vez por dia)
      const marketing: Record<string, unknown> = {};
      for (const t of tenants) {
        try {
          const [tz] = await app.db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, t.id)).limit(1);
          marketing[t.id] = { alerts: await runMarketingDueAlerts(app.db, t.id, new Intl.DateTimeFormat('en-CA', { timeZone: tz?.tz ?? 'America/Sao_Paulo' }).format(new Date())), social: await collectMarketingDaily(app.db,t.id), ads: await collectAdsDaily(app.db, t.id, new Intl.DateTimeFormat('en-CA', { timeZone: tz?.tz ?? 'America/Sao_Paulo' }).format(new Date())), competitors: await collectCompetitorsDaily(app.db,t.id), ownPosts: await collectOwnInstagramPostsDaily(app.db,t.id,await usersWithModule(app.db,t.id,'marketing','campanhas')).catch(()=>0) };
        } catch (e) { marketing[t.id] = { error: (e as Error).message }; }
      }
      // Orçamento: avisos de pagamento a vencer/vencido e relatório mensal automático dos meses fechados
      const budget: Record<string, unknown> = {};
      for (const t of tenants) {
        try {
          const [tz] = await app.db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, t.id)).limit(1);
          await ensureTeamCostCenters(app.db, t.id);
          const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz?.tz ?? 'America/Sao_Paulo' }).format(new Date());
          budget[t.id] = { alerts: await runBudgetPaymentAlerts(app.db, t.id, today), reports: await runBudgetReports(app.db, app.config, t.id), automations: await runBudgetAutomations(app.db, t.id, today) };
        } catch (e) { budget[t.id] = { error: (e as Error).message }; }
      }
      // Gestão de Resultados: apuração oficial das metas vencidas e metas mensais recorrentes do mês
      const results: Record<string, unknown> = {};
      for (const t of tenants) {
        try {
          const [tz] = await app.db.select({ tz: s.tenants.timezone }).from(s.tenants).where(eq(s.tenants.id, t.id)).limit(1);
          const zone = tz?.tz ?? 'America/Sao_Paulo';
          const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
          const { config } = await performanceConfig(app.db, t.id);
          results[t.id] = { closed: await closeDueGoals(app.db, t.id, zone, today, config.traffic ?? { green: 0.9, yellow: 0.85 }), recurring: await rollRecurringGoals(app.db, t.id, today), interventions: await syncInterventions(app.db, t.id, today), abm: await runAbmDaily(app.db, t.id, today, zone), mail: await syncTenantMail(app.db, app.config.gmail, t.id, 0).catch((e) => ({ error: (e as Error).message })) };
        } catch (e) { results[t.id] = { error: (e as Error).message }; }
      }
      // Pessoas & Cultura: badges alcançados por outras atividades (tarefas, apoios, certificados…) viram celebração no feed
      const badges: Record<string, unknown> = {};
      for (const t of tenants) {
        try {
          const ids = (await app.db.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.tenantId, t.id), eq(s.users.active, true)))).map((u) => u.id);
          badges[t.id] = {
            badges: [...(await checkBadges(app.db, t.id, ids)).values()].flat().length,
            lideranca: await syncReportingLines(app.db, t.id, { force: true }),
            comunicados: await announcementRoutine(app.db, app.config, t.id, new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())),
          };
        } catch (e) { badges[t.id] = { error: (e as Error).message }; }
      }
      // eventos de domínio pendentes (assinantes internos, webhooks e conectores)
      const domainEventsRun = await dispatchDomainEvents(app.db, 500).catch((e) => ({ error: (e as Error).message }));
      const glpi: Record<string, unknown> = {};
      for (const t of tenants) glpi[t.id] = await syncOpenTickets(app.db, t.id).catch((e) => ({ error: (e as Error).message }));
      // Automações por retorno de chamado/leitura de e-mail: IXC (comparação das OS) e fila
      const automations: Record<string, unknown> = {};
      for (const t of tenants) {
        try { automations[t.id] = { ixc: await pollIxcReturns(app.db, t.id), fila: await drainAutomationQueue(app.db, app.config, t.id, 200) }; }
        catch (e) { automations[t.id] = { error: (e as Error).message }; }
      }
      const objectJourneys = await runObjectJourneyRoutine(app.db, app.config).catch((e) => ({ error: (e as Error).message }));
      const waEscalations = await runWaEscalationsAll(app.db, app.config).catch((e) => ({ error: (e as Error).message }));
      return { ...digests, ...idle, ...contracts, objectJourneys, waEscalations, contractDigests, contractNotices, commFlows, customerSuccess: cs, businessEvents: events, zenith, results, glpi, measurement, marketing, budget, automations, badges, domainEvents: domainEventsRun };
    },
  }),
];
