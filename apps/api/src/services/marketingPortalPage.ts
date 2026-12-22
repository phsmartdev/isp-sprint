import { BKT_BIO_LOGO_PNG } from './marketingBioBrand';
import { PORTAL_CITY_JPG, PORTAL_ORBITRON_WOFF2 } from './marketingPortalAssets';

/**
 * Páginas públicas da marca (Portal de colaboradores, Portal de clientes e Link na Bio) no desenho aprovado.
 * HTML e CSS estáticos, sem script: os textos vêm das revisões liberadas e são sempre escapados.
 */
export type BioItem = { block: string; title: string; description: string; button: string; href: string; image: string | null };
export type PortalItem = { title: string; description: string; category: string; revision: number; href: string; type: string | null; bytes: number | null; image: string | null };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const LOGO = 'assets/999.png', CITY = 'assets/998.jpg', FONT = 'fonts/orbitron.woff2';
const SITE = 'https://www.grupobkt.com.br/';

const svg = (d: string, fill = false) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'}>${d}</svg>`;
const OPEN = svg('<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>');
const DOWNLOAD = svg('<path d="M12 4v11M7 11l5 5 5-5M4 20h16"/>');
const ARROW = svg('<path d="M4 12h16M14 6l6 6-6 6"/>');
const SOCIAL: Record<string, string> = {
  linkedin: svg('<path d="M4 9h4v11H4zM6 3.5a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4zM10 9h3.8v1.6c.6-1 1.8-1.9 3.6-1.9 3.4 0 4.1 2.1 4.1 5V20h-4v-5.6c0-1.4-.2-2.5-1.7-2.5-1.6 0-1.9 1.2-1.9 2.5V20H10z"/>', true),
  instagram: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><circle cx="12" cy="12" r="4"/><circle cx="17" cy="7" r=".6" fill="currentColor"/>'),
  youtube: svg('<path d="M22 8.2a3 3 0 0 0-2.1-2.1C18 5.6 12 5.6 12 5.6s-6 0-7.9.5A3 3 0 0 0 2 8.2 31 31 0 0 0 1.6 12 31 31 0 0 0 2 15.8a3 3 0 0 0 2.1 2.1c1.9.5 7.9.5 7.9.5s6 0 7.9-.5a3 3 0 0 0 2.1-2.1 31 31 0 0 0 .4-3.8 31 31 0 0 0-.4-3.8zM10 15V9l5.2 3z"/>', true),
  spotify: svg('<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.7.7 0 0 1-.9.2c-2.4-1.5-5.5-1.8-9-1a.7.7 0 1 1-.3-1.3c3.9-.9 7.3-.5 10 1.1.3.2.4.6.2 1zm1.2-2.8a.8.8 0 0 1-1.1.3c-2.8-1.7-7-2.2-10.3-1.2a.8.8 0 0 1-.5-1.5c3.8-1.1 8.4-.6 11.6 1.4.4.2.5.7.3 1zm.1-2.9C14.6 8.8 9.1 8.6 6 9.6a1 1 0 1 1-.6-1.8c3.6-1.1 9.7-.9 13.5 1.4a1 1 0 0 1-1 1.5z"/>', true),
  facebook: svg('<path d="M14 21v-8h2.8l.5-3.3H14V7.6c0-1 .4-1.7 1.8-1.7h1.6V3a20 20 0 0 0-2.5-.2c-2.6 0-4.3 1.6-4.3 4.4v2.5H7.8V13h2.8v8z"/>', true),
  tiktok: svg('<path d="M16 3c.3 2.3 1.7 3.8 4 4v3.1a7.4 7.4 0 0 1-4-1.2v6.3A5.8 5.8 0 1 1 10.2 9.4c.3 0 .6 0 .9.1v3.2a2.7 2.7 0 1 0 1.8 2.5V3z"/>', true),
};

const BASE = `@font-face{font-family:Orbitron;src:url(${FONT}) format("woff2");font-weight:700;font-display:swap}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;color:#1d2730;background:#fff;font:16px/1.5 "Work Sans",system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:inherit;text-decoration:none}a:focus-visible{outline:3px solid #2fd9f4;outline-offset:3px}svg{flex:none}img{max-width:100%}h1,h2,h3,p{margin:0}`;

