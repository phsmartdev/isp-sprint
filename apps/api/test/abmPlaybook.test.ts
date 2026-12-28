/** Playbook ABM BKT: criado uma vez pelo sistema na Central de Playbooks, conteúdo válido, capítulos e simulações. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { contentErrors } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import { abmPlaybookContent, ensureAbmPlaybook } from '../src/services/abmPlaybook';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client, lucas: Client;
beforeAll(async () => { ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); lucas = await login(ctx.app, 'lucas@yepnet.test'); });
afterAll(async () => { await ctx.close(); });

describe('Playbook ABM BKT', () => {
  it('conteúdo válido: capítulos e as oito simulações', () => {
    const c = abmPlaybookContent();
    expect(contentErrors(c)).toEqual([]);
    expect(c.blocks.filter((b) => b.type === 'heading' && b.level === 1).length).toBe(10);
    expect(c.blocks.filter((b) => b.type === 'abm_interactive').map((b) => (b as { widget: string }).widget).sort()).toEqual(['canais', 'canvas', 'funil', 'orcamento', 'piramide', 'plays', 'score', 'stakeholders']);
  });
  it('é criado uma vez, publicado na Central e legível por quem não é da gestão', async () => {
    const t = carlos.me.tenant.id;
    await carlos.get('/playbooks/setup');
    await Promise.all([ensureAbmPlaybook(ctx.db, t), ensureAbmPlaybook(ctx.db, t)]);
    const rows = (await ctx.db.execute(sql`select p.id, v.status, v.number from playbooks p join playbook_versions v on v.id = p.current_version_id where p.tenant_id=${t} and v.meta->'contexts' ? 'sistema:playbook_abm'`)).rows as { id: string; status: string; number: string }[];
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ status: 'vigente', number: '1.0' });
    const r = await lucas.get(`/playbooks/${rows[0]!.id}`); expect(r.statusCode, r.body).toBe(200);
    const d = r.json();
    expect(d.playbook.title).toBe('Playbook ABM BKT');
    expect(d.sections.map((x: { title: string }) => x.title)).toContain('3. Score IPC e classe estratégica');
    // a busca da Central acha pelo conteúdo
    expect((await lucas.get('/playbooks?q=pir%C3%A2mide')).body).toContain('Playbook ABM BKT');
  });
});
