/**
 * Execuções do Data Import Engine em segundo plano (servidor próprio, ex.: a VM). A carga completa do RD Station leva horas
 * (120 chamadas por minuto): aqui ela anda sozinha, com a tela fechada, e retoma depois de um reinício do serviço.
 * A tela continua podendo chamar o passo: a trava por execução (stepRun) evita trabalho em dobro.
 * Na Vercel não roda (função sem processo contínuo): lá a tela é quem faz a execução andar.
 */
import { and, asc, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import type { DB } from '../db/client';
import * as s from '../db/schema';
import { stepRun } from './importEngine';

const BUDGET_MS = 25_000;
const IDLE_MS = 5_000;

export function importWorkerEnabled(env: NodeJS.ProcessEnv = process.env) {
  return !env.VERCEL && env.NODE_ENV !== 'test' && env.IMPORT_WORKER !== 'off';
}

/** Um ciclo: avança a próxima execução livre. Devolve se havia trabalho. */
export async function importWorkerTick(db: DB, budgetMs = BUDGET_MS): Promise<boolean> {
  const [run] = await db.select({ id: s.importRuns.id, tenantId: s.importRuns.tenantId, startedBy: s.importRuns.startedBy }).from(s.importRuns)
    .where(and(inArray(s.importRuns.status, ['na_fila', 'em_andamento']), or(isNull(s.importRuns.lockedUntil), lte(s.importRuns.lockedUntil, new Date()))))
    .orderBy(asc(s.importRuns.updatedAt)).limit(1);
  if (!run?.startedBy) return false;
  const r = await stepRun(db, run.tenantId, run.id, run.startedBy, budgetMs);
  // revezamento: a execução que acabou de andar vai para o fim da fila (uma travada não segura as outras)
  await db.update(s.importRuns).set({ updatedAt: new Date() }).where(eq(s.importRuns.id, run.id));
  // esperando o limite da API (429/backoff): não precisa girar em vazio
  return !r.busy && !('waiting' in r && r.waiting);
}

export function startImportWorker(db: DB, log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void }) {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  const loop = async () => {
    if (stopped) return;
    let busy = false;
    try { busy = await importWorkerTick(db); }
    catch (e) { log.error({ err: (e as Error).message }, 'importação em segundo plano: falha no passo'); }
    if (!stopped) timer = setTimeout(() => void loop(), busy ? 50 : IDLE_MS);
  };
  timer = setTimeout(() => void loop(), IDLE_MS);
  log.info({}, 'importação em segundo plano ligada');
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
