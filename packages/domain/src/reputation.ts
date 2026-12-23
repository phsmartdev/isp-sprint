/** Regras de Reputação Digital: achar termos, classificar menções e medir participação. Texto puro: sem rede, sem banco e sem IA. */
export const SENTIMENTS = { positivo: 'Positivo', neutro: 'Neutro', negativo: 'Negativo', indeterminado: 'Indeterminado' } as const;
export type Sentiment = keyof typeof SENTIMENTS;
export const RELEVANCES = { estrategica: 'Estratégica', alta: 'Alta', media: 'Média', baixa: 'Baixa', irrelevante: 'Irrelevante' } as const;
export type Relevance = keyof typeof RELEVANCES;
export const RISKS = { critico: 'Crítico', alto: 'Alto', medio: 'Médio', baixo: 'Baixo', sem_risco: 'Sem risco', indeterminado: 'Indeterminado' } as const;
export type Risk = keyof typeof RISKS;
export const MENTION_CATEGORIES = { institucional: 'Institucional', comercial: 'Comercial', tecnologia: 'Tecnologia', produtos: 'Produtos e soluções', atendimento: 'Atendimento', experiencia: 'Experiência do cliente', projetos: 'Projetos', governo: 'Governo', mercado: 'Mercado', concorrencia: 'Concorrência', socioambiental: 'Responsabilidade socioambiental', outros: 'Outros' } as const;
export type MentionCategory = keyof typeof MENTION_CATEGORIES;
export const MENTION_STATES = { nova: 'Para tratar', tratando: 'Em tratamento', tratada: 'Tratada', sem_acao: 'Sem pendência', arquivada: 'Arquivada', irrelevante: 'Não é sobre nós' } as const;
export type MentionState = keyof typeof MENTION_STATES;
export const SOURCE_KINDS = { imprensa: 'Imprensa', governo: 'Governo', setor: 'Setor', blog: 'Blogs e sites', busca: 'Busca na web', instagram: 'Instagram', facebook: 'Facebook' } as const;
export type SourceKind = keyof typeof SOURCE_KINDS;
export const TERM_SCOPES = { proprio: 'Nossa marca', projeto: 'Projeto', mercado: 'Mercado', concorrente: 'Concorrente' } as const;
export type TermScope = keyof typeof TERM_SCOPES;
export type TermGroup = { id: string; name: string; brand: string; scope: TermScope; main: string; variations: string[]; context: string[]; excluded: string[]; strict: boolean };

