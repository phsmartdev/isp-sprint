import Fastify, { type FastifyInstance } from 'fastify';
import { parseMultipart, parseUrlencoded } from './services/formFields';
import { mcpRoutes, registerMcp } from './routes/mcp';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import type { BuildIdentity } from '@isp/shared';
declare const __REVOPS_BUILD__: BuildIdentity | undefined;
import { bothWaysRoute, externalRoute, externalRouteTemplate, portalSecretMatches } from './http/externalPortal';
import { sql } from 'drizzle-orm';
import type { Config } from './config';
import type { DB } from './db/client';
import { errorHandler, sendProblem } from './http/errors';
import { resolveSession } from './http/context';
import { clientIp, ipPolicyOf } from './services/ipAccess';
import { ipAllowed } from '@isp/domain';
import { registerRoutes, routeRegistry } from './http/route';
import { buildOpenApi } from './http/openapi';
import { authRoutes } from './routes/auth';
import { leadRoutes } from './routes/leads';
import { opportunityRoutes } from './routes/opportunities';
import { activityRoutes } from './routes/activities';
import { contactRoutes } from './routes/contacts';
import { homeRoutes } from './routes/home';
import { reportRoutes } from './routes/reports';
import { intelligenceRoutes } from './routes/intelligence';
import { businessHealthRoutes } from './routes/businessHealth';
import { stageFunnelRoutes } from './routes/stageFunnel';
import { budgetRoutes } from './routes/budget';
import { budgetAccessRoutes } from './routes/budgetAccess';
import { syncsCostCenters } from './services/budget';
import { budgetCentralRoutes } from './routes/budgetCentral';
import { budgetEfficiencyRoutes } from './routes/budgetEfficiency';
import { budgetClosingRoutes } from './routes/budgetClosing';
import { budgetRevisionRoutes } from './routes/budgetRevisions';
import { giftComplianceRoutes } from './routes/giftCompliance';
import { institutionalRoutes } from './routes/institutional';
import { webserviceRoutes } from './routes/webservice';
import { csContractRoutes } from './routes/csContracts';
import { budgetEvidenceRoutes } from './routes/budgetEvidence';
import { budgetPanelRoutes } from './routes/budgetPanel';
import { budgetResourceRoutes } from './routes/budgetResources';
import { insightsRoutes } from './routes/insights';
import { integrationRoutes } from './routes/integrations';
import { customFieldRoutes } from './routes/customFields';
import { contractRoutes } from './routes/contracts';
import { contractWorkRoutes } from './routes/contractWork';
import { contractInsightRoutes } from './routes/contractInsights';
import { contractLedgerRoutes } from './routes/contractLedger';
import { contractTemplateRoutes } from './routes/contractTemplates';
import { playbookRoutes } from './routes/playbook';
import { contractReportRoutes } from './routes/contractReports';
import { measurementReportRoutes } from './routes/measurementReports';
import { mymindRoutes } from './routes/mymind';
import { bekaRoutes } from './routes/beka';
import { certificateRoutes } from './routes/certificates';
import { trainingExamRoutes } from './routes/trainingExams';
import { newsletterRoutes } from './routes/newsletter';
import { marketingStudioRoutes } from './routes/marketingStudio';
import { marketingBoardRoutes } from './routes/marketingBoard';
import { contractErpRoutes } from './routes/contractErp';
import { publicNoticeRoutes } from './routes/publicNotices';
import { commRoutes } from './routes/comm';
import { authRecoveryRoutes } from './routes/authRecovery';
import { approvalRoutes } from './routes/approvals';
import { negotiationRoutes } from './routes/negotiation';
import { arpRoutes } from './routes/arps';
import { arpOpsRoutes } from './routes/arpOps';
import { arpOpportunityRoutes } from './routes/arpOpportunity';
import { csRoutes } from './routes/cs';
import { projectRoutes } from './routes/projects';
import { bidProjectRoutes } from './routes/bidProjects';
import { bidPlanningRoutes } from './routes/bidPlanning';
import { bidGovernanceRoutes } from './routes/bidGovernance';
import { taskRoutes } from './routes/tasks';
import { workBoardRoutes } from './routes/workBoards';
import { workSprintRoutes } from './routes/workSprints';
import { workFuraFilaRoutes } from './routes/workFuraFila';
import { workProjectRoutes } from './routes/workProjects';
import { workIndicatorRoutes } from './routes/workIndicators';
import { performanceRoutes } from './routes/performance';
import { indicatorRoutes } from './routes/indicators';
import { resultsRoutes } from './routes/results';
import { abmRoutes } from './routes/abm';
import { abmPlanRoutes } from './routes/abmPlan';
import { abmCatalogRoutes } from './routes/abmCatalog';
import { abmQuarterPlayRoutes } from './routes/abmQuarterPlays';
import { abmEvaluationRoutes } from './routes/abmEvaluation';
import { abmInvestmentRoutes } from './routes/abmInvestment';
import { abmPanelRoutes } from './routes/abmPanel';
import { glpiEntityRoutes } from './routes/glpiEntity';
import { cardWorkRoutes } from './routes/cardWork';
import { abm360Routes } from './routes/abm360';
import { abmPlayRoutes } from './routes/abmPlays';
import { journeyTrailRoutes } from './routes/journeyTrail';
import { abmLinkRoutes } from './routes/abmLinks';
import { surveyRoutes } from './routes/surveys';
import { surveyLinkRoutes } from './routes/surveyLinks';
import { surveyPortalRoutes } from './routes/surveyPortal';
import { mailRoutes } from './routes/mail';
import { moduleRoutes } from './routes/modules';
import { roomRoutes } from './routes/rooms';
import { projectGovernanceRoutes } from './routes/projectGovernance';
import { glpiRoutes } from './routes/glpi';
import { ixcRoutes } from './routes/ixc';
import { economicsRoutes } from './routes/economics';
import { financeStudioRoutes } from './routes/financeStudio';
import { commitmentControlRoutes } from './routes/commitmentControl';
import { contractBillingRoutes } from './routes/contractBilling';
import { opportunityContactRoutes } from './routes/opportunityContacts';
import { salesBranchRoutes } from './routes/salesBranches';
import { opportunityItemRoutes } from './routes/opportunityItems';
import { deliveryAddressRoutes } from './routes/deliveryAddresses';
import { peopleRoutes } from './routes/people';
import { peopleFeedRoutes } from './routes/peopleFeed';
import { peopleCommunityRoutes } from './routes/peopleCommunities';
import { peopleCultureRoutes } from './routes/peopleCulture';
import { peopleModerationRoutes } from './routes/peopleModeration';
import { peopleAdminRoutes } from './routes/peopleAdmin';
import { peopleMessageRoutes } from './routes/peopleMessages';
import { peopleDevelopmentRoutes } from './routes/peopleDevelopment';
import { peopleRecordRoutes } from './routes/peopleRecord';
import { officeLetterRoutes } from './routes/officeLetters';
import { bidActionRoutes, bidParticipantRoutes } from './routes/bidParticipants';
import { competitorRoutes } from './routes/competitors';
import { contractHabilitationRoutes } from './routes/contractHabilitation';
import { contractAmendmentRoutes } from './routes/contractAmendments';
import { plannedDataRoutes } from './routes/plannedData';
import { kpiRoutes } from './routes/kpis';
import { contractAttentionRoutes } from './routes/contractAttention';
import { contractExecutionRoutes } from './routes/contractExecution';
import { activityScriptRoutes } from './routes/activityScripts';
import { abmIntelRoutes } from './routes/abmIntel';
import { abmFollowupRoutes } from './routes/abmFollowup';
import { stakeholderRoutes } from './routes/stakeholders';
import { accountOccurrenceRoutes } from './routes/accountOccurrences';
import { accountRelationRoutes } from './routes/accountRelations';
import { structureRoutes } from './routes/structures';
import { interventionRoutes } from './routes/interventions';
import { ritualRoutes } from './routes/rituals';
import { vacationRoutes } from './routes/vacations';
import { giftRoutes } from './routes/gifts';
import { supportRoutes } from './routes/support';
import { contractSectorRoutes } from './routes/contractSectors';
import { playbookCentralRoutes } from './routes/playbooks';
import { academyRoutes } from './routes/academy';
import { zenithRoutes } from './routes/zenith';
import { dataImportRoutes } from './routes/dataImport';
import { gamificationRoutes } from './routes/gamification';
import { scoreJourneyRoutes } from './routes/scoreJourneys';
import { hierarchyPerformanceRoutes } from './routes/hierarchyPerformance';
import { campaignRoutes } from './routes/campaigns';
import { dataAdminRoutes } from './routes/dataAdmin';
import { proposalRoutes } from './routes/proposals';
import { adminRoutes } from './routes/admin';
import { metaRoutes } from './routes/meta';
import { sprintRoutes } from './routes/sprint';
import { settingsRoutes } from './routes/settings';
import { notificationCenterRoutes } from './routes/notificationCenter';
import { gestaoMobileRoutes } from './routes/gestaoMobile';
import { ticketDealRoutes } from './routes/ticketDeals';
import { crmListRoutes } from './routes/crmLists';
import { businessRoutes } from './routes/business';
import { objectJourneyRoutes } from './routes/objectJourneys';
import { waTemplateRoutes } from './routes/waTemplates';
import { drainObjectEvents, registerObjectJourneyDrainer, scheduleObjectDrain } from './services/objectJourneys';

