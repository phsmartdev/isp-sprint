import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/** Central de notificações: desligar/religar um aviso, programar dias, criar, enviar, desprogramar e excluir uma personalizada. Dados fictícios. */
const DB = process.env.TEST_DATABASE_URL ?? 'postgres://isp:isp@localhost:5432/isp_sprint_test';
const psql = (q: string) => execFileSync('psql', [DB, '-Atc', q]).toString().trim();
async function login(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}

test('central de notificações: avisos do sistema, personalizada e estatística', async ({ page }) => {
  psql(`delete from notification_rules where key in ('marketing.mkt_atribuida', 'email.mkt_alerta')`);
  psql(`delete from notification_custom where name = 'Lembrete E2E fictício'`);
  await login(page, 'carlos@yepnet.test');
  await page.goto('/settings/notificacoes');
  await expect(page.getByRole('heading', { name: 'Central de notificações' })).toBeVisible();

  // desligar e religar
  const sw = page.getByRole('switch', { name: 'Desligar Tarefa do Marketing atribuída' });
  await sw.click();
  await expect(page.getByRole('switch', { name: 'Ligar Tarefa do Marketing atribuída' })).toHaveAttribute('aria-checked', 'false');
  expect(psql(`select enabled from notification_rules where key = 'marketing.mkt_atribuida'`)).toBe('f');
  await page.getByRole('switch', { name: 'Ligar Tarefa do Marketing atribuída' }).click();
  await expect(page.getByRole('switch', { name: 'Desligar Tarefa do Marketing atribuída' })).toBeVisible();
  expect(psql(`select count(*) from notification_rules where key = 'marketing.mkt_atribuida'`)).toBe('0');

  // obrigatório não tem chave
  await page.getByRole('textbox', { name: 'Buscar', exact: true }).fill('Redefinição de senha');
  await expect(page.getByText('Obrigatório').first()).toBeVisible();
  await page.getByRole('textbox', { name: 'Buscar', exact: true }).fill('');

  // programar dias de um e-mail
  await page.getByRole('textbox', { name: 'Buscar', exact: true }).fill('Alertas de reputação');
  const row = page.getByRole('row', { name: /email\.mkt_alerta/ });
  await row.getByRole('button', { name: 'Programar' }).click();
  const dlg = page.getByRole('dialog', { name: /Programar: Alertas de reputação/ });
  await dlg.getByRole('button', { name: 'Dom' }).click();
  await dlg.getByRole('button', { name: 'Sáb' }).click();
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(row.getByText('Seg, Ter, Qua, Qui, Sex')).toBeVisible();
  expect(psql(`select weekdays::text from notification_rules where key = 'email.mkt_alerta'`)).toBe('{1,2,3,4,5}');
  await row.getByRole('button', { name: 'Programar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Voltar ao normal' }).click();
  await expect(row.getByText('Ligado')).toBeVisible();

  // personalizada
  await page.getByRole('tab', { name: /Personalizadas/ }).click();
  await page.getByRole('button', { name: 'Nova notificação' }).first().click();
  const f = page.getByRole('dialog', { name: 'Nova notificação' });
  await f.getByLabel('Nome (só na Central)').fill('Lembrete E2E fictício');
  await f.getByLabel('Título do aviso').fill('Lembrete fictício para conferir');
  await f.getByLabel('Buscar pessoa').fill('Carlos');
  await f.getByRole('list', { name: 'Pessoas' }).getByRole('checkbox').first().check();
  await f.getByRole('button', { name: 'Criar' }).click();
  const card = page.getByRole('article', { name: 'Lembrete E2E fictício' });
  await expect(card.getByText('Seg às 08:00')).toBeVisible();
  await card.getByRole('button', { name: 'Enviar agora' }).click();
  await expect(page.getByText(/Enviada para 1 pessoa/)).toBeVisible();
  await card.getByRole('switch', { name: 'Desprogramar Lembrete E2E fictício' }).click();
  await expect(card.getByText('Desprogramada')).toBeVisible();
  await card.getByRole('button', { name: 'Excluir' }).click();
  await page.getByRole('dialog', { name: 'Excluir notificação' }).getByRole('button', { name: 'Excluir' }).click();
  await expect(card).toHaveCount(0);

  // estatística e histórico
  await page.getByRole('tab', { name: 'Estatísticas' }).click();
  await expect(page.getByRole('heading', { name: 'Avisos por dia e canal' })).toBeVisible();
  await page.getByRole('tab', { name: 'Histórico' }).click();
  await expect(page.getByRole('cell', { name: /Lembrete fictício para conferir/ }).first()).toBeVisible();
});
