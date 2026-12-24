/**
 * Medição do orçamento com volume representativo (fase 6).
 *
 * Uso (na pasta apps/api, com o Postgres local):
 *   createdb -h localhost -U isp -T isp_sprint_test isp_sprint_bench   # cópia do banco de testes
 *   BENCH_DATABASE_URL=postgres://isp:isp@localhost:5432/isp_sprint_bench npx tsx bench/budgetVolume.ts [saida.json]
 *
 * Nunca aponte para o banco de produção: o script cria usuários e milhares de linhas marcadas com BENCH.
 * Mede, por rota: latência (p50, p95, máximo), consultas SQL por requisição e tamanho da resposta;
 * depois, requisições simultâneas e as consultas mais lentas.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import pg from 'pg';

const URL_DB = process.env.BENCH_DATABASE_URL ?? 'postgres://isp:isp@localhost:5432/isp_sprint_bench';
if (!/bench/.test(URL_DB)) throw new Error('Por segurança, o banco precisa ter "bench" no nome.');
process.env.TEST_DATABASE_URL = URL_DB;

// contador de consultas: tempo e texto de cada uma
type Q = { ms: number; text: string };
let log: Q[] = [];
const orig = pg.Pool.prototype.query as (...a: unknown[]) => unknown;
(pg.Pool.prototype as unknown as { query: unknown }).query = function (this: pg.Client, ...args: unknown[]) {
  const t0 = performance.now(), text = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string })?.text ?? '';
  const r = orig.apply(this, args) as Promise<unknown> | unknown;
  if (r && typeof (r as Promise<unknown>).then === 'function') (r as Promise<unknown>).then(() => log.push({ ms: performance.now() - t0, text }), () => log.push({ ms: performance.now() - t0, text }));
  return r;
};

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!; };
const r1 = (x: number) => Math.round(x * 10) / 10;

async function main() {
  const { makeApp, login } = await import('../test/helpers');
  const ctx = await makeApp(), carlos = await login(ctx.app, 'carlos@yepnet.test'), t = carlos.me.tenant.id;
  const one = async <T,>(q: string, p: unknown[] = []) => (await ctx.pool.query(q, p)).rows[0] as T;

  // pessoas: Diretoria (todos os centros) e Gestão (um centro)
  const mk = async (n: string, profile: string, extra: object) => {
    const email = `bench-${n}@yepnet.test`, ex = await one<{ id: string }>('select id from users where email=$1', [email]);
    if (!ex) { const u = (await carlos.post('/admin/users', { name: `Bench ${n}`, email, profile, ...extra })).json(); await ctx.pool.query('update users set must_change_password=false where email=$1', [email]).catch(() => {}); return login(ctx.app, email, u.temporaryPassword); }
    return null;
  };
  let dir = await mk('dir', 'diretoria', { sectorRole: 'diretoria', sectors: ['financeiro'] }), ger = await mk('ger', 'gerencia', { sectorRole: 'gestao' });
  const reuse = !dir || !ger;
  if (reuse) {
    // BENCH_REUSE: dados já gerados nesta cópia; entra com a senha do seed
    if (process.env.BENCH_REUSE !== '1') throw new Error('Use uma cópia nova do banco de testes, ou BENCH_REUSE=1 para medir de novo sobre os mesmos dados.');
    await ctx.pool.query(`update users set password_hash=(select password_hash from users where email='carlos@yepnet.test') where email in ('bench-dir@yepnet.test','bench-ger@yepnet.test')`);
    dir = await login(ctx.app, 'bench-dir@yepnet.test'); ger = await login(ctx.app, 'bench-ger@yepnet.test');
  }

  const params = { centers: Number(process.env.BENCH_CENTERS ?? 20), from: 2038, to: 2040, perLine: Number(process.env.BENCH_PER_LINE ?? 8) };
  const t0 = performance.now();
  if (!reuse) execFileSync('psql', [URL_DB, '-q', '-v', `tenant=${t}`, '-v', `dir=${dir.me.user.id}`, '-v', `centers=${params.centers}`, '-v', `years_from=${params.from}`, '-v', `years_to=${params.to}`, '-v', `per_line=${params.perLine}`, '-f', new URL('./seed-volume.sql', import.meta.url).pathname], { stdio: 'inherit' });
  const seedS = (performance.now() - t0) / 1000;
  if (!reuse) await ctx.pool.query(`update cost_centers set owner_ids = array_append(owner_ids, $1) where tenant_id=$2 and code='BENCH01'`, [ger.me.user.id, t]);
  const dataset = await one<Record<string, string>>(`select
    (select count(*) from cost_centers where tenant_id=$1) centros, (select count(*) from budget_lines where tenant_id=$1) lancamentos,
    (select count(*) from budget_expenses where tenant_id=$1) despesas, (select count(*) from budget_documents where tenant_id=$1) documentos,
    (select count(*) from budget_payments where tenant_id=$1) pagamentos, (select count(*) from budget_events where tenant_id=$1) auditoria,
    pg_size_pretty(pg_database_size(current_database())) banco`, [t]);

  const Y = params.to, routes = [
    `/budget/painel?year=${Y}&quarter=4`, `/budget/central?year=${Y}`, `/budget/quarter?year=${Y}&quarter=4`, `/budget/movements?year=${Y}&quarter=4`,
    `/budget/evidences?year=${Y}&quarter=4&pageSize=50`, `/budget/closings/${Y}-11`, `/budget/closings?year=${Y}`, `/budget/report?year=${Y}`, `/budget/projection?year=${Y}`,
    `/budget/governanca?year=${Y}`, `/budget/events?limit=100`, `/budget/purchases`, `/budget/revisions?year=${Y}`,
  ];
  const RUNS = Number(process.env.BENCH_RUNS ?? 10), results: Record<string, unknown>[] = [];
  for (const [who, c] of [['Diretoria', dir], ['Gestão (1 centro)', ger]] as const) for (const url of routes) {
    const w0 = performance.now(); await c.get(url); console.error(`${who} ${url}: ${Math.round(performance.now() - w0)} ms`);
    await c.get(url); // aquecimento
    const ms: number[] = [], qs: number[] = []; let bytes = 0, status = 0;
    for (let i = 0; i < RUNS; i++) { log = []; const a = performance.now(), r = await c.get(url); ms.push(performance.now() - a); await new Promise((res) => setImmediate(res)); qs.push(log.length); bytes = r.rawPayload.length; status = r.statusCode; }
    results.push({ perfil: who, rota: url.split('?')[0], status, p50: r1(pct(ms, 50)), p95: r1(pct(ms, 95)), max: r1(Math.max(...ms)), consultas: Math.round(qs.reduce((a, b) => a + b, 0) / qs.length), kb: r1(bytes / 1024) });
  }

  // simultâneas: 10 pessoas abrindo o painel e a central ao mesmo tempo, 3 rodadas
  const conc: number[] = [];
  for (let k = 0; k < 3; k++) { const ps = Array.from({ length: 10 }, (_, i) => { const a = performance.now(); return dir!.get(i % 2 ? `/budget/central?year=${Y}` : `/budget/painel?year=${Y}&quarter=4`).then(() => conc.push(performance.now() - a)); }); await Promise.all(ps); }

  // consultas mais lentas numa rodada de cada rota (Diretoria)
  log = []; for (const url of routes) await dir.get(url); await new Promise((res) => setTimeout(res, 50));
  const slow = [...log].sort((a, b) => b.ms - a.ms).slice(0, 8).map((q) => ({ ms: r1(q.ms), sql: q.text.replace(/\s+/g, ' ').slice(0, 180) }));

  const out = { quando: new Date().toISOString(), ambiente: { node: process.version, cpus: (await import('node:os')).cpus().length, memoriaGB: r1((await import('node:os')).totalmem() / 2 ** 30), postgres: (await one<{ v: string }>('show server_version')).v }, parametros: params, carga_s: r1(seedS), dataset, rotas: results, simultaneas: { n: conc.length, p50: r1(pct(conc, 50)), p95: r1(pct(conc, 95)), max: r1(Math.max(...conc)) }, memoriaMB: r1(process.memoryUsage().rss / 2 ** 20), maisLentas: slow };
  const file = process.argv[2]; if (file) writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  (pg.Pool.prototype as unknown as { query: unknown }).query = orig;
  await ctx.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
