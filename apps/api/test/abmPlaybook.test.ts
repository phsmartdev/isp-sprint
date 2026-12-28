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
    expect(c.blocks.filter((b) => b.type === 'heading' && b.level === 1).length).toBe(21);
    // Parte 2: passo a passo no RevOps, com links para as telas
    expect(c.blocks.filter((b) => b.type === 'heading' && b.level === 1 && /^P\d+\./.test((b as { text: string }).text))).toHaveLength(10);
    expect(c.blocks.filter((b) => b.type === 'feature').length).toBeGreaterThanOrEqual(5);
    expect(c.blocks.filter((b) => b.type === 'abm_interactive').map((b) => (b as { widget: string }).widget).sort()).toEqual(['canais', 'canvas', 'funil', 'orcamento', 'piramide', 'plays', 'score', 'stakeholders']);
  });
  it('é criado uma vez, publicado na Central e legível por quem não é da gestão', async () => {
    const t = carlos.me.tenant.id;
    await carlos.get('/playbooks/setup');
    await Promise.all([ensureAbmPlaybook(ctx.db, t), ensureAbmPlaybook(ctx.db, t)]);
    const rows = (await ctx.db.execute(sql`select p.id, v.status, v.number from playbooks p join playbook_versions v on v.id = p.current_version_id where p.tenant_id=${t} and v.meta->'contexts' ? 'sistema:playbook_abm'`)).rows as { id: string; status: string; number: string }[];
    expect(rows).toHaveLength(1); expect(rows[0]!.status).toBe('vigente');
    const r = await lucas.get(`/playbooks/${rows[0]!.id}`); expect(r.statusCode, r.body).toBe(200);
    const d = r.json();
    expect(d.playbook.title).toBe('Playbook ABM BKT');
    expect(d.sections.map((x: { title: string }) => x.title)).toContain('3. Score IPC e classe estratégica');
    // a busca da Central acha pelo conteúdo
    expect((await lucas.get('/playbooks?q=pir%C3%A2mide')).body).toContain('Playbook ABM BKT');
  });
  it('conteúdo antigo do sistema é atualizado; versão editada por alguém não é tocada', async () => {
    const t = carlos.me.tenant.id;
    const cur = async () => (await ctx.db.execute(sql`select v.id, v.number, v.author_id, (v.meta->>'contentRev')::int as rev from playbooks p join playbook_versions v on v.id = p.current_version_id where p.tenant_id=${t} and v.meta->'contexts' ? 'sistema:playbook_abm'`)).rows[0] as { id: string; number: string; author_id: string | null; rev: number };
    const a = await cur();
    // versão editada por uma pessoa: fica como está
    await ctx.db.execute(sql`update playbook_versions set meta = meta - 'contentRev', author_id = ${carlos.me.user.id} where id = ${a.id}`);
    await ensureAbmPlaybook(ctx.db, t);
    expect((await cur()).id).toBe(a.id);
    // versão antiga do sistema: ganha a nova, a anterior é encerrada
    await ctx.db.execute(sql`update playbook_versions set author_id = null where id = ${a.id}`);
    await Promise.all([ensureAbmPlaybook(ctx.db, t), ensureAbmPlaybook(ctx.db, t)]);
    const b = await cur();
    expect(b.id).not.toBe(a.id); expect(b.rev).toBe(2); expect(Number.parseInt(b.number, 10)).toBe(Number.parseInt(a.number, 10) + 1);
    expect(((await ctx.db.execute(sql`select status from playbook_versions where id = ${a.id}`)).rows[0] as { status: string }).status).toBe('encerrada');
    const d = (await lucas.get(`/playbooks/${(await ctx.db.execute(sql`select playbook_id from playbook_versions where id = ${b.id}`)).rows[0]!.playbook_id}`)).json();
    expect(d.sections.map((x: { title: string }) => x.title)).toContain('P6. Montar uma play do trimestre');
    await ensureAbmPlaybook(ctx.db, t); expect((await cur()).id).toBe(b.id);
  });
});
