/**
 * E-mail do planejamento da Sprint dos quadros de departamento (29/12/2026): depois de abrir a Sprint, a liderança
 * envia aos envolvidos (responsáveis, participantes, liderança e diretoria do time) o plano comprometido com os
 * detalhes estratégicos: objetivo, capacidade × compromisso, distribuição 70/20/10 contra a diretriz, pontos de
 * atenção (sobrecarga, desvio, justificativa) e as entregas por pessoa. Nada sai sem a liderança clicar em Enviar.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { BOARD_LABELS, CAPACITY_CATEGORIES, CAPACITY_CATEGORY_LABELS, DEFAULT_MKT_SPRINT_PACT, DEFAULT_SPRINT_PACT, periodLastWorkday, MKT_ALLOCATION_LABELS, MKT_ALLOCATION_TARGET, MKT_ALLOCATIONS, MKT_PRIORITY_LABELS, type BoardKey, type MktAllocation, type MktPriority, type CapacityCategory, type SprintPactTemplate } from '@isp/domain';
import { renderTemplate } from '@isp/shared';
import type { DbOrTx } from '../db/client';
import type { Config } from '../config';
import * as s from '../db/schema';
import { EMAIL_COLORS as C, brandMailHtml, brandedTextHtml, emailEsc, emailMetrics } from './emailBrand';
import { publicLink } from './alerts';

type SnapItem = { id: string; title: string; ownerId: string; ownerName: string; minutes: number; category: CapacityCategory; dueAt: string | null; opportunityId: string | null; protected?: boolean };
export type Snapshot = {
  items: SnapItem[]; people: { userId: string; name: string; netMinutes: number | null }[]; totalNetMinutes: number;
  distribution: Record<CapacityCategory, number>; deviationPp: number; overload: { name: string; net: number | null; committed: number }[]; justification: string | null;
};
export type Recipient = { userId: string; name: string; email: string; roles: string[] };

const hours = (m: number) => `${(Math.round((m / 60) * 10) / 10).toLocaleString('pt-BR')} h`;
const br = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const ROLE_ORDER = ['Diretoria', 'Gestão', 'Liderança', 'Responsável por entrega', 'Participante', 'Abriu a Sprint'];

/** Destinatários do pacto: responsáveis, quem acompanha, diretoria e gestão da empresa, liderança e diretoria das equipes do quadro e quem abriu. */
export async function pactRecipients(db: DbOrTx, tenantId: string, o: { owners: string[]; watchers: string[]; teamIds: string[]; openedBy: string | null; leads?: string[] }): Promise<Recipient[]> {
  const roles = new Map<string, Set<string>>();
  const add = (u: string | null | undefined, r: string) => { if (!u) return; if (!roles.has(u)) roles.set(u, new Set()); roles.get(u)!.add(r); };
  o.owners.forEach((u) => add(u, 'Responsável por entrega'));
  o.watchers.forEach((u) => add(u, 'Participante'));
  (o.leads ?? []).forEach((u) => add(u, 'Liderança'));
  if (o.teamIds.length) {
    const [teams, leads] = await Promise.all([
      db.select({ managerIds: s.teams.managerIds, directorIds: s.teams.directorIds }).from(s.teams).where(and(inArray(s.teams.id, o.teamIds), isNull(s.teams.deletedAt))),
      db.select({ userId: s.teamMemberships.userId }).from(s.teamMemberships).where(and(inArray(s.teamMemberships.teamId, o.teamIds), eq(s.teamMemberships.isLead, true))),
    ]);
    teams.forEach((t) => { t.directorIds.forEach((u) => add(u, 'Diretoria')); t.managerIds.forEach((u) => add(u, 'Liderança')); });
    leads.forEach((l) => add(l.userId, 'Liderança'));
  }
  // diretoria e gestão da empresa (perfis Diretoria e Gerência) recebem sempre, em qualquer quadro
  const mgmt = await db.select({ userId: s.userRoles.userId, key: s.roles.key }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId))
    .where(and(eq(s.roles.tenantId, tenantId), inArray(s.roles.key, ['diretoria', 'gerencia'])));
  mgmt.forEach((m) => add(m.userId, m.key === 'diretoria' ? 'Diretoria' : 'Gestão'));
  add(o.openedBy, 'Abriu a Sprint');
  if (!roles.size) return [];
  const users = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users)
    .where(and(eq(s.users.tenantId, tenantId), inArray(s.users.id, [...roles.keys()]), eq(s.users.active, true)));
  const rank = (r: string[]) => Math.min(...r.map((x) => ROLE_ORDER.indexOf(x)));
  return users.filter((u) => u.email).map((u) => ({ userId: u.id, name: u.name, email: u.email, roles: [...roles.get(u.id)!].sort((a, b) => ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b)) }))
    .sort((a, b) => rank(a.roles) - rank(b.roles) || a.name.localeCompare(b.name, 'pt-BR'));
}

