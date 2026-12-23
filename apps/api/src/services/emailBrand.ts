/** Sistema de identidade dos e-mails transacionais BKT. Não contém lógica de entrega ou destinatários. */
import { BRAND_LOGO_CID, brandLogoDataUri } from './brandLogo';

export const EMAIL_COLORS = { primary: '#2F5986', ink: '#2D3339', text: '#3A424A', muted: '#5F6B76', line: '#E1E5EA', bg: '#F2F4F6', soft: '#E8EEF5', danger: '#B42323', warning: '#94530A' } as const;
const C = EMAIL_COLORS;
export const EMAIL_FONT = "'Work Sans', 'Segoe UI', Arial, Helvetica, sans-serif";
export const EMAIL_DISPLAY = "Orbitron, 'Work Sans', 'Segoe UI', Arial, sans-serif";
export type EmailAudience = 'interno' | 'externo';
export type EmailBrand = { audience: EmailAudience; module: string; title?: string; preheader?: string; cta?: { label: string; href: string }; secondary?: { label: string; href: string }; footer?: string; pixel?: string | null };
export const emailEsc = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
function httpUrl(v: string): string | null {
  try { const url = new URL(v); return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? v : null; } catch { return null; }
}
export function emailLink(href: string, label: string) {
  const url = httpUrl(href);
  return url ? `<a href="${emailEsc(url)}" style="color:${C.primary};text-decoration:underline">${emailEsc(label)}</a>` : emailEsc(label);
}
/** Converte texto simples em HTML seguro e preserva URLs, inclusive a alternativa ao botão. */
export function brandedTextHtml(text: string) {
  const inline = (line: string) => line.split(/(https?:\/\/[^\s<>]+)/g).map((part, i) => i % 2 ? emailLink(part, part) : emailEsc(part)).join('');
  return text.trim().split(/\n{2,}/).map((block) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${C.text}">${block.split('\n').map(inline).join('<br>')}</p>`).join('');
}
export function emailButton(action: { label: string; href: string }, secondary = false) {
  const url = httpUrl(action.href);
  if (!url) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 12px;border-collapse:collapse"><tr><td bgcolor="${secondary ? '#FFFFFF' : C.primary}" style="border:1px solid ${C.primary};background:${secondary ? '#FFFFFF' : C.primary}"><a href="${emailEsc(url)}" style="display:inline-block;padding:13px 22px;font-family:${EMAIL_FONT};font-size:15px;line-height:1.25;font-weight:600;text-decoration:none;color:${secondary ? C.primary : '#FFFFFF'}">${emailEsc(action.label)} &nbsp;→</a></td></tr></table>`;
}
/** Cada linha comporta no máximo três indicadores, inclusive em telas pequenas. */
export function emailMetrics(metrics: { label: string; value: string | number; tone?: 'danger' | 'warning' | 'neutral' }[]) {
  let rows = '';
  for (let i = 0; i < metrics.length; i += 3) rows += `<tr>${metrics.slice(i, i + 3).map((m) => `<td valign="top" width="33%" style="border:1px solid ${C.line};padding:10px 8px;word-break:break-word"><b style="font-size:25px;color:${m.tone === 'danger' ? C.danger : m.tone === 'warning' ? C.warning : C.ink}">${emailEsc(String(m.value))}</b><br><span style="font-size:12px;color:${C.muted}">${emailEsc(m.label)}</span></td>`).join('')}</tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px">${rows}</table>`;
}
/** bodyHtml deve vir de funções que escapam conteúdo dinâmico ou do sanitizador de templates existente. */
export function brandMailHtml(o: EmailBrand & { subject: string; text?: string; bodyHtml?: string; logoUrl?: string; inline?: boolean }) {
  const internal = o.audience === 'interno';
  const title = o.title ?? o.subject;
  const logo = o.logoUrl ?? (o.inline ? brandLogoDataUri() : `cid:${BRAND_LOGO_CID}`);
  const footer = o.footer ?? (internal ? 'Comunicação interna · RevOps BKT. Mensagem automática.' : 'BKT · Tecnologia e Telecom.');
  const pixel = o.pixel && httpUrl(o.pixel);
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${emailEsc(title)}</title>
<style>@media(max-width:620px){.wrap{width:100%!important}.pad{padding-left:20px!important;padding-right:20px!important}.lbl{display:block!important;width:auto!important;border-bottom:0!important;padding-bottom:0!important}.val{display:block!important;padding-top:2px!important}}</style></head>
<body style="margin:0;padding:0;background:${C.bg};font-family:${EMAIL_FONT};color:${C.text}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${emailEsc(o.preheader ?? title)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}"><tr><td align="center" style="padding:24px 10px">
<table class="wrap" role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:600px;background:#FFFFFF;border:1px solid ${C.line};border-collapse:collapse">
<tr><td height="5" bgcolor="${C.primary}" style="height:5px;font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td class="pad" style="padding:24px 30px;border-bottom:1px solid ${C.line}"><img src="${emailEsc(logo)}" alt="BKT" width="130" height="45" style="display:block;border:0;width:130px;height:45px;color:${C.primary};font-size:24px;font-weight:700"></td></tr>
<tr><td class="pad" bgcolor="${internal ? C.ink : C.primary}" style="padding:24px 30px;background:${internal ? C.ink : C.primary};color:#FFFFFF">
<p style="margin:0 0 12px;font-family:${EMAIL_FONT};font-size:12px;font-weight:600;color:#E8EEF5">${emailEsc(internal ? `REVOPS | ${o.module.toLocaleUpperCase('pt-BR')}` : o.module.toLocaleUpperCase('pt-BR'))}</p>
<h1 style="margin:0;font-family:${EMAIL_DISPLAY};font-size:24px;line-height:1.35;font-weight:900;color:#FFFFFF;word-break:break-word">${emailEsc(title)}</h1></td></tr>
<tr><td class="pad" style="padding:27px 30px 20px;font-family:${EMAIL_FONT};font-size:15px;line-height:1.6;color:${C.text}">${o.bodyHtml ?? brandedTextHtml(o.text ?? '')}${o.cta ? emailButton(o.cta) : ''}${o.secondary ? emailButton(o.secondary, true) : ''}</td></tr>
<tr><td class="pad" bgcolor="${C.bg}" style="padding:18px 30px;border-top:1px solid ${C.line};font-family:${EMAIL_FONT};color:${C.muted};font-size:12px;line-height:1.5">${emailEsc(footer)}</td></tr>
</table></td></tr></table>${pixel ? `<img src="${emailEsc(pixel)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px;opacity:0">` : ''}</body></html>`;
}

/** Classificação explícita dos envios automáticos; desconhecidos/manuais mantêm o HTML existente. */
const internalModules: Record<string, string> = {
  alerta_atividades: 'Atividades', alerta_lead_atribuido: 'Comercial', alerta_venda_fechada: 'Comercial', alerta_chamado_escalado: 'Dados Planejados', resumo_chamados: 'Dados Planejados',
  senha_redefinir: 'Segurança', convite_usuario: 'Acesso', nova_senha: 'Acesso', teste: 'Integrações',
  pessoas_aviso: 'Pessoas e Cultura', aprovacao: 'Comercial', automacao: 'Comercial',
  cs_jornada: 'Sucesso do Cliente', cs_alerta: 'Sucesso do Cliente', cs_escalonamento: 'Sucesso do Cliente',
  alerta_ferias: 'Pessoas e Cultura', brindes_compliance: 'Compliance', resumo_contratos: 'Gestão de Contratos',
  mkt_sprint: 'Marketing', habilitacao: 'Inteligência Comercial', negociacao: 'Comercial',
  contrato_provisionamento: 'Gestão de Contratos', contrato_implantacao: 'Gestão de Contratos', dados_planejados: 'Dados Planejados',
};
export function brandForKind(kind: string): EmailBrand | undefined {
  if (kind === 'pesquisa') return { audience: 'externo', module: 'Sucesso do Cliente' };
  if (kind === 'contrato_oficio') return { audience: 'externo', module: 'Gestão de Contratos' };
  return Object.prototype.hasOwnProperty.call(internalModules, kind) ? { audience: 'interno', module: internalModules[kind]! } : undefined;
}
