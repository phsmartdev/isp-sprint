import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/** Marketing: abrir a Sprint → pacto de compromisso com prévia → modelo próprio (sem horas). Dados fictícios. */
const DB = process.env.TEST_DATABASE_URL ?? 'postgres://isp:isp@localhost:5432/isp_sprint_test';
const psql = (q: string) => execFileSync('psql', [DB, '-Atc', q]).toString().trim();
let created = false;
test.beforeAll(() => {
  const tid = psql(`select tenant_id from users where email = 'carlos@yepnet.test'`);
  if (!psql(`select 1 from tenant_modules where module = 'marketing' and tenant_id = '${tid}'`)) {
    psql(`insert into tenant_modules (tenant_id, module, enabled, mode, disabled_features) values ('${tid}', 'marketing', true, 'todos', '{}')`);
    created = true;
  }
  // só pode haver uma Sprint aberta: encerra as que sobraram de outras execuções (base de teste)
  psql(`update mkt_sprints set status = 'encerrada', closed_at = now() where status = 'aberta' and tenant_id = '${tid}'`);
  psql(`delete from sprint_pact_templates where board_key = 'marketing' and tenant_id = '${tid}'`);
});
test.afterAll(() => { if (created) psql(`delete from tenant_modules where module = 'marketing' and tenant_id = (select tenant_id from users where email = 'carlos@yepnet.test')`); });

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}

test('Marketing: abrir a Sprint leva ao pacto de compromisso', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'carlos@yepnet.test');
  const o = { origin: new URL(page.url()).origin };
  const st = Date.now().toString(36).slice(-5);
  const me = (await (await page.request.get('/api/v1/me')).json()).user.id as string;
  const start = new Date(Date.now() + 400 * 86_400_000 + Math.floor(Math.random() * 300) * 86_400_000).toISOString().slice(0, 10);
  const sp = await page.request.post('/api/v1/marketing/quadro/sprints', { headers: o, data: { startOn: start, objective: `Lançar a campanha de condomínios ${st}` } });
  expect(sp.status(), await sp.text()).toBe(201);
  const sprint = await sp.json();
  const due = new Date(Date.parse(`${start}T12:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10);
  const c = await page.request.post('/api/v1/marketing/quadro/cards', { headers: o, data: { title: `Peças da campanha ${st}`, ownerId: me, dueOn: due, sprintId: sprint.id, priority: 'alta', allocation: 'comercial', budgetCents: 250000 } });
  expect(c.status(), await c.text()).toBe(201);

  await page.goto('/marketing/quadro');
  await page.getByLabel('Sprint', { exact: true }).selectOption(sprint.id);
  await page.getByRole('button', { name: 'Abrir Sprint' }).click();
  await page.getByRole('dialog', { name: 'Abrir Sprint' }).getByRole('button', { name: 'Abrir Sprint' }).click();
  const pacto = page.getByRole('dialog', { name: 'Enviar o pacto de compromisso da Sprint' });
  await expect(pacto.getByText('os prazos, o investimento previsto')).toBeVisible();
  const prev = pacto.frameLocator('iframe[title="Prévia do e-mail"]');
  await expect(prev.getByText('Nosso compromisso')).toBeVisible();
  await expect(prev.getByText(`Peças da campanha ${st}`)).toBeVisible();
  await expect(prev.getByText('R$ 2.500').first()).toBeVisible();

  await pacto.getByRole('button', { name: 'Editar o modelo do pacto' }).click();
  const ed = page.getByRole('dialog', { name: /Modelo do pacto de compromisso/ });
  await expect(ed.getByRole('button', { name: '{{investimento}}' })).toBeVisible();
  await expect(ed.getByRole('button', { name: '{{horas}}' })).toHaveCount(0);
  await expect(ed.getByText('Capacidade por pessoa')).toHaveCount(0);
  await ed.getByLabel('Compromisso do time').fill('Pacto da quinzena: {{entregas}} entrega(s), investimento de {{investimento}}.');
  await expect(ed.frameLocator('iframe[title="Prévia do pacto"]').getByText('Pacto da quinzena: 1 entrega(s), investimento de R$ 2.500.')).toBeVisible();
  await ed.getByRole('button', { name: 'Salvar modelo' }).click();
  await expect(page.getByText('Modelo do pacto salvo')).toBeVisible();
  await expect(prev.getByText('Pacto da quinzena')).toBeVisible();
  await page.screenshot({ path: 'test-results/mkt-pacto.png' });
  await pacto.getByRole('button', { name: 'Agora não' }).click();
  await expect(page.getByRole('button', { name: 'Enviar o pacto' })).toBeVisible();
});
