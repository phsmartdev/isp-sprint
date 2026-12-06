/** Configurações → Modelos de WhatsApp: modelo por nível (Operação, Liderança, Gestão, Diretoria), regra de escalonamento, teste e histórico. */
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { SECTORS, WA_EVENTS, WA_EVENT_INFO, WA_LEVELS, WA_SEND_LEVELS, normalizeWaTemplate, renderWa, unknownWaVars, waSampleVars, type WaEvent } from '@isp/domain';
import { defineRoute } from '../http/route';
import { unprocessable } from '../http/errors';
import * as s from '../db/schema';
import { audit } from '../services/audit';
import { zapiCfg } from '../services/contractNotify';
import { sendZapiText, waPhone } from '../services/whatsapp';
import { recentWaSends, runWaEscalations, waTemplatesOf } from '../services/waEscalation';

const Level = z.object({ enabled: z.boolean(), base: z.enum(['aviso', 'prazo']), hours: z.number().int().min(-720).max(720), message: z.string().trim().min(5).max(1500) });
const Template = z.object({
  enabled: z.boolean(),
  sectors: z.array(z.enum(SECTORS)).max(SECTORS.length),
  maxAgeDays: z.number().int().min(1).max(90),
  // aviso de abertura (opcional para quem ainda manda o modelo antigo)
  opening: z.object({ enabled: z.boolean(), message: z.string().trim().min(5).max(1500) }).optional(),
  levels: z.object(Object.fromEntries(WA_LEVELS.map((l) => [l, Level])) as Record<(typeof WA_LEVELS)[number], typeof Level>),
});
const EventParams = z.object({ event: z.enum(WA_EVENTS) });

export const waTemplateRoutes = [
  defineRoute({
    method: 'GET', url: '/admin/wa-templates', summary: 'Modelos de WhatsApp por nível e regras de escalonamento', tag: 'WhatsApp', module: 'configuracoes', min: 'total',
    handler: async ({ app, auth }) => {
      const tpls = await waTemplatesOf(app.db, auth.tenantId);
      const zapi = await zapiCfg(app.db, auth.tenantId);
      return { zapiReady: !!zapi, items: WA_EVENTS.map((e) => ({ event: e, ...WA_EVENT_INFO[e], template: tpls[e] })) };
    },
  }),
  defineRoute({
    method: 'PUT', url: '/admin/wa-templates/:event', summary: 'Salva o modelo de WhatsApp de um aviso (mensagens por nível e regras)', tag: 'WhatsApp', module: 'configuracoes', min: 'total',
    params: EventParams, body: Template,
    handler: async ({ app, auth, req, params, body }) => {
      const event = params.event as WaEvent;
      const issues: { path: string; message: string }[] = [];
      for (const l of WA_LEVELS) {
        const bad = unknownWaVars(event, body.levels[l].message);
        if (bad.length) issues.push({ path: `levels.${l}.message`, message: `Variável inexistente: ${bad.map((b) => `{{${b}}}`).join(', ')}` });
        if (body.levels[l].base === 'prazo' && !WA_EVENT_INFO[event].hasDeadline) issues.push({ path: `levels.${l}.base`, message: 'Este aviso não tem prazo: use "depois que a pendência surgiu".' });
        if (body.levels[l].base === 'aviso' && body.levels[l].hours < 0) issues.push({ path: `levels.${l}.hours`, message: 'Horas depois do aviso não podem ser negativas.' });
      }
      if (body.opening) {
        const bad = unknownWaVars(event, body.opening.message);
        if (bad.length) issues.push({ path: 'opening.message', message: `Variável inexistente: ${bad.map((b) => `{{${b}}}`).join(', ')}` });
      }
      if (issues.length) throw unprocessable(issues[0]!.message, issues);
      const config = normalizeWaTemplate(event, body);
      await app.db.insert(s.waTemplates).values({ tenantId: auth.tenantId, event, config, updatedBy: auth.userId })
        .onConflictDoUpdate({ target: [s.waTemplates.tenantId, s.waTemplates.event], set: { config, updatedBy: auth.userId, updatedAt: new Date() } });
      await audit(app.db, req, { action: 'wa_template.save', entityType: 'wa_template', metadata: { event, enabled: config.enabled } });
      return { event, template: config };
    },
  }),
  defineRoute({
    method: 'POST', url: '/admin/wa-templates/:event/test', summary: 'Envia ao seu WhatsApp a mensagem de um nível com valores de exemplo', tag: 'WhatsApp', module: 'configuracoes', min: 'total',
    params: EventParams, body: z.object({ level: z.enum(WA_SEND_LEVELS), message: z.string().trim().min(5).max(1500) }),
    handler: async ({ app, auth, params, body }) => {
      const event = params.event as WaEvent;
      const bad = unknownWaVars(event, body.message);
      if (bad.length) throw unprocessable(`Variável inexistente: ${bad.map((b) => `{{${b}}}`).join(', ')}`);
      const [me] = await app.db.select({ phone: s.users.phone, name: s.users.name }).from(s.users).where(eq(s.users.id, auth.userId)).limit(1);
      const to = waPhone(me?.phone);
      if (!to) throw unprocessable('Cadastre seu WhatsApp em Meu perfil para receber o teste.');
      const zapi = await zapiCfg(app.db, auth.tenantId);
      if (!zapi) throw unprocessable('WhatsApp (Z-API) não configurado em Integrações.');
      const text = renderWa(body.message, { ...waSampleVars(event, body.level), 'destinatario.nome': me!.name.split(' ')[0] ?? me!.name });
      await sendZapiText(zapi, to, `[TESTE]\n${text}`);
      return { sent: true, text };
    },
  }),
  defineRoute({
    method: 'GET', url: '/admin/wa-sends', summary: 'Últimos envios do escalonamento de WhatsApp', tag: 'WhatsApp', module: 'configuracoes', min: 'total',
    handler: async ({ app, auth }) => ({ items: await recentWaSends(app.db, auth.tenantId, 150) }),
  }),
  defineRoute({
    method: 'POST', url: '/admin/wa-templates/run', summary: 'Roda o escalonamento agora (normalmente roda de 5 em 5 minutos)', tag: 'WhatsApp', module: 'configuracoes', min: 'total',
    handler: async ({ app, auth }) => ({ result: await runWaEscalations(app.db, app.config, auth.tenantId) }),
  }),
];
