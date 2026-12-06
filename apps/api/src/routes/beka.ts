/**
 * Béka / IA — administração (ADR-099): provedores, modelos e preços versionados, roteamento, limites, consumo e
 * Biblioteca de Skills. Tudo em Configurações (nível Total); a Analista não administra nada disso.
 */
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AI_ACTIVITIES, AI_PROVIDERS, canTransitionSkill, SKILL_STATUS, BEKA_TOOLS, type SkillStatus } from '@isp/domain';
import { defineRoute, IdParams } from '../http/route';
import { notFound, unprocessable } from '../http/errors';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { integrationRow } from '../services/integrations';
import { aiSettingsOf, runAi, AiBlocked } from '../services/ai/router';
import { LlmError } from '../services/ai/llm';
import { addSkillEvent, ensureBuiltinSkills, latestVersions, previewImport, storePackage, unpack, versionZip } from '../services/beka/skills';
import { loadSkillVersion, testSkill } from '../services/beka/engine';

const ADMIN = { tag: 'Béka / IA', module: 'configuracoes' as const, min: 'total' as const };
const Provider = z.enum(AI_PROVIDERS);
const Activity = z.enum(AI_ACTIVITIES.map((a) => a[0]) as [string, ...string[]]);
const Decimal = z.string().trim().regex(/^\d+(\.\d{1,6})?$/, 'Use número com ponto, ex.: 0.15');
const Cents = z.number().int().min(0).max(1_000_000_000).nullish();
const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); };
const File64 = z.object({ fileName: z.string().min(1).max(200), data: z.string().min(1).max(7_000_000) });
const decode = (d: string) => Buffer.from(d.replace(/^data:[^;]+;base64,/, ''), 'base64');

