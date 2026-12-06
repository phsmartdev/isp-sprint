/**
 * Roteador de IA (LLM Router + parte da Governance Engine, ADR-099).
 * Ordem: cache → escolha do modelo (Skill > regra > classe) → reserva de orçamento sob trava → chamada com
 * retentativas limitadas e fallback → validação do JSON → registro de consumo → cache.
 * Toda chamada fica em ai_runs (inclusive bloqueios e acertos de cache).
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { budgetCheck, costMicroUsd, estimateTokens, microUsdToBrlCents, pickModel, type AiActivity, type AiModel, type AiProvider } from '@isp/domain';
import type { DbOrTx } from '../../db/client';
import * as s from '../../db/schema';
import { callLlm, LlmError, parseJsonReply, providerKeys } from './llm';

export class AiBlocked extends Error {
  constructor(message: string, public readonly runId: string | null) { super(message); }
}

export type AiCall = {
  tenantId: string; actorId: string | null; activity: AiActivity; mode: 'producao' | 'teste'; event?: string | null;
  opportunityId?: string | null; skill?: { id: string; versionId: string; config?: SkillRunConfig } | null;
  system: string; user: string; json: boolean; cacheKey?: string | null; maxTokens?: number; override?: boolean;
  /** força provedor/modelo (ambiente de testes da Skill) */
  force?: { provider: AiProvider; modelId: string } | null;
};
export type SkillRunConfig = { provider?: AiProvider | null; modelId?: string | null; fallbackProvider?: AiProvider | null; fallbackModelId?: string | null; maxTokens?: number | null; timeoutMs?: number | null; maxRetries?: number | null; costLimitBrlCents?: number | null };
export type AiResult = { runId: string; text: string; json: Record<string, unknown> | null; provider: AiProvider | null; modelId: string | null; usage: { input: number; output: number; cacheRead: number }; costBrlCents: number | null; cached: boolean; durationMs: number; escalation: string | null };

const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); };
export const hashKey = (k: string) => createHash('sha256').update(k).digest('hex');

export async function aiSettingsOf(db: DbOrTx, tenantId: string) {
  const [r] = await db.select().from(s.aiSettings).where(eq(s.aiSettings.tenantId, tenantId)).limit(1);
  const c = r?.config ?? {};
  return { routes: c.routes ?? [], budget: c.budget ?? {}, usdBrl: c.usdBrl && c.usdBrl > 0 ? c.usdBrl : null, enabled: c.enabled ?? true };
}

async function currentPrice(db: DbOrTx, modelRef: string) {
  const [p] = await db.select().from(s.aiModelPrices).where(and(eq(s.aiModelPrices.modelRef, modelRef), lte(s.aiModelPrices.validFrom, new Date()))).orderBy(desc(s.aiModelPrices.validFrom)).limit(1);
  return p ? { inputPerM: p.inputPerM, outputPerM: p.outputPerM, cacheReadPerM: p.cacheReadPerM } : null;
}

async function spendOf(db: DbOrTx, tenantId: string, opportunityId?: string | null) {
  const rows = await db.select({ provider: s.aiRuns.provider, cents: sql<number>`coalesce(sum(${s.aiRuns.costBrlCents}),0)::int` }).from(s.aiRuns)
    .where(and(eq(s.aiRuns.tenantId, tenantId), gte(s.aiRuns.createdAt, monthStart()), eq(s.aiRuns.mode, 'producao'), inArray(s.aiRuns.status, ['ok', 'em_andamento', 'erro']))).groupBy(s.aiRuns.provider);
  const providerMonthBrlCents: Partial<Record<AiProvider, number>> = {};
  let monthBrlCents = 0;
  for (const r of rows) { monthBrlCents += r.cents; if (r.provider) providerMonthBrlCents[r.provider as AiProvider] = r.cents; }
  let opportunityBrlCents = 0;
  if (opportunityId) {
    const [o] = await db.select({ c: sql<number>`coalesce(sum(${s.aiRuns.costBrlCents}),0)::int` }).from(s.aiRuns).where(and(eq(s.aiRuns.tenantId, tenantId), eq(s.aiRuns.opportunityId, opportunityId), eq(s.aiRuns.mode, 'producao')));
    opportunityBrlCents = o?.c ?? 0;
  }
  return { monthBrlCents, providerMonthBrlCents, opportunityBrlCents };
}

