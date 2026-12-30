/**
 * Envio de e-mail pelo SMTP da empresa (Configurações → Integrações).
 * Todo envio fica registrado em email_messages, com sucesso ou erro.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import nodemailer from 'nodemailer';
import { and, eq } from 'drizzle-orm';
import { emailTemplateOf, renderTemplate, type EmailTemplateKey, type SmtpChannel, SMTP_CHANNEL_LABELS } from '@isp/shared';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { brandForKind, brandMailHtml, type EmailBrand } from './emailBrand';
import { BRAND_LOGO_CID, brandLogoAttachment } from './brandLogo';
import { getActiveInstruction } from './instructions';
import { notificationAllowed, SUPPRESSED_TEXT } from './notificationGate';

// ------------------------------------------------------------------ cifra da senha SMTP

const ephemeralEncryptionKey = randomBytes(32).toString('hex');

function key() {
  const configured = process.env.APP_ENCRYPTION_KEY ?? process.env.COOKIE_SECRET;
  const production = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;
  if ((configured !== undefined && configured.length < 32) || (production && !configured)) {
    throw new Error('APP_ENCRYPTION_KEY ou COOKIE_SECRET forte é obrigatória para proteger credenciais.');
  }
  const raw = configured ?? ephemeralEncryptionKey;
  return createHash('sha256').update(`isp-sprint:smtp:${raw}`).digest();
}

export function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecret(blob: string): string | null {
  try {
    const [v, iv, tag, data] = blob.split(':');
    if (v !== 'v1' || !iv || !tag || !data) return null;
    const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch {
    // chave mudou (COOKIE_SECRET trocado): a senha precisa ser cadastrada de novo
    return null;
  }
}

// ------------------------------------------------------------------ envio

/** cid = imagem em linha no HTML (src="cid:…"), como o cabeçalho e o rodapé dos modelos de e-mail */
export type MailAttachment = { filename: string; content: Buffer; contentType: string; cid?: string };
export type SendInput = {
  tenantId: string;
  kind: string;
  /** Canal definido exclusivamente pelo backend, quando a finalidade é ambígua. */
  channel?: SmtpChannel;
  to: string;
  /** token do pixel de leitura (e-mails da oportunidade) */
  openToken?: string | null;
  subject: string;
  text: string;
  attachments?: MailAttachment[];
  opportunityId?: string | null;
  attachmentId?: string | null;
  contractId?: string | null;
  cc?: string | null;
  createdBy?: string | null;
  replyTo?: string | null;
  /** HTML pronto (ex.: e-mail com botão); sem ele, o texto vira HTML simples */
  html?: string;
  /** Identidade explícita em fluxos com mais de um público. HTML pronto continua prioritário. */
  brand?: EmailBrand;
};
export type SendResult = { ok: true; messageId: string; id: string } | { ok: false; error: string; id: string; notConfigured?: boolean; suppressed?: boolean };

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const textToHtml = (t: string) =>
  `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#0A1A4F">${t
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('')}</div>`;

/** Classificação padrão: envios externos por finalidade, alertas internos pelo Sistema. */
export function smtpChannelFor(kind: string): SmtpChannel {
  if (kind === 'proposta' || kind === 'followup') return 'comercial';
  if (kind.startsWith('mkt_')) return 'marketing';
  if (['pesquisa', 'oficio', 'contrato_oficio', 'relatorio_medicao', 'medicao_mensal', 'contrato_esteira', 'contrato_esteira_teste'].includes(kind)) return 'sucesso';
  return 'sistema';
}

export async function smtpConfig(db: DbOrTx, tenantId: string, channel: SmtpChannel = 'sistema') {
  const [c] = await db.select().from(s.smtpSettings).where(and(eq(s.smtpSettings.tenantId, tenantId), eq(s.smtpSettings.channel, channel))).limit(1);
  return c ?? null;
}

/** Sobrescreve o transporte nos testes (servidor SMTP falso). */
let transportFactory: ((opts: nodemailer.TransportOptions & Record<string, unknown>) => nodemailer.Transporter) | null = null;
export function setTransportFactory(f: typeof transportFactory) {
  transportFactory = f;
}

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_r, rej) => setTimeout(() => rej(new Error(`Tempo esgotado após ${ms / 1000}s falando com o servidor SMTP`)), ms))]);

