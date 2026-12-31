import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/** Cartão do Marketing: editor do briefing, checklist com responsável/prazo/custo, evidências e setor marcado visto pelo Comercial. */
const SHOTS = process.env.E2E_SHOTS;
async function login(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const DB = process.env.TEST_DATABASE_URL ?? 'postgres://isp:isp@localhost:5432/isp_sprint_test';
const psql = (q: string) => execFileSync('psql', [DB, '-Atc', q]).toString().trim();
let created = false;
test.beforeAll(() => {
  // o Marketing vem desligado na base de teste: liga para este teste e desliga no fim
  const tid = psql(`select tenant_id from users where email = 'carlos@yepnet.test'`);
  if (!psql(`select 1 from tenant_modules where module = 'marketing' and tenant_id = '${tid}'`)) {
    psql(`insert into tenant_modules (tenant_id, module, enabled, mode, disabled_features) values ('${tid}', 'marketing', true, 'todos', '{}')`);
    created = true;
  }
});
test.afterAll(() => { if (created) psql(`delete from tenant_modules where module = 'marketing' and tenant_id = (select tenant_id from users where email = 'carlos@yepnet.test')`); });
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test('cartão: editor, checklist, evidências e setor marcado', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'carlos@yepnet.test');
  const o = { origin: new URL(page.url()).origin };
  const st = Date.now().toString(36).slice(-5);
  const me = (await (await page.request.get('/api/v1/me')).json()).user.id as string;
  const res = await page.request.post('/api/v1/marketing/quadro/cards', { headers: o, data: { title: `Correção Logo BKT ${st}`, ownerId: me, dueOn: day(7), verticals: ['arte'], requester: 'Diretoria Comercial' } });
  expect(res.status(), await res.text()).toBe(201);
  const { id } = await res.json();
  const card = await (await page.request.get(`/api/v1/marketing/quadro/cards/${id}`)).json();

  // a tela separada saiu: o link antigo do cartão abre a tarefa no Quadro de Tarefas do Marketing (ADR-147)
  await page.goto(`/marketing/quadro?tarefa=${card.id}`);
  await expect(page).toHaveURL(new RegExp(`/quadro/marketing\\?tarefa=${card.activityId}`));
  const dr = page.getByRole('dialog', { name: 'Tarefa' });
  await expect(dr.getByRole('region', { name: 'Marketing' })).toContainText(`MKT-${card.code}`);

  // editor visual da descrição (o briefing do cartão)
  const brief = dr.getByLabel('Descrição');
  await brief.click();
  await brief.pressSequentially('A Superlux aplicou a marca fora do padrão');
  await brief.selectText();
  await dr.getByRole('button', { name: 'Negrito' }).click();
  await expect(brief.locator('strong', { hasText: 'A Superlux aplicou a marca fora do padrão' })).toBeVisible();
  await shot(page, 'cartao-editor');
  await dr.getByRole('button', { name: 'Salvar alterações' }).click({ timeout: 15000 });
  await expect.poll(async () => (await (await page.request.get(`/api/v1/marketing/quadro/cards/${card.id}`)).json()).briefing).toContain('**A Superlux aplicou a marca fora do padrão**');

  // checklist, evidências e setor marcado na própria tarefa
  await dr.getByLabel('Novo item').fill('Orçar a nova aplicação com a Superlux');
  await dr.getByLabel('Responsável').last().selectOption({ index: 1 });
  await dr.getByLabel('Prazo').last().fill(day(3));
  await dr.getByLabel('Custo previsto').fill('1500,00');
  await dr.getByRole('button', { name: 'Incluir', exact: true }).click();
  const sit = dr.getByLabel('Situação: Orçar a nova aplicação com a Superlux');
  await expect(sit).toBeVisible();
  await sit.selectOption('em_andamento');
  await expect(dr.getByText('0 de 1 feitos · 1 em andamento')).toBeVisible();
  await dr.getByRole('button', { name: 'Link', exact: true }).last().click();
  await dr.getByLabel('Endereço').fill('https://drive.example.com/fotos-fachada');
  await dr.getByLabel('Nome').fill('Fotos da fachada');
  await dr.getByRole('button', { name: 'Vincular', exact: true }).click();
  await expect(dr.getByRole('link', { name: 'Fotos da fachada' })).toBeVisible();
  await dr.getByLabel('Setor', { exact: true }).selectOption('comercial');
  await dr.getByLabel('Do que depende').fill('Aprovação do cliente pelo Comercial');
  await dr.getByRole('button', { name: 'Marcar setor' }).click();
  await expect(dr.getByRole('list', { name: 'Setores marcados' })).toContainText('Comercial e Contratos');

  // o que é só do Marketing: verticais, quem pediu e orçamento na mesma tarefa
  const mk = dr.getByRole('region', { name: 'Marketing' });
  await mk.getByRole('button', { name: 'Tráfego' }).click();
  await mk.getByLabel('Quem pediu').fill('Diretoria de Marketing');
  await mk.getByRole('tab', { name: 'Orçamento e brindes' }).click();
  await mk.getByLabel('Valor previsto para esta ação (R$)').fill('2.500,00');
  await mk.getByRole('button', { name: 'Salvar dados do Marketing' }).click();
  await expect(page.getByText('Dados do Marketing salvos')).toBeVisible();
  const after = await (await page.request.get(`/api/v1/marketing/quadro/cards/${card.id}`)).json();
  expect(after).toMatchObject({ requester: 'Diretoria de Marketing', budgetCents: 250000 });
  expect(after.verticals).toEqual(expect.arrayContaining(['arte', 'trafego']));
  await shot(page, 'cartao-execucao');

  // quem é do Comercial vê o cartão marcado em resumo e o vincula como evidência numa tarefa dele
  await login(page, 'lucas@yepnet.test');
  const o2 = { origin: new URL(page.url()).origin };
  const lane = await (await page.request.get('/api/v1/quadros/comercial/marcados')).json();
  if (lane.items) expect(lane.items.some((x: { card: { id: string } }) => x.card.id === card.activityId || x.card.id === card.id)).toBe(true);
  const task = await (await page.request.post('/api/v1/tasks', { headers: o2, data: { title: `Aprovar arte com o cliente ${st}`, dueAt: `${day(4)}T18:00:00.000Z` } })).json();
  await page.goto(`/tarefas?task=${task.id}`);
  const td = page.getByRole('dialog', { name: 'Tarefa' });
  await expect(td.getByRole('heading', { name: 'Checklist' })).toBeVisible();
  await td.getByLabel('Descrição').fill('Levar a prova ao cliente');
  await td.getByRole('button', { name: 'Negociação ou tarefa' }).click();
  await td.getByLabel('Buscar negociação, tarefa ou cartão').fill(`Logo BKT ${st}`);
  await td.getByRole('listitem').filter({ hasText: `Correção Logo BKT ${st}` }).first().getByRole('button', { name: 'Vincular' }).click();
  await expect(td.getByRole('heading', { name: 'Evidências' }).locator('..').locator('..')).toContainText(`Correção Logo BKT ${st}`);
  await shot(page, 'tarefa-evidencias');
});
