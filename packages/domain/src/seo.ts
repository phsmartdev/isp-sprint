/** Regras de SEO: verificações por página, nota de saúde e sinais das palavras-chave. Sem rede e sem banco. */
export const SEO_AREAS = { indexacao: 'Indexação e rastreio', performance: 'Performance', conteudo: 'Conteúdo da página', links: 'Links internos', seguranca: 'Segurança e integridade', estruturados: 'Dados estruturados' } as const;
export type SeoArea = keyof typeof SEO_AREAS;
export type SeoWeights = Record<SeoArea, number>;
export const SEO_WEIGHTS: SeoWeights = { indexacao: 25, performance: 25, conteudo: 20, links: 15, seguranca: 10, estruturados: 5 };
export const SEO_SEVERITIES = { critico: 'Crítico', alto: 'Alto', medio: 'Médio', baixo: 'Baixo', informativo: 'Informativo' } as const;
export type SeoSeverity = keyof typeof SEO_SEVERITIES;
const LOAD: Record<SeoSeverity, number> = { critico: 10, alto: 6, medio: 3, baixo: 1, informativo: 0 };

/** O que o rastreador viu numa página. `null` quer dizer "não foi possível verificar", nunca "está certo". */
export type PageFacts = {
  path: string; status: number; hops: number; loop: boolean; finalPath: string | null; ms: number; title: string | null; description: string | null; h1: number; headings: string[]; canonical: string | null; noindex: boolean; blocked: boolean; lang: string | null;
  words: number; images: number; imagesNoAlt: number; internal: string[]; external: string[]; schema: string[]; schemaInvalid: boolean; mixed: boolean; hash: string; inSitemap: boolean; depth: number | null; html: boolean;
};
export type SiteFacts = { hasSitemap: boolean | null; hasRobots: boolean | null; httpsRedirect: boolean | null; certificateDays: number | null; brokenExternal: { page: string; url: string; status: number }[] | null; indexed: Map<string, boolean>; important: Set<string>; known: number };
type Ctx = SiteFacts & { pages: Map<string, PageFacts>; titles: Map<string, string[]>; descriptions: Map<string, string[]>; hashes: Map<string, string[]>; linked: Set<string>; schemas: Set<string> };
/** `null` = não se aplica ou não foi verificado; `false` = passou; texto = a prova do problema. */
type Result = string | false | null;
type Check = { area: SeoArea; severity: SeoSeverity; title: string; impact: string; fix: string; page?: (p: PageFacts, c: Ctx) => Result; site?: (c: Ctx) => Result };
const live = (p: PageFacts) => p.status === 200 && p.html && !p.loop;
const others = (m: Map<string, string[]>, k: string, me: string) => (m.get(k) ?? []).filter((x) => x !== me);
const list = (l: string[]) => l.slice(0, 3).join(', ') + (l.length > 3 ? ` e mais ${l.length - 3}` : '');