export function smtpTls(port: number, secure: boolean) {
  if (port === 465) return { secure: true, requireTLS: false };
  if ([587, 25, 2525].includes(port)) return { secure: false, requireTLS: secure || port === 587 };
  return { secure, requireTLS: false };
}

/** Erros de TLS/conexão em português, com o que fazer. */
export function smtpErrorText(raw: string) {
  if (/wrong version number|tls_validate_record_header/i.test(raw)) return 'A porta e a segurança não combinam: use a porta 465 com SSL/TLS ou a porta 587 com STARTTLS.';
  if (/ECONNREFUSED/i.test(raw)) return 'O servidor SMTP recusou a conexão: confira o endereço e a porta.';
  if (/ETIMEDOUT|timeout/i.test(raw)) return 'O servidor SMTP não respondeu a tempo: confira o endereço, a porta e se o provedor libera o acesso externo.';
  if (/ENOTFOUND|EAI_AGAIN/i.test(raw)) return 'Endereço do servidor SMTP não encontrado: confira o host.';
  if (/535|Invalid login|authentication failed|Username and Password not accepted/i.test(raw)) return 'Usuário ou senha do SMTP recusados. No Gmail/Google Workspace, use uma senha de app.';
  if (/self.signed|certificate/i.test(raw)) return 'O certificado do servidor SMTP não é válido para este endereço: confira o host.';
  return raw;
}

/** Conexão reaproveitada para envio em volume (newsletter). Quem chama registra o resultado e fecha a conexão. */
export async function openMail(db: DbOrTx, tenantId: string, channel: SmtpChannel): Promise<{ ok: true; transport: nodemailer.Transporter; from: { name: string; address: string }; replyTo?: string } | { ok: false; error: string }> {
  const cfg = await smtpConfig(db, tenantId, channel); if (!cfg || !cfg.enabled) return { ok: false, error: `SMTP de ${SMTP_CHANNEL_LABELS[channel]} não configurado ou desativado. Confira Configurações → E-mail e alertas.` };
  const pass = cfg.passwordEnc ? decryptSecret(cfg.passwordEnc) : null; if (cfg.passwordEnc && pass === null) return { ok: false, error: 'A senha do SMTP não pôde ser lida. Cadastre a senha de novo em Configurações → E-mail e alertas.' };
  const opts = { host: cfg.host, port: cfg.port, ...smtpTls(cfg.port, cfg.secure), auth: cfg.username ? { user: cfg.username, pass: pass ?? '' } : undefined, pool: true, maxConnections: 2, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };
  return { ok: true, transport: transportFactory ? transportFactory(opts as never) : nodemailer.createTransport(opts as never), from: { name: cfg.fromName, address: cfg.fromEmail }, replyTo: cfg.replyTo ?? undefined };
}

