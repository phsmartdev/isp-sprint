/**
 * Tráfego pago: leitura das planilhas exportadas e regras que dizem o que fazer com cada campanha.
 * Só leitura: nada aqui altera campanha na plataforma de anúncios.
 */
export const AD_PLATFORMS = { meta_ads: 'Meta Ads', google_ads: 'Google Ads', linkedin_ads: 'LinkedIn Ads', outro: 'Outra' } as const;
export type AdPlatform = keyof typeof AD_PLATFORMS;
/** Resultado principal da campanha. Custos só se comparam dentro do mesmo tipo. */
export const RESULT_TYPES = { contato: 'Contatos', visita: 'Visitas ao site', engajamento: 'Engajamento', venda: 'Vendas', marca: 'Alcance de marca' } as const;
export type ResultType = keyof typeof RESULT_TYPES;
export type AdDay = { day: string; campaignKey: string; campaign: string; ad: string; resultType: ResultType; spendCents: number; impressions: number; clicks: number; results: number };

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Mesmo nome escrito de jeitos diferentes ("Cidades_Inteligentes" e "cidades inteligentes") liga a campanha à do CRM. */
export const sameName = (a: string, b: string) => !!norm(a) && norm(a) === norm(b);

// ------------------------------------------------------------------ planilha
const HEAD: Record<string, string[]> = {
  day: ['dia', 'day', 'data', 'date'], start: ['inicio dos relatorios', 'reporting starts'], end: ['termino dos relatorios', 'encerramento dos relatorios', 'reporting ends'],
  campaign: ['nome da campanha', 'campaign name', 'campanha', 'campaign'], ad: ['nome do anuncio', 'ad name', 'anuncio', 'nome do conjunto de anuncios', 'ad set name', 'grupo de anuncios', 'ad group'],
  spend: ['valor usado brl', 'valor gasto brl', 'amount spent brl', 'valor usado', 'custo', 'cost', 'spend', 'investimento', 'total spent'], impressions: ['impressoes', 'impressions', 'impr'],
  clicks: ['cliques no link', 'link clicks', 'cliques', 'clicks', 'interacoes'], results: ['resultados', 'results', 'conversoes', 'conversions', 'leads'], type: ['objetivo', 'objective', 'tipo de campanha', 'campaign type', 'indicador de resultados', 'result indicator', 'tipo de resultado', 'result type'],
};
/** 1.234,56 (Brasil) e 1,234.56 (inglês) lidos certo; célula vazia ou traço vale zero. */
export function parseAmount(raw: string): number | null {
  const s = raw.replace(/[R$\s\u00a0%"]/g, ''); if (!s || /^[-–—]+$/.test(s)) return 0;
  if (!/^-?[\d.,]+$/.test(s)) return null;
  const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.'), dec = comma > dot ? ',' : '.';
  const lone = (comma >= 0) !== (dot >= 0), tail = s.length - 1 - Math.max(comma, dot), many = s.split(dec).length > 2;
  // "1.234" ou "1,234": três casas depois do único separador é milhar.
  const thousands = lone && (many || tail === 3);
  const n = Number(thousands ? s.replace(/[.,]/g, '') : s.replace(dec === ',' ? /\./g : /,/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
export function parseDay(raw: string): string | null {
  const s = raw.trim(); let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(s); if (!m) return null;
  const d = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`; return Number.isNaN(Date.parse(d)) || new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) !== d ? null : d;
}
function cells(line: string, sep: string) {
  const out: string[] = []; let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]!; if (c === '"') { if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted; } else if (c === sep && !quoted) { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur); return out.map((x) => x.trim());
}
export function resultTypeOf(text: string): ResultType {
  const t = norm(text);
  if (/awareness|reconhecimento|alcance|reach|brand|video view|visualizacoes de video/.test(t)) return 'marca';
  if (/lead|cadastro|messag|mensag|conversa|contato|formulario/.test(t)) return 'contato';
  if (/sale|venda|purchase|compra/.test(t)) return 'venda';
  if (/traffic|trafego|link click|landing|visita|search|pesquisa|display/.test(t)) return 'visita';
  return /engag|engajamento|interac/.test(t) ? 'engajamento' : 'contato';
}
export function parseAdSheet(text: string): { rows: AdDay[]; skipped: number; error?: string } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim()); let head = -1, sep = ',', index: Record<string, number> = {};
  for (let i = 0; i < Math.min(lines.length, 12) && head < 0; i++) for (const s of ['\t', ';', ',']) {
    const names = cells(lines[i]!, s).map(norm), found: Record<string, number> = {};
    for (const [key, options] of Object.entries(HEAD)) for (const o of options) { const at = names.indexOf(o); if (at >= 0) { found[key] = at; break; } }
    if (found.campaign !== undefined && found.spend !== undefined && names.length >= 3) { head = i; sep = s; index = found; break; }
  }
  if (head < 0) return { rows: [], skipped: 0, error: 'Não achei as colunas de campanha e valor gasto. Exporte do gerenciador de anúncios com Campanha, Dia, Valor usado, Impressões, Cliques e Resultados.' };
  if (index.day === undefined && index.start === undefined) return { rows: [], skipped: 0, error: 'Falta a coluna Dia. Antes de exportar, divida o relatório por dia.' };
  const merged = new Map<string, AdDay>(); let skipped = 0, wide = 0;
  for (const line of lines.slice(head + 1)) {
    const c = cells(line, sep), at = (k: string) => (index[k] === undefined ? '' : c[index[k]!] ?? ''), campaign = at('campaign').slice(0, 200);
    if (!campaign || /^(total|totais)\b/i.test(campaign) || /^(total|totais)\b/i.test(c[0] ?? '')) continue;
    if (index.day === undefined && at('start') !== at('end')) { wide++; continue; }
    const day = parseDay(index.day !== undefined ? at('day') : at('start')), nums = ['spend', 'impressions', 'clicks', 'results'].map((k) => parseAmount(at(k)));
    if (!day || nums.some((x) => x === null || x < 0)) { skipped++; continue; }
    const [spend, impressions, clicks, results] = nums as number[], ad = at('ad').slice(0, 200), key = day + '|' + norm(campaign) + '|' + norm(ad), old = merged.get(key);
    const row: AdDay = { day, campaignKey: norm(campaign), campaign, ad, resultType: resultTypeOf(at('type') || campaign), spendCents: Math.round(spend! * 100), impressions: Math.round(impressions!), clicks: Math.round(clicks!), results: Math.round(results!) };
    if (old) { old.spendCents += row.spendCents; old.impressions += row.impressions; old.clicks += row.clicks; old.results += row.results; } else merged.set(key, row);
  }
  if (!merged.size && wide) return { rows: [], skipped, error: 'A planilha traz o período somado. Divida o relatório por dia e exporte de novo.' };
  return merged.size ? { rows: [...merged.values()], skipped: skipped + wide } : { rows: [], skipped, error: 'Nenhuma linha com data e valor válidos.' };
}

// ------------------------------------------------------------------ números e decisão
export type AdTotals = { spendCents: number; impressions: number; clicks: number; results: number };
export const sumAds = (rows: readonly AdTotals[]): AdTotals => rows.reduce((a, r) => ({ spendCents: a.spendCents + r.spendCents, impressions: a.impressions + r.impressions, clicks: a.clicks + r.clicks, results: a.results + r.results }), { spendCents: 0, impressions: 0, clicks: 0, results: 0 });
export const ctr = (t: AdTotals) => (t.impressions ? (100 * t.clicks) / t.impressions : null);
export const cpmCents = (t: AdTotals) => (t.impressions ? (1000 * t.spendCents) / t.impressions : null);
export const cprCents = (t: AdTotals) => (t.results ? t.spendCents / t.results : null);
export const change = (now: number | null, before: number | null) => (now === null || before === null || before === 0 ? null : (100 * (now - before)) / before);

export type Verdict = 'escalar' | 'manter' | 'corrigir' | 'pausar' | 'observar';
export type AdCampaign = { key: string; name: string; resultType: ResultType; now: AdTotals; before: AdTotals; frequency: number | null };
export type AdDecision = { verdict: Verdict; reason: string; referenceCents: number | null; wasteCents: number };
/** Mínimos para não decidir em cima de ruído. */
export const AD_RULES = { minResults: 5, wasteTimes: 2, goodRatio: 0.8, highRatio: 1.2, badRatio: 1.5, highFrequency: 4, ctrDrop: -20, minImpressions: 1000, minSpendCents: 5000 } as const;
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pct = (n: number) => Math.abs(n).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + '%';

export function decideCampaigns(list: AdCampaign[], targets: { cprCents?: number | null } = {}): Map<string, AdDecision> {
  const out = new Map<string, AdDecision>();
  for (const c of list) {
    const peers = list.filter((x) => x.resultType === c.resultType), others = sumAds(peers.filter((x) => x.key !== c.key).map((x) => x.now)), R = AD_RULES;
    const nowCtr = ctr(c.now), dCtr = c.before.impressions >= R.minImpressions && c.now.impressions >= R.minImpressions ? change(nowCtr, ctr(c.before)) : null;
    const tired = c.frequency !== null && c.frequency >= R.highFrequency && dCtr !== null && dCtr <= R.ctrDrop;
    const put = (verdict: Verdict, reason: string, referenceCents: number | null = null, wasteCents = 0) => out.set(c.key, { verdict, reason, referenceCents, wasteCents: Math.round(wasteCents) });
    if (!c.now.spendCents) { put('observar', 'Sem gasto no período.'); continue; }
    if (c.resultType === 'marca') {
      // Campanha de marca não se julga por contato: vale quanto custa aparecer e se o público cansou.
      const mine = cpmCents(c.now), ref = cpmCents(others);
      if (c.now.impressions < R.minImpressions) put('observar', 'Poucas impressões para avaliar.');
      else if (tired) put('corrigir', `Cada pessoa já viu ${c.frequency!.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} vezes na última semana e os cliques caíram ${pct(dCtr!)}. Troque o criativo ou amplie o público.`, ref);
      else if (ref !== null && mine! >= ref * R.badRatio) put('corrigir', `Mil impressões custam ${brl(mine!)}, contra ${brl(ref)} nas outras de marca.`, ref);
      else put('manter', ref === null ? `Mil impressões custam ${brl(mine!)}. Única campanha de marca do período.` : `Mil impressões custam ${brl(mine!)}, perto ou abaixo das outras de marca.`, ref);
      continue;
    }
    const mine = cprCents(c.now), ref = c.resultType === 'contato' && targets.cprCents ? targets.cprCents : cprCents(others), label = c.resultType === 'contato' && targets.cprCents ? 'a meta' : 'a média das outras';
    const dCpr = c.before.results >= R.minResults ? change(mine, cprCents(c.before)) : null;
    if (mine === null) {
      if (ref !== null && c.now.spendCents >= Math.max(ref * R.wasteTimes, R.minSpendCents)) put('pausar', `Gastou ${brl(c.now.spendCents)} sem nenhum resultado. ${label === 'a meta' ? 'A meta é' : 'A média das outras é'} ${brl(ref)} por resultado.`, ref, c.now.spendCents);
      else put('observar', `Ainda sem resultado, com ${brl(c.now.spendCents)} gastos. Cedo para decidir.`, ref);
    } else if (ref === null) put(tired ? 'corrigir' : 'observar', tired ? `Os cliques caíram ${pct(dCtr!)} e o público já viu demais. Troque o criativo.` : 'Falta comparação: defina a meta de custo por contato.');
    else if (c.now.results < R.minResults) {
      if (c.now.spendCents >= ref * R.wasteTimes * R.minResults) put('corrigir', `Só ${c.now.results} resultado${c.now.results === 1 ? '' : 's'} com ${brl(c.now.spendCents)}. Reveja público, oferta e página de destino.`, ref, c.now.spendCents - c.now.results * ref);
      else put('observar', `Só ${c.now.results} resultado${c.now.results === 1 ? '' : 's'}: cedo para decidir.`, ref);
    } else if (mine >= ref * R.highRatio) {
      const worse = mine >= ref * R.badRatio && dCpr !== null && dCpr > 0;
      put(worse ? 'pausar' : 'corrigir', `Cada resultado custa ${brl(mine)}, ${pct(change(mine, ref)!)} acima d${label} (${brl(ref)})${worse ? `, e piorou ${pct(dCpr!)}` : ''}.`, ref, c.now.spendCents - c.now.results * ref);
    } else if (tired) put('corrigir', `O custo ainda está bom, mas os cliques caíram ${pct(dCtr!)} e o público já viu demais. Prepare um criativo novo.`, ref);
    else if (mine <= ref * R.goodRatio) put('escalar', `Cada resultado custa ${brl(mine)}, ${pct(change(mine, ref)!)} abaixo d${label} (${brl(ref)}). Suba a verba aos poucos.`, ref);
    else put('manter', `Custo por resultado de ${brl(mine)}, dentro do esperado (${label.slice(2)}: ${brl(ref)}).`, ref);
  }
  return out;
}
/** Ritmo da verba do mês: onde termina se o gasto seguir a média diária até ontem. */
export function budgetPace(input: { budgetCents: number | null; spentCents: number; day: number; daysInMonth: number }) {
  const elapsed = Math.max(1, input.day), projected = Math.round((input.spentCents / elapsed) * input.daysInMonth);
  if (!input.budgetCents) return { projected, usedPct: null, status: 'sem_meta' as const };
  const ratio = projected / input.budgetCents;
  return { projected, usedPct: (100 * input.spentCents) / input.budgetCents, status: ratio > 1.1 ? 'estoura' as const : ratio < 0.85 ? 'sobra' as const : 'no_ritmo' as const };
}