export const SEO_CHECKS: Record<string, Check> = {
  fora_do_ar: { area: 'seguranca', severity: 'critico', title: 'Página com erro no servidor', impact: 'Quem clica não consegue abrir, e o Google pode tirar a página da busca.', fix: 'Verifique o servidor ou o plugin que gera a página e teste de novo.', page: (p) => (p.blocked ? null : p.status >= 500 || p.status === 0 ? (p.status ? `Respondeu com erro ${p.status}.` : 'Não respondeu.') : false) },
  nao_encontrada: { area: 'seguranca', severity: 'alto', title: 'Página não encontrada', impact: 'O visitante cai num erro e a página perde o que já tinha conquistado.', fix: 'Recupere a página ou redirecione para a mais parecida.', page: (p) => (p.status === 404 || p.status === 410 ? `Responde ${p.status}${p.inSitemap ? ' e ainda está no sitemap' : ''}.` : p.status >= 400 && p.status < 500 ? null : p.status === 0 ? null : false) },
  noindex: { area: 'indexacao', severity: 'critico', title: 'Página importante bloqueada para o Google', impact: 'A página não aparece em nenhuma busca.', fix: 'Retire a marcação noindex no WordPress, se a página deve ser encontrada.', page: (p, c) => (!live(p) || !c.important.has(p.path) ? null : p.noindex ? 'Tem a marcação noindex.' : false) },
  noindex_sitemap: { area: 'indexacao', severity: 'medio', title: 'Página no sitemap, mas com noindex', impact: 'O site pede e proíbe a indexação ao mesmo tempo.', fix: 'Tire a página do sitemap ou retire o noindex.', page: (p, c) => (!live(p) || !p.inSitemap || c.important.has(p.path) ? null : p.noindex ? 'Está no sitemap e tem noindex.' : false) },
  bloqueada: { area: 'indexacao', severity: 'alto', title: 'Página bloqueada no robots.txt', impact: 'O Google não consegue ler o conteúdo.', fix: 'Ajuste a regra do robots.txt que cobre este endereço.', page: (p) => (!p.inSitemap ? null : p.blocked ? 'O robots.txt proíbe a leitura e a página está no sitemap.' : false) },
  nao_indexada: { area: 'indexacao', severity: 'alto', title: 'Página fora do índice do Google', impact: 'Não aparece na busca.', fix: 'Abra a página no Search Console, veja o motivo e peça a indexação.', page: (p, c) => (!live(p) || p.noindex || !c.indexed.has(p.path) ? null : c.indexed.get(p.path) ? false : 'O Google informou que não está indexada.') },
  cadeia: { area: 'indexacao', severity: 'medio', title: 'Redirecionamento em cadeia', impact: 'Atrasa a abertura e gasta a leitura do Google.', fix: 'Aponte direto para o endereço final.', page: (p) => (p.loop ? null : p.hops > 1 ? `São ${p.hops} redirecionamentos até ${p.finalPath ?? 'o destino'}.` : false) },
  laco: { area: 'indexacao', severity: 'alto', title: 'Redirecionamento sem fim', impact: 'A página nunca abre.', fix: 'Corrija a regra que manda o endereço de volta para ele mesmo.', page: (p) => (p.loop ? 'O endereço redireciona em círculo.' : false) },
  fora_do_sitemap: { area: 'indexacao', severity: 'baixo', title: 'Página fora do sitemap', impact: 'O Google demora mais a descobrir mudanças.', fix: 'Inclua a página no sitemap do WordPress.', page: (p, c) => (!live(p) || p.noindex || !c.hasSitemap ? null : p.inSitemap ? false : 'Existe no site, mas não está no sitemap.') },
  canonica_ausente: { area: 'indexacao', severity: 'baixo', title: 'Sem endereço canônico', impact: 'O Google escolhe sozinho qual versão mostrar.', fix: 'Ative o endereço canônico no plugin de SEO.', page: (p) => (!live(p) || p.noindex ? null : p.canonical ? false : 'A página não informa o endereço principal.') },
  sem_sitemap: { area: 'indexacao', severity: 'alto', title: 'Site sem sitemap', impact: 'O Google depende só dos links para achar as páginas.', fix: 'Ative o sitemap no WordPress e informe no Search Console.', site: (c) => (c.hasSitemap === null ? null : c.hasSitemap ? false : 'Nenhum sitemap foi encontrado.') },
  sem_robots: { area: 'indexacao', severity: 'baixo', title: 'Site sem robots.txt', impact: 'O Google não recebe a indicação do sitemap.', fix: 'Crie o robots.txt com o endereço do sitemap.', site: (c) => (c.hasRobots === null ? null : c.hasRobots ? false : 'O arquivo robots.txt não existe.') },
  titulo_ausente: { area: 'conteudo', severity: 'alto', title: 'Página sem título', impact: 'O título é o que a pessoa lê no resultado da busca.', fix: 'Escreva um título com o assunto e o nome da BKT.', page: (p) => (!live(p) || p.noindex ? null : p.title ? false : 'Não há título.') },
  titulo_repetido: { area: 'conteudo', severity: 'medio', title: 'Título repetido', impact: 'As páginas disputam a mesma busca.', fix: 'Dê a cada página um título próprio.', page: (p, c) => { if (!live(p) || p.noindex || !p.title) return null; const l = others(c.titles, p.title.toLowerCase(), p.path); return l.length ? `Mesmo título de ${list(l)}.` : false; } },
  titulo_tamanho: { area: 'conteudo', severity: 'baixo', title: 'Título curto ou longo demais', impact: 'O Google corta títulos longos, e os curtos explicam pouco.', fix: 'Use de 15 a 65 caracteres, com o assunto no começo.', page: (p) => (!live(p) || p.noindex || !p.title ? null : p.title.length > 65 || p.title.length < 15 ? `Tem ${p.title.length} caracteres.` : false) },
  descricao_ausente: { area: 'conteudo', severity: 'medio', title: 'Descrição ausente', impact: 'O Google monta um trecho qualquer, e menos gente clica.', fix: 'Escreva de 70 a 160 caracteres dizendo o que a pessoa encontra.', page: (p) => (!live(p) || p.noindex ? null : p.description ? false : 'Não há meta description.') },
  descricao_repetida: { area: 'conteudo', severity: 'baixo', title: 'Descrição repetida', impact: 'Os resultados ficam iguais na busca.', fix: 'Escreva uma descrição própria.', page: (p, c) => { if (!live(p) || p.noindex || !p.description) return null; const l = others(c.descriptions, p.description.toLowerCase(), p.path); return l.length ? `Mesma descrição de ${list(l)}.` : false; } },
  h1_ausente: { area: 'conteudo', severity: 'medio', title: 'Página sem título principal (H1)', impact: 'Fica menos claro do que a página trata.', fix: 'Marque o título visível da página como H1.', page: (p) => (!live(p) || p.noindex ? null : p.h1 ? false : 'Não há H1.') },
  h1_varios: { area: 'conteudo', severity: 'informativo', title: 'Mais de um título principal (H1)', impact: 'Pode ser normal no modelo da página. Vale conferir.', fix: 'Deixe um H1 e use H2 para os demais, se fizer sentido.', page: (p) => (!live(p) || p.noindex ? null : p.h1 > 1 ? `São ${p.h1} H1.` : false) },
  imagem_sem_texto: { area: 'conteudo', severity: 'baixo', title: 'Imagens sem texto alternativo', impact: 'Prejudica quem usa leitor de tela e a busca por imagens.', fix: 'Descreva cada imagem no WordPress. As decorativas podem ficar com o texto vazio.', page: (p) => (!live(p) || !p.images ? null : p.imagesNoAlt ? `${p.imagesNoAlt} de ${p.images} imagens sem o atributo.` : false) },
  conteudo_curto: { area: 'conteudo', severity: 'baixo', title: 'Pouco texto', impact: 'Pode não responder ao que a pessoa procura.', fix: 'Amplie o texto se a página precisa aparecer na busca.', page: (p) => (!live(p) || p.noindex ? null : p.words < 150 ? `Tem ${p.words} palavras.` : false) },
  conteudo_repetido: { area: 'conteudo', severity: 'medio', title: 'Conteúdo repetido', impact: 'O Google mostra só uma das páginas.', fix: 'Junte as páginas ou indique a principal no endereço canônico.', page: (p, c) => { if (!live(p) || p.noindex || p.words < 50 || (p.canonical && p.canonical !== p.path)) return null; const l = others(c.hashes, p.hash, p.path); return l.length ? `Mesmo texto de ${list(l)}.` : false; } },
  idioma: { area: 'conteudo', severity: 'baixo', title: 'Idioma não informado', impact: 'Atrapalha leitores de tela e a tradução.', fix: 'Defina o idioma do site como português do Brasil.', page: (p) => (!live(p) ? null : p.lang ? false : 'O atributo lang está ausente.') },
  link_quebrado: { area: 'links', severity: 'alto', title: 'Links internos quebrados', impact: 'O visitante cai num erro.', fix: 'Corrija ou retire o link.', page: (p, c) => { if (!live(p)) return null; const l = p.internal.filter((x) => { const t = c.pages.get(x); return t && (t.status === 404 || t.status === 410 || t.status >= 500); }); return l.length ? `Aponta para ${list(l)}.` : false; } },
  link_externo: { area: 'links', severity: 'medio', title: 'Links quebrados para outros sites', impact: 'Passa a impressão de site abandonado.', fix: 'Atualize ou retire o link.', page: (p, c) => { if (!live(p) || !c.brokenExternal) return null; const l = c.brokenExternal.filter((x) => x.page === p.path).map((x) => x.url); return l.length ? `Aponta para ${list(l)}.` : false; } },
  orfa: { area: 'links', severity: 'medio', title: 'Página sem links do próprio site', impact: 'Só chega nela quem já sabe o endereço.', fix: 'Coloque um link para ela no menu ou em páginas do mesmo assunto.', page: (p, c) => (!live(p) || p.noindex || p.path === '/' ? null : c.linked.has(p.path) ? false : 'Nenhuma página verificada aponta para ela.') },
  profunda: { area: 'links', severity: 'baixo', title: 'Página longe da inicial', impact: 'Fica difícil de achar.', fix: 'Aproxime a página do menu.', page: (p) => (!live(p) || p.depth === null ? null : p.depth > 4 ? `Fica a ${p.depth} cliques da inicial.` : false) },
  sem_https: { area: 'seguranca', severity: 'alto', title: 'Site abre sem conexão segura', impact: 'O navegador mostra aviso de site não seguro.', fix: 'Redirecione todo o site para HTTPS.', site: (c) => (c.httpsRedirect === null ? null : c.httpsRedirect ? false : 'O endereço http:// não leva para https://.') },
  certificado: { area: 'seguranca', severity: 'alto', title: 'Certificado perto de vencer', impact: 'Vencido, o navegador bloqueia o site.', fix: 'Renove o certificado.', site: (c) => (c.certificateDays === null ? null : c.certificateDays < 15 ? `Vence em ${Math.max(0, c.certificateDays)} dias.` : false) },
  misto: { area: 'seguranca', severity: 'medio', title: 'Conteúdo sem conexão segura', impact: 'O navegador pode bloquear parte da página.', fix: 'Troque http:// por https:// nos arquivos da página.', page: (p) => (!live(p) ? null : p.mixed ? 'Carrega arquivos por http://.' : false) },
  sem_estrutura: { area: 'estruturados', severity: 'baixo', title: 'Sem dados estruturados', impact: 'O Google entende menos sobre a página. Ter os dados não garante destaque na busca.', fix: 'Ative os dados estruturados no plugin de SEO.', page: (p) => (!live(p) || p.noindex ? null : p.schema.length || p.schemaInvalid ? false : 'Nenhum dado estruturado encontrado.') },
  estrutura_invalida: { area: 'estruturados', severity: 'medio', title: 'Dados estruturados com erro', impact: 'O Google ignora o que não consegue ler.', fix: 'Corrija o bloco JSON-LD e teste na ferramenta do Google.', page: (p) => (!live(p) ? null : p.schemaInvalid ? 'Um bloco JSON-LD não pôde ser lido.' : p.schema.length ? false : null) },
  sem_organizacao: { area: 'estruturados', severity: 'baixo', title: 'Sem os dados da organização', impact: 'O Google não recebe nome, logo e contatos da BKT de forma direta.', fix: 'Informe Organization ou LocalBusiness na página inicial.', site: (c) => (!c.pages.has('/') || !live(c.pages.get('/')!) ? null : c.schemas.has('Organization') || c.schemas.has('LocalBusiness') || c.schemas.has('Corporation') ? false : 'Nenhuma página informa Organization ou LocalBusiness.') },
};
export type SeoFinding = { code: string; path: string; evidence: string };
export type SeoScore = { total: number | null; areas: Record<SeoArea, number | null>; measuredWeight: number };
/** Medições do PageSpeed por página (0 a 100). Sem medição, a dimensão fica de fora em vez de valer 100. */
export type LabScore = { path: string; mobile: number | null; desktop: number | null };