export async function sendEmail(db: DbOrTx, input: SendInput): Promise<SendResult> {
  const channel = input.channel ?? smtpChannelFor(input.kind);
  const cfg = await smtpConfig(db, input.tenantId, channel);
  const subject = input.subject.replace(/[\r\n]+/g, ' ').slice(0, 250);
  const log = async (status: 'enviado' | 'falhou' | 'ignorado', error: string | null, messageId: string | null) => {
    const [row] = await db
      .insert(s.emailMessages)
      .values({ tenantId: input.tenantId, kind: input.kind, smtpChannel: channel, toAddress: input.to, subject, status, error, messageId, openToken: input.openToken ?? null, opportunityId: input.opportunityId ?? null, attachmentId: input.attachmentId ?? null, contractId: input.contractId ?? null, ccAddress: input.cc ?? null, createdBy: input.createdBy ?? null })
      .returning({ id: s.emailMessages.id });
    return row!.id;
  };
  // Central de notificações: o tipo de e-mail pode estar desligado, pausado ou fora dos dias programados
  if (!(await notificationAllowed(db, input.tenantId, `email.${input.kind}`))) {
    const error = SUPPRESSED_TEXT;
    return { ok: false, error, suppressed: true, id: await log('ignorado', error, null) };
  }
  if (!cfg || !cfg.enabled) {
    const error = `SMTP de ${SMTP_CHANNEL_LABELS[channel]} não configurado ou desativado. Confira Configurações → E-mail e alertas.`;
    return { ok: false, error, notConfigured: true, id: await log('ignorado', error, null) };
  }
  const password = cfg.passwordEnc ? decryptSecret(cfg.passwordEnc) : null;
  if (cfg.passwordEnc && password === null) {
    const error = 'A senha do SMTP não pôde ser lida (a chave do servidor mudou). Cadastre a senha de novo em Configurações → Integrações.';
    return { ok: false, error, id: await log('falhou', error, null) };
  }
  // TLS pela porta: 465 usa TLS direto; 587/25/2525 começam sem TLS e sobem com STARTTLS (marcar "SSL" na 587 dá "wrong version number")
  const tls = smtpTls(cfg.port, cfg.secure);
  const opts = {
    host: cfg.host,
    port: cfg.port,
    secure: tls.secure,
    requireTLS: tls.requireTLS,
    auth: cfg.username ? { user: cfg.username, pass: password ?? '' } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
  try {
    const brand = input.brand ?? brandForKind(input.kind);
    const html = input.html ?? (brand ? brandMailHtml({ ...brand, subject, text: input.text }) : textToHtml(input.text));
    const attachments = [...(input.attachments ?? [])];
    if (html.includes(`src="cid:${BRAND_LOGO_CID}"`) && !attachments.some((a) => a.cid === BRAND_LOGO_CID)) attachments.unshift(brandLogoAttachment());
    const transport = transportFactory ? transportFactory(opts as never) : nodemailer.createTransport(opts);
    const info = await withTimeout(
      transport.sendMail({
        from: { name: cfg.fromName, address: cfg.fromEmail },
        to: input.to,
        cc: input.cc ?? undefined,
        replyTo: input.replyTo ?? cfg.replyTo ?? undefined,
        subject,
        text: input.text,
        html,
        attachments: attachments.length ? attachments : undefined,
      }),
      25_000,
    );
    return { ok: true, messageId: String(info.messageId ?? ''), id: await log('enviado', null, String(info.messageId ?? '')) };
  } catch (e) {
    const error = smtpErrorText((e as Error).message).slice(0, 500);
    return { ok: false, error, id: await log('falhou', error, null) };
  }
}

/** Monta assunto e corpo a partir do modelo de e-mail da instrução ativa. */
export async function renderEmail(db: DbOrTx, tenantId: string, keyName: EmailTemplateKey, vars: Record<string, string | number | null | undefined>) {
  const { content } = await getActiveInstruction(db, tenantId);
  const t = emailTemplateOf(content, keyName);
  return { subject: renderTemplate(t.assunto, vars), text: renderTemplate(t.corpo, vars) };
}

export async function notificationsOf(db: DbOrTx, tenantId: string) {
  const [n] = await db.select().from(s.notificationSettings).where(eq(s.notificationSettings.tenantId, tenantId)).limit(1);
  return n ?? { tenantId, activityDigest: true, leadAssigned: true, dealWon: true, userAccess: true, updatedBy: null, updatedAt: null };
}

/** Alertas nunca derrubam a ação principal: falhas ficam só no registro de e-mails. */
export async function sendAlert(db: DbOrTx, input: SendInput) {
  try {
    return await sendEmail(db, input);
  } catch (e) {
    console.error('alerta por e-mail falhou', e);
    return null;
  }
}

export async function tenantName(db: DbOrTx, tenantId: string) {
  const [t] = await db.select({ name: s.tenants.name }).from(s.tenants).where(eq(s.tenants.id, tenantId)).limit(1);
  return t?.name ?? '';
}

export async function userBasics(db: DbOrTx, tenantId: string, userId: string) {
  const [u] = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, active: s.users.active }).from(s.users).where(and(eq(s.users.id, userId), eq(s.users.tenantId, tenantId))).limit(1);
  return u ?? null;
}

export const brl = (cents: number | null | undefined) => (cents === null || cents === undefined ? '' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
