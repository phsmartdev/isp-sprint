/**
 * Roda no build da Vercel: aplica as migrations no banco de DATABASE_URL e, se SEED_DEMO=true
 * e o banco ainda não tiver nenhuma empresa, cria a empresa fictícia de demonstração. Operação e KPIs fictícios
 * só com OPS_DEMO=true / KPI_DEMO=true.
 * Nunca apaga dados.
 */
import pg from 'pg';
import { runMigrations } from './db/migrate';
import { seed, SEED_PASSWORD } from './db/seed';
import { poolConfig } from './db/client';
import { recoverAccess, RECOVER_MESSAGES } from './db/recover';
import { createDb } from './db/client';
import { loadKpiDemo, tenantsWithoutKpis } from './services/kpiDemo';
import { demoAccountCards, loadOpsDemo, OPS_SOURCE, tenantsForOpsDemo } from './services/opsDemo';
import { consolidateAccountCards } from './services/customerSuccess';
import { sql } from 'drizzle-orm';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.warn('[setup] DATABASE_URL não definido: build segue sem preparar o banco. Configure a variável e faça novo deploy.');
    return;
  }
  // Deploys de prévia (branches) usam o mesmo banco da produção: não migram, para não quebrar a versão publicada.
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production' && process.env.MIGRATE_ON_PREVIEW !== 'true') {
    console.log(`[setup] deploy de ${process.env.VERCEL_ENV}: migrations não aplicadas (só em produção).`);
    return;
  }
  console.log('[setup] aplicando migrations…');
  await runMigrations(url);
  console.log('[setup] migrations aplicadas.');
  await seedDemo(url);
  await kpiDemo(url);
  await opsDemo(url);
  await csByAccount(url);
  await opportunityValues(url);
  await contractGlobalValues(url);
  const re = process.env.ADMIN_RESET_EMAIL, rp = process.env.ADMIN_RESET_PASSWORD;
  if (re && rp) {
    const r = await recoverAccess(url, re, rp);
    console.log(`[setup] recuperação de acesso (${re.trim().toLowerCase()}): ${RECOVER_MESSAGES[r]}`);
  }
}

/** Valor das oportunidades com produto sem preço: vem da decisão da viabilidade salva (26/11/2026). Idempotente. */
async function opportunityValues(url: string) {
  const { db, pool } = createDb(url);
  try {
    const { backfillOpportunityValues } = await import('./services/economics');
    console.log(`[setup] valor das oportunidades pela viabilidade: ${await backfillOpportunityValues(db)} atualizada(s).`);
  } catch (e) { console.warn('[setup] valor das oportunidades: não atualizado', (e as Error).message); } finally { await pool.end(); }
}

/**
 * Valor global do período (12/12/2026): correções de vigência feitas enquanto o global era calculado desde o início do
 * contrato somaram os períodos anteriores. Recalcula pelo prazo do período numa versão nova (versões são só INSERT).
 */
async function contractGlobalValues(url: string) {
  const { db, pool } = createDb(url);
  try {
    const { contractValuesFromItems } = await import('@isp/domain');
    const { newVersion } = await import('./services/contracts');
    const s = await import('./db/schema');
    const { eq } = await import('drizzle-orm');
    const rows = (await db.execute<{ id: string; total: string | null; term: number | null; items: unknown[] | null; by: string | null }>(sql`
      select c.id, v.total_cents total, v.term_months term, v.items, c.created_by by from contracts c
      join contract_versions v on v.contract_id = c.id and v.version = c.current_version
      where c.validated_at is not null and v.reason like 'Correção de lançamento da vigência%' and v.term_months > 0`)).rows;
    let n = 0;
    for (const r of rows) {
      const want = contractValuesFromItems((r.items ?? []) as never, r.term).totalCents;
      if (want == null || Number(r.total) === want) continue;
      await db.transaction(async (tx) => {
        const [c] = await tx.select().from(s.contracts).where(eq(s.contracts.id, r.id)).limit(1);
        if (c) await newVersion(tx, c, r.by, { totalCents: want }, 'edicao', 'Valor global recalculado pelo prazo do período (renovação não soma ao global)');
      });
      n++;
    }
    console.log(`[setup] valor global do período: ${n} contrato(s) recalculado(s).`);
  } catch (e) { console.error('[setup] valor global do período falhou:', (e as Error).message); }
  finally { await pool.end(); }
}

/** Indicadores principais de demonstração: só com KPI_DEMO=true (desligado por padrão: nunca recarrega dado fictício sozinho). */
async function kpiDemo(url: string) {
  if (process.env.KPI_DEMO !== 'true') return;
  const { db, pool } = createDb(url);
  try {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia' }).format(new Date());
    for (const t of await tenantsWithoutKpis(db)) {
      const r = await loadKpiDemo(db, t, today);
      console.log(`[setup] indicadores principais na empresa ${t}: ${r.created} ficha(s), ${r.entries} resultado(s) de demonstração.`);
    }
  } finally { await pool.end(); }
}

/**
 * Operação fictícia (jan/2025 até hoje) na empresa de demonstração: só com OPS_DEMO=true. Desligado por padrão — antes ela
 * voltava a cada deploy depois de "Limpar base" (05/11/2026: a base passa a ter só dados reais).
 */
async function opsDemo(url: string) {
  if (process.env.OPS_DEMO !== 'true') return;
  const { db, pool } = createDb(url);
  try {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia' }).format(new Date());
    for (const t of await tenantsForOpsDemo(db)) {
      const t0 = Date.now();
      const r = await loadOpsDemo(db, t, { today, scale: Number(process.env.OPS_DEMO_SCALE ?? 1) });
      console.log(`[setup] operação fictícia na empresa ${t} em ${Math.round((Date.now() - t0) / 1000)}s: ${r.opportunities ?? 0} negociações, ${r.contracts ?? 0} contratos, ${r.activities ?? 0} atividades.`);
    }
  } finally { await pool.end(); }
}

/** Sucesso do Cliente por conta: junta cards repetidos da mesma conta e cria os cards da operação fictícia que faltarem. */
async function csByAccount(url: string) {
  const { db, pool } = createDb(url);
  try {
    const ts = await db.execute<{ id: string }>(sql`select id from tenants`);
    for (const t of ts.rows) {
      const n = await consolidateAccountCards(db, t.id);
      if (n) console.log(`[setup] Sucesso do Cliente na empresa ${t.id}: ${n} card(s) repetido(s) juntado(s) no card da conta.`);
      const [demo] = (await db.execute<{ n: number }>(sql`select count(*)::int n from contacts where tenant_id = ${t.id} and source_system = ${OPS_SOURCE}`)).rows;
      if (demo?.n && process.env.OPS_DEMO === 'true') {
        const c = await demoAccountCards(db, t.id);
        if (c) console.log(`[setup] Sucesso do Cliente na empresa ${t.id}: ${c} card(s) de conta da operação fictícia.`);
      }
    }
  } finally { await pool.end(); }
}

async function seedDemo(url: string) {
  if (process.env.SEED_DEMO !== 'true') return;
  const pool = new pg.Pool(poolConfig(url, 1));
  const { rows } = await pool.query<{ n: number }>('select count(*)::int n from tenants');
  await pool.end();
  if (rows[0]!.n > 0) {
    console.log('[setup] banco já tem empresas; dados de demonstração não foram recriados.');
    return;
  }
  console.log('[setup] criando dados fictícios de demonstração…');
  await seed(url);
  console.log(`[setup] pronto. Usuários de demonstração com senha ${SEED_PASSWORD}.`);
}

main().catch((e) => {
  console.error('[setup] falhou:', e);
  process.exit(1);
});
