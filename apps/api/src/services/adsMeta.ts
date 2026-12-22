import { z } from 'zod';
import type { ResultType } from '@isp/domain';
import { unprocessable } from '../http/errors';
import type { AdSnapshot } from '../db/marketingAds';

/** Leitura da conta de anúncios da Meta (permissão ads_read). Só GET: não cria, altera nem pausa nada. */
export type MetaAds = { accountId: string; apiVersion: string; token: string };
const HOST = 'graph.facebook.com';
const n = z.coerce.number().nonnegative().catch(0);
const Page = <T extends z.ZodTypeAny>(item: T) => z.object({ data: z.array(item), paging: z.object({ next: z.string().optional() }).optional() });
const Actions = z.array(z.object({ action_type: z.string(), value: n })).optional().default([]);

export function metaAdsError(status: number, body: unknown) {
  const code = (body as { error?: { code?: number } } | null)?.error?.code;
  if (code === 190) return 'O token da Meta expirou ou foi trocado. Gere um novo com a permissão ads_read.';
  if (code === 10 || code === 200 || code === 294 || status === 403) return 'O token não tem acesso a esta conta de anúncios. Inclua a permissão ads_read e dê acesso de leitura à conta.';
  if (code === 4 || code === 17 || code === 613 || status === 429) return 'Limite de consultas da Meta atingido. Tente de novo em alguns minutos.';
  if (code === 100) return 'A Meta não reconheceu a conta de anúncios. Confira o número, só com dígitos.';
  return 'A Meta não respondeu à consulta de anúncios.';
}
async function get(c: MetaAds, url: URL) {
  if (url.protocol !== 'https:' || url.hostname !== HOST) throw unprocessable('Endereço de anúncios inválido.');
  let res: Response; try { res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { Authorization: 'Bearer ' + c.token } }); } catch { throw unprocessable('Não foi possível alcançar a Meta. Verifique a rede da VM.'); }
  const body: unknown = await res.json().catch(() => null); if (!res.ok) throw unprocessable(metaAdsError(res.status, body)); return body;
}
async function list<T extends z.ZodTypeAny>(c: MetaAds, path: string, query: Record<string, string>, item: T): Promise<z.output<T>[]> {
  const out: z.output<T>[] = []; let url: URL | null = new URL(`https://${HOST}/${c.apiVersion}/act_${c.accountId}${path}`); url.search = new URLSearchParams(query).toString();
  for (let page = 0; url && page < 60; page++) {
    const parsed = Page(item).safeParse(await get(c, url)); if (!parsed.success) throw unprocessable('A Meta devolveu os anúncios em um formato inesperado.');
    out.push(...parsed.data.data); const next: string | undefined = parsed.data.paging?.next; url = next ? new URL(next) : null; url?.searchParams.delete('access_token');
  }
  // Total pela metade viraria decisão errada: melhor falhar e avisar.
  if (url) throw unprocessable('Conta com anúncios demais para uma consulta. Reduza o período.');
  return out;
}
export async function metaAccountName(c: MetaAds) {
  const url = new URL(`https://${HOST}/${c.apiVersion}/act_${c.accountId}`); url.search = 'fields=name,currency';
  const a = z.object({ name: z.string(), currency: z.string() }).safeParse(await get(c, url)); if (!a.success) throw unprocessable('A Meta não reconheceu a conta de anúncios.');
  if (a.data.currency !== 'BRL') throw unprocessable(`A conta está em ${a.data.currency}. O relatório só soma contas em reais.`); return a.data.name;
}
const LEAD = ['onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'lead'], MESSAGE = ['onsite_conversion.messaging_conversation_started_7d'];
/** O que conta como resultado depende do objetivo. "lead" já agrega os outros: usa o primeiro que existir, sem somar em dobro. */
export function metaResult(objective: string, actions: { action_type: string; value: number }[], clicks: number): { type: ResultType; results: number } {
  const first = (types: string[]) => types.map((t) => actions.find((a) => a.action_type === t)?.value).find((v) => v !== undefined) ?? 0, contacts = first(['lead', ...LEAD]) + first(MESSAGE), o = objective.replace(/^OUTCOME_/, '');
  if (/AWARENESS|REACH|BRAND|VIDEO/.test(o)) return { type: 'marca', results: 0 };
  if (/SALES|CONVERSIONS|CATALOG/.test(o)) { const sold = first(['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase']); return sold ? { type: 'venda', results: sold } : { type: 'contato', results: contacts }; }
  if (/TRAFFIC|LINK_CLICKS/.test(o)) return { type: 'visita', results: first(['landing_page_view']) || clicks };
  if (/ENGAGEMENT/.test(o) && !contacts) return { type: 'engajamento', results: first(['post_engagement']) };
  return { type: 'contato', results: contacts };
}
export async function readMetaAds(c: MetaAds, from: string, to: string) {
  const range = JSON.stringify({ since: from, until: to });
  const [campaigns, week, rows] = await Promise.all([
    list(c, '/campaigns', { fields: 'id,name,objective,effective_status', limit: '200' }, z.object({ id: z.string(), name: z.string(), objective: z.string().catch(''), effective_status: z.string().catch('') })),
    list(c, '/insights', { level: 'campaign', date_preset: 'last_7d', fields: 'campaign_id,reach,frequency', limit: '200' }, z.object({ campaign_id: z.string(), reach: n, frequency: n })),
    list(c, '/insights', { level: 'ad', time_increment: '1', time_range: range, fields: 'campaign_id,campaign_name,ad_name,spend,impressions,inline_link_clicks,actions,objective', limit: '400' }, z.object({ campaign_id: z.string(), campaign_name: z.string(), ad_name: z.string().catch(''), date_start: z.string().date(), spend: n, impressions: n, inline_link_clicks: n, actions: Actions, objective: z.string().catch('') })),
  ]);
  const snapshot: AdSnapshot = {}; for (const x of campaigns) snapshot[x.id] = { status: x.effective_status || null, reach: null, frequency: null };
  for (const w of week) snapshot[w.campaign_id] = { status: snapshot[w.campaign_id]?.status ?? null, reach: w.reach || null, frequency: w.frequency || null };
  // Uma campanha mantém o mesmo tipo de resultado em todos os dias; senão o custo por resultado misturaria coisas diferentes.
  const kinds = new Map<string, ResultType>(), read = rows.map((r) => ({ r, x: metaResult(r.objective || campaigns.find((k) => k.id === r.campaign_id)?.objective || '', r.actions, r.inline_link_clicks) }));
  for (const { r, x } of read) if (!kinds.has(r.campaign_id) || (x.results > 0 && x.type !== 'engajamento')) kinds.set(r.campaign_id, x.type);
  return { snapshot, rows: read.map(({ r, x }) => ({ day: r.date_start, campaignKey: r.campaign_id, campaign: r.campaign_name.slice(0, 200), ad: r.ad_name.slice(0, 200), resultType: kinds.get(r.campaign_id)!, spendCents: Math.round(r.spend * 100), impressions: Math.round(r.impressions), clicks: Math.round(r.inline_link_clicks), results: x.type === kinds.get(r.campaign_id) ? Math.round(x.results) : 0 })) };
}
