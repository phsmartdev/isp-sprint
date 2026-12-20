/**
 * E-mail de acesso (cadastro e nova senha) no padrão visual do RevOps: cabeçalho claro com a marca BKT | RevOps CRM e
 * filete azul, cantos retos, azul #2F5986. A mensagem vem do modelo editável (Configurações → Modelos → E-mails); o
 * quadro com link, usuário e senha temporária é sempre montado pelo sistema. HTML de e-mail (tabelas e estilos em linha), sem depender de fontes ou imagens externas
 * para ser lido: a logo tem texto alternativo e o restante é texto.
 */
import { brandMailHtml, brandedTextHtml, EMAIL_COLORS as C, EMAIL_FONT as FONT, emailButton } from './emailBrand';
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export type AccessEmail = {
  kind: 'convite_usuario' | 'nova_senha';
  name: string; email: string; password: string;
  loginUrl: string; wikiUrl: string; logoUrl: string; company: string;
  /** mensagem do modelo editável, já com as variáveis preenchidas (texto simples) */
  message: string;
  /** assinatura de quem cadastrou (imagem embutida por cid ou texto), já em HTML */
  signatureHtml?: string;
};

const row = (label: string, value: string, mono = false) => `
  <tr>
    <td class="lbl" style="padding:12px 16px;border-bottom:1px solid ${C.line};font-family:${FONT};font-size:13px;color:${C.muted};width:150px;vertical-align:top">${esc(label)}</td>
    <td class="val" style="padding:12px 16px;border-bottom:1px solid ${C.line};font-family:${mono ? "Consolas, 'Courier New', monospace" : FONT};font-size:${mono ? '17px' : '15px'};font-weight:600;color:${C.ink};letter-spacing:${mono ? '1px' : '0'};word-break:break-all">${value}</td>
  </tr>`;

/** Texto simples → HTML de e-mail: parágrafos por linha em branco, quebras simples, links clicáveis. */
export const messageHtml = brandedTextHtml;

export function accessEmailHtml(m: AccessEmail) {
  const invite = m.kind === 'convite_usuario';
  const title = invite ? 'Seu acesso ao RevOps CRM está pronto' : 'Sua nova senha temporária';
  const bodyHtml = `${messageHtml(m.message)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid ${C.line};border-left:4px solid ${C.primary};background:${C.soft};margin-bottom:24px">
      ${row('Link de acesso', `<a href="${esc(m.loginUrl)}" style="color:${C.primary};text-decoration:underline">${esc(m.loginUrl.replace('https://', '').replace('http://', ''))}</a>`)}
      ${row('Usuário', esc(m.email))}
      ${row('Senha temporária', esc(m.password), true)}
    </table>
    ${emailButton({ label: 'Acessar o RevOps CRM', href: m.loginUrl })}
    ${emailButton({ label: 'Abrir a wiki', href: m.wikiUrl }, true)}
    ${m.signatureHtml ? `<p style="margin:20px 0 12px">Qualquer dúvida, é só responder este e-mail.</p>${m.signatureHtml}` : ''}
    <p style="margin:20px 0 8px;font-size:12px;color:${C.muted}">Por segurança, não compartilhe a sua senha. Se você não esperava este e-mail, avise o administrador do RevOps CRM.</p>
    <p style="margin:0;font-size:12px;color:${C.muted}">Se o botão não abrir, copie e cole no navegador: ${esc(m.loginUrl)}</p>`;
  return brandMailHtml({ audience: 'interno', module: 'Acesso', subject: title, title, preheader: invite ? 'Seu usuário, a senha temporária e o link para entrar.' : 'Use a senha temporária e troque no primeiro acesso.', logoUrl: m.logoUrl, bodyHtml, footer: 'BKT | RevOps CRM · Comunicação interna' });
}

/** Versão em texto: a mensagem do modelo e, se ela não trouxer a senha, o quadro de acesso no fim. */
export function accessPlainText(message: string, a: { loginUrl: string; email: string; password: string }) {
  if (message.includes(a.password)) return message;
  return `${message.trimEnd()}\n\nLink de acesso: ${a.loginUrl}\nUsuário: ${a.email}\nSenha temporária: ${a.password}`;
}