const PORTAL_CSS = `${BASE}
.wrap{max-width:1180px;margin:0 auto;padding:0 32px}
.top{background:#121a22;color:#fff}.top .wrap{display:flex;align-items:center;gap:36px;min-height:76px}.top img{width:132px;height:auto;display:block}
.top nav{display:flex;flex-wrap:wrap;gap:8px 30px;margin:0 auto;font-size:15px}.top nav a{padding:26px 6px 22px;border-bottom:4px solid transparent}.top nav a:hover,.top nav a.on{border-color:#2fd9f4}
.cta{display:inline-flex;align-items:center;justify-content:center;gap:10px;background:#2fd9f4;color:#0a1a28;font-weight:600;padding:11px 26px}
.hero{position:relative;color:#fff;background:#0c1a28 url(${CITY}) center 60%/cover}.hero:before{content:"";position:absolute;inset:0;background:linear-gradient(90deg,#0b1722 8%,rgba(11,23,34,.86) 42%,rgba(11,23,34,.12) 85%)}
.hero .wrap{position:relative;padding-top:64px;padding-bottom:64px}.hero h1{font:700 clamp(28px,4.4vw,46px)/1.12 Orbitron,"Work Sans",sans-serif;max-width:12em}.bar{display:block;width:70px;height:5px;background:#2fd9f4;margin:26px 0 22px}.hero p{max-width:30em;font-size:18px}
.tabs{display:flex;flex-wrap:wrap;gap:4px 28px;border-bottom:1px solid #d9e0e7;margin-top:14px;color:#43505c}.tabs a{padding:16px 22px 14px;border-bottom:4px solid transparent;margin-bottom:-1px}.tabs a:first-child,.tabs a:hover{color:#121a22;font-weight:600;border-color:#2fd9f4}
.block{padding:34px 0 10px;scroll-margin-top:12px}.block h2{font-size:26px;line-height:1.2}.block>p{color:#4a5763;margin-top:6px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:22px;margin-top:22px}
.card{display:flex;flex-direction:column;border:1px solid #d9e0e7;background:#fff}.card .pic{display:flex;align-items:center;justify-content:center;aspect-ratio:9/4;background:linear-gradient(120deg,#07131f,#0d3a63 70%,#125a8e);overflow:hidden}.card .pic img{width:100%;height:100%;object-fit:cover}.card .pic img.logo{width:52%;height:auto;object-fit:contain}
.card .in{display:flex;flex-direction:column;flex:1;gap:8px;padding:18px 20px 20px}.card h3{font-size:19px;line-height:1.25}.card .d{color:#4a5763;font-size:14px}.meta{color:#4a5763;font-size:14px}.card .btn{margin-top:auto}
.btn{display:flex;align-items:center;justify-content:center;gap:12px;border:1px solid #2b3742;padding:9px 18px;font-weight:500}.btn:hover{background:#eef4f9}
.kit{display:flex;flex-wrap:wrap;align-items:center;gap:14px 24px;border:1px solid #d9e0e7;padding:22px 26px;margin:30px 0 0}.kit div{flex:1 1 280px}.kit b{font-size:19px;display:block}.kit span{color:#4a5763;font-size:15px}
.contact{position:relative;color:#fff;background:#0f1c28 radial-gradient(#2a8fb0 1px,transparent 1.5px) 0 0/14px 14px;margin:34px 0 0}.contact:before{content:"";position:absolute;inset:0;background:linear-gradient(90deg,#0f1c28 55%,rgba(15,28,40,.55))}.contact>*{position:relative}.contact{display:flex;flex-wrap:wrap;align-items:center;gap:20px 32px;padding:28px 38px 30px}.contact div{flex:1 1 320px}.contact .bar{width:50px;height:4px;margin:0 0 14px}.contact h2{font-size:26px}
.who{font-size:14px;color:#c3d0dc;white-space:nowrap}.gate{min-height:100vh;display:grid;place-items:center;padding:24px;background:#0c1a28 url(${CITY}) center/cover}.gate section{width:100%;max-width:460px;background:#121a22;color:#fff;padding:36px 34px 30px}.gate img{width:132px;height:auto;display:block;margin-bottom:28px}.gate h1{font:700 26px/1.2 Orbitron,"Work Sans",sans-serif}.gate .bar{margin:18px 0}.gate p{color:#c3d0dc}.gate label{display:block;margin-top:16px;font-size:14px;font-weight:600}.gate input{display:block;width:100%;margin-top:6px;padding:12px;border:1px solid #50606e;background:#0b131a;color:#fff;font:inherit;border-radius:0}.gate input:focus{outline:2px solid #2fd9f4}.gate button{width:100%;margin-top:8px;border:0;font:inherit;font-weight:600;cursor:pointer;padding:13px}.gate button:disabled{opacity:.6}.gate #erro{min-height:24px;margin-top:12px;color:#ffb4a8;font-size:14px}.gate small{display:block;margin-top:18px;color:#8fa1b1;line-height:1.5}
.empty{border:1px dashed #b9c4ce;color:#4a5763;padding:28px;margin-top:28px}footer{color:#4a5763;font-size:14px;padding:34px 0 40px}
@media(max-width:760px){.wrap{padding:0 18px}.top .wrap{flex-wrap:wrap;gap:0 18px;padding-top:16px}.top nav{order:3;width:100%;gap:0 18px}.top nav a{padding:12px 0 9px}.top .cta{margin-left:auto;padding:8px 16px}.tabs a{padding:12px 6px 10px}.contact{padding:24px 20px}}`;

