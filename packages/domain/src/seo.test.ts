import { describe, expect, it } from 'vitest';
import { auditSite, keywordSignal, SEO_CHECKS, SEO_WEIGHTS, totalOf, usualCtr, type PageFacts, type SiteFacts } from './seo';

const page = (path: string, x: Partial<PageFacts> = {}): PageFacts => ({ path, status: 200, hops: 0, loop: false, finalPath: null, ms: 200, title: `Título próprio da página ${path}`, description: 'Descrição ' + path, h1: 1, headings: [], canonical: path, noindex: false, blocked: false, lang: 'pt-BR', words: 400, images: 2, imagesNoAlt: 0, internal: ['/', '/a', '/b'], external: [], schema: ['Organization'], schemaInvalid: false, mixed: false, hash: path, inSitemap: true, depth: 1, html: true, ...x });
const site = (x: Partial<SiteFacts> = {}): SiteFacts => ({ hasSitemap: true, hasRobots: true, httpsRedirect: true, certificateDays: 80, brokenExternal: [], indexed: new Map(), important: new Set(['/']), known: 3, ...x });
const codes = (r: ReturnType<typeof auditSite>) => r.findings.map((f) => f.code + ':' + f.path);

describe('auditoria de SEO', () => {
  it('os pesos somam 100 e toda verificação explica impacto e correção', () => { expect(Object.values(SEO_WEIGHTS).reduce((a, b) => a + b)).toBe(100); for (const c of Object.values(SEO_CHECKS)) { expect(c.impact && c.fix && c.title).toBeTruthy(); expect(!!c.page !== !!c.site).toBe(true); } });
  it('site em ordem tira 100 no que foi verificado, e performance sem medição fica de fora', () => { const r = auditSite([page('/'), page('/a'), page('/b')], site(), []); expect(r.findings).toEqual([]); expect(r.score.areas.performance).toBeNull(); expect(r.score.total).toBe(100); expect(r.score.measuredWeight).toBe(75); });
  it('o que não foi verificado não vira aprovado', () => { const r = auditSite([], site({ hasSitemap: null, hasRobots: null, httpsRedirect: null, certificateDays: null }), []); expect(r.score.total).toBeNull(); });
  it('acha bloqueio, link quebrado, órfã, repetição e erro', () => {
    const r = auditSite([page('/', { noindex: true, internal: ['/a', '/x'] }), page('/a', { title: 'Mesmo título aqui', internal: ['/'] }), page('/b', { title: 'mesmo título aqui' }), page('/x', { status: 404, html: false, inSitemap: false })], site({ indexed: new Map([['/a', false]]) }), []);
    expect(codes(r)).toEqual(expect.arrayContaining(['noindex:/', 'link_quebrado:/', 'orfa:/b', 'titulo_repetido:/a', 'titulo_repetido:/b', 'nao_encontrada:/x', 'nao_indexada:/a'])); expect(codes(r)).not.toContain('titulo_ausente:/x'); expect(r.score.total!).toBeLessThan(90);
  });
  it('erro grave em página importante pesa mais que em página comum', () => { const pages = (bad: string) => ['/', ...Array.from({ length: 30 }, (_, i) => '/p' + i)].map((p) => page(p, p === bad ? { status: 500, html: false } : {})); const main = auditSite(pages('/'), site(), []).score.areas.seguranca!, common = auditSite(pages('/p3'), site(), []).score.areas.seguranca!; expect(main).toBeLessThan(common); expect(common).toBeLessThan(100); });
  it('nota ponderada só pelas dimensões medidas', () => { expect(totalOf({ indexacao: 84, performance: 62, conteudo: 81, links: 88, seguranca: 96, estruturados: 50 }, SEO_WEIGHTS)).toEqual({ total: 78, measuredWeight: 100 }); });
});
describe('sinais das palavras-chave', () => {
  const n = (clicks: number, impressions: number, position: number | null) => ({ clicks, impressions, position }), base = { pages: [{ path: '/a', impressions: 100 }], targetPage: '/a', usual: null };
  it('separa falta de dado, queda, disputa e chance', () => {
    expect(keywordSignal({ ...base, now: n(0, 0, null), before: n(0, 0, null) })).toBe('sem_dados'); expect(keywordSignal({ ...base, now: n(3, 100, 9.8), before: n(5, 100, 6.2) })).toBe('caindo'); expect(keywordSignal({ ...base, now: n(3, 100, 8), before: n(5, 100, 12) })).toBe('subindo');
    expect(keywordSignal({ ...base, pages: [{ path: '/a', impressions: 60 }, { path: '/b', impressions: 40 }], now: n(3, 100, 8), before: n(5, 100, 8) })).toBe('disputa'); expect(keywordSignal({ ...base, now: n(1, 100, 12), before: n(1, 100, 12.5) })).toBe('perto_pagina');
    expect(keywordSignal({ ...base, now: n(1, 400, 5), before: n(1, 400, 5), usual: 0.03 })).toBe('poucos_cliques'); expect(keywordSignal({ ...base, now: n(1, 3, 12), before: n(1, 3, 4) })).toBe('perto_pagina');
  });
  it('a régua de CTR é do próprio site e exige volume', () => { const u = usualCtr([n(30, 1000, 5), n(1, 10, 1)]); expect(u(7)).toBeCloseTo(0.03); expect(u(2)).toBeNull(); });
});
