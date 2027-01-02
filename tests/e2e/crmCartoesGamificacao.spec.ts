import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

/** ADR-150 (pedidos do Paulo, 01/01/2027): motivos de perda, checklist em leitura com Editar e a apresentação da gamificação. */
const DB = process.env.TEST_DATABASE_URL ?? 'postgres://isp:isp@localhost:5432/isp_sprint_test';
const psql = (q: string) => execFileSync('psql', [DB, '-Atc', q]).toString().trim();
const SHOTS = 'test-results/adr150';
async function login(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}

test('Motivos de perda: a administração cadastra e o motivo aparece na perda', async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  const label = `Prazo de instalação ${Date.now() % 100000}`;
  await login(page, 'carlos@yepnet.test');
  await page.goto('/settings/motivos-perda');
  const sec = page.getByRole('region', { name: 'Motivos de perda' });
  await sec.getByLabel('Novo motivo de perda').fill(label);
  await sec.getByRole('button', { name: 'Cadastrar' }).click();
  await expect(sec.getByRole('button', { name: label, exact: true })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/motivos-perda.png`, fullPage: true });

  const opp = psql(`select o.id from opportunities o join users u on u.id = o.owner_id where u.email = 'carlos@yepnet.test' and o.deleted_at is null and o.stage not in ('ganha','perdida') order by o.created_at desc limit 1`);
  await page.goto(`/opportunities/${opp}`);
  await page.getByRole('button', { name: 'Venda perdida' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Motivo da perda').locator('option', { hasText: label })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  psql(`delete from loss_reasons where label = '${label}'`);
});

test('Checklist: o item salvo fica em leitura e abre com Editar', async ({ page }) => {
  await login(page, 'lucas@yepnet.test');
  await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: /^Projetos/ }).click();
  await page.getByRole('link', { name: 'Tarefas' }).first().click();
  const title = `Revisar logos aplicadas ${Date.now() % 100000}`;
  await page.getByLabel('Tarefa rápida').fill(title);
  await page.getByLabel('Tarefa rápida').press('Enter');
  await page.getByRole('region', { name: 'Hoje' }).getByRole('button', { name: new RegExp(title) }).click();
  const dr = page.getByRole('dialog', { name: 'Tarefa' });
  await expect(dr.getByLabel('Atividade da matriz RACI')).toHaveCount(0);
  await dr.getByLabel('Novo item').fill('Registrar fotos das logos aplicadas');
  await dr.getByRole('button', { name: 'Incluir', exact: true }).click();
  const list = dr.getByRole('list', { name: 'Itens do checklist' });
  await expect(list.getByText('Registrar fotos das logos aplicadas')).toBeVisible();
  // em leitura: sem campos abertos; Editar abre, Salvar volta
  await expect(list.getByLabel('Item', { exact: true })).toHaveCount(0);
  await list.getByRole('button', { name: 'Editar Registrar fotos das logos aplicadas' }).click();
  await list.getByLabel('Item', { exact: true }).fill('Registrar fotos das logos aplicadas na fachada');
  await list.getByLabel('Prazo').fill('2027-01-09');
  await list.getByRole('button', { name: 'Salvar' }).click();
  await expect(list.getByText('Registrar fotos das logos aplicadas na fachada')).toBeVisible();
  await expect(list.getByText(/até 09\/01\/2027/)).toBeVisible();
  await expect(list.getByLabel('Item', { exact: true })).toHaveCount(0);
  await list.screenshot({ path: `${SHOTS}/checklist.png` });
});

test('Apresentação da gamificação: animada, lê a regra e simula a divisão da venda', async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  const tid = psql(`select tenant_id from users where email = 'carlos@yepnet.test'`);
  const uid = psql(`select id from users where email = 'carlos@yepnet.test'`);
  const pipe = psql(`select id from pipelines where tenant_id = '${tid}' and key = 'empresarial'`);
  const config = JSON.stringify({
    journeys: [{ key: 'empresarial', name: 'Empresarial', pipelineId: pipe, wonPoints: 30, wonBySaleKind: { consumo_contrato: 6, cortesia: 0, upgrade: 12 }, winOwnerShareBp: 7000,
      components: [{ key: 'diag', name: 'Diagnóstico com o cliente', stageKey: 'diagnostico', points: 8, dueDays: 3 }, { key: 'prop', name: 'Proposta enviada', stageKey: 'proposta', points: 12, dueDays: 2 }, { key: 'neg', name: 'Negociação registrada', stageKey: 'negociacao', points: 6, dueDays: 5 }] }],
    certificates: { pointsPerCertificate: 10, pointsPerHourTenths: 5, maxHoursCounted: 40, monthlyCapPoints: 40 },
  }).replace(/'/g, "''");
  psql(`insert into gamification_settings (tenant_id, version, config, note, status, created_by) values ('${tid}', (select coalesce(max(version),0)+1 from gamification_settings where tenant_id = '${tid}'), '${config}'::jsonb, 'e2e apresentação', 'aprovada', '${uid}')`);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await login(page, 'carlos@yepnet.test');
  await page.goto('/playbooks/apresentacao-gamificacao');
  const show = page.getByRole('region', { name: 'Apresentação da Gamificação colaborativa' });
  await expect(show.getByText('sozinho.')).toBeVisible();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS}/apresentacao-1.png` });
  for (let i = 2; i <= 7; i++) {
    await show.getByRole('button', { name: 'Próximo' }).click();
    await page.waitForTimeout(1300);
    if (i === 3) {
      await show.getByRole('button', { name: /^Consumo de Contrato/ }).click();
      await expect(show.getByText('Vale menos que uma venda nova: é manutenção da base.')).toBeVisible();
    }
    if (i === 4) {
      await show.getByRole('button', { name: '2', exact: true }).click();
      await page.waitForTimeout(900);
      await expect(show.getByText(/21.*para quem vendeu e.*4,5.*para cada participante/)).toBeVisible();
    }
    await page.screenshot({ path: `${SHOTS}/apresentacao-${i}.png` });
  }
  await page.keyboard.press('ArrowLeft');
  await expect(show.getByRole('button', { name: '6. Badges e faixas' })).toHaveAttribute('aria-current', 'step');
  psql(`delete from gamification_settings where note = 'e2e apresentação'`);
});