/** Minúsculas e sem acento, com os separadores virando espaço. Guarda a posição original de cada palavra. */
export type Token = { t: string; at: number; end: number; s: number; cap: boolean };
export const foldText = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function tokens(text: string): Token[] { const out: Token[] = []; let s = 0, last = 0; for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) { if (/[.!?…\n]\s*["”)]*\s*$/.test(text.slice(last, m.index)) && out.length) s++; out.push({ t: foldText(m[0]), at: m.index, end: m.index + m[0].length, s, cap: /^\p{Lu}/u.test(m[0]) }); last = m.index + m[0].length; } return out; }
const words = (v: string) => tokens(v).map((x) => x.t);
function find(ts: Token[], term: string): number[] { const w = words(term), hits: number[] = []; if (!w.length) return hits; for (let i = 0; i + w.length <= ts.length; i++) if (w.every((x, k) => ts[i + k]!.t === x)) hits.push(i); return hits; }
/** Termo curto e de uma palavra só (BK, BKT, RIGES) é ambíguo: sem uma palavra de contexto perto, não vale. */
export const needsContext = (term: string) => { const w = words(term); return w.length === 1 && w[0]!.length <= 3; };
export const CONTEXT_WINDOW = 40;
export type Match = { term: string; index: number; length: number };
export type MatchResult = { hit: Match[]; dropped: null } | { hit: null; dropped: string } | { hit: null; dropped: null };
export function matchGroup(text: string | Token[], g: Pick<TermGroup, 'main' | 'variations' | 'context' | 'excluded' | 'strict'>): MatchResult {
  const ts = typeof text === 'string' ? tokens(text) : text, terms = [...new Set([g.main, ...g.variations].map((x) => x.trim()).filter(Boolean))];
  // Nome comum usado como marca (Claro, Vivo) só vale com inicial maiúscula.
  const found: Match[] = terms.flatMap((term) => { const length = words(term).length; return find(ts, term).filter((i) => !g.strict || length > 1 || ts[i]!.cap).map((index) => ({ term, index, length })); }); if (!found.length) return { hit: null, dropped: null };
  const bad = g.excluded.find((x) => find(ts, x).length); if (bad) return { hit: null, dropped: `Contém o termo excluído "${bad}".` };
  const ctx = g.context.flatMap((x) => find(ts, x)), near = (m: Match) => ctx.some((c) => (c < m.index || c >= m.index + m.length) && Math.abs(c - m.index) <= CONTEXT_WINDOW);
  // Um termo longo do próprio grupo no texto já serve de contexto para o curto ("BK Telecom… a BKT").
  const anchor = found.some((m) => !needsContext(m.term) && !g.strict), ok = found.filter((m) => near(m) || (!g.strict && (!needsContext(m.term) || anchor)));
  if (!ok.length) return { hit: null, dropped: g.context.length ? `"${found[0]!.term}" aparece sem nenhuma palavra de contexto por perto.` : `"${found[0]!.term}" é curto demais para valer sozinho. Cadastre palavras de contexto.` };
  return { hit: ok.sort((a, b) => a.index - b.index || b.length - a.length), dropped: null };
}
/** Trecho em volta da primeira ocorrência; guarda só o necessário para entender a menção. */
export function excerptOf(text: string, ts: Token[], m: Match, size = 280) { const a = ts[m.index]!.at, b = ts[m.index + m.length - 1]!.end; let from = Math.max(0, a - Math.floor((size - (b - a)) / 2)), to = Math.min(text.length, from + size); from = Math.max(0, Math.min(from, to - size)); if (from) from = text.indexOf(' ', from) + 1 || from; if (to < text.length) to = text.lastIndexOf(' ', to) || to; if (from > a) from = a; if (to < b) to = b; return (from ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ').trim() + (to < text.length ? '…' : ''); }

export type Lexicon = { positive: string[]; negative: string[]; risk: string[] };
export const LEXICON: Lexicon = {
  positive: ['inaugura', 'inaugurou', 'inauguração', 'premiada', 'premiado', 'prêmio', 'selo', 'certificação', 'certificada', 'reconhecida', 'reconhecimento', 'parabéns', 'excelente', 'ótimo', 'ótima', 'amplia', 'ampliou', 'expansão', 'investe', 'investimento', 'inovação', 'inovadora', 'referência', 'destaque', 'moderniza', 'modernização', 'beneficia', 'melhora', 'melhoria', 'conquista', 'conquistou', 'patrocina', 'apoia', 'recomendo', 'eficiente', 'rápido', 'entrega', 'entregou', 'parceria', 'capacitação', 'sucesso', 'crescimento'],
  negative: ['fora do ar', 'sem internet', 'sem sinal', 'sem conexão', 'instabilidade', 'lentidão', 'lenta', 'caiu', 'queda', 'falha', 'falhas', 'problema', 'problemas', 'reclamação', 'reclamações', 'reclamam', 'reclama', 'péssimo', 'péssima', 'horrível', 'ruim', 'pior', 'descaso', 'demora', 'atraso', 'atrasada', 'atrasado', 'prejuízo', 'prejudica', 'prejudicados', 'suspensão', 'suspensa', 'suspenso', 'interrupção', 'multa', 'multada', 'multado', 'condenada', 'irregularidade', 'irregularidades', 'denúncia', 'denúncias', 'golpe', 'fraude', 'fraudes', 'rompimento', 'vergonha', 'abandono', 'acusa', 'acusou', 'acusação', 'acusações', 'acusada', 'sob suspeita', 'propina', 'em espécie', 'inquérito', 'não funciona', 'não resolve', 'cancelar', 'cancelei'],
  risk: ['fraude', 'fraudes', 'corrupção', 'improbidade', 'investigação', 'investigada', 'investigado', 'operação policial', 'polícia federal', 'ministério público', 'tribunal de contas', 'processo judicial', 'ação judicial', 'condenada', 'condenado', 'multada', 'vazamento de dados', 'vazamento', 'ataque hacker', 'invasão', 'superfaturamento', 'irregularidade', 'irregularidades', 'suspensão do contrato', 'rescisão', 'inidônea', 'fora do ar', 'apagão', 'acidente', 'morte', 'morreu', 'procon', 'anatel', 'propina', 'em espécie', 'inquérito', 'sob suspeita', 'acusação', 'acusações'],
};
const NOT = new Set(['nao', 'sem', 'nunca', 'nenhum', 'nenhuma', 'jamais', 'nem']), SPAN = 14;
/** Só conta palavra na mesma frase do termo e perto dele. "Sem falhas" não é queixa. */
function near(ts: Token[], m: Match | null, list: string[]) {
  const hit: string[] = [], flipped: string[] = [], seen = new Set<number>();
  for (const w of [...list].sort((a, b) => words(b).length - words(a).length)) for (const i of find(ts, w)) { const n = words(w).length; if (seen.has(i)) continue; if (m) { if (ts[i]!.s !== ts[m.index]!.s || (i < m.index + m.length && i + n > m.index)) continue; if ((i < m.index ? m.index - (i + n - 1) : i - (m.index + m.length - 1)) > SPAN) continue; } for (let k = 0; k < n; k++) seen.add(i + k); const before = ts.slice(Math.max(0, i - 2), i).filter((x) => x.s === ts[i]!.s); (!NOT.has(ts[i]!.t) && before.some((x) => NOT.has(x.t)) ? flipped : hit).push(w); }
  return { hit: [...new Set(hit)], flipped: [...new Set(flipped)] };
}
const CATEGORY: [MentionCategory, string[]][] = [
  ['atendimento', ['atendimento', 'suporte', 'reclamação', 'reclamações', 'fora do ar', 'sem internet', 'instabilidade', 'técnico', 'chamado', 'procon']], ['projetos', ['projeto', 'conecta se', 'riges', 'implantação', 'obra', 'cinturão digital', 'rede de fibra']], ['governo', ['governo', 'secretaria', 'prefeitura', 'licitação', 'pregão', 'contrato', 'edital', 'aditivo', 'tribunal', 'assembleia']],
  ['socioambiental', ['social', 'sustentabilidade', 'ambiental', 'doação', 'mulher', 'inclusão']], ['produtos', ['data center', 'nuvem', 'videomonitoramento', 'link dedicado', 'fibra', 'internet', 'câmeras', 'solução', 'soluções', 'plano', 'planos']], ['tecnologia', ['tecnologia', 'inovação', 'inteligência artificial', '5g', 'segurança eletrônica', 'cidades inteligentes', 'digital']], ['mercado', ['mercado', 'provedores', 'setor', 'anatel', 'aquisição', 'fusão']], ['comercial', ['venda', 'vendas', 'promoção', 'cliente', 'clientes']], ['institucional', ['evento', 'patrocínio', 'patrocinadores', 'aniversário', 'selo', 'prêmio', 'empresa']],
];
export const TOO_SHORT = 'O texto é curto demais para classificar.';
export type Reading = { sentiment: Sentiment; relevance: Relevance; category: MentionCategory; risk: Risk; reasons: string[] };
export function classify(v: { title: string; text: string; matches: { title: Match[]; text: Match[] }; kind: SourceKind; scope: TermScope; priority?: 'alta' | 'media' | 'baixa'; category?: MentionCategory | null; lexicon?: Lexicon; titleTokens?: Token[]; textTokens?: Token[]; whole?: boolean }): Reading {
  const lex = v.lexicon ?? LEXICON, tt = v.titleTokens ?? tokens(v.title), xt = v.textTokens ?? tokens(v.text), reasons: string[] = [], pos = new Set<string>(), neg = new Set<string>(), risk = new Set<string>();
  for (const [ts, ms] of [[tt, v.matches.title], [xt, v.whole ? [null] : v.matches.text.slice(0, 8)]] as const) for (const m of ms) { const p = near(ts, m, lex.positive), n = near(ts, m, lex.negative), r = near(ts, m, lex.risk); p.hit.forEach((x) => pos.add(x)); n.hit.forEach((x) => neg.add(x)); n.flipped.forEach((x) => reasons.push(`"${x}" aparece negado e não conta como queixa.`)); r.hit.forEach((x) => risk.add(x)); }
  for (const x of neg) for (const y of [...neg]) if (x !== y && foldText(x).includes(foldText(y))) neg.delete(y);
  const where = v.whole ? 'no texto' : 'na mesma frase da marca', quote = (s: Set<string>) => [...s].slice(0, 3).map((x) => `"${x}"`).join(', '), sentiment: Sentiment = !pos.size && !neg.size && tt.length + xt.length < 5 ? 'indeterminado' : pos.size && neg.size ? (pos.size >= 2 * neg.size ? 'positivo' : neg.size >= 2 * pos.size ? 'negativo' : 'indeterminado') : neg.size ? 'negativo' : pos.size ? 'positivo' : 'neutro';
  if (sentiment === 'indeterminado' && !pos.size) reasons.push(TOO_SHORT); else if (pos.size && neg.size) reasons.push(`Há sinais bons (${quote(pos)}) e ruins (${quote(neg)}) ${where}.`); else if (neg.size) reasons.push(`${quote(neg)} ${neg.size > 1 ? 'aparecem' : 'aparece'} ${where}.`); else if (pos.size) reasons.push(`${quote(pos)} ${pos.size > 1 ? 'aparecem' : 'aparece'} ${where}.`); else reasons.push('Nenhuma palavra boa ou ruim perto da marca.');
  const all = [...tt, ...xt], pub = ['imprensa', 'governo', 'setor'].includes(v.kind), scores = CATEGORY.map(([k, l]) => [k, l.reduce((n, w) => n + Math.min(2, find(all, w).length), 0)] as const).sort((a, b) => b[1] - a[1]), category = v.category ?? (scores[0]![1] ? scores[0]![0] : 'outros');
  const level: Risk = sentiment === 'negativo' ? (risk.size && pub ? 'critico' : risk.size || pub ? 'alto' : 'medio') : sentiment === 'indeterminado' ? (risk.size ? 'medio' : 'indeterminado') : risk.size && pub ? 'baixo' : 'sem_risco';
  if (risk.size) reasons.push(`Assunto sensível: ${quote(risk)}.`); if (sentiment === 'negativo' && pub) reasons.push(`A fonte é ${v.kind === 'governo' ? 'um site de governo' : v.kind === 'setor' ? 'um portal do setor' : 'um portal de notícias'}.`);
  const top = v.matches.title.length > 0, relevance: Relevance = level === 'critico' || (top && pub && ['proprio', 'projeto'].includes(v.scope) && v.priority === 'alta') ? 'estrategica' : top || level === 'alto' ? 'alta' : v.matches.text.length > 1 || pub ? 'media' : 'baixa'; if (top) reasons.push('A marca está no título.');
  return { sentiment, relevance, category, risk: v.scope === 'concorrente' || v.scope === 'mercado' ? 'sem_risco' : level, reasons };
}

/** Matéria copiada entre portais: título quase igual em poucos dias. Assunto igual com título diferente continua sendo outra matéria. */
const STOP = new Set(['a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'no', 'na', 'nos', 'nas', 'um', 'uma', 'para', 'com', 'por', 'que', 'ao', 'se']);
export const titleKey = (t: string) => [...new Set(words(t).filter((w) => !STOP.has(w)))].sort();
export function sameStory(a: string[], b: string[]) { if (a.length < 4 || b.length < 4) return a.length > 0 && a.join(' ') === b.join(' '); const s = new Set(b), both = a.filter((x) => s.has(x)).length; return both / (a.length + b.length - both) >= 0.8; }
/** Endereço sem rastreio, para a mesma página não entrar duas vezes. Links do Google Alertas são abertos até o endereço real. */
export function realUrl(raw: string): URL | null { try { let u = new URL(raw); if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/url') { const t = u.searchParams.get('url') ?? u.searchParams.get('q'); if (!t) return null; u = new URL(t); } return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u : null; } catch { return null; } }
export function canonicalUrl(raw: string): string | null {
  const u = realUrl(raw); if (!u) return null; try { u.protocol = 'https:'; u.hash = ''; u.hostname = u.hostname.replace(/^(www|m|amp)\./, ''); for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_|ref$|source$|amp$|igsh)/i.test(k)) u.searchParams.delete(k); u.searchParams.sort(); u.pathname = u.pathname.replace(/\/amp\/?$/, '/').replace(/(.)\/+$/, '$1'); return u.href.replace(/\?$/, ''); } catch { return null; }
}
/** Participação de cada marca nas menções monitoradas. Uma matéria com duas marcas conta uma vez para cada. */
export function shareOfVoice(rows: { brand: string; mentions: number }[]) { const total = rows.reduce((n, r) => n + r.mentions, 0); return rows.map((r) => ({ ...r, share: total ? (100 * r.mentions) / total : null })); }

export type AlertRule = { label: string; origin: 'seo' | 'reputacao'; unit: string | null; threshold: number | null; channel: 'email' | 'sistema' | 'resumo'; severity: 'critico' | 'alto' | 'medio' | 'informativo' };
export const ALERT_RULES = {
  risco_critico: { label: 'Menção de risco crítico', origin: 'reputacao', unit: null, threshold: null, channel: 'email', severity: 'critico' },
  negativa_relevante: { label: 'Menção negativa relevante', origin: 'reputacao', unit: null, threshold: null, channel: 'sistema', severity: 'alto' },
  pico_mencoes: { label: 'Menções acima do normal', origin: 'reputacao', unit: '% acima da média diária', threshold: 50, channel: 'sistema', severity: 'medio' },
  governo: { label: 'Nova publicação do governo', origin: 'reputacao', unit: null, threshold: null, channel: 'sistema', severity: 'informativo' },
  concorrente_cresceu: { label: 'Concorrente cresceu em menções', origin: 'reputacao', unit: '% em 7 dias', threshold: 50, channel: 'resumo', severity: 'medio' },
  fonte_parada: { label: 'Fonte sem responder', origin: 'reputacao', unit: 'dias parada', threshold: 3, channel: 'sistema', severity: 'informativo' },
  queda_cliques: { label: 'Queda de cliques orgânicos', origin: 'seo', unit: '% em 7 dias', threshold: 20, channel: 'email', severity: 'alto' },
  queda_impressoes: { label: 'Queda de impressões', origin: 'seo', unit: '% em 7 dias', threshold: 30, channel: 'sistema', severity: 'medio' },
  queda_ctr: { label: 'Redução de CTR', origin: 'seo', unit: '% em 7 dias', threshold: 30, channel: 'resumo', severity: 'medio' },
  perda_posicao: { label: 'Palavra acompanhada perdeu posição', origin: 'seo', unit: 'posições', threshold: 3, channel: 'sistema', severity: 'alto' },
  pagina_importante: { label: 'Página importante com erro ou fora do Google', origin: 'seo', unit: null, threshold: null, channel: 'email', severity: 'critico' },
  problema_critico: { label: 'Novo problema técnico grave', origin: 'seo', unit: null, threshold: null, channel: 'sistema', severity: 'alto' },
  velocidade: { label: 'Site ficou mais lento', origin: 'seo', unit: 'pontos no PageSpeed', threshold: 10, channel: 'sistema', severity: 'medio' },
} as const satisfies Record<string, AlertRule>;
export type AlertRuleKey = keyof typeof ALERT_RULES;
export const ALERT_CHANNELS = { email: 'Sistema e e-mail', sistema: 'Sistema', resumo: 'Só no resumo semanal' } as const;
export const ALERT_STATES = { aberto: 'Aberto', reconhecido: 'Reconhecido', tratado: 'Tratado' } as const;

/** Grupos sugeridos para começar; tudo pode ser editado. */
const TELECOM = ['telecom', 'telecomunicações', 'internet', 'fibra', 'conectividade', 'rede', 'provedor', 'videomonitoramento', 'data center', 'Sergipe', 'Aracaju'];
export const STARTER_GROUPS: (Omit<TermGroup, 'id' | 'strict'> & { priority: 'alta' | 'media'; active: boolean })[] = [
  { name: 'Marca institucional', brand: 'BKT', scope: 'proprio', main: 'BKT', variations: ['BK Telecom', 'BK Telecomunicações', 'BKT Soluções', 'Somos BKT', 'Grupo BKT', 'Grupo BK'], context: TELECOM, excluded: ['Sérvia', 'Srbija', 'Karić', 'RTV BK', 'Burger King', 'Zamp'], priority: 'alta', active: true },
  { name: 'UPNET', brand: 'UPNET', scope: 'proprio', main: 'UPNET', variations: ['UPNET Soluções'], context: TELECOM, excluded: [], priority: 'alta', active: true }, { name: 'Yepnet', brand: 'Yepnet', scope: 'proprio', main: 'Yepnet', variations: [], context: TELECOM, excluded: [], priority: 'alta', active: true }, { name: 'BKLOUD', brand: 'BKLOUD', scope: 'proprio', main: 'BKLOUD', variations: [], context: [], excluded: [], priority: 'alta', active: true },
  { name: 'RIGES', brand: 'RIGES', scope: 'projeto', main: 'RIGES', variations: [], context: [...TELECOM, 'governo', 'projeto'], excluded: [], priority: 'alta', active: true }, { name: 'Conecta-SE', brand: 'Conecta-SE', scope: 'projeto', main: 'Conecta-SE', variations: [], context: ['governo', 'fibra', 'internet', 'digital', 'Seplan', 'Banco Mundial', 'conectividade', 'projeto'], excluded: [], priority: 'alta', active: true },
  { name: 'Mercado e soluções', brand: 'Mercado', scope: 'mercado', main: 'cidades inteligentes', variations: ['conectividade empresarial', 'infraestrutura digital', 'segurança eletrônica', 'data center', 'transformação digital'], context: ['Sergipe', 'Aracaju', 'Nordeste'], excluded: [], priority: 'media', active: false },
];
export const STARTER_SOURCES: { name: string; kind: SourceKind; site: string }[] = [
  { name: 'Infonet', kind: 'imprensa', site: 'https://infonet.com.br/' }, { name: 'F5 News', kind: 'imprensa', site: 'https://www.f5news.com.br/' }, { name: 'Movimento Econômico', kind: 'imprensa', site: 'https://movimentoeconomico.com.br/' },
  { name: 'SE Notícias', kind: 'imprensa', site: 'https://senoticias.com.br/' }, { name: 'NE Notícias', kind: 'imprensa', site: 'https://www.nenoticias.com.br/' }, { name: 'Fan F1', kind: 'imprensa', site: 'https://fanf1.com.br/' }, { name: 'A8 Sergipe', kind: 'imprensa', site: 'https://a8se.com/' }, { name: '93 Notícias', kind: 'imprensa', site: 'https://93noticias.com.br/' }, { name: 'Faxaju', kind: 'imprensa', site: 'https://www.faxaju.com.br/' }, { name: 'Destaque Notícias', kind: 'imprensa', site: 'https://www.destaquenoticias.com.br/' }, { name: 'Hora News', kind: 'imprensa', site: 'https://horanews.net/' }, { name: 'RO Acontece', kind: 'imprensa', site: 'https://roacontece.com.br/' }, { name: 'Portal Jornal SE', kind: 'imprensa', site: 'https://portaljornalse.com.br/' }, { name: 'SE Por Dentro', kind: 'imprensa', site: 'https://sepordentro.com.br/' }, { name: 'Observatório Sergipe', kind: 'imprensa', site: 'https://observatoriosergipe.com.br/' }, { name: 'Fausto Leite', kind: 'imprensa', site: 'https://faustoleite.com.br/' }, { name: 'Política de Fato', kind: 'imprensa', site: 'http://politicadefato.com.br/' }, { name: 'Portal Lagartense', kind: 'imprensa', site: 'https://lagartense.com.br/' },
  { name: 'Governo de Sergipe', kind: 'governo', site: 'https://www.se.gov.br/' }, { name: 'Prefeitura de Aracaju', kind: 'governo', site: 'https://www.aracaju.se.gov.br/' }, { name: 'Emgetis', kind: 'governo', site: 'https://emgetis.se.gov.br/' }, { name: 'Assembleia Legislativa', kind: 'governo', site: 'https://al.se.leg.br/' }, { name: 'Tribunal de Contas', kind: 'governo', site: 'https://www.tce.se.gov.br/' },
  { name: 'Teletime', kind: 'setor', site: 'https://teletime.com.br/' }, { name: 'TeleSíntese', kind: 'setor', site: 'https://telesintese.com.br/' }, { name: 'Convergência Digital', kind: 'setor', site: 'https://convergenciadigital.com.br/' },
];

/** O que pede ação de alguém. Neutras e elogios entram nos números, sem virar pendência. */
export const isPending = (r: Pick<Reading, 'sentiment' | 'risk'>, scope: TermScope) => (scope === 'proprio' || scope === 'projeto') && (r.sentiment === 'negativo' || r.sentiment === 'indeterminado' || ['critico', 'alto', 'medio'].includes(r.risk));
/** Concorrentes do cadastro viram grupos sozinhos. Nome de uma palavra só exige contexto de telecom por perto. */
export const competitorGroup = (e: { id: string; name: string }): TermGroup => ({ id: 'c:' + e.id, name: e.name, brand: e.name, scope: 'concorrente', main: e.name, variations: [], context: TELECOM, excluded: [], strict: words(e.name).length === 1 });
