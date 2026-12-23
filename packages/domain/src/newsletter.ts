/** Newsletter: regras puras de público, assunto, preenchimento do texto, teste A/B e sinal das contas. */
export const NEWS_AUDIENCES = { publico: 'Setor público', empresas: 'Empresas', parceiros: 'Parceiros', outros: 'Outros' } as const;
export type NewsAudience = keyof typeof NEWS_AUDIENCES;
export const NEWS_SOURCES = { site: 'Rodapé do site', bio: 'Página de inscrição', convite: 'Convite de um colega', evento: 'Eventos e reuniões', equipe: 'Cadastro da equipe', importacao: 'Lista importada' } as const;
export type NewsSource = keyof typeof NEWS_SOURCES;
export const NEWS_STATUS = { ativo: 'Ativo', pendente: 'Falta confirmar', saiu: 'Saiu', devolvido: 'E-mail não existe' } as const;
export type NewsStatus = keyof typeof NEWS_STATUS;
export const NEWS_STATES = { rascunho: 'Rascunho', aprovacao: 'Para aprovar', agendada: 'Agendada', enviando: 'Enviando', enviada: 'Enviada', cancelada: 'Cancelada' } as const;
export type NewsState = keyof typeof NEWS_STATES;
export const NEWS_BLOCKS = { abertura: 'Abertura', destaque: 'Destaque', leitura: 'Vale a leitura', texto: 'Texto', pergunta: 'Pergunta de um clique', convite: 'Convide um colega' } as const;
export type NewsBlockType = keyof typeof NEWS_BLOCKS;
export const NEWS_TOPICS = { cidades: 'Cidades inteligentes', energia: 'Energia solar', seguranca: 'Segurança eletrônica', nuvem: 'Data center e nuvem', conectividade: 'Conectividade', institucional: 'BKT' } as const;
export type NewsTopic = keyof typeof NEWS_TOPICS;
export type NewsItem = { title: string; link: string };
export type NewsBlock<I = unknown> = { key: string; type: NewsBlockType; title: string; text: string; link: string; button: string; topic: NewsTopic | null; image: I | null; items: NewsItem[]; options: string[]; texts: Partial<Record<NewsAudience, string>> };

const plain = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const TOPIC_WORDS: [NewsTopic, RegExp][] = [['energia', /energia|solar|fotovolt/], ['seguranca', /camera|seguranca|videomonitor|cftv|alarme/], ['cidades', /cidade|iluminac|praca|prefeitura|municip|semafor|smart/], ['nuvem', /data ?center|nuvem|cloud|backup|servidor|firewall|ciber/], ['conectividade', /internet|fibra|link dedicado|wi-?fi|conect|rede|satelite|starlink/]];
/** O assunto escolhido vale mais; sem escolha, sai pelas palavras do título. */
export const newsTopic = (text: string, chosen?: NewsTopic | null): NewsTopic => chosen ?? TOPIC_WORDS.find(([, r]) => r.test(plain(text)))?.[0] ?? 'institucional';

export const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.com.br', 'outlook.com', 'outlook.com.br', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.com.br', 'icloud.com', 'me.com', 'bol.com.br', 'uol.com.br', 'terra.com.br', 'ig.com.br', 'globo.com', 'globomail.com', 'r7.com', 'proton.me', 'protonmail.com', 'zipmail.com.br']);
export const mailDomain = (email: string) => email.split('@')[1]?.toLowerCase() ?? '';
export function newsAudience(email: string, nature?: string | null): NewsAudience { const d = mailDomain(email); if (/\.(gov|leg|jus|mp|def|mil|tc)\.br$/.test(d) || nature === 'publica') return 'publico'; return nature === 'privada' || (d && !FREE_MAIL.has(d)) ? 'empresas' : 'outros'; }
export const newsUrl = (v: string) => { try { const u = new URL(v.trim()); return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.') && !/^[\d.]+$/.test(u.hostname) ? u.toString() : null; } catch { return null; } };

const first = (name?: string | null) => (name ?? '').trim().split(/\s+/)[0] ?? '';
/** Sem nome, some junto a vírgula: "Bom dia, {nome}." vira "Bom dia." em vez de deixar um buraco. */
export function fillNews(text: string, who: { name?: string | null; company?: string | null }) {
  const name = first(who.name), out = name ? text.replace(/\{nome\}/gi, name) : text.replace(/^\s*\{nome\}\s*,\s*/i, '').replace(/,?\s*\{nome\}/gi, '');
  const done = out.replace(/\{empresa\}/gi, who.company?.trim() || 'sua organização'); return done === text ? done : done.replace(/^\p{Ll}/u, (c) => c.toUpperCase());
}
const AUTO: NewsBlockType[] = ['convite'];
/** O que impede enviar, dito em uma frase e ligado ao bloco. */
export function newsProblems(x: { subject: string; blocks: NewsBlock[] }): { key: string | null; message: string }[] {
  const out: { key: string | null; message: string }[] = []; if (x.subject.trim().length < 5) out.push({ key: null, message: 'Escreva o assunto.' });
  if (!x.blocks.some((b) => !AUTO.includes(b.type))) out.push({ key: null, message: 'Adicione pelo menos um bloco de conteúdo.' }); if (x.blocks.filter((b) => b.type === 'pergunta').length > 1) out.push({ key: null, message: 'Use só uma pergunta por edição.' });
  for (const b of x.blocks) {
    const say = (message: string) => out.push({ key: b.key, message: `${NEWS_BLOCKS[b.type]}: ${message}` });
    if (b.title.trim().length < 2) say('escreva o título.'); if (b.link && !newsUrl(b.link)) say('o link precisa começar com https://.'); if (b.type === 'destaque' && !b.link) say('informe o link.'); if (b.link && !b.button.trim() && ['destaque', 'texto', 'abertura'].includes(b.type)) say('escreva o texto do botão.');
    if (b.type === 'leitura' && (!b.items.length || b.items.some((i) => i.title.trim().length < 2 || !newsUrl(i.link)))) say('cada item precisa de título e link https://.');
    if (b.type === 'pergunta' && (b.options.filter((o) => o.trim()).length < 2 || b.options.some((o) => !o.trim()))) say('escreva pelo menos duas respostas.');
  } return out;
}
/** Vence quem teve mais aberturas em relação aos envios; no empate, mais cliques; ainda empatado, a primeira versão. */
export function newsWinner(a: { sent: number; opens: number; clicks: number }, b: { sent: number; opens: number; clicks: number }): 'a' | 'b' { const r = (x: number, n: number) => (n ? x / n : 0), o = r(b.opens, b.sent) - r(a.opens, a.sent); return o > 0 || (o === 0 && r(b.clicks, b.sent) > r(a.clicks, a.sent)) ? 'b' : 'a'; }
export const NEWS_AB_MIN = 50;
/** Conta quente: vários cliques em 30 dias, ou mais de uma pessoa da mesma organização clicando. */
export const newsHeat = (clicks: number, people: number): 'quente' | 'aquecendo' | null => (clicks >= 5 || (people >= 2 && clicks >= 3) ? 'quente' : clicks >= 2 ? 'aquecendo' : null);