export const bekaRoutes = [
  defineRoute({
    method: 'GET', url: '/ai/overview', summary: 'Provedores, modelos com preço vigente, configuração e consumo do mês', ...ADMIN,
    handler: async ({ app, auth }) => {
      const providers = await Promise.all(AI_PROVIDERS.map(async (p) => { const r = await integrationRow(app.db, auth.tenantId, p); return { provider: p, enabled: r.enabled, configured: !!r.secrets.apiKey }; }));
      const models = await app.db.execute<{ id: string; provider: string; model_id: string; label: string; tier: string; active: boolean; context_tokens: number | null; input_per_m: string | null; output_per_m: string | null; cache_read_per_m: string | null; valid_from: string | null }>(sql`
        select m.id, m.provider, m.model_id, m.label, m.tier, m.active, m.context_tokens, p.input_per_m, p.output_per_m, p.cache_read_per_m, p.valid_from
          from ai_models m left join lateral (select * from ai_model_prices x where x.model_ref = m.id and x.valid_from <= now() order by x.valid_from desc limit 1) p on true
         where m.tenant_id = ${auth.tenantId} order by m.provider, m.label`);
      const settings = await aiSettingsOf(app.db, auth.tenantId);
      const since = monthStart();
      const base = and(eq(s.aiRuns.tenantId, auth.tenantId), gte(s.aiRuns.createdAt, since), eq(s.aiRuns.mode, 'producao'));
      const [tot] = await app.db.select({
        calls: sql<number>`count(*) filter (where ${s.aiRuns.status} in ('ok','erro'))::int`, cache: sql<number>`count(*) filter (where ${s.aiRuns.status} = 'cache')::int`,
        blocked: sql<number>`count(*) filter (where ${s.aiRuns.status} = 'bloqueado')::int`, errors: sql<number>`count(*) filter (where ${s.aiRuns.status} = 'erro')::int`,
        tokensIn: sql<number>`coalesce(sum(${s.aiRuns.inputTokens}),0)::int`, tokensOut: sql<number>`coalesce(sum(${s.aiRuns.outputTokens}),0)::int`,
        costBrlCents: sql<number>`coalesce(sum(${s.aiRuns.costBrlCents}) filter (where ${s.aiRuns.status} <> 'em_andamento'),0)::int`,
      }).from(s.aiRuns).where(base);
      const by = async (col: typeof s.aiRuns.provider | typeof s.aiRuns.modelId) => app.db.select({ key: col, calls: sql<number>`count(*)::int`, costBrlCents: sql<number>`coalesce(sum(${s.aiRuns.costBrlCents}),0)::int`, tokens: sql<number>`coalesce(sum(${s.aiRuns.inputTokens} + ${s.aiRuns.outputTokens}),0)::int` })
        .from(s.aiRuns).where(and(base, sql`${s.aiRuns.status} in ('ok','erro')`)).groupBy(col);
      const bySkill = await app.db.select({ key: s.aiSkills.displayName, calls: sql<number>`count(*)::int`, costBrlCents: sql<number>`coalesce(sum(${s.aiRuns.costBrlCents}),0)::int`, tokens: sql<number>`coalesce(sum(${s.aiRuns.inputTokens} + ${s.aiRuns.outputTokens}),0)::int` })
        .from(s.aiRuns).innerJoin(s.aiSkills, eq(s.aiSkills.id, s.aiRuns.skillId)).where(and(base, sql`${s.aiRuns.status} in ('ok','erro')`)).groupBy(s.aiSkills.displayName);
      const usage = { ...tot!, cacheRate: tot!.calls + tot!.cache ? Math.round((tot!.cache / (tot!.calls + tot!.cache)) * 100) : 0, byProvider: await by(s.aiRuns.provider), byModel: await by(s.aiRuns.modelId), bySkill };
      return { providers, models: models.rows, settings, usage, activities: AI_ACTIVITIES, tools: BEKA_TOOLS };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/ai/settings', summary: 'Roteamento, limites financeiros e câmbio', ...ADMIN,
    body: z.object({
      enabled: z.boolean(), usdBrl: z.number().positive().max(100).nullish(),
      routes: z.array(z.object({ activity: Activity, provider: Provider, modelId: z.string().min(1).max(120), fallbackProvider: Provider.nullish(), fallbackModelId: z.string().max(120).nullish() })).max(20),
      budget: z.object({ monthlyBrlCents: Cents, perOpportunityBrlCents: Cents, perRunBrlCents: Cents, perRunTokens: z.number().int().min(100).max(2_000_000).nullish(), alertPct: z.number().int().min(1).max(100).nullish(), perProviderBrlCents: z.object({ openai: Cents, anthropic: Cents }).partial().optional() }),
    }),
    handler: async ({ app, auth, body, req }) => {
      await app.db.insert(s.aiSettings).values({ tenantId: auth.tenantId, config: body as never, updatedBy: auth.userId }).onConflictDoUpdate({ target: s.aiSettings.tenantId, set: { config: body as never, updatedAt: new Date(), updatedBy: auth.userId } });
      await audit(app.db, req, { action: 'ai.settings.update', entityType: 'ai_settings', entityId: auth.tenantId, metadata: { budget: body.budget, routes: body.routes.length } });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/ai/models', summary: 'Cadastra um modelo (nome exato da API do provedor) e o preço inicial', ...ADMIN,
    body: z.object({ provider: Provider, modelId: z.string().trim().min(1).max(120), label: z.string().trim().min(1).max(120), tier: z.enum(['economico', 'avancado']), contextTokens: z.number().int().positive().nullish(), price: z.object({ inputPerM: Decimal, outputPerM: Decimal, cacheReadPerM: Decimal.nullish() }).nullish() }),
    handler: async ({ app, auth, body, req, reply }) => {
      const [m] = await app.db.insert(s.aiModels).values({ tenantId: auth.tenantId, provider: body.provider, modelId: body.modelId, label: body.label, tier: body.tier, contextTokens: body.contextTokens ?? null }).onConflictDoNothing().returning();
      if (!m) throw unprocessable('Esse modelo já está cadastrado.');
      if (body.price) await app.db.insert(s.aiModelPrices).values({ tenantId: auth.tenantId, modelRef: m.id, ...body.price, cacheReadPerM: body.price.cacheReadPerM ?? null, createdBy: auth.userId });
      await audit(app.db, req, { action: 'ai.model.create', entityType: 'ai_model', entityId: m.id, metadata: { provider: body.provider, modelId: body.modelId } });
      reply.code(201);
      return m;
    },
  }),
  defineRoute({
    method: 'PATCH', url: '/ai/models/:id', summary: 'Ativa/desativa ou renomeia um modelo', ...ADMIN, params: IdParams,
    body: z.object({ label: z.string().trim().min(1).max(120).optional(), tier: z.enum(['economico', 'avancado']).optional(), active: z.boolean().optional() }),
    handler: async ({ app, auth, params, body }) => {
      const [m] = await app.db.update(s.aiModels).set(body).where(and(eq(s.aiModels.id, params.id), eq(s.aiModels.tenantId, auth.tenantId))).returning();
      if (!m) throw notFound('Modelo não encontrado.');
      return m;
    },
  }),
  defineRoute({
    method: 'POST', url: '/ai/models/:id/prices', summary: 'Novo preço (vale a partir de agora; o histórico fica)', ...ADMIN, params: IdParams,
    body: z.object({ inputPerM: Decimal, outputPerM: Decimal, cacheReadPerM: Decimal.nullish() }),
    handler: async ({ app, auth, params, body, req }) => {
      const [m] = await app.db.select().from(s.aiModels).where(and(eq(s.aiModels.id, params.id), eq(s.aiModels.tenantId, auth.tenantId))).limit(1);
      if (!m) throw notFound('Modelo não encontrado.');
      await app.db.insert(s.aiModelPrices).values({ tenantId: auth.tenantId, modelRef: m.id, ...body, cacheReadPerM: body.cacheReadPerM ?? null, createdBy: auth.userId });
      await audit(app.db, req, { action: 'ai.model.price', entityType: 'ai_model', entityId: m.id, metadata: body });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/ai/providers/:provider/test', summary: 'Testa a chave do provedor com uma chamada mínima', ...ADMIN,
    params: z.object({ provider: Provider }),
    handler: async ({ app, auth, params }) => {
      const [m] = await app.db.select().from(s.aiModels).where(and(eq(s.aiModels.tenantId, auth.tenantId), eq(s.aiModels.provider, params.provider), eq(s.aiModels.active, true))).orderBy(s.aiModels.tier).limit(1);
      if (!m) return { ok: false, message: 'Cadastre ao menos um modelo ativo desse provedor para testar.' };
      try {
        const r = await runAi(app.db, { tenantId: auth.tenantId, actorId: auth.userId, activity: 'classificacao', mode: 'teste', event: 'provider_test', system: 'Teste de conexão.', user: 'Responda {"ok": true}', json: true, maxTokens: 20, force: { provider: params.provider, modelId: m.modelId }, override: true });
        return { ok: true, message: `Conectado (${m.label}, ${r.durationMs} ms, ${r.usage.input + r.usage.output} tokens).` };
      } catch (e) { return { ok: false, message: e instanceof AiBlocked || e instanceof LlmError ? e.message : 'Falha inesperada.' }; }
    },
  }),

  // ---------------------------------------------------------------- Biblioteca de Skills
  defineRoute({
    method: 'GET', url: '/ai/skills', summary: 'Biblioteca de Skills com versão, status, compatibilidade, uso e custo', ...ADMIN,
    handler: async ({ app, auth }) => {
      await ensureBuiltinSkills(app.db, auth.tenantId);
      const rows = await app.db.execute<Record<string, unknown>>(sql`
        select k.id, k.name, k.display_name, k.category, k.status, k.origin, k.config, k.updated_at, v.version, v.compatibility, v.frontmatter->>'description' as description,
               (select max(version) from ai_skill_versions x where x.skill_id = k.id) as latest_version,
               r.calls, r.last_used, r.cost_brl_cents, r.tokens
          from ai_skills k left join ai_skill_versions v on v.id = k.current_version_id
          left join lateral (select count(*) filter (where status in ('ok','erro'))::int calls, max(created_at) last_used, coalesce(sum(cost_brl_cents),0)::int cost_brl_cents,
                                    coalesce(sum(input_tokens + output_tokens),0)::int tokens from ai_runs where skill_id = k.id) r on true
         where k.tenant_id = ${auth.tenantId} order by (k.status = 'arquivada'), k.origin, k.display_name`);
      return { items: rows.rows, statuses: SKILL_STATUS };
    },
  }),
  defineRoute({
    method: 'GET', url: '/ai/skills/:id', summary: 'Skill: versões, arquivos, instruções, histórico e últimas execuções', ...ADMIN, params: IdParams,
    handler: async ({ app, auth, params }) => {
      const { skill, ver } = await loadSkillVersion(app.db, auth.tenantId, params.id);
      const versions = await latestVersions(app.db, skill.id);
      const events = await app.db.select({ id: s.aiSkillEvents.id, action: s.aiSkillEvents.action, fromStatus: s.aiSkillEvents.fromStatus, toStatus: s.aiSkillEvents.toStatus, note: s.aiSkillEvents.note, createdAt: s.aiSkillEvents.createdAt, actorName: s.users.name })
        .from(s.aiSkillEvents).leftJoin(s.users, eq(s.users.id, s.aiSkillEvents.actorId)).where(eq(s.aiSkillEvents.skillId, skill.id)).orderBy(desc(s.aiSkillEvents.createdAt)).limit(50);
      const runs = await app.db.select({ id: s.aiRuns.id, mode: s.aiRuns.mode, status: s.aiRuns.status, provider: s.aiRuns.provider, modelId: s.aiRuns.modelId, inputTokens: s.aiRuns.inputTokens, outputTokens: s.aiRuns.outputTokens, costBrlCents: s.aiRuns.costBrlCents, durationMs: s.aiRuns.durationMs, error: s.aiRuns.error, createdAt: s.aiRuns.createdAt })
        .from(s.aiRuns).where(eq(s.aiRuns.skillId, skill.id)).orderBy(desc(s.aiRuns.createdAt)).limit(30);
      return { skill, current: { id: ver.id, version: ver.version, hash: ver.hash, frontmatter: ver.frontmatter, body: ver.body, validation: ver.validation, compatibility: ver.compatibility, source: ver.source, files: ver.files.map((f) => ({ path: f.path, size: f.size, kind: f.kind })) }, versions, events, runs, transitions: SKILL_STATUS.map((x) => x[0]).filter((t) => canTransitionSkill(skill.status as SkillStatus, t)) };
    },
  }),
  defineRoute({
    method: 'GET', url: '/ai/skills/:id/versions/:versionId/file', summary: 'Conteúdo de um arquivo da versão (texto)', ...ADMIN,
    params: z.object({ id: z.string().uuid(), versionId: z.string().uuid() }), query: z.object({ path: z.string().min(1).max(400) }),
    handler: async ({ app, auth, params, query }) => {
      const { ver } = await loadSkillVersion(app.db, auth.tenantId, params.id, params.versionId);
      const f = ver.files.find((x) => x.path === query.path);
      if (!f) throw notFound('Arquivo não encontrado.');
      const buf = Buffer.from(f.b64, 'base64');
      return { path: f.path, size: f.size, kind: f.kind, text: buf.includes(0) ? null : buf.toString('utf8') };
    },
  }),
  defineRoute({
    method: 'GET', url: '/ai/skills/:id/export', summary: 'Baixa a versão em uso como .zip (modelo para Skills próprias)', ...ADMIN, params: IdParams,
    handler: async ({ app, auth, params, reply }) => {
      const { skill, ver } = await loadSkillVersion(app.db, auth.tenantId, params.id);
      return reply.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="${skill.name}-v${ver.version}.zip"`).send(versionZip(skill.name, ver.files));
    },
  }),
  defineRoute({
    method: 'POST', url: '/ai/skills/import/preview', summary: 'Lê o SKILL.md ou ZIP e mostra as Skills encontradas, validação e compatibilidade (sem gravar)', ...ADMIN, bodyLimit: 8_000_000,
    body: File64,
    handler: async ({ app, auth, body }) => ({ packages: await previewImport(app.db, auth.tenantId, body.fileName, decode(body.data)) }),
  }),
  defineRoute({
    method: 'POST', url: '/ai/skills/import', summary: 'Importa as Skills escolhidas do pacote (ficam aguardando revisão; nunca ativam sozinhas)', ...ADMIN, bodyLimit: 8_000_000,
    body: File64.extend({ select: z.array(z.string().max(200)).max(100).optional() }),
    handler: async ({ app, auth, body, req }) => {
      const pkgs = unpack(body.fileName, decode(body.data)).filter((p) => !body.select || body.select.includes(p.dir));
      if (!pkgs.length) throw unprocessable('Nenhuma Skill selecionada.');
      const out = [];
      for (const p of pkgs) {
        try { out.push({ dir: p.dir, ...(await storePackage(app.db, auth.tenantId, auth.userId, p, body.fileName)) }); }
        catch (e) { out.push({ dir: p.dir, error: (e as Error).message }); }
      }
      await audit(app.db, req, { action: 'ai.skill.import', entityType: 'ai_skill', metadata: { file: body.fileName, result: out.map((o) => ({ dir: o.dir, ok: !('error' in o) })) } });
      return { results: out };
    },
  }),
  defineRoute({
    method: 'POST', url: '/ai/skills/:id/status', summary: 'Muda o status pelo ciclo de vida (revisar, testar, aprovar, ativar, desativar, arquivar)', ...ADMIN, params: IdParams,
    body: z.object({ to: z.enum(SKILL_STATUS.map((x) => x[0]) as [SkillStatus, ...SkillStatus[]]), note: z.string().max(1000).nullish() }),
    handler: async ({ app, auth, params, body, req }) => {
      return app.db.transaction(async (tx) => {
        const [k] = await tx.select().from(s.aiSkills).where(and(eq(s.aiSkills.id, params.id), eq(s.aiSkills.tenantId, auth.tenantId))).limit(1).for('update');
        if (!k) throw notFound('Skill não encontrada.');
        if (!canTransitionSkill(k.status as SkillStatus, body.to)) throw unprocessable(`Não é possível passar de "${k.status}" para "${body.to}".`);
        if (body.to === 'ativa') {
          const [v] = await tx.select({ c: s.aiSkillVersions.compatibility }).from(s.aiSkillVersions).where(eq(s.aiSkillVersions.id, k.currentVersionId!)).limit(1);
          if (v?.c === 'incompativel' || v?.c === 'requer_revisao') throw unprocessable('A versão em uso precisa ser compatível (ou compatível com restrições) para ativar.');
        }
        await tx.update(s.aiSkills).set({ status: body.to, updatedAt: new Date() }).where(eq(s.aiSkills.id, k.id));
        await addSkillEvent(tx, auth.tenantId, k.id, auth.userId, 'status', { fromStatus: k.status, toStatus: body.to, note: body.note ?? null, versionId: k.currentVersionId });
        await audit(tx, req, { action: 'ai.skill.status', entityType: 'ai_skill', entityId: k.id, metadata: { from: k.status, to: body.to } });
        return { ok: true, status: body.to };
      });
    },
  }),
  defineRoute({
    method: 'PUT', url: '/ai/skills/:id/config', summary: 'Configuração operacional (separada dos arquivos; a Skill não se autoriza)', ...ADMIN, params: IdParams,
    body: z.object({
      displayName: z.string().trim().min(2).max(120), category: z.string().trim().min(2).max(60), activity: Activity, auto: z.boolean(),
      triggers: z.array(z.string().max(60)).max(10), stages: z.array(z.string().max(80)).max(30).default([]), priority: z.number().int().min(1).max(10).default(5),
      provider: Provider.nullish(), modelId: z.string().max(120).nullish(), fallbackProvider: Provider.nullish(), fallbackModelId: z.string().max(120).nullish(),
      maxTokens: z.number().int().min(50).max(16000), costLimitBrlCents: Cents, timeoutMs: z.number().int().min(5000).max(120000), maxRetries: z.number().int().min(0).max(3),
      tools: z.array(z.enum(BEKA_TOOLS.map((t) => t[0]) as [string, ...string[]])).max(20), humanApproval: z.boolean(), cache: z.enum(['nenhum', 'documento', 'oportunidade']),
      dependsOn: z.array(z.string().max(64)).max(10).default([]),
    }),
    handler: async ({ app, auth, params, body, req }) => {
      const [k] = await app.db.select().from(s.aiSkills).where(and(eq(s.aiSkills.id, params.id), eq(s.aiSkills.tenantId, auth.tenantId))).limit(1);
      if (!k) throw notFound('Skill não encontrada.');
      if (body.dependsOn.includes(k.name)) throw unprocessable('Uma Skill não pode depender de si mesma.');
      const { displayName, category, ...config } = body;
      await app.db.update(s.aiSkills).set({ displayName, category, config, updatedAt: new Date() }).where(eq(s.aiSkills.id, k.id));
      await addSkillEvent(app.db, auth.tenantId, k.id, auth.userId, 'configuracao', { note: 'Configuração operacional atualizada' });
      await audit(app.db, req, { action: 'ai.skill.config', entityType: 'ai_skill', entityId: k.id, metadata: config });
      return { ok: true };
    },
  }),
  defineRoute({
    method: 'POST', url: '/ai/skills/:id/use-version', summary: 'Passa a usar outra versão (nova ou anterior: rollback); volta para revisão', ...ADMIN, params: IdParams,
    body: z.object({ versionId: z.string().uuid() }),
    handler: async ({ app, auth, params, body, req }) => app.db.transaction(async (tx) => {
      const [k] = await tx.select().from(s.aiSkills).where(and(eq(s.aiSkills.id, params.id), eq(s.aiSkills.tenantId, auth.tenantId))).limit(1).for('update');
      if (!k) throw notFound('Skill não encontrada.');
      const [v] = await tx.select().from(s.aiSkillVersions).where(and(eq(s.aiSkillVersions.id, body.versionId), eq(s.aiSkillVersions.skillId, k.id))).limit(1);
      if (!v) throw notFound('Versão não encontrada.');
      const to: SkillStatus = v.compatibility === 'incompativel' ? 'incompativel' : 'aguardando_revisao';
      await tx.update(s.aiSkills).set({ currentVersionId: v.id, status: to, updatedAt: new Date() }).where(eq(s.aiSkills.id, k.id));
      await addSkillEvent(tx, auth.tenantId, k.id, auth.userId, 'troca_versao', { versionId: v.id, fromStatus: k.status, toStatus: to, note: `Passou a usar a v${v.version}` });
      await audit(tx, req, { action: 'ai.skill.version', entityType: 'ai_skill', entityId: k.id, metadata: { version: v.version } });
      return { ok: true, status: to };
    }),
  }),
  defineRoute({
    method: 'POST', url: '/ai/skills/:id/test', summary: 'Ambiente de testes: executa a Skill em simulação (não altera dados) e mostra resultado, tokens e custo', ...ADMIN, params: IdParams,
    body: z.object({ versionId: z.string().uuid().nullish(), provider: Provider, modelId: z.string().min(1).max(120), input: z.string().min(1).max(60_000), references: z.array(z.string().max(300)).max(5).optional(), opportunityId: z.string().uuid().nullish(), maxTokens: z.number().int().min(50).max(8000).nullish() }),
    handler: async ({ app, auth, params, body }) => {
      try { return { ok: true, ...(await testSkill(app.db, auth, { skillId: params.id, ...body })) }; }
      catch (e) { if (e instanceof AiBlocked || e instanceof LlmError) return { ok: false, message: e.message }; throw e; }
    },
  }),
];