const base = (c: AiCall) => ({ tenantId: c.tenantId, actorId: c.actorId, activity: c.activity, mode: c.mode, event: c.event ?? null, opportunityId: c.opportunityId ?? null, skillId: c.skill?.id ?? null, skillVersionId: c.skill?.versionId ?? null });

/** Executa uma interpretação. Lança AiBlocked quando não pode gastar (sem provedor, sem modelo ou sem orçamento). */
export async function runAi(db: DbOrTx, c: AiCall): Promise<AiResult> {
  const t0 = Date.now();
  // 1. cache (não gasta nada; registra o reaproveitamento)
  const key = c.cacheKey ? hashKey(c.cacheKey) : null;
  if (key && c.mode === 'producao') {
    const [hit] = await db.select().from(s.aiCache).where(and(eq(s.aiCache.tenantId, c.tenantId), eq(s.aiCache.key, key))).limit(1);
    if (hit) {
      await db.update(s.aiCache).set({ hits: sql`${s.aiCache.hits} + 1` }).where(and(eq(s.aiCache.tenantId, c.tenantId), eq(s.aiCache.key, key)));
      const r = hit.result as { text: string; json: Record<string, unknown> | null; provider: AiProvider; modelId: string };
      const [run] = await db.insert(s.aiRuns).values({ ...base(c), provider: r.provider, modelId: r.modelId, status: 'cache', cacheHit: true, costBrlCents: 0, durationMs: Date.now() - t0 }).returning({ id: s.aiRuns.id });
      return { runId: run!.id, text: r.text, json: r.json, provider: r.provider, modelId: r.modelId, usage: { input: 0, output: 0, cacheRead: 0 }, costBrlCents: 0, cached: true, durationMs: Date.now() - t0, escalation: null };
    }
  }
  const blocked = async (reason: string): Promise<never> => {
    const [run] = await db.insert(s.aiRuns).values({ ...base(c), status: 'bloqueado', error: reason, durationMs: Date.now() - t0 }).returning({ id: s.aiRuns.id });
    throw new AiBlocked(reason, run!.id);
  };
  const settings = await aiSettingsOf(db, c.tenantId);
  if (!settings.enabled && !c.override) return blocked('A IA está desligada nas configurações.');
  const keys = await providerKeys(db, c.tenantId);
  const available = { openai: !!keys.openai, anthropic: !!keys.anthropic };
  if (!available.openai && !available.anthropic) return blocked('Nenhum provedor de IA configurado (OpenAI ou Anthropic em API e IA → Béka).');
  const modelRows = await db.select().from(s.aiModels).where(eq(s.aiModels.tenantId, c.tenantId));
  const models: AiModel[] = modelRows.map((m) => ({ id: m.id, provider: m.provider as AiProvider, modelId: m.modelId, label: m.label, active: m.active, tier: m.tier as AiModel['tier'], contextTokens: m.contextTokens }));
  const forced = c.force ? models.find((m) => m.provider === c.force!.provider && m.modelId === c.force!.modelId && available[m.provider]) : null;
  if (c.force && !forced) return blocked('Modelo escolhido para o teste não está cadastrado ou o provedor não está configurado.');
  const pick = forced ? { primary: forced, fallback: null } : pickModel({ activity: c.activity, models, routes: settings.routes, available, skillPref: c.skill?.config ?? null });
  if (!pick) return blocked('Nenhum modelo de IA ativo cadastrado para os provedores configurados.');

  const maxTokens = Math.min(c.skill?.config?.maxTokens ?? c.maxTokens ?? 2000, 16_000);
  const timeoutMs = Math.min(c.skill?.config?.timeoutMs ?? 60_000, 120_000);
  const maxRetries = Math.min(Math.max(c.skill?.config?.maxRetries ?? 1, 0), 3);
  const inTokensEst = estimateTokens(c.system.length + c.user.length);

  // 2. reserva de orçamento sob trava (execuções simultâneas não furam o limite)
  const reserve = async (m: AiModel) => {
    const price = await currentPrice(db, m.id);
    const estMicro = costMicroUsd({ input: inTokensEst, output: maxTokens }, price);
    const estBrl = estMicro != null && settings.usdBrl ? microUsdToBrlCents(estMicro, settings.usdBrl) : 0;
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ai-budget:${c.tenantId}`}))`);
      if (c.mode === 'producao') {
        const spend = await spendOf(tx, c.tenantId, c.opportunityId);
        const budget = { ...settings.budget, ...(c.skill?.config?.costLimitBrlCents != null ? { perRunBrlCents: Math.min(c.skill.config.costLimitBrlCents, settings.budget.perRunBrlCents ?? Infinity) } : {}) };
        const chk = budgetCheck(budget, spend, { provider: m.provider, brlCents: estBrl, tokens: inTokensEst + maxTokens }, { override: c.override });
        if (!chk.ok) return { error: chk.reason } as const;
      }
      const [run] = await tx.insert(s.aiRuns).values({ ...base(c), provider: m.provider, modelId: m.modelId, status: 'em_andamento', costBrlCents: estBrl }).returning({ id: s.aiRuns.id });
      return { runId: run!.id, price } as const;
    });
  };

  const attempt = async (m: AiModel, escalation: string | null): Promise<AiResult> => {
    const r = await reserve(m);
    if ('error' in r) return blocked(r.error!);
    let retries = 0;
    for (;;) {
      try {
        const out = await callLlm(keys[m.provider]!, { provider: m.provider, model: m.modelId, system: c.system, user: c.user, json: c.json, maxTokens, timeoutMs });
        const json = c.json ? parseJsonReply(out.text) : null;
        const micro = costMicroUsd(out.usage, r.price);
        const brl = micro != null && settings.usdBrl ? microUsdToBrlCents(micro, settings.usdBrl) : null;
        const invalid = c.json && !json;
        await db.update(s.aiRuns).set({ status: invalid ? 'erro' : 'ok', error: invalid ? 'Resposta fora do formato JSON esperado.' : null, inputTokens: out.usage.input, outputTokens: out.usage.output, cacheReadTokens: out.usage.cacheRead, costMicroUsd: micro, costBrlCents: brl, durationMs: Date.now() - t0, retries, escalation }).where(eq(s.aiRuns.id, r.runId));
        if (invalid) throw new LlmError('Resposta fora do formato JSON esperado.', false);
        if (key && c.mode === 'producao') await db.insert(s.aiCache).values({ tenantId: c.tenantId, key, skillVersionId: c.skill?.versionId ?? null, result: { text: out.text, json, provider: m.provider, modelId: m.modelId } }).onConflictDoNothing();
        return { runId: r.runId, text: out.text, json, provider: m.provider, modelId: m.modelId, usage: out.usage, costBrlCents: brl, cached: false, durationMs: Date.now() - t0, escalation };
      } catch (e) {
        const err = e as LlmError;
        if (err.retryable && retries < maxRetries) { retries++; await new Promise((res) => setTimeout(res, Math.min(500 * 2 ** retries, 4000))); continue; }
        await db.update(s.aiRuns).set({ status: 'erro', error: err.message, retries, costBrlCents: 0, durationMs: Date.now() - t0, escalation }).where(and(eq(s.aiRuns.id, r.runId), eq(s.aiRuns.status, 'em_andamento')));
        throw err;
      }
    }
  };

  try { return await attempt(pick.primary, null); }
  catch (e) {
    if (e instanceof AiBlocked || !pick.fallback || !(e instanceof LlmError) || !e.retryable) throw e;
    return attempt(pick.fallback, `fallback: ${pick.primary.provider}/${pick.primary.modelId} falhou (${e.message})`);
  }
}
