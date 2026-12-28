/** Data de hoje dos modelos: cidade da filial e os formatos novos nas variáveis de proposta, contrato e GLPI. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTRACT_TEMPLATE_VARIABLES, GLPI_TEMPLATE_VARS, isoToday } from '@isp/domain';
import { login, makeApp, type Client } from './helpers';
import * as s from '../src/db/schema';
import { branchCity, todayVars } from '../src/services/dateVars';
import { SYSTEM_VARIABLES } from '../src/services/proposals';

let ctx: Awaited<ReturnType<typeof makeApp>>, carlos: Client;
beforeAll(async () => { ctx = await makeApp(); carlos = await login(ctx.app, 'carlos@yepnet.test'); });
afterAll(async () => { await ctx.close(); });

describe('data de hoje nos modelos', () => {
  it('cidade da filial informada; sem cidade, mês e ano', async () => {
    const t = carlos.me.tenant.id;
    const [b] = await ctx.db.insert(s.salesBranches).values({ tenantId: t, name: `Filial Datas ${Date.now()}`, city: 'Aracaju', position: 999 }).returning({ id: s.salesBranches.id });
    expect(await branchCity(ctx.db, t, b!.id)).toBe('Aracaju');
    const v = await todayVars(ctx.db, t, 'America/Bahia', b!.id);
    const [y, m] = isoToday('America/Bahia').split('-');
    expect(v.data_hoje).toMatch(new RegExp(`^\\d{2}/${m}/${y}$`));
    expect(v.data_local).toMatch(/^Aracaju, [A-ZÇ][a-zç]+ \d{4}$/);
    expect(v.data_mes_abrev).toMatch(/^[A-Z][a-z]{2}\/\d{4}$/);
  });
  it('as variáveis aparecem nas listas dos três tipos de modelo', () => {
    for (const k of ['data_hoje', 'data_extenso', 'data_mes_ano', 'data_mes_abrev', 'data_local']) {
      expect(CONTRACT_TEMPLATE_VARIABLES.map((x) => x.key)).toContain(k);
      expect(GLPI_TEMPLATE_VARS.map((x) => x.key)).toContain(k);
      expect(SYSTEM_VARIABLES.map(([key]) => key)).toContain(k);
    }
    expect(SYSTEM_VARIABLES.map(([key]) => key)).toContain('data.hoje');
  });
});
