/**
 * MyMind (ADR-096): autorização individual, auditoria privada e captura de contexto.
 *
 * Captura: o snapshot é montado NO SERVIDOR, chamando o mesmo endpoint de leitura que a tela usa, com a sessão
 * de quem captura (app.inject + cookie). Assim valem as permissões do módulo de origem (escopo, financeiro
 * oculto) e o MyMind nunca vê mais do que a pessoa vê. A referência (tipo + id + endereço) permite abrir o
 * estado atual depois; o snapshot guardado não muda (é o retrato do momento).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { mymindResolve, type MyMindContextRef } from '@isp/domain';
import type { AuthContext } from '../http/context';
import { notFound } from '../http/errors';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { clientIp } from './ipAccess';

export type Snapshot = { status?: string | null; fields: { key: string; label: string; value: string }[]; filters?: Record<string, string> };
export type CapturedContext = { kind: string; module: string; entityId: string | null; title: string; url: string; snapshot: Snapshot; available: boolean };

/**
 * Só a pessoa autorizada, só pela sessão do navegador (nem token de integração, nem IA via MCP) — e para
 * qualquer outra pessoa, inclusive administradores, a rota simplesmente "não existe" (404 igual ao de rota inexistente).
 */
export function isMyMindOwner(app: FastifyInstance, auth: AuthContext | null) {
  if (!auth || !auth.sessionId || /^(api|mcp):/.test(auth.sessionId)) return false;
  return app.config.mymindOwners.includes(auth.email.toLowerCase());
}
export function assertOwner(app: FastifyInstance, auth: AuthContext) {
  if (!isMyMindOwner(app, auth)) throw notFound('Rota inexistente.');
}

export async function mmAudit(db: DbOrTx, auth: AuthContext, action: string, targetId: string | null = null) {
  await db.insert(s.mymindAudit).values({ tenantId: auth.tenantId, ownerId: auth.userId, action, targetId });
}

const brl = (cents: unknown) => (typeof cents === 'number' ? (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : null);
const dt = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10).split('-').reverse().join('/') : null);
type J = Record<string, any>;
type Field = [key: string, label: string, value: unknown];

/** O que importa guardar de cada tipo de registro (campos legíveis, não o JSON inteiro). */
const SUMMARIZE: Record<string, (d: J) => { title: string; status: string | null; fields: Field[] }> = {
  contrato: (d) => ({
    title: `Contrato ${d.current?.number ?? `#${d.code}`}${d.contact?.name ? ` · ${d.contact.name}` : ''}`,
    status: d.stage ?? null,
    fields: [
      ['cliente', 'Cliente', d.contact?.name], ['objeto', 'Objeto', d.current?.object], ['etapa', 'Etapa', d.stage],
      ['vigencia', 'Vigência', d.current?.startAt ? `${dt(d.current.startAt)} a ${dt(d.current.endAt) ?? '—'}` : null],
      ['mensal', 'Valor mensal', brl(d.current?.monthlyCents)], ['total', 'Valor total', brl(d.current?.totalCents)],
      ['comercial', 'Responsável comercial', d.commercialOwnerName], ['csm', 'CSM', d.csmName], ['proxima', 'Próxima ação', d.nextAction],
    ],
  }),
  oportunidade: (d) => ({
    title: `Oportunidade #${d.code} · ${d.title}`,
    status: d.stageName ?? d.stage ?? null,
    fields: [
      ['cliente', 'Cliente', d.contactName], ['funil', 'Funil', d.pipelineName], ['etapa', 'Etapa', d.stageName ?? d.stage],
      ['valor', 'Valor', brl(d.valueCents)], ['plano', 'Plano', d.planName], ['responsavel', 'Responsável', d.ownerName],
      ['proxima', 'Próxima ação', d.nextAction], ['perda', 'Motivo de perda', d.lossReason],
    ],
  }),
  cliente: (d) => ({
    title: `Cliente · ${d.name}`,
    status: d.status ?? d.segment ?? null,
    fields: [['nome', 'Nome', d.name], ['segmento', 'Segmento', d.segment], ['cidade', 'Cidade', d.city], ['responsavel', 'Responsável', d.ownerName], ['documento', 'Documento', d.document]],
  }),
  projeto: (d) => ({
    title: `Projeto · ${d.name ?? d.title}`,
    status: d.statusLabel ?? d.status ?? null,
    fields: [['nome', 'Projeto', d.name ?? d.title], ['status', 'Status', d.statusLabel ?? d.status], ['responsavel', 'Responsável', d.ownerName], ['prazo', 'Prazo', dt(d.dueOn ?? d.endOn)], ['progresso', 'Progresso', typeof d.progress === 'number' ? `${d.progress}%` : null]],
  }),
  tarefa: (d) => ({
    title: `Tarefa · ${d.title}`,
    status: d.statusLabel ?? d.status ?? null,
    fields: [
      ['titulo', 'Tarefa', d.title], ['status', 'Status', d.statusLabel ?? d.status], ['responsavel', 'Responsável', d.ownerName], ['prazo', 'Prazo', dt(d.dueOn)],
      ['atrasada', 'Atrasada', d.overdue === true ? 'sim' : d.overdue === false ? 'não' : null], ['cliente', 'Cliente', d.contactName], ['projeto', 'Projeto', d.projectName],
    ],
  }),
};

