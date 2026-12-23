import { expect, test, type Page } from '@playwright/test';
import { ROOM_SCREENS } from '../../packages/domain/src/roomScreens';

/** Perfil Relatórios: cadastrar pela tela, abrir a TV, passar as telas sem nenhuma recusa e mudar a escolha à distância. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/sala-${name}.png`, animations: 'disabled' }); };
const login = async (page: Page, email: string, pass: string) => { await page.goto('/login'); await page.getByLabel('E-mail').fill(email); await page.getByLabel('Senha', { exact: true }).fill(pass); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page).not.toHaveURL(/\/login/); };

test('sala: perfil Relatórios mostra só o liberado, em todas as telas do catálogo', async ({ page, browser }) => {
  test.setTimeout(400_000); await page.setViewportSize({ width: 1600, height: 1000 }); await login(page, 'carlos@yepnet.test', 'Sprint@2026');
  const email = `sala-${Date.now().toString(36)}@yepnet.test`, headers = { origin: new URL(page.url()).origin };
  await page.goto('/settings/users?novo=1'); const form = page.locator('#user-form');
  await form.getByLabel('Nome', { exact: false }).first().fill('Sala Comercial'); await form.getByLabel('E-mail', { exact: false }).first().fill(email); await form.getByLabel('Perfil de acesso').selectOption('relatorios');
  await expect(form.getByText('Setores (Gestão de Contratos)')).toHaveCount(0); await form.getByRole('group', { name: 'Comercial', exact: true }).getByLabel('Vendas', { exact: true }).check(); await form.getByRole('group', { name: 'Contratos', exact: true }).getByLabel('Central de atenção').check();
  await form.getByLabel('Descer Vendas').click(); await form.getByLabel(/Atividades atrasadas/).check(); await form.getByLabel('Recado fixo no rodapé').fill('Reunião geral hoje às 16h, no auditório');
  await form.getByRole('heading', { name: 'Tela da sala' }).scrollIntoViewIfNeeded(); await shot(page, 'cadastro'); await form.getByText('Ordem na TV').scrollIntoViewIfNeeded(); await shot(page, 'cadastro-ordem');
  const created = page.waitForResponse((r) => r.url().endsWith('/admin/users') && r.request().method() === 'POST'); await page.getByRole('button', { name: /^(Cadastrar|Salvar|Criar)/ }).last().click(); const u = await (await created).json() as { id: string; temporaryPassword: string };

  const tv = await (await browser.newContext()).newPage(), refused: string[] = []; tv.on('response', (r) => { if (r.url().includes('/api/v1') && (r.status() === 403 || r.status() >= 500)) refused.push(`${r.status()} ${new URL(tv.url()).pathname + new URL(tv.url()).search} → ${r.request().method()} ${new URL(r.url()).pathname}`); });
  await tv.setViewportSize({ width: 1920, height: 1080 }); await login(tv, email, u.temporaryPassword);
  await expect(tv.getByRole('heading', { name: 'Central de atenção', level: 1 })).toBeVisible(); await expect(tv.getByRole('status', { name: 'Avisos da sala' })).toContainText('Reunião geral'); await expect(tv.getByRole('navigation', { name: 'Navegação principal' })).toHaveCount(0);
  await tv.mouse.move(300, 300); await tv.getByRole('button', { name: 'Próxima tela' }).click(); await expect(tv.getByRole('heading', { name: 'Vendas', level: 1 })).toBeVisible(); await tv.goto('/settings/users'); await expect(tv).toHaveURL(/\/contracts\?t=atencao/);

  // todas as telas do catálogo: nenhuma pede algo que o servidor recuse
  const save = async (screens: string[], seconds = 600) => { const r = await page.request.patch(`/api/v1/admin/users/${u.id}`, { headers, data: { room: { screens, alerts: ['atividades', 'contratos'], message: null, seconds, teamIds: [], showMoney: true } } }); expect(r.ok(), await r.text()).toBeTruthy(); };
  await save(ROOM_SCREENS.map((x) => x.key)); await tv.goto('/'); await expect(tv.getByRole('heading', { level: 1 })).toBeVisible(); const open = (await (await tv.request.get('/api/v1/me')).json()).room.screens as string[];
  // parado: nada rola, cada parte cabe inteira no quadro e as partes somam o relatório todo
  const still = async (key: string) => { const sub = tv.locator('header p').first(); await tv.mouse.move(300, 300); let n = 1;
    for (;;) { const m = () => tv.locator('main > div').evaluate((f) => ({ scroll: f.scrollTop, over: (f.firstElementChild as HTMLElement).offsetHeight - f.clientHeight, top: (f.firstElementChild!.firstElementChild as HTMLElement).style.marginTop })); const a = await m(); expect(a.scroll, key).toBe(0); expect(a.over, key).toBeLessThanOrEqual(2); if (n === 1) { await tv.waitForTimeout(700); expect(await m(), key).toEqual(a); }
      await shot(tv, `tela-${key}${n > 1 ? `-${n}` : ''}`); const t = /parte (\d+) de (\d+)/.exec((await sub.textContent()) ?? ''); if (!t || t[1] === t[2]) { if (t) console.log(key, t[2], 'partes'); return; } n++; await tv.getByRole('button', { name: 'Próxima tela' }).click(); } };
  for (const x of ROOM_SCREENS.filter((s) => open.includes(s.key))) { await tv.goto(x.path); await expect(tv.getByRole('heading', { name: x.label, level: 1 })).toBeVisible(); await tv.waitForLoadState('networkidle'); await tv.waitForTimeout(400); expect(await tv.locator('main').innerText(), x.key).not.toBe(''); await still(x.key); await expect(tv.locator('main').getByText(/Sem acesso a este módulo|Módulo não liberado|Algo deu errado/), x.key).toHaveCount(0); }
  console.log('abertas', open.length, 'de', ROOM_SCREENS.length, 'fora:', ROOM_SCREENS.filter((s) => !open.includes(s.key)).map((s) => s.key).join(', ')); expect(refused).toEqual([]);
  // sozinha, a TV troca de relatório no tempo definido
  await save(['leads', 'contas'], 15); await tv.goto('/'); await expect(tv.getByRole('heading', { name: 'Leads', level: 1 })).toBeVisible(); await expect(tv.getByRole('heading', { name: 'Contas', level: 1 })).toBeVisible({ timeout: 20_000 }); await expect(tv.getByRole('heading', { name: 'Leads', level: 1 })).toBeVisible({ timeout: 20_000 });
  await save([]); await tv.goto('/'); await expect(tv.getByText('Nenhum relatório liberado para esta sala')).toBeVisible(); await shot(tv, 'vazia');
});
