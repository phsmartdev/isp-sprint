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
/** Cores oficiais de cada rede: por isso o rodapé da Bio é branco. */
const mark = (d: string) => `<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true">${d}</svg>`;
const SOCIAL: Record<string, string> = {
  instagram: mark('<defs><linearGradient id="ig" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#FDB022"/><stop offset=".5" stop-color="#E1306C"/><stop offset="1" stop-color="#7B2FF7"/></linearGradient></defs><g fill="none" stroke="url(#ig)" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/></g><circle cx="17.2" cy="6.8" r="1.2" fill="#C13584"/>'),
  linkedin: mark('<rect x="2" y="2" width="20" height="20" rx="2" fill="#0A66C2"/><path fill="#fff" d="M5.4 9.6h2.8V18H5.4zM6.8 5.7a1.6 1.6 0 1 1 0 3.2 1.6 1.6 0 0 1 0-3.2zM10 9.6h2.7v1.2c.5-.8 1.4-1.4 2.7-1.4 2.5 0 3.2 1.6 3.2 3.8V18h-2.8v-4.3c0-1.1-.2-1.9-1.3-1.9-1.2 0-1.7.9-1.7 1.9V18H10z"/>'),
  youtube: mark('<rect x="1.5" y="5" width="21" height="14" rx="4" fill="#E02424"/><path d="M10 9v6l5-3z" fill="#fff"/>'),
  facebook: mark('<circle cx="12" cy="12" r="10" fill="#1877F2"/><path fill="#fff" d="M13.5 20v-6.8h2.3l.4-2.7h-2.7V8.9c0-.8.3-1.4 1.5-1.4h1.3V5.2a16 16 0 0 0-2-.1c-2 0-3.5 1.2-3.5 3.5v1.9H8.5v2.7h2.3V20z"/>'),
  tiktok: mark('<path fill="#111" d="M16 3c.3 2.3 1.7 3.8 4 4v3.1a7.4 7.4 0 0 1-4-1.2v6.3a5.8 5.8 0 1 1-5.8-5.8l.9.1v3.2a2.7 2.7 0 1 0 1.8 2.5V3z"/>'),
  spotify: mark('<circle cx="12" cy="12" r="10" fill="#1DB954"/><g fill="none" stroke="#fff" stroke-linecap="round" stroke-width="1.7"><path d="M6.5 9.3c3.7-1 7.6-.7 11 1.1M7.2 12.4c3-.8 6.2-.5 9 1M8 15.3c2.4-.6 4.7-.4 6.9.8"/></g>'),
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
body.bio{background:#03101f;color:#fff;min-height:100vh;display:flex;flex-direction:column}main{flex:1;width:100%;max-width:460px;margin:0 auto;padding:30px 22px 26px;background:#061b30}
.logo{display:block;width:132px;height:auto;margin-bottom:28px}h1{font:700 clamp(26px,8vw,34px)/1.18 Orbitron,"Work Sans",sans-serif}.lead{color:#c3d8e8;margin-top:12px}
.main{display:flex;align-items:center;justify-content:center;gap:12px;position:relative;background:#33e1f7;color:#061b30;font-weight:600;padding:14px 48px;margin:20px 0 14px}.main svg{position:absolute;right:18px}
.pic{display:block;width:100%;margin:0 0 18px;aspect-ratio:2/1;object-fit:cover}
.links{display:grid;gap:10px;margin:0 0 14px}.links a,.post{display:flex;align-items:center;justify-content:space-between;gap:14px;border:1px solid #6d8294;padding:13px 16px;font-weight:500}.links small{display:block;color:#a9c2d4;font-weight:400}
h2{font-size:19px;margin:24px 0 12px}.post{padding:6px 14px 6px 6px;margin-bottom:12px;font-size:15px;line-height:1.3}.post img{width:92px;height:58px;object-fit:cover}.post span{flex:1}.post:not(:has(img)){padding:13px 16px}
.foot{width:100%;max-width:460px;margin:0 auto;padding:24px 22px 26px;background:#fff;color:#4a5763;text-align:center;font-size:13px}.social{display:flex;flex-wrap:wrap;justify-content:center;gap:14px 26px;margin-bottom:16px}.social a,.social svg{display:block}`;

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
  const known = profiles.filter((p) => SOCIAL[p.channel]);
  let titled = false, html = '', social = '';
  for (const i of items) {
    if (i.block === 'apresentacao' || i.block === 'destaque') {
      const tag = titled ? 'h2' : 'h1'; titled = true;
      html += `<section><${tag}>${esc(i.title)}</${tag}>${i.description ? `<p class="lead">${esc(i.description)}</p>` : ''}<a class="main" target="_blank" rel="noopener noreferrer" href="${esc(i.href)}">${esc(i.button)}${OPEN}</a>${i.image ? `<img class="pic" src="${esc(i.image)}" alt="Imagem do destaque">` : ''}</section>`;
    } else if (i.block === 'ultimas_publicacoes' && posts.length) {
      html += `<section><h2>${esc(i.title)}</h2>${posts.map((p) => `<a class="post" target="_blank" rel="noopener noreferrer" href="${esc(p.href)}">${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : ''}<span>${esc(p.title)}</span>${OPEN}</a>`).join('')}</section>`;
    } else if (i.block === 'redes_sociais') {
      // As redes ficam sempre no rodapé, em qualquer posição do bloco na lista.
      if (known.length) social = `<nav class="social" aria-label="Redes sociais">${known.map((p) => `<a target="_blank" rel="noopener noreferrer" href="${esc(p.href)}" aria-label="${esc(p.channel)}">${SOCIAL[p.channel]}</a>`).join('')}</nav>`;
    } else html += `<div class="links">${link(i)}</div>`;
  }
  return { title: 'BKT · Links oficiais', html: `<main><img class="logo" src="${LOGO}" alt="BKT">${html || '<p>Nenhum link publicado.</p>'}</main><footer class="foot">${social}BKT · Comunicação oficial</footer>` };
}