const BIO_CSS = `${BASE}
body.bio{background:#03101f;color:#fff}main{max-width:460px;min-height:100vh;margin:0 auto;padding:30px 22px 34px;background:#061b30}
.logo{display:block;width:132px;height:auto;margin-bottom:28px}h1{font:700 clamp(26px,8vw,34px)/1.18 Orbitron,"Work Sans",sans-serif}.lead{color:#c3d8e8;margin-top:12px}
.main{display:flex;align-items:center;justify-content:center;gap:12px;position:relative;background:#33e1f7;color:#061b30;font-weight:600;padding:14px 48px;margin:20px 0 14px}.main svg{position:absolute;right:18px}
.pic{display:block;width:calc(100% + 20px);max-width:none;margin:0 -10px 18px;aspect-ratio:2/1;object-fit:cover}
.links{display:grid;gap:10px;margin:0 0 14px}.links a,.post{display:flex;align-items:center;justify-content:space-between;gap:14px;border:1px solid #6d8294;padding:13px 16px;font-weight:500}.links small{display:block;color:#a9c2d4;font-weight:400}
h2{font-size:19px;margin:24px 0 12px}.post{padding:6px 14px 6px 6px;margin-bottom:12px;font-size:15px;line-height:1.3}.post img{width:92px;height:58px;object-fit:cover}.post span{flex:1}.post:not(:has(img)){padding:13px 16px}
.social{display:flex;justify-content:center;gap:30px;margin:28px 0 6px}.social svg{width:26px;height:26px}footer{text-align:center;color:#a9c2d4;font-size:13px;margin-top:22px}`;

export function portalFiles(surface: 'material' | 'bio'): Record<string, Buffer | string> {
  return {
    [LOGO]: Buffer.from(BKT_BIO_LOGO_PNG, 'base64'),
    [FONT]: Buffer.from(PORTAL_ORBITRON_WOFF2, 'base64'),
    ...(surface === 'material' ? { [CITY]: Buffer.from(PORTAL_CITY_JPG, 'base64') } : {}),
    'style.css': surface === 'bio' ? BIO_CSS : PORTAL_CSS,
  };
}