export const API_PREFIX = '/api/v1';
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function buildApp(opts: { config: Config; db: DB; logger?: boolean; rateLimitMax?: number }): Promise<FastifyInstance> {
  const { config, db } = opts;
  const app = Fastify({
    // Endereços curtos públicos do Marketing (/bio e /brandhub) caem nas rotas públicas da API.
    rewriteUrl: (req) => (req.url ?? '/').replace(/^\/bio(?=[/?]|$)/, '/api/v1/public/site/bio').replace(/^\/brandhub(?=[/?]|$)/, '/api/v1/public/brandhub'),
    trustProxy: config.trustProxy,
    disableRequestLogging: true, // links pessoais contêm segredos no caminho; não registrar URLs automaticamente
    logger:
      opts.logger === false
        ? false
        : {
            level: config.logLevel,
            // nunca logar cookies, tokens nem senhas
            redact: { paths: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-revops-external-gateway"]', 'res.headers["set-cookie"]', '*.password', '*.passwordHash'], censor: '[redacted]' },
          },
    genReqId: (req) => {
      const h = req.headers['x-request-id'];
      return typeof h === 'string' && /^[\w-]{8,64}$/.test(h) ? h : randomUUID();
    },
    bodyLimit: 256 * 1024,
  });

  app.decorate('db', db);
  app.decorate('config', config);
  // jornadas de objetos: a fila é processada logo depois do commit (e a cada 5 minutos pela rotina de coleta)
  registerObjectJourneyDrainer((tenantId) => drainObjectEvents(db, config, tenantId));
  app.addHook('onClose', async () => registerObjectJourneyDrainer(null));
  app.addHook('onResponse', async (req) => { if (req.method !== 'GET' && req.auth) scheduleObjectDrain(req.auth.tenantId); });
  app.decorateRequest('auth', null);
  // corpo cru guardado para conferir assinatura de webhook (GLPI assina o corpo exato); JSON segue o parser padrão
  app.decorateRequest('rawBody', null);
  const defaultJson = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => { (req as { rawBody: string | null }).rawBody = String(body); defaultJson(req, body as string, done); });
  app.removeContentTypeParser('text/plain');
  app.addContentTypeParser('text/plain', { parseAs: 'string' }, (req, body, done) => { (req as { rawBody: string | null }).rawBody = String(body); done(null, String(body)); });
  // o GLPI envia o webhook sem Content-Type: só o endereço dele aceita outros tipos (corpo como texto)
  // OAuth das IAs (token, revogação) e inscrição ou saída da newsletter: formulário urlencoded, só nesses endereços
  // formulários do site (WordPress: Elementor e Contact Form 7 mandam urlencoded ou multipart) também
  const siteForm = (url: string) => url.startsWith('/api/v1/hooks/news/') || url.startsWith('/api/v1/hooks/site/');
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (req, body, done) => {
    if (!req.url.startsWith('/api/oauth/') && !siteForm(req.url)) { const e = new Error('Tipo de conteúdo não aceito') as Error & { statusCode: number }; e.statusCode = 415; done(e); return; }
    done(null, req.url.startsWith('/api/oauth/') ? Object.fromEntries(new URLSearchParams(String(body))) : parseUrlencoded(String(body)));
  });
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: 1_000_000 }, (req, body, done) => {
    if (!siteForm(req.url)) { const e = new Error('Tipo de conteúdo não aceito') as Error & { statusCode: number }; e.statusCode = 415; done(e); return; }
    done(null, parseMultipart(body as Buffer, String(req.headers['content-type'] ?? '')));
  });
  // partes de anexo grande do GLPI (8 MB cada): binário cru, só neste endereço
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (req, body, done) => {
    if (!/^\/api\/v1\/glpi\/uploads\/[^/]+\/chunks\/\d+/.test(req.url)) { const e = new Error('Tipo de conteúdo não aceito') as Error & { statusCode: number }; e.statusCode = 415; done(e); return; }
    done(null, body);
  });
  app.addContentTypeParser('*', { parseAs: 'string' }, (req, body, done) => {
    if (!req.url.startsWith('/api/v1/hooks/glpi/')) { const e = new Error('Tipo de conteúdo não aceito') as Error & { statusCode: number }; e.statusCode = 415; done(e); return; }
    (req as { rawBody: string | null }).rawBody = String(body);
    done(null, String(body));
  });

  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } });
  // webhooks de integração (formulário do site em outro domínio) aceitam qualquer origem, sem cookies
  await app.register(cors, {
    delegator: (req, cb) => cb(null, req.url?.startsWith('/api/v1/hooks/') ? { origin: true, credentials: false, methods: ['GET', 'POST'] } : { origin: config.webOrigins, credentials: true, methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] }),
  });
  await app.register(cookie, { secret: config.cookieSecret });
  await app.register(rateLimit, { max: opts.rateLimitMax ?? 600, timeWindow: '1 minute' });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
    reply.header('cache-control', 'no-store');
    if (config.externalPublicUrl) {
      const external = externalRouteTemplate(req.method, req.routeOptions.url ?? '');
      const fromPortal = req.headers.origin === config.externalPublicUrl || req.headers.referer?.startsWith(config.externalPublicUrl + '/') || req.headers.host === new URL(config.externalPublicUrl).host;
      const gateway = req.headers['x-revops-external-gateway'];
      // O portal não tem acesso ao login, MCP, OpenAPI, health ou qualquer API interna.
      if ((gateway !== undefined || fromPortal) && (!external || !portalSecretMatches(config, gateway))) {
        return sendProblem(reply, req, { status: 404, title: 'Não encontrado', detail: 'Rota inexistente.' });
      }
      if (external && !(bothWaysRoute(req.routeOptions.url ?? '') && gateway === undefined) && (!externalRoute(req.method, req.url) || !portalSecretMatches(config, gateway))) {
        return sendProblem(reply, req, { status: 404, title: 'Não encontrado', detail: 'Rota inexistente.' });
      }
    }
    if (!req.url.startsWith('/api/')) return;
    // OAuth e MCP das IAs: sem cookie (Bearer ou cliente público com PKCE); não passam pela proteção CSRF do navegador
    if (req.url.startsWith('/api/oauth/') || req.url === '/api/mcp' || req.url.startsWith('/api/mcp?')) return;
    // CSRF: navegador sempre envia Origin em requisições que alteram estado; se vier, precisa ser permitido.
    if (MUTATING.has(req.method) && !req.url.startsWith('/api/v1/hooks/')) {
      const origin = req.headers.origin;
      // Sec-Fetch-Site é definido pelo navegador (página não consegue forjar): same-origin = mesma aba/site do CRM.
      const fetchSite = req.headers['sec-fetch-site'];
      const sameSite = fetchSite === 'same-origin' || sameOrigin(origin ?? '', req.headers['x-forwarded-host']) || sameOrigin(origin ?? '', req.headers.host);
      if (origin && !config.webOrigins.includes(origin) && !sameSite) {
        req.log.warn({ origin, host: req.headers.host, fwdHost: req.headers['x-forwarded-host'], fetchSite }, 'csrf bloqueado');
        return sendProblem(reply, req, { status: 403, title: 'Origem não permitida', detail: `Requisição bloqueada (proteção CSRF). Origem: ${origin.slice(0, 120)}` });
      }
      const ct = req.headers['content-type'] ?? '';
      const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || !!req.headers['transfer-encoding'];
      // partes de anexo do GLPI: binário (octet-stream não é tipo "simples" do navegador: outra origem passa pelo preflight do CORS)
      const chunk = ct.startsWith('application/octet-stream') && /^\/api\/v1\/glpi\/uploads\/[^/]+\/chunks\/\d+/.test(req.url);
      if (hasBody && !ct.startsWith('application/json') && !chunk) {
        return sendProblem(reply, req, { status: 415, title: 'Tipo de conteúdo não suportado', detail: 'Envie application/json.' });
      }
    }
  });

  app.addHook('preHandler', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.url.startsWith('/api/oauth/') || req.url === '/api/mcp' || req.url.startsWith('/api/mcp?')) return;
    // Links externos nunca carregam uma sessão interna, mesmo se um cookie for apresentado.
    if (externalRouteTemplate(req.method, req.routeOptions.url ?? '')) return;
    req.auth = await resolveSession(app, req);
    // token de webservice: sem login/logout nem troca de senha (não há sessão nem senha conhecida)
    if (req.auth?.sessionId.startsWith('api:') && /^\/api\/v1\/(auth\/|me\/password)/.test(req.url)) {
      return sendProblem(reply, req, { status: 403, title: 'Não disponível pela API', detail: 'O usuário de webservice usa só o token; login, logout e senha não se aplicam.' });
    }
    // acesso por IP liberado: sessão aberta fora da rede autorizada não usa o sistema (sair continua permitido)
    // IA (MCP): chega dos servidores da OpenAI/Anthropic; o acesso é a liberação do administrador, não o IP
    if (req.auth && !req.auth.sessionId.startsWith('mcp:') && !req.url.startsWith('/api/v1/auth/logout')) {
      const policy = await ipPolicyOf(db, req.auth.tenantId);
      if (!ipAllowed(clientIp(req), policy, req.auth.ipBypass)) {
        return sendProblem(reply, req, { status: 403, type: 'urn:isp:ip-bloqueado', title: 'Acesso fora da rede autorizada', detail: `A empresa só libera o acesso a partir dos endereços autorizados. Seu IP: ${clientIp(req) ?? 'desconhecido'}. Fale com a gerência.` });
      }
    }
  });

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler((req, reply) => sendProblem(reply, req, { status: 404, title: 'Não encontrado', detail: 'Rota inexistente.' }));

  // healthchecks fora do prefixo versionado
  app.get('/health/live', async () => ({ status: 'ok' }));
  // versão no ar (commit do deploy da Vercel ou da VM), para conferir se uma mudança já foi publicada
  // commit gravado na compilação (o código que está rodando de fato), antes do informado pelo ambiente
  const built = typeof __REVOPS_BUILD__ === 'undefined' ? null : __REVOPS_BUILD__.commit;
  app.get('/health/version', async () => ({ commit: (built || process.env.REVOPS_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA)?.slice(0, 7) ?? null, env: process.env.VERCEL_ENV ?? null }));
  app.get('/health/ready', async (_req, reply) => {
    try {
      await db.execute(sql`select 1`);
      return { status: 'ok', db: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'degraded', db: 'unavailable' });
    }
  });

  registerMcp(app);
  registerRoutes(app, API_PREFIX, [
    ...authRoutes,
    ...metaRoutes,
    ...sprintRoutes,
    ...settingsRoutes,
    ...notificationCenterRoutes,
    ...gestaoMobileRoutes,
    ...ticketDealRoutes,
    ...crmListRoutes,
    ...businessRoutes,
    ...objectJourneyRoutes,
    ...waTemplateRoutes,
    ...homeRoutes,
    ...leadRoutes,
    ...opportunityRoutes,
    ...activityRoutes,
    ...contactRoutes,
    ...reportRoutes,
    ...intelligenceRoutes,
    ...businessHealthRoutes,
    ...stageFunnelRoutes,
    ...budgetRoutes,
    ...budgetCentralRoutes,
    ...budgetEfficiencyRoutes,
    ...budgetClosingRoutes,
    ...budgetRevisionRoutes,
    ...giftComplianceRoutes,
    ...institutionalRoutes,
    ...webserviceRoutes,
    ...csContractRoutes,
    ...budgetResourceRoutes,
    ...budgetEvidenceRoutes,
    ...budgetPanelRoutes,
    ...insightsRoutes,
    ...integrationRoutes,
    ...customFieldRoutes,
    ...contractRoutes,
    ...contractWorkRoutes,
    ...contractInsightRoutes,
    ...contractLedgerRoutes,
    ...contractTemplateRoutes,
    ...playbookRoutes,
    ...contractReportRoutes,
    ...measurementReportRoutes,
    ...mymindRoutes,
    ...bekaRoutes,
    ...certificateRoutes,
    ...trainingExamRoutes,
    ...marketingStudioRoutes,
    ...newsletterRoutes,
    ...marketingBoardRoutes,
    ...contractErpRoutes,
    ...publicNoticeRoutes,
    ...commRoutes,
    ...authRecoveryRoutes,
    ...approvalRoutes,
    ...negotiationRoutes,
    ...arpRoutes,
    ...arpOpsRoutes,
    ...arpOpportunityRoutes,
    ...csRoutes,
    ...projectRoutes,
    ...bidProjectRoutes,
    ...bidPlanningRoutes,
    ...bidGovernanceRoutes,
    ...taskRoutes,
    ...workBoardRoutes,
    ...workSprintRoutes,
    ...workFuraFilaRoutes,
    ...workProjectRoutes,
    ...workIndicatorRoutes,
    ...performanceRoutes,
    ...indicatorRoutes,
    ...resultsRoutes,
    ...abmPlanRoutes,
    ...abmCatalogRoutes,
    ...abmQuarterPlayRoutes,
    ...abmEvaluationRoutes,
    ...abmInvestmentRoutes,
    ...abmPanelRoutes,
    ...glpiEntityRoutes,
    ...cardWorkRoutes,
    ...abmRoutes,
    ...abm360Routes,
    ...abmPlayRoutes,
    ...journeyTrailRoutes,
    ...abmLinkRoutes,
    ...surveyRoutes,
    ...surveyLinkRoutes,
    ...surveyPortalRoutes,
    ...mailRoutes,
    ...syncsCostCenters(moduleRoutes),
    ...roomRoutes,
    ...projectGovernanceRoutes,
    ...glpiRoutes,
    ...ixcRoutes,
    ...economicsRoutes,
    ...financeStudioRoutes,
    ...commitmentControlRoutes,
    ...contractBillingRoutes,
    ...opportunityContactRoutes,
    ...salesBranchRoutes,
    ...opportunityItemRoutes,
    ...deliveryAddressRoutes,
    ...peopleRoutes,
    ...peopleFeedRoutes,
    ...peopleCommunityRoutes,
    ...peopleCultureRoutes,
    ...peopleModerationRoutes,
    ...peopleAdminRoutes,
    ...peopleMessageRoutes,
    ...peopleDevelopmentRoutes,
    ...peopleRecordRoutes,
    ...officeLetterRoutes,
    ...bidParticipantRoutes,
    ...bidActionRoutes,
    ...competitorRoutes,
    ...contractHabilitationRoutes,
    ...contractAmendmentRoutes,
    ...plannedDataRoutes,
    ...kpiRoutes,
    ...contractAttentionRoutes,
    ...contractExecutionRoutes,
    ...activityScriptRoutes,
    ...abmIntelRoutes,
    ...abmFollowupRoutes,
    ...stakeholderRoutes,
    ...accountOccurrenceRoutes,
    ...accountRelationRoutes,
    ...structureRoutes,
    ...interventionRoutes,
    ...ritualRoutes,
    ...vacationRoutes,
    ...giftRoutes,
    ...supportRoutes,
    ...contractSectorRoutes,
    ...playbookCentralRoutes,
    ...academyRoutes,
    ...zenithRoutes,
    ...dataImportRoutes,
    ...gamificationRoutes,
    ...scoreJourneyRoutes,
    ...hierarchyPerformanceRoutes,
    ...campaignRoutes,
    ...dataAdminRoutes,
    ...proposalRoutes,
    ...syncsCostCenters(adminRoutes),
    ...budgetAccessRoutes,
    ...mcpRoutes,
  ]);
  app.get(`${API_PREFIX}/openapi.json`, async () => buildOpenApi(routeRegistry));

  return app;
}

/** Mesma origem: o navegador enviou o Origin do mesmo endereço que recebeu a requisição (domínio próprio, alias da Vercel). */
function sameOrigin(origin: string, host: string | string[] | undefined) {
  const h = (Array.isArray(host) ? host[0] : host)?.split(',')[0]?.trim().toLowerCase();
  if (!h) return false;
  try { return new URL(origin).host.toLowerCase() === h; } catch { return false; }
}
