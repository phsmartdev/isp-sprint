import { and, eq, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';

export const SATISFACTION_WINDOW = 180;
type Rating = { kind: string; score: number; scale: number; respondent: string | null; stakeholderId?: string | null; respondedAt: string; createdAt?: Date };
export function satisfactionOf(rows: Rating[], today: string) {
  const cutoff = (days: number) => new Date(Date.parse(today + 'T12:00:00Z') - days * 86400000).toISOString().slice(0, 10);
  const summarize = (from: string, to: string) => {
    const latest = new Map<string, Rating>();
    for (const r of [...rows].sort((a,b) => b.respondedAt.localeCompare(a.respondedAt) || (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))) {
      const kind = r.kind.toLowerCase();
      if (r.respondedAt < from || r.respondedAt > to || !((kind === 'nps' && r.scale === 10 && r.score >= 0 && r.score <= 10) || (kind === 'csat' && r.scale === 5 && r.score >= 1 && r.score <= 5))) continue;
      const person = r.stakeholderId ?? ((r.respondent ?? '').toLowerCase().replace(/\s*\(pesquisa por link\)$/, '').trim() || 'sem identificação');
      const key = person + ':' + kind;
      if (!latest.has(key)) latest.set(key, r);
    }
    const ratings = [...latest.values()];
    const nps = ratings.filter(r => r.kind.toLowerCase() === 'nps');
    const csat = ratings.filter(r => r.kind.toLowerCase() === 'csat');
    const people = new Map<string, number[]>();
    for (const [key,r] of latest) {
      const person = key.slice(0,key.lastIndexOf(':'));
      const list = people.get(person) ?? [];
      list.push(r.scale === 5 ? (r.score-1)*25 : r.score*10);
      people.set(person,list);
    }
    const mean = (a: number[]) => a.length ? a.reduce((x,y)=>x+y,0)/a.length : null;
    const health = mean([...people.values()].map(a => mean(a)!));
    const avg = mean(csat.map(r=>r.score));
    return { last: health === null ? null : Math.round(health), nps: nps.length ? Math.round(100*(nps.filter(r=>r.score>=9).length-nps.filter(r=>r.score<=6).length)/nps.length) : null, csatAvg: avg === null ? null : Math.round(avg*10)/10, csatSatisfiedPct: csat.length ? Math.round(100*csat.filter(r=>r.score>=4).length/csat.length) : null, npsResponses: nps.length, csatResponses: csat.length, participants: people.size, lastAt: ratings.map(r=>r.respondedAt).sort().pop() ?? null, kind: ratings.length ? 'consolidada' : null };
  };
  const current = summarize(cutoff(SATISFACTION_WINDOW-1),today);
  return {...current, lastAt: current.lastAt ?? rows.filter(r=>r.respondedAt<=today&&['nps','csat'].includes(r.kind.toLowerCase())).map(r=>r.respondedAt).sort().pop() ?? null, previous: summarize(cutoff(SATISFACTION_WINDOW*2-1),cutoff(SATISFACTION_WINDOW)).last, windowDays: SATISFACTION_WINDOW};
}
export const isNegativeRating = (kind: string, score: number) => (kind.toLowerCase() === 'nps' && score <= 6) || (kind.toLowerCase() === 'csat' && score <= 2);

/** Uma tratativa por resposta, atribuída ao CSM ativo. Sem CSM, permanece sem responsável para revisão. */
export async function createSatisfactionFollowup(db: DbOrTx, tenantId: string, contactId: string, actorId: string | null, description: string) {
  const [a] = await db.select({csmId:s.csAccounts.csmId, name:s.contacts.name}).from(s.csAccounts).innerJoin(s.contacts,eq(s.contacts.id,s.csAccounts.contactId)).where(and(eq(s.csAccounts.tenantId,tenantId),eq(s.csAccounts.contactId,contactId),eq(s.contacts.tenantId,tenantId),isNull(s.contacts.deletedAt))).limit(1);
  if (!a?.csmId) return null;
  const [u] = await db.select({id:s.users.id}).from(s.users).where(and(eq(s.users.id,a.csmId),eq(s.users.tenantId,tenantId),eq(s.users.active,true))).limit(1);
  if (!u) return null;
  const due = new Date(Date.now()+48*3600000);
  const [task] = await db.insert(s.activities).values({tenantId, contactId, ownerId:u.id, createdBy:actorId, type:'ligacao', title:('Tratar insatisfação · '+a.name).slice(0,200), notes:description, priority:'alta', dueAt:due, csKind:'contato', csPlannedAt:due.toISOString().slice(0,10)}).returning({id:s.activities.id});
  return task?.id ?? null;
}