const size = (bytes: number) => bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB' : Math.max(1, Math.round(bytes / 1024)).toLocaleString('pt-BR') + ' KB';
function card(i: PortalItem) {
  const meta = ['v' + i.revision, i.type && i.bytes ? `${i.type} (${size(i.bytes)})` : 'Link oficial'].join(' &nbsp;•&nbsp; ');
  const button = i.type ? `<a class="btn" download href="${esc(i.href)}">${DOWNLOAD}Baixar</a>` : `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(i.href)}">${OPEN}Abrir</a>`;
  return `<article class="card"><div class="pic">${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy">` : `<img class="logo" src="${LOGO}" alt="">`}</div><div class="in"><h3>${esc(i.title)}</h3><p class="meta">${meta}</p>${i.description ? `<p class="d">${esc(i.description)}</p>` : ''}${button}</div></article>`;
}

const STAFF = { nav: { identidade: 'Identidade visual', template: 'Templates', timbrado: 'Papel timbrado', comunicacao: 'Comunicação interna', outros: 'Materiais de apoio' } as Record<string, string>, title: 'A marca que construímos juntos', lead: 'Materiais, diretrizes e conteúdos oficiais da BKT para o uso consistente da nossa marca e comunicação.', first: 'Principais materiais da marca', firstLead: 'Arquivos oficiais para aplicação correta e consistente da BKT.' };
const CLIENT = { nav: { catalogo: 'Soluções', apresentacao: 'Materiais', case: 'Cases' } as Record<string, string>, title: 'Conheça as soluções da BKT', lead: 'Apresentações, catálogo e cases que mostram como entregamos valor e resultados para o mercado.', first: 'Materiais para conhecer a BKT', firstLead: 'Conteúdos oficiais sobre nossa atuação, portfólio e resultados.' };

export function renderBrandPortal(items: PortalItem[], audience: 'externo' | 'colaborador', kit: boolean, visitor?: string) {
  const t = audience === 'externo' ? CLIENT : STAFF, external = audience === 'externo';
  // Categoria fora do menu daquele público entra no grupo geral, para nenhum material liberado sumir.
  const fallback = external ? 'apresentacao' : 'outros';
  const group = (i: PortalItem) => t.nav[i.category] ? i.category : fallback;
  const present = Object.keys(t.nav).filter((k) => items.some((i) => group(i) === k));
  const links = present.map((k) => `<a href="#${k}">${t.nav[k]}</a>`).join('');
  const sections = external && items.length <= 6
    ? `<section class="block" id="materiais"><h2>${t.first}</h2><p>${t.firstLead}</p><div class="cards">${present.flatMap((k) => items.filter((i) => group(i) === k).map((i, n) => n ? card(i) : card(i).replace('<article ', `<article id="${k}" `))).join('')}</div></section>`
    : present.map((k, n) => `<section class="block" id="${k}"><h2>${n ? t.nav[k] : t.first}</h2>${n ? '' : `<p>${t.firstLead}</p>`}<div class="cards">${items.filter((i) => group(i) === k).map(card).join('')}</div></section>`).join('');
  const contact = `<a class="cta" target="_blank" rel="noopener noreferrer" href="${SITE}">Fale conosco`;
  return {
    title: external ? 'BKT · Materiais e soluções' : 'BKT · Portal de colaboradores',
    html: `<header class="top"><div class="wrap"><img src="${LOGO}" alt="BKT"><nav aria-label="Seções">${external ? '' : '<a class="on" href="#acervo">Acervo</a>'}${links}</nav>${visitor ? `<span class="who">${esc(visitor)}</span>` : ''}${external ? contact + '</a>' : ''}</div></header>`
      + `<div class="hero"><div class="wrap"><h1>${t.title}</h1><i class="bar"></i><p>${t.lead}</p></div></div><main class="wrap" id="acervo">`
      + (!external && present.length > 1 ? `<div class="tabs">${links}</div>` : '')
      + (sections || '<p class="empty">Nenhum material publicado.</p>')
      + (kit ? `<div class="kit"><div><b>Kit da marca</b><span>Todos os arquivos desta página num único download.</span></div><a class="btn" href="kit-bkt.zip" download>${DOWNLOAD}Baixar kit</a></div>` : '')
      + (external ? `<div class="contact"><div><i class="bar"></i><h2>Fale conosco</h2><p>Converse com nosso time e saiba como as soluções da BKT podem apoiar os desafios da sua empresa.</p></div>${contact}${ARROW}</a></div>` : '')
      + '<footer>BKT · Comunicação oficial</footer></main>',
  };
}

/** Tela de identificação do link restrito; sem público, é o aviso de link encerrado. */
export function renderAccessGate(audience: 'externo' | 'colaborador' | null, domain: string | null) {
  const staff = audience === 'colaborador';
  const field = (name: string, label: string, extra: string) => `<label>${label}<input name="${name}" ${extra}></label>`;
  const inner = audience === null
    ? '<h1>Link indisponível</h1><i class="bar"></i><p>Este link foi encerrado, expirou ou está incompleto. Peça um novo à equipe de Marketing da BKT.</p>'
    : `<h1>${staff ? 'Acesso de colaborador' : 'Acesso aos materiais'}</h1><i class="bar"></i><p>Identifique-se para ver e baixar os materiais oficiais da BKT.</p><form id="acesso" action="ACTION">`
      + field('name', 'Nome completo', 'required minlength="3" maxlength="120" autocomplete="name"')
      + field('org', staff ? 'Setor' : 'Secretaria ou empresa', 'required minlength="2" maxlength="120" autocomplete="organization"')
      + field('email', staff || domain ? `E-mail${domain ? ` (@${esc(domain)})` : ''}` : 'E-mail (opcional)', `type="email" maxlength="160" autocomplete="email"${staff || domain ? ' required' : ''}`)
      + '<p id="erro" role="alert"></p><button class="cta" type="submit">Entrar</button></form><small>A BKT registra seu nome, contato e os arquivos baixados, só para controlar o acesso a estes materiais.</small>';
  return `<main class="gate"><section><img src="${LOGO}" alt="BKT">${inner}</section></main>`;
}

export function renderBioPage(items: BioItem[], posts: { title: string; href: string; image: string | null }[], profiles: { channel: string; href: string }[]) {
  const link = (i: BioItem) => `<a target="_blank" rel="noopener noreferrer" href="${esc(i.href)}"><span>${esc(i.title)}${i.description ? `<small>${esc(i.description)}</small>` : ''}</span>${OPEN}</a>`;
  let titled = false, html = '';
  for (const i of items) {
    if (i.block === 'apresentacao' || i.block === 'destaque') {
      const tag = titled ? 'h2' : 'h1'; titled = true;
      html += `<section><${tag}>${esc(i.title)}</${tag}>${i.description ? `<p class="lead">${esc(i.description)}</p>` : ''}<a class="main" target="_blank" rel="noopener noreferrer" href="${esc(i.href)}">${esc(i.button)}${OPEN}</a>${i.image ? `<img class="pic" src="${esc(i.image)}" alt="Imagem do destaque">` : ''}</section>`;
    } else if (i.block === 'ultimas_publicacoes' && posts.length) {
      html += `<section><h2>${esc(i.title)}</h2>${posts.map((p) => `<a class="post" target="_blank" rel="noopener noreferrer" href="${esc(p.href)}">${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : ''}<span>${esc(p.title)}</span>${OPEN}</a>`).join('')}</section>`;
    } else if (i.block === 'redes_sociais' && profiles.some((p) => SOCIAL[p.channel])) {
      html += `<nav class="social" aria-label="Redes sociais">${profiles.filter((p) => SOCIAL[p.channel]).map((p) => `<a target="_blank" rel="noopener noreferrer" href="${esc(p.href)}" aria-label="${esc(p.channel)}">${SOCIAL[p.channel]}</a>`).join('')}</nav>`;
    } else html += `<div class="links">${link(i)}</div>`;
  }
  return { title: 'BKT · Links oficiais', html: `<main><img class="logo" src="${LOGO}" alt="BKT">${html || '<p>Nenhum link publicado.</p>'}<footer>BKT · Comunicação oficial</footer></main>` };
}