function clean(fields: Field[]) {
  return fields.filter(([, , v]) => v !== null && v !== undefined && v !== '').map(([key, label, v]) => ({ key, label, value: String(v).slice(0, 500) }));
}

/** Lê o registro com a sessão de quem captura. Sem permissão ou inexistente → available=false (nada é inventado). */
export async function captureContext(app: FastifyInstance, req: FastifyRequest, url: string, pageTitle?: string | null): Promise<CapturedContext> {
  const ref: MyMindContextRef = mymindResolve(url);
  const fullUrl = ref.path + (Object.keys(ref.filters).length || ref.kind === 'tarefa' ? `?${new URL(url, 'http://x').searchParams.toString()}` : '');
  const filters = Object.keys(ref.filters).length ? ref.filters : undefined;
  const generic = (available: boolean): CapturedContext => ({
    kind: ref.kind, module: ref.module, entityId: ref.entityId, url: fullUrl, available,
    title: (pageTitle?.trim() || ref.module || 'Tela do RevOps').slice(0, 200),
    snapshot: { fields: [{ key: 'tela', label: 'Tela', value: ref.module || ref.path }], filters },
  });
  if (!ref.api || !SUMMARIZE[ref.kind]) return generic(true);
  const res = await app.inject({ method: 'GET', url: `/api/v1${ref.api}`, headers: { cookie: req.headers.cookie ?? '', ...(clientIp(req) ? { 'x-real-ip': clientIp(req)! } : {}) } });
  if (res.statusCode !== 200) return generic(false);
  const sum = SUMMARIZE[ref.kind]!(res.json());
  return { kind: ref.kind, module: ref.module, entityId: ref.entityId, url: fullUrl, available: true, title: sum.title.slice(0, 200), snapshot: { status: sum.status, fields: clean(sum.fields), filters } };
}

/** Compara o snapshot guardado com o estado atual (o snapshot nunca é alterado). */
export function diffSnapshot(old: Snapshot, now: Snapshot) {
  const cur = new Map(now.fields.map((f) => [f.key, f.value]));
  const keys = new Set([...old.fields.map((f) => f.key), ...now.fields.map((f) => f.key)]);
  const label = new Map([...now.fields, ...old.fields].map((f) => [f.key, f.label]));
  const was = new Map(old.fields.map((f) => [f.key, f.value]));
  return [...keys].map((k) => ({ key: k, label: label.get(k) ?? k, before: was.get(k) ?? null, now: cur.get(k) ?? null })).filter((x) => x.before !== x.now);
}
