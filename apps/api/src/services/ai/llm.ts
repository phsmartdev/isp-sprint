/**
 * Cliente mínimo de LLM, sem SDK (fetch), independente de provedor (ADR-099).
 * OpenAI: POST /v1/chat/completions (JSON mode). Anthropic: POST /v1/messages (anthropic-version 2023-06-01).
 * As chaves vêm das integrações cifradas; o endereço só muda por variável de ambiente (testes), nunca pela tela.
 */
import type { AiProvider } from '@isp/domain';
import type { DbOrTx } from '../../db/client';
import { decryptSecret } from '../email';
import { integrationRow } from '../integrations';

export type LlmRequest = { provider: AiProvider; model: string; system: string; user: string; json: boolean; maxTokens: number; timeoutMs: number };
export type LlmResult = { text: string; usage: { input: number; output: number; cacheRead: number } };
export class LlmError extends Error {
  constructor(message: string, public readonly retryable: boolean, public readonly status = 0) { super(message); }
}

const BASE = { openai: () => process.env.OPENAI_BASE_URL || 'https://api.openai.com', anthropic: () => process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com' };

export async function providerKeys(db: DbOrTx, tenantId: string) {
  const out: Partial<Record<AiProvider, { apiKey: string; organization?: string }>> = {};
  for (const p of ['openai', 'anthropic'] as const) {
    const r = await integrationRow(db, tenantId, p);
    const k = r.secrets.apiKey ? decryptSecret(r.secrets.apiKey) : null;
    if (r.enabled && k) out[p] = { apiKey: k, organization: r.config.organization || undefined };
  }
  return out;
}

async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal, redirect: 'error' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (j as { error?: { message?: string } }).error?.message ?? `HTTP ${r.status}`;
      throw new LlmError(msg.slice(0, 400), r.status === 429 || r.status >= 500, r.status);
    }
    return j as Record<string, any>;
  } catch (e) {
    if (e instanceof LlmError) throw e;
    throw new LlmError((e as Error).name === 'AbortError' ? 'O provedor não respondeu a tempo.' : 'Falha de rede ao falar com o provedor.', true);
  } finally { clearTimeout(t); }
}

export async function callLlm(key: { apiKey: string; organization?: string }, req: LlmRequest): Promise<LlmResult> {
  if (req.provider === 'openai') {
    const j = await post(`${BASE.openai()}/v1/chat/completions`, { authorization: `Bearer ${key.apiKey}`, ...(key.organization ? { 'openai-organization': key.organization } : {}) }, {
      model: req.model, max_completion_tokens: req.maxTokens,
      messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
      ...(req.json ? { response_format: { type: 'json_object' } } : {}),
    }, req.timeoutMs);
    const u = j.usage ?? {};
    return { text: String(j.choices?.[0]?.message?.content ?? ''), usage: { input: u.prompt_tokens ?? 0, output: u.completion_tokens ?? 0, cacheRead: u.prompt_tokens_details?.cached_tokens ?? 0 } };
  }
  const j = await post(`${BASE.anthropic()}/v1/messages`, { 'x-api-key': key.apiKey, 'anthropic-version': '2023-06-01' }, {
    model: req.model, max_tokens: req.maxTokens,
    // o system grande (instruções da Skill) é marcado para cache do provedor
    system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: req.json ? `${req.user}\n\nResponda somente com um objeto JSON válido.` : req.user }],
  }, req.timeoutMs);
  const u = j.usage ?? {};
  const text = (j.content as { type: string; text?: string }[] | undefined)?.filter((c) => c.type === 'text').map((c) => c.text).join('') ?? '';
  return { text, usage: { input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0 } };
}

/** Extrai o JSON da resposta (aceita bloco ```json). Null se não for JSON válido. */
export function parseJsonReply(text: string): Record<string, unknown> | null {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}
