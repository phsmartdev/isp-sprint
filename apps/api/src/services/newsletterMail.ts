import { fillNews, NEWS_BLOCKS, newsTopic, newsUrl, type NewsAudience, type NewsBlock } from '@isp/domain';
import type { NewsImage, NewsLink } from '../db/newsletter';
import { EMAIL_DISPLAY as DISPLAY, EMAIL_FONT as FONT, emailEsc as esc } from './emailBrand';

/** O e-mail em tabelas e estilo na própria tag: é o que Gmail, Outlook e celular mostram igual. */
type Blocks = NewsBlock<NewsImage>[];
export type Reader = { token: string; name?: string | null; company?: string | null; audience: NewsAudience };
type Ctx = { origin: string; issueId: string; number: number; date: string; subject: string; preheader: string; blocks: Blocks; reader: Reader; profiles: { channel: string; link: string }[]; preview?: boolean };
export const NEWS_PUBLIC = '/api/v1/public/news';
const INK = '#2D3339', TEXT = '#3A424A', MUTED = '#5F6B76', NAVY = '#061B30', CYAN = '#33E1F7', LINE = '#D9E0E7', BLUE = '#2F5986';
const NAMES: Record<string, string> = { instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube', facebook: 'Facebook', tiktok: 'TikTok', spotify: 'Spotify' };

const LINKED = ['abertura', 'destaque', 'texto'];
/** Ordem fixa dos links: o número no e-mail é a posição nesta lista. */
export function newsLinks(blocks: Blocks): NewsLink[] {
  const out: NewsLink[] = []; for (const b of blocks) { const own = LINKED.includes(b.type) && b.link && newsUrl(b.link); if (own) out.push({ url: own, label: b.title.trim(), topic: newsTopic(b.title + ' ' + b.text, b.topic) }); if (b.type === 'leitura') for (const i of b.items) { const u = newsUrl(i.link); if (u) out.push({ url: u, label: i.title.trim(), topic: newsTopic(i.title, null) }); } } return out;
}
export const leadOf = (b: NewsBlock, a: NewsAudience) => b.texts[a]?.trim() || b.text;
const paras = (t: string, style: string) => t.trim().split(/\n{2,}/).filter(Boolean).map((p) => `<p style="margin:12px 0 0;${style}">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

export function newsHtml(c: Ctx) {
  const base = c.origin.replace(/\/$/, ''), pub = base + NEWS_PUBLIC, t = c.reader.token, fill = (v: string) => fillNews(v, c.reader); let n = 0;
  const go = (url: string) => { const valid = newsUrl(url); if (!valid) return '#'; const i = n++; return c.preview ? valid : `${pub}/c/${t}/${i}`; };
  const row = (html: string, bg = '#FFFFFF', pad = '28px 40px') => `<tr><td class="pad" bgcolor="${bg}" style="padding:${pad};background:${bg};font-family:${FONT};font-size:16px;line-height:1.55;color:${TEXT}">${html}</td></tr>`;
  const button = (label: string, href: string) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px"><tr><td bgcolor="${CYAN}" style="background:${CYAN}"><a href="${esc(href)}" style="display:inline-block;padding:13px 28px;font-family:${FONT};font-size:16px;font-weight:600;color:${NAVY};text-decoration:none">${esc(label)}</a></td></tr></table>`;
  const image = (b: Blocks[number], w: number) => (b.image ? `<img src="${c.preview ? `data:${b.image.mime};base64,${b.image.data}` : `${pub}/img/${c.issueId}/${b.key}`}" width="${w}" alt="" style="display:block;border:0;width:100%;max-width:${w}px;height:auto">` : '');
  const h2 = (v: string, size = 22) => `<h2 style="margin:0;font-family:${FONT};font-size:${size}px;line-height:1.3;font-weight:700;color:${INK}">${esc(fill(v))}</h2>`;
  const body = c.blocks.map((b, i) => {
    const text = fill(leadOf(b, c.reader.audience));
    if (b.type === 'abertura') { const cta = b.link ? button(b.button, go(b.link)) : ''; return (b.image ? `<tr><td bgcolor="${NAVY}" style="padding:0;background:${NAVY}">${image(b, 640)}</td></tr>` : '') + row(`<h1 class="h1" style="margin:0;font-family:${DISPLAY};font-size:29px;line-height:1.28;font-weight:700;color:#FFFFFF">${esc(fill(b.title))}</h1>${paras(text, 'color:#C3D8E8')}${cta}`, NAVY, '28px 40px 32px'); }
    if (b.type === 'leitura') return row(h2(b.title, 19) + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;border-collapse:collapse">${b.items.map((x) => `<tr><td style="border-top:1px solid ${LINE};padding:14px 0;font-family:${FONT}"><a href="${esc(go(x.link))}" style="font-size:16px;line-height:1.4;font-weight:600;color:${BLUE};text-decoration:none">${esc(x.title)}</a></td></tr>`).join('')}</table>`);
    if (b.type === 'pergunta') return row(h2(b.title, 20) + paras(text, `color:${TEXT}`) + b.options.map((o, k) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px"><tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid ${BLUE}"><a href="${c.preview ? '#' : `${pub}/r/${t}/${k}`}" style="display:block;padding:13px 16px;font-family:${FONT};font-size:16px;font-weight:600;color:${INK};text-decoration:none">${esc(o)}</a></td></tr></table>`).join(''), '#E8EEF5');
    if (b.type === 'convite') return row(h2(b.title, 19) + paras(text, `color:${TEXT}`) + `<p style="margin:12px 0 0"><a href="${c.preview ? '#' : `${pub}/convite/${t}`}" style="font-weight:600;color:${BLUE}">${esc(b.button || 'Convidar um colega')}</a></p>`);
    const href = b.link ? go(b.link) : ''; return row(`${b.image ? `<div style="margin-bottom:18px">${image(b, 560)}</div>` : ''}${h2(b.title, b.type === 'destaque' ? 23 : 20)}${paras(text, `color:${TEXT}`)}${href ? button(b.button, href) : ''}`, '#FFFFFF', i ? '28px 40px' : '32px 40px');
  }).join('');
  const social = c.profiles.filter((p) => NAMES[p.channel]).map((p) => `<td style="padding:0 11px"><a href="${esc(p.link)}"><img src="${base}/brand/redes/${p.channel}.png" width="28" height="28" alt="${NAMES[p.channel]}" style="display:block;border:0"></a></td>`).join('');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(fill(c.subject))}</title><style>@media(max-width:640px){.pad{padding-left:24px!important;padding-right:24px!important}.h1{font-size:25px!important}}</style></head><body style="margin:0;padding:0;background:#E9EEF4">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(fill(c.preheader || c.subject))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#E9EEF4"><tr><td align="center"><table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:640px;border-collapse:collapse">
<tr><td class="pad" bgcolor="${NAVY}" style="padding:22px 40px;background:${NAVY}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td><img src="${base}/brand/bkt-logo-white.png" width="104" alt="BKT" style="display:block;border:0;width:104px;height:auto;color:#FFFFFF;font-size:22px;font-weight:700"></td><td align="right" style="font-family:${FONT};font-size:13px;color:#C3D8E8">Edição ${c.number} · ${esc(c.date)}</td></tr></table></td></tr>
${body}
${row(`${social ? `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:0 auto 16px"><tr>${social}</tr></table>` : ''}BKT · Comunicação oficial<br>Você recebe porque se inscreveu na newsletter da BKT.<br><a href="${c.preview ? '#' : `${pub}/ver/${t}`}" style="color:${BLUE}">Ver no navegador</a> ou <a href="${c.preview ? '#' : `${pub}/sair/${t}`}" style="color:${BLUE}">sair da lista</a>`, '#FFFFFF', `24px 40px 28px;border-top:1px solid ${LINE};text-align:center`).replace(`font-size:16px;line-height:1.55;color:${TEXT}`, `font-size:13px;line-height:1.6;color:${MUTED}`)}
</table></td></tr></table>${c.preview ? '' : `<img src="${pub}/o/${t}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">`}</body></html>`;
}
export function newsText(c: Ctx) {
  const pub = c.origin.replace(/\/$/, '') + NEWS_PUBLIC, t = c.reader.token, fill = (v: string) => fillNews(v, c.reader); let n = 0; const go = (u: string) => (newsUrl(u) ? `${pub}/c/${t}/${n++}` : '');
  const parts = c.blocks.map((b) => { const head = [fill(b.title), fill(leadOf(b, c.reader.audience))].filter(Boolean), own = LINKED.includes(b.type) && b.link ? go(b.link) : ''; if (b.type === 'leitura') return [...head, ...b.items.map((i) => `${i.title}: ${go(i.link)}`)].join('\n'); if (b.type === 'pergunta') return [...head, ...b.options.map((o, k) => `${o}: ${pub}/r/${t}/${k}`)].join('\n'); if (b.type === 'convite') return [...head, `${pub}/convite/${t}`].join('\n'); return [...head, own].filter(Boolean).join('\n'); });
  return [`BKT · Edição ${c.number}`, ...parts, `Sair da lista: ${pub}/sair/${t}`].join('\n\n');
}
/** Páginas públicas simples: confirmação, resposta, convite e saída. Sem script. */
export const NEWS_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
export function newsPage(title: string, inner: string) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${esc(title)} · BKT</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:${NAVY};font:16px/1.55 "Work Sans",system-ui,sans-serif;color:${TEXT}}main{width:100%;max-width:480px;background:#fff}header{background:#0B2743;padding:22px 32px}header img{display:block;width:104px}section{padding:30px 32px 34px}h1{margin:0;font-size:25px;line-height:1.25;color:${INK}}p{margin:12px 0 0}label{display:block;margin-top:16px;font-size:14px;font-weight:600;color:${INK}}input{display:block;width:100%;margin-top:6px;padding:12px;border:1px solid #9AA7B3;border-radius:0;font:inherit;color:${INK}}button,.b{display:inline-block;margin-top:22px;border:0;background:${CYAN};color:${NAVY};font:inherit;font-weight:600;padding:13px 28px;text-decoration:none;cursor:pointer}.hp{position:absolute;left:-9999px}input:focus,button:focus-visible,.b:focus-visible{outline:3px solid ${BLUE};outline-offset:2px}small{display:block;margin-top:18px;color:${MUTED}}</style></head><body><main><header><img src="/brand/bkt-logo-white.png" alt="BKT"></header><section>${inner}</section></main></body></html>`;
}
export const blockName = (b: NewsBlock) => NEWS_BLOCKS[b.type];