const group = (pages: PageFacts[], key: (p: PageFacts) => string | null) => { const m = new Map<string, string[]>(); for (const p of pages) { const k = key(p); if (k) m.set(k, [...(m.get(k) ?? []), p.path]); } return m; };
export function auditSite(pages: PageFacts[], site: SiteFacts, lab: LabScore[], weights: SeoWeights = SEO_WEIGHTS): { findings: SeoFinding[]; score: SeoScore } {
  const ok = pages.filter((p) => live(p) && !p.noindex);
  const c: Ctx = { ...site, pages: new Map(pages.map((p) => [p.path, p])), titles: group(ok, (p) => p.title?.toLowerCase() ?? null), descriptions: group(ok, (p) => p.description?.toLowerCase() ?? null), hashes: group(ok, (p) => (p.words >= 50 ? p.hash : null)), linked: new Set(pages.filter(live).flatMap((p) => p.internal.filter((x) => x !== p.path))), schemas: new Set(pages.flatMap((p) => p.schema)) };
  const findings: SeoFinding[] = [], sums = {} as Record<SeoArea, { lost: number; load: number }>, value = (p: PageFacts) => (c.important.has(p.path) ? 3 : 1);
  for (const [code, k] of Object.entries(SEO_CHECKS)) {
    let bad = 0, seen = 0;
    if (k.site) { const r = k.site(c); if (r !== null) { seen = 1; if (r) { bad = 1; findings.push({ code, path: '', evidence: r }); } } }
    else for (const p of pages) { const r = k.page!(p, c); if (r === null) continue; seen += value(p); if (r) { bad += value(p); findings.push({ code, path: p.path, evidence: r }); } }
    if (!seen) continue;
    // Raiz: um erro grave em poucas páginas ainda aparece na nota de um site grande.
    const s = (sums[k.area] ??= { lost: 0, load: 0 }); s.load += LOAD[k.severity]; s.lost += LOAD[k.severity] * Math.sqrt(bad / seen);
  }
  const areas = Object.fromEntries((Object.keys(SEO_AREAS) as SeoArea[]).map((a) => [a, sums[a]?.load ? Math.round(100 * (1 - sums[a]!.lost / sums[a]!.load)) : null])) as Record<SeoArea, number | null>;
  let sum = 0, n = 0; for (const l of lab) { const both = l.mobile !== null && l.desktop !== null, v = both ? l.mobile! * 0.6 + l.desktop! * 0.4 : l.mobile ?? l.desktop; if (v === null) continue; const w = c.important.has(l.path) ? 3 : 1; sum += v * w; n += w; }
  areas.performance = n ? Math.round(sum / n) : null;
  return { findings, score: { areas, ...totalOf(areas, weights) } };
}
export function totalOf(areas: Record<SeoArea, number | null>, weights: SeoWeights) {
  let sum = 0, w = 0; for (const a of Object.keys(SEO_AREAS) as SeoArea[]) if (areas[a] !== null) { sum += areas[a]! * weights[a]; w += weights[a]; }
  return { total: w ? Math.round(sum / w) : null, measuredWeight: w };
}