/** Quem recebe por padrão na Sprint de departamento. */
export async function sprintRecipients(db: DbOrTx, tenantId: string, teamIds: string[], snap: Snapshot, openedBy: string | null): Promise<Recipient[]> {
  const ids = snap.items.map((i) => i.id);
  const watchers = ids.length ? (await db.select({ participants: s.activities.participants }).from(s.activities).where(inArray(s.activities.id, ids))).flatMap((a) => a.participants) : [];
  return pactRecipients(db, tenantId, { owners: snap.items.map((i) => i.ownerId), watchers, teamIds, openedBy });
}

const th = (t: string, align = 'left') => `<th align="${align}" style="padding:8px 10px;border-bottom:2px solid ${C.line};font-size:12px;font-weight:700;color:${C.muted};text-transform:uppercase;letter-spacing:.04em">${emailEsc(t)}</th>`;
const td = (html: string, align = 'left', extra = '') => `<td align="${align}" valign="top" style="padding:8px 10px;border-bottom:1px solid ${C.line};font-size:14px;color:${C.text};${extra}">${html}</td>`;
const h2 = (t: string) => `<h2 style="margin:26px 0 10px;font-size:17px;font-weight:700;color:${C.ink}">${emailEsc(t)}</h2>`;
const table = (head: string, rows: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 8px"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;

export const defaultPact = (board: BoardKey) => (board === 'marketing' ? DEFAULT_MKT_SPRINT_PACT : DEFAULT_SPRINT_PACT);

/** Modelo vigente do pacto no quadro (ou o padrão). */
export async function activePact(db: DbOrTx, tenantId: string, board: BoardKey) {
  const [row] = await db.select({ template: s.sprintPactTemplates.template, createdAt: s.sprintPactTemplates.createdAt, by: s.users.name }).from(s.sprintPactTemplates)
    .leftJoin(s.users, eq(s.users.id, s.sprintPactTemplates.createdBy))
    .where(and(eq(s.sprintPactTemplates.tenantId, tenantId), eq(s.sprintPactTemplates.boardKey, board))).orderBy(desc(s.sprintPactTemplates.createdAt)).limit(1);
  const def = defaultPact(board);
  return row ? { template: { ...def, ...row.template, secoes: { ...def.secoes, ...row.template.secoes } }, isDefault: false, updatedAt: row.createdAt, updatedBy: row.by } : { template: def, isDefault: true, updatedAt: null, updatedBy: null };
}

/** Dados fictícios para a prévia do modelo quando ainda não há Sprint aberta. */
export const SAMPLE_PACT_SNAPSHOT: Snapshot = {
  items: [
    { id: 's1', title: 'Proposta para o condomínio Jardins (exemplo)', ownerId: 'p1', ownerName: 'Pessoa A', minutes: 300, category: 'comercial', dueAt: null, opportunityId: null },
    { id: 's2', title: 'Visita técnica ao cliente (exemplo)', ownerId: 'p2', ownerName: 'Pessoa B', minutes: 240, category: 'comercial', dueAt: null, opportunityId: null },
    { id: 's3', title: 'Atualizar o playbook (exemplo)', ownerId: 'p1', ownerName: 'Pessoa A', minutes: 120, category: 'interno', dueAt: null, opportunityId: null },
    { id: 's4', title: 'Testar abordagem nova (exemplo)', ownerId: 'p2', ownerName: 'Pessoa B', minutes: 60, category: 'hipotese', dueAt: null, opportunityId: null },
  ],
  people: [{ userId: 'p1', name: 'Pessoa A', netMinutes: 480 }, { userId: 'p2', name: 'Pessoa B', netMinutes: 480 }],
  totalNetMinutes: 960, distribution: { comercial: 540, interno: 120, hipotese: 60 }, deviationPp: 5, overload: [], justification: null,
};

const textBlock = (raw: string) => brandedTextHtml(raw);

/** Monta o pacto (assunto, HTML e texto) a partir do modelo e da fotografia do plano comprometido ao abrir. */
export function sprintPlanEmail(o: {
  config: Config; board: BoardKey; weekStart: string; periodDays?: number; objective: string | null; openedByName: string; snapshot: Snapshot;
  policy: Record<CapacityCategory, number>; note: string | null; senderName: string; inline?: boolean;
  /** negociações abertas ligadas às entregas: quanto do funil a semana destrava */
  pipeline?: { count: number; valueCents: number } | null;
  template?: SprintPactTemplate;
}) {
  const tpl = o.template ?? DEFAULT_SPRINT_PACT;
  const sn = o.snapshot;
  const label = BOARD_LABELS[o.board];
  const start = br(o.weekStart), end = br(periodLastWorkday(o.weekStart, o.periodDays ?? 7));
  const total = sn.items.reduce((t, i) => t + i.minutes, 0);
  const occupancy = sn.totalNetMinutes ? Math.round((total / sn.totalNetMinutes) * 100) : null;
  const link = publicLink(o.config, `/quadro/${o.board}`);
  const money = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  const vars: Record<string, string> = {
    quadro: label, inicio: start, fim: end, objetivo: o.objective ?? 'sem objetivo registrado', entregas: String(sn.items.length), horas: hours(total),
    capacidade: sn.totalNetMinutes ? hours(sn.totalNetMinutes) : 'não cadastrada', ocupacao: occupancy === null ? 'sem capacidade cadastrada' : `${occupancy}%`,
    valor_negociacoes: o.pipeline?.count ? money(o.pipeline.valueCents) : 'nenhuma negociação ligada', abriu: o.openedByName, remetente: o.senderName,
  };
  const subject = renderTemplate(tpl.assunto, vars).replace(/\s+/g, ' ').trim() || `Sprint ${label}`;

  // pontos de atenção: o que a diretoria precisa saber antes de cobrar o resultado
  const attention: string[] = [];
  if (sn.overload.length) attention.push(`Sobrecarga: ${sn.overload.map((p) => `${p.name} (${hours(p.committed)}${p.net === null ? ', sem jornada cadastrada' : ` para ${hours(p.net)} disponíveis`})`).join('; ')}.`);
  if (sn.deviationPp > 10) attention.push(`Distribuição ${sn.deviationPp.toLocaleString('pt-BR')} p.p. fora da diretriz 70/20/10.`);
  if (sn.justification) attention.push(`Justificativa registrada ao abrir: ${sn.justification}`);
  const noDue = sn.items.filter((i) => !i.dueAt).length;
  if (noDue) attention.push(`${noDue} entrega(s) sem prazo definido.`);
  const prot = sn.items.filter((i) => i.protected).length;
  if (prot) attention.push(`${prot} compromisso(s) protegido(s): não saem da Sprint sem decisão da liderança.`);

  const metrics = emailMetrics([
    { label: 'entregas comprometidas', value: sn.items.length },
    { label: 'horas comprometidas', value: hours(total) },
    { label: occupancy === null ? 'capacidade não cadastrada' : `da capacidade (${hours(sn.totalNetMinutes)})`, value: occupancy === null ? '—' : `${occupancy}%`, tone: occupancy !== null && occupancy > 100 ? 'danger' : occupancy !== null && occupancy > 90 ? 'warning' : 'neutral' },
  ]) + (o.pipeline && o.pipeline.count ? `<p style="margin:-8px 0 20px;font-size:14px;color:${C.text}"><b style="color:${C.ink}">${money(o.pipeline.valueCents)}</b> em ${o.pipeline.count} negociação(ões) em aberto ligada(s) às entregas desta semana.</p>` : '');

  const distRows = CAPACITY_CATEGORIES.map((c) => {
    const m = sn.distribution[c] ?? 0;
    const pct = total ? Math.round((m / total) * 100) : 0;
    const target = Math.round((o.policy[c] ?? 0) / 100);
    const off = Math.abs(pct - target) > 10;
    return `<tr>${td(emailEsc(CAPACITY_CATEGORY_LABELS[c]))}${td(hours(m), 'right')}${td(`<b style="color:${off ? C.warning : C.ink}">${pct}%</b>`, 'right')}${td(`${target}%`, 'right')}</tr>`;
  }).join('');

  const people = sn.people.map((p) => {
    const mine = sn.items.filter((i) => i.ownerId === p.userId);
    const m = mine.reduce((t, i) => t + i.minutes, 0);
    const over = p.netMinutes === null ? m > 0 : m > p.netMinutes;
    return mine.length || p.netMinutes ? `<tr>${td(emailEsc(p.name))}${td(String(mine.length), 'right')}${td(hours(m), 'right')}${td(p.netMinutes === null ? 'sem jornada' : hours(p.netMinutes), 'right')}${td(over ? `<b style="color:${C.danger}">Acima</b>` : 'Dentro', 'left')}</tr>` : '';
  }).join('');

  // compromissos individuais: a frase do modelo e as entregas de cada pessoa
  const owners = [...new Map(sn.items.map((i) => [i.ownerId, i.ownerName])).entries()];
  const pledges = owners.map(([id, name]) => {
    const mine = sn.items.filter((i) => i.ownerId === id);
    const dues = mine.map((i) => i.dueAt?.slice(0, 10)).filter((d): d is string => !!d).sort();
    const pv = { ...vars, pessoa: name, 'pessoa.entregas': String(mine.length), 'pessoa.horas': hours(mine.reduce((t, i) => t + i.minutes, 0)), 'pessoa.prazo_final': dues.length ? br(dues[dues.length - 1]!) : end };
    const sentence = renderTemplate(tpl.compromissoPessoa, pv).trim();
    const list = tpl.secoes.entregas ? table(th('Entrega') + th('Frente') + th('Prazo', 'right') + th('Esforço', 'right'), mine.map((i) => `<tr>${td(`${emailEsc(i.title)}${i.protected ? ` <span style="font-size:11px;font-weight:700;color:${C.primary}">PROTEGIDO</span>` : ''}`)}${td(emailEsc(CAPACITY_CATEGORY_LABELS[i.category] ?? i.category), 'left', `font-size:12px;color:${C.muted}`)}${td(i.dueAt ? br(i.dueAt) : `<span style="color:${C.warning}">sem prazo</span>`, 'right', 'white-space:nowrap')}${td(hours(i.minutes), 'right', 'white-space:nowrap')}</tr>`).join('')) : '';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px"><tr><td style="border:1px solid ${C.line};padding:14px 16px">
<p style="margin:0 0 4px;font-size:15px;font-weight:700;color:${C.ink}">${emailEsc(name)}</p>
${sentence ? `<p style="margin:0 0 10px;font-size:14px;font-style:italic;color:${C.text}">“${emailEsc(sentence)}”</p>` : ''}${list}</td></tr></table>`;
  }).join('');

  const objective = o.objective ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px"><tr><td style="border-left:4px solid ${C.primary};background:${C.soft};padding:12px 16px"><p style="margin:0 0 4px;font-size:12px;font-weight:700;color:${C.primary};text-transform:uppercase;letter-spacing:.04em">Objetivo da semana</p><p style="margin:0;font-size:16px;font-weight:600;color:${C.ink}">${emailEsc(o.objective)}</p></td></tr></table>` : '';
  const note = o.note ? `<p style="margin:0 0 18px;padding:12px 16px;border:1px solid ${C.line}"><b>Recado de ${emailEsc(o.senderName)}:</b><br>${emailEsc(o.note).replace(/\n/g, '<br>')}</p>` : '';
  const teamPledge = renderTemplate(tpl.compromissoTime, vars).trim();
  const pledgeBox = teamPledge ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px"><tr><td style="border:2px solid ${C.ink};padding:16px 18px"><p style="margin:0 0 8px;font-size:12px;font-weight:700;color:${C.ink};text-transform:uppercase;letter-spacing:.06em">Nosso compromisso</p>${textBlock(teamPledge)}</td></tr></table>` : '';
  const att = attention.length
    ? `${h2('Pontos de atenção')}<ul style="margin:0 0 8px;padding-left:20px">${attention.map((a) => `<li style="margin:0 0 6px;color:${C.text}">${emailEsc(a)}</li>`).join('')}</ul>`
    : `${h2('Pontos de atenção')}<p style="margin:0 0 8px">Nenhum: capacidade respeitada e distribuição dentro da diretriz.</p>`;

  const bodyHtml = [
    textBlock(renderTemplate(tpl.abertura, vars)), objective, note, pledgeBox, metrics,
    h2('Compromissos individuais'), pledges || `<p style="margin:0 0 8px">Nenhuma entrega comprometida.</p>`,
    tpl.secoes.distribuicao ? h2('Distribuição do esforço (diretriz 70/20/10)') + table(th('Frente') + th('Horas', 'right') + th('Planejado', 'right') + th('Diretriz', 'right'), distRows) : '',
    tpl.secoes.atencao ? att : '',
    tpl.secoes.capacidade && people ? h2('Capacidade por pessoa') + table(th('Pessoa') + th('Entregas', 'right') + th('Comprometido', 'right') + th('Disponível', 'right') + th('Situação'), people) : '',
    `<div style="margin-top:24px">${textBlock(renderTemplate(tpl.encerramento, vars))}</div>`,
    `<p style="margin:8px 0 14px;font-size:12px;color:${C.muted}">O plano original fica registrado no RevOps. Mudanças durante a semana (fura-fila, retiradas) e o resultado no encerramento ficam no histórico da Sprint.</p>`,
  ].join('');

  const html = brandMailHtml({ audience: 'interno', module: 'Pacto de compromisso', subject, title: `Sprint ${label}: ${start} a ${end}`, preheader: o.objective ? `Objetivo: ${o.objective}` : `${sn.items.length} entregas, ${hours(total)} comprometidas`, bodyHtml, cta: { label: 'Ver a Sprint no RevOps', href: link }, inline: o.inline });

  const text = [
    renderTemplate(tpl.abertura, vars),
    o.objective ? `Objetivo: ${o.objective}` : '', o.note ? `Recado de ${o.senderName}: ${o.note}` : '',
    teamPledge ? `NOSSO COMPROMISSO\n${teamPledge}` : '',
    `${sn.items.length} entregas · ${hours(total)} comprometidas${occupancy === null ? '' : ` · ${occupancy}% da capacidade (${hours(sn.totalNetMinutes)})`}`,
    `COMPROMISSOS INDIVIDUAIS\n${owners.map(([id, name]) => { const mine = sn.items.filter((i) => i.ownerId === id); return `${name}\n${mine.map((i) => `- ${i.title} · ${i.dueAt ? br(i.dueAt) : 'sem prazo'} · ${hours(i.minutes)}`).join('\n')}`; }).join('\n\n')}`,
    tpl.secoes.atencao ? (attention.length ? `Pontos de atenção:\n${attention.map((a) => `- ${a}`).join('\n')}` : 'Pontos de atenção: nenhum.') : '',
    renderTemplate(tpl.encerramento, vars),
    `Ver no RevOps: ${link}`,
  ].filter(Boolean).join('\n\n');

  return { subject, html, text };
}

// ------------------------------------------------------------------ Marketing: Sprint quinzenal (entregas, prazos e investimento, sem horas)
export type MktPactCard = { id: string; code: number; title: string; ownerId: string; ownerName: string; dueOn: string | null; priority: string; allocation: string | null; budgetCents: number | null; giftCents: number; furaFila: boolean };

/** Dados fictícios para a prévia do modelo do Marketing sem Sprint aberta. */
export const SAMPLE_MKT_CARDS: MktPactCard[] = [
  { id: 'm1', code: 101, title: 'Campanha de condomínios (exemplo)', ownerId: 'p1', ownerName: 'Pessoa A', dueOn: null, priority: 'alta', allocation: 'comercial', budgetCents: 150000, giftCents: 0, furaFila: false },
  { id: 'm2', code: 102, title: 'Arte para o evento do parceiro (exemplo)', ownerId: 'p2', ownerName: 'Pessoa B', dueOn: null, priority: 'media', allocation: 'interdepartamental', budgetCents: null, giftCents: 30000, furaFila: false },
  { id: 'm3', code: 103, title: 'Teste de anúncio novo (exemplo)', ownerId: 'p1', ownerName: 'Pessoa A', dueOn: null, priority: 'baixa', allocation: 'testes', budgetCents: 20000, giftCents: 0, furaFila: false },
];

export function mktPactEmail(o: {
  config: Config; startOn: string; endOn: string; name: string; objective: string | null; openedByName: string; cards: MktPactCard[];
  note: string | null; senderName: string; inline?: boolean; template?: SprintPactTemplate;
}) {
  const tpl = o.template ?? DEFAULT_MKT_SPRINT_PACT;
  const start = br(o.startOn), end = br(o.endOn);
  const link = publicLink(o.config, '/marketing/quadro');
  const money = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  const invest = o.cards.reduce((t, c) => t + (c.budgetCents ?? 0) + c.giftCents, 0);
  const high = o.cards.filter((c) => c.priority === 'alta').length;
  const vars: Record<string, string> = {
    quadro: 'Marketing', inicio: start, fim: end, objetivo: o.objective ?? 'sem objetivo registrado', entregas: String(o.cards.length),
    investimento: invest ? money(invest) : 'sem investimento previsto', prioridade_alta: String(high), abriu: o.openedByName, remetente: o.senderName,
  };
  const subject = renderTemplate(tpl.assunto, vars).replace(/\s+/g, ' ').trim() || `Sprint de Marketing`;

  const attention: string[] = [];
  const noAlloc = o.cards.filter((c) => !c.allocation).length;
  if (noAlloc) attention.push(`${noAlloc} entrega(s) sem frente 70/20/10 definida.`);
  const total = o.cards.length;
  const dev = total ? Math.max(...MKT_ALLOCATIONS.map((a) => Math.abs((o.cards.filter((c) => c.allocation === a).length / total) * 100 - MKT_ALLOCATION_TARGET[a]))) : 0;
  if (dev > 10) attention.push(`Distribuição ${Math.round(dev)} p.p. fora da diretriz 70/20/10.`);
  const byOwner = new Map<string, number>(); o.cards.forEach((c) => byOwner.set(c.ownerName, (byOwner.get(c.ownerName) ?? 0) + 1));
  const heavy = [...byOwner.entries()].filter(([, n]) => total >= 4 && n / total > 0.5);
  if (heavy.length) attention.push(`Concentração: ${heavy.map(([n, k]) => `${n} com ${k} de ${total} entregas`).join('; ')}.`);
  if (high > Math.ceil(total / 2) && total >= 4) attention.push(`${high} de ${total} entregas estão em prioridade alta: vale confirmar o que vem primeiro.`);

  const metrics = emailMetrics([
    { label: 'entregas na quinzena', value: total },
    { label: 'de prioridade alta', value: high, tone: high ? 'warning' : 'neutral' },
    { label: 'investimento previsto', value: invest ? money(invest) : '—' },
  ]);
  const distRows = MKT_ALLOCATIONS.map((a) => {
    const n = o.cards.filter((c) => c.allocation === a).length;
    const pct = total ? Math.round((n / total) * 100) : 0;
    const off = Math.abs(pct - MKT_ALLOCATION_TARGET[a]) > 10;
    return `<tr>${td(emailEsc(MKT_ALLOCATION_LABELS[a]))}${td(String(n), 'right')}${td(`<b style="color:${off ? C.warning : C.ink}">${pct}%</b>`, 'right')}${td(`${MKT_ALLOCATION_TARGET[a]}%`, 'right')}</tr>`;
  }).join('') + (noAlloc ? `<tr>${td('Sem frente definida')}${td(String(noAlloc), 'right')}${td(`${Math.round((noAlloc / total) * 100)}%`, 'right')}${td('—', 'right')}</tr>` : '');

  const owners = [...new Map(o.cards.map((c) => [c.ownerId, c.ownerName])).entries()];
  const pledges = owners.map(([id, name]) => {
    const mine = o.cards.filter((c) => c.ownerId === id);
    const dues = mine.map((c) => c.dueOn).filter((d): d is string => !!d).sort();
    const pv = { ...vars, pessoa: name, 'pessoa.entregas': String(mine.length), 'pessoa.prazo_final': dues.length ? br(dues[dues.length - 1]!) : end };
    const sentence = renderTemplate(tpl.compromissoPessoa, pv).trim();
    const list = tpl.secoes.entregas ? table(th('Entrega') + th('Frente') + th('Prioridade') + th('Prazo', 'right'), mine.map((c) => `<tr>${td(`<span style="color:${C.muted}">MKT-${c.code}</span> ${emailEsc(c.title)}`)}${td(emailEsc(c.allocation ? MKT_ALLOCATION_LABELS[c.allocation as MktAllocation] ?? c.allocation : '—'), 'left', `font-size:12px;color:${C.muted}`)}${td(c.priority === 'alta' ? `<b style="color:${C.warning}">Alta</b>` : emailEsc(MKT_PRIORITY_LABELS[c.priority as MktPriority] ?? c.priority))}${td(c.dueOn ? br(c.dueOn) : `<span style="color:${C.warning}">sem prazo</span>`, 'right', 'white-space:nowrap')}</tr>`).join('')) : '';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px"><tr><td style="border:1px solid ${C.line};padding:14px 16px">
<p style="margin:0 0 4px;font-size:15px;font-weight:700;color:${C.ink}">${emailEsc(name)}</p>
${sentence ? `<p style="margin:0 0 10px;font-size:14px;font-style:italic;color:${C.text}">“${emailEsc(sentence)}”</p>` : ''}${list}</td></tr></table>`;
  }).join('');

  const objective = o.objective ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px"><tr><td style="border-left:4px solid ${C.primary};background:${C.soft};padding:12px 16px"><p style="margin:0 0 4px;font-size:12px;font-weight:700;color:${C.primary};text-transform:uppercase;letter-spacing:.04em">Objetivo da quinzena</p><p style="margin:0;font-size:16px;font-weight:600;color:${C.ink}">${emailEsc(o.objective)}</p></td></tr></table>` : '';
  const note = o.note ? `<p style="margin:0 0 18px;padding:12px 16px;border:1px solid ${C.line}"><b>Recado de ${emailEsc(o.senderName)}:</b><br>${emailEsc(o.note).replace(/\n/g, '<br>')}</p>` : '';
  const teamPledge = renderTemplate(tpl.compromissoTime, vars).trim();
  const pledgeBox = teamPledge ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px"><tr><td style="border:2px solid ${C.ink};padding:16px 18px"><p style="margin:0 0 8px;font-size:12px;font-weight:700;color:${C.ink};text-transform:uppercase;letter-spacing:.06em">Nosso compromisso</p>${textBlock(teamPledge)}</td></tr></table>` : '';
  const att = `${h2('Pontos de atenção')}${attention.length ? `<ul style="margin:0 0 8px;padding-left:20px">${attention.map((a) => `<li style="margin:0 0 6px;color:${C.text}">${emailEsc(a)}</li>`).join('')}</ul>` : '<p style="margin:0 0 8px">Nenhum: frentes definidas e distribuição dentro da diretriz.</p>'}`;

  const bodyHtml = [
    textBlock(renderTemplate(tpl.abertura, vars)), objective, note, pledgeBox, metrics,
    h2('Compromissos individuais'), pledges || '<p style="margin:0 0 8px">Nenhuma entrega na Sprint.</p>',
    tpl.secoes.distribuicao ? h2('Distribuição das entregas (diretriz 70/20/10)') + table(th('Frente') + th('Entregas', 'right') + th('Planejado', 'right') + th('Diretriz', 'right'), distRows) : '',
    tpl.secoes.atencao ? att : '',
    `<div style="margin-top:24px">${textBlock(renderTemplate(tpl.encerramento, vars))}</div>`,
    `<p style="margin:8px 0 14px;font-size:12px;color:${C.muted}">Com a Sprint aberta, o escopo está fechado: o que chegar entra por fura-fila, com aprovação da liderança. O resultado e os destaques ficam no encerramento.</p>`,
  ].join('');
  const html = brandMailHtml({ audience: 'interno', module: 'Pacto de compromisso', subject, title: `Sprint de Marketing: ${start} a ${end}`, preheader: o.objective ? `Objetivo: ${o.objective}` : `${total} entregas na quinzena`, bodyHtml, cta: { label: 'Ver o quadro do Marketing', href: link }, inline: o.inline });
  const text = [
    renderTemplate(tpl.abertura, vars), o.objective ? `Objetivo: ${o.objective}` : '', o.note ? `Recado de ${o.senderName}: ${o.note}` : '',
    teamPledge ? `NOSSO COMPROMISSO\n${teamPledge}` : '',
    `COMPROMISSOS INDIVIDUAIS\n${owners.map(([id, name]) => `${name}\n${o.cards.filter((c) => c.ownerId === id).map((c) => `- MKT-${c.code} ${c.title} · ${c.dueOn ? br(c.dueOn) : 'sem prazo'}`).join('\n')}`).join('\n\n')}`,
    tpl.secoes.atencao ? (attention.length ? `Pontos de atenção:\n${attention.map((a) => `- ${a}`).join('\n')}` : 'Pontos de atenção: nenhum.') : '',
    renderTemplate(tpl.encerramento, vars), `Ver no RevOps: ${link}`,
  ].filter(Boolean).join('\n\n');
  return { subject, html, text };
}