export const SEO_INTENTS = { informacional: 'Informacional', navegacional: 'Navegacional', comercial: 'Comercial', transacional: 'Transacional', institucional: 'Institucional', indeterminada: 'Indeterminada' } as const;
export type SeoIntent = keyof typeof SEO_INTENTS;
export const SEO_GROUPS = ['B2B', 'B2G', 'B2C', 'Institucional', 'Produtos', 'Soluções', 'Projetos estratégicos', 'Concorrentes', 'Mercado'] as const;
export const SEO_SUGGESTED_TERMS = ['link dedicado', 'internet empresarial', 'conectividade corporativa', 'cidades inteligentes', 'segurança eletrônica', 'videomonitoramento', 'data center', 'computação em nuvem', 'infraestrutura digital', 'transformação digital', 'conectividade governamental', 'redes metropolitanas', 'telecomunicações em sergipe'] as const;
export const KEYWORD_SIGNALS = { sem_dados: 'Sem dados na fonte', disputa: 'Páginas disputando', caindo: 'Caindo', poucos_cliques: 'Poucos cliques', sem_pagina: 'Sem página', perto_pagina: 'Quase na 1ª página', perto_top3: 'Perto do Top 3', subindo: 'Subindo', procura: 'Mais procura', estavel: 'Estável' } as const;
export type KeywordSignal = keyof typeof KEYWORD_SIGNALS;
export type SearchNumbers = { clicks: number; impressions: number; position: number | null };
export const normTerm = (t: string) => t.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
/** Duas ou mais páginas recebendo parte relevante das exibições da mesma busca. */
export const disputing = (pages: { path: string; impressions: number }[]) => { const total = pages.reduce((n, p) => n + p.impressions, 0); return total >= 20 ? pages.filter((p) => p.impressions / total >= 0.25).map((p) => p.path) : []; };
/** CTR comum do próprio site em cada faixa de posição; serve de régua, sem tabela inventada de mercado. */
export const bandOf = (position: number) => (position <= 3 ? 'top3' : position <= 10 ? 'top10' : position <= 20 ? 'top20' : 'resto') as 'top3' | 'top10' | 'top20' | 'resto';
export function usualCtr(rows: SearchNumbers[]) {
  const m: Record<string, { c: number; i: number }> = {}; for (const r of rows) if (r.position !== null) { const b = (m[bandOf(r.position)] ??= { c: 0, i: 0 }); b.c += r.clicks; b.i += r.impressions; }
  return (position: number) => { const b = m[bandOf(position)]; return b && b.i >= 200 ? b.c / b.i : null; };
}
export function keywordSignal(k: { now: SearchNumbers; before: SearchNumbers; pages: { path: string; impressions: number }[]; targetPage: string | null; usual: number | null }): KeywordSignal {
  const { now, before } = k; if (!now.impressions || now.position === null) return 'sem_dados';
  const moved = before.position !== null && before.impressions >= 10 && now.impressions >= 10 ? before.position - now.position : 0;
  if (disputing(k.pages).length > 1) return 'disputa'; if (moved <= -2) return 'caindo';
  if (now.impressions >= 50 && k.usual !== null && now.clicks / now.impressions < k.usual * 0.5) return 'poucos_cliques';
  if (!k.targetPage && !k.pages.length) return 'sem_pagina'; if (moved >= 2) return 'subindo';
  if (now.position > 10 && now.position <= 20) return 'perto_pagina'; if (now.position > 3 && now.position <= 10) return 'perto_top3';
  return before.impressions >= 20 && now.impressions >= before.impressions * 1.3 ? 'procura' : 'estavel';
}
