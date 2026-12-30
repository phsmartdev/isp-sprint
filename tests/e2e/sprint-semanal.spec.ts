import { expect, test, type Page } from '@playwright/test';

/** Planejar Semana → abrir a Sprint → encerrar com o comparativo, pela liderança do Comercial. Dados fictícios. */
async function login(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}
const monday = (d: Date) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };

test('liderança planeja a semana, abre a Sprint e encerra com o comparativo', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 950 });
  const st = Date.now().toString(36);
  // semana distante e única por execução
  const week = monday(new Date(Date.UTC(2050, 0, 3) + (Date.now() % 3000) * 7 * 86_400_000));
  await login(page, 'carlos@yepnet.test');
  const api = page.request;
  const mods = await (await api.get('/api/v1/admin/modules')).json();
  const crm = (mods.items ?? mods.modules ?? []).find((m: { module: string }) => m.module === 'crm');
  const disabled = (crm?.disabledFeatures ?? crm?.config?.disabledFeatures ?? []).filter((f: string) => f !== 'crm.quadro_tarefas');
  expect((await api.put('/api/v1/admin/modules/crm', { data: { enabled: true, mode: 'todos', disabledFeatures: disabled, note: 'Teste: liga o quadro de tarefas' } })).ok()).toBe(true);
  const lk = await (await api.get('/api/v1/meta/lookups')).json();
  const residencial = lk.teams.find((t: { name: string }) => t.name === 'Residencial').id;
  // configura só se o quadro ainda não tem a equipe (depois de configurado, só a gestão dele reconfigura)
  const boards = await (await api.get('/api/v1/quadros')).json();
  if (!boards.items.find((b: { key: string; teamIds: string[] }) => b.key === 'comercial')?.teamIds.includes(residencial))
    expect((await api.put('/api/v1/quadros/comercial/config', { data: { teamIds: [residencial], wipLimit: 3, wipCountsWaiting: false } })).ok()).toBe(true);

  await login(page, 'lucas@yepnet.test');
  const t = await (await page.request.post('/api/v1/tasks', { data: { title: `Proposta fictícia da semana ${st}` } })).json();

  await login(page, 'ana@yepnet.test');
  const rv = (await (await page.request.get(`/api/v1/tasks/${t.id}`)).json());
  expect((await page.request.patch(`/api/v1/quadros/tarefas/${t.id}/planejamento`, { data: { rowVersion: rv.rowVersion ?? rv.task?.rowVersion, capacityCategory: 'comercial' } })).ok()).toBe(true);

  await page.goto(`/quadro/comercial?week=${week}`);
  await expect(page.getByRole('heading', { name: 'Quadro do Comercial e Contratos' })).toBeVisible();
  const resumo = page.getByRole('region', { name: 'Resumo da Sprint' });
  await expect(resumo).toContainText('não planejada');
  await expect(resumo).toContainText('Vencem em 2 dias');
  await expect(resumo).toContainText('Fura-filas');
  await page.getByRole('button', { name: 'Planejar Sprint' }).click();
  const dlg = page.getByRole('dialog', { name: /Planejar Sprint/ });
  await dlg.getByLabel('Objetivo da Sprint').fill('Fechar propostas fictícias');
  // os blocos 70% (frente principal + saldo), 20% e 10%
  await expect(dlg.getByRole('region', { name: 'Frente principal (70%)' })).toContainText('70% · CRM e contratos');
  await expect(dlg.getByRole('region', { name: 'Saldo dos 70%' })).toBeVisible();
  const pend = dlg.locator('li', { hasText: `Proposta fictícia da semana ${st}` });
  await pend.getByRole('button', { name: 'Incluir' }).click();
  await expect(dlg.getByText('Falta: sem esforço')).toBeVisible();
  await dlg.getByLabel(`Esforço de Proposta fictícia da semana ${st}`).fill('3h');
  await expect(dlg.getByRole('complementary', { name: 'Capacidade da Sprint' })).toContainText('3h');
  // fora da diretriz (100% comercial) e Lucas sem jornada: pede justificativa
  await expect(dlg.getByRole('button', { name: 'Abrir Sprint' })).toBeDisabled();
  await dlg.getByLabel(/Justificativa para abrir/).fill('Semana só de propostas, combinada com a gerência (fictício)');
  await page.screenshot({ path: 'test-results/planejar-semana.png', fullPage: true });
  await dlg.getByRole('button', { name: 'Abrir Sprint' }).click();
  await expect(page.getByText('Sprint aberta: o plano original ficou registrado')).toBeVisible();
  // logo após abrir: o pacto de compromisso para os envolvidos, com prévia e o modelo editável
  const pacto = page.getByRole('dialog', { name: 'Enviar o pacto de compromisso da Sprint' });
  await expect(pacto.getByText('Sprint aberta. Envie o pacto aos envolvidos')).toBeVisible();
  await expect(pacto.getByRole('checkbox').first()).toBeChecked();
  await expect(pacto.frameLocator('iframe[title="Prévia do e-mail"]').getByText('Nosso compromisso')).toBeVisible();
  await pacto.getByRole('button', { name: 'Editar o modelo do pacto' }).click();
  const ed = page.getByRole('dialog', { name: /Modelo do pacto de compromisso/ });
  const pledge = ed.getByLabel('Compromisso do time');
  await pledge.fill('Nós, do time, assinamos este pacto: ');
  await ed.getByRole('button', { name: '{{objetivo}}' }).click();
  await expect(pledge).toHaveValue('Nós, do time, assinamos este pacto: {{objetivo}}');
  await expect(ed.frameLocator('iframe[title="Prévia do pacto"]').getByText('assinamos este pacto: Fechar propostas fictícias')).toBeVisible();
  await ed.getByLabel('Abertura').fill('Oi {{objtivo}}');
  await expect(ed.getByText('Variável que não existe aqui: {{objtivo}}')).toBeVisible();
  await expect(ed.getByRole('button', { name: 'Salvar modelo' })).toBeDisabled();
  await ed.getByLabel('Abertura').fill('Time, abrimos a Sprint de {{quadro}}.');
  await page.screenshot({ path: 'test-results/pacto-modelo.png', fullPage: true });
  await ed.getByRole('button', { name: 'Salvar modelo' }).click();
  await expect(page.getByText('Modelo do pacto salvo')).toBeVisible();
  await expect(pacto.frameLocator('iframe[title="Prévia do e-mail"]').getByText('assinamos este pacto')).toBeVisible();
  await page.screenshot({ path: 'test-results/pacto-envio.png', fullPage: true });
  await pacto.getByRole('button', { name: 'Agora não' }).click();
  await expect(resumo).toContainText('em andamento');
  await expect(resumo).toContainText('Objetivo: Fechar propostas fictícias');
  await expect(page.getByRole('region', { name: 'A fazer' }).locator('article', { hasText: `Proposta fictícia da semana ${st}` })).toBeVisible();
  await page.screenshot({ path: 'test-results/quadro-comercial-sprint.png' });

  await page.getByRole('button', { name: 'Encerrar Sprint' }).click();
  const close = page.getByRole('dialog', { name: 'Encerrar Sprint' });
  await close.getByLabel('Aprendizados e impedimentos (opcional)').fill('Aprendizado fictício');
  await close.getByRole('button', { name: 'Encerrar Sprint' }).click();
  const res = page.getByRole('dialog', { name: 'Resultado da Sprint' });
  await expect(res).toContainText('Plano original');
  await expect(res).toContainText('Não entregues');
  await expect(res).toContainText(`Proposta fictícia da semana ${st}`);
  await page.screenshot({ path: 'test-results/sprint-resultado.png' });
  await res.getByRole('button', { name: 'Fechar' }).first().click();
  await expect(resumo).toContainText('encerrada');

  // indicadores do departamento, no próprio quadro
  await page.getByRole('button', { name: 'Indicadores' }).click();
  const ind = page.getByRole('dialog', { name: 'Indicadores do departamento' });
  await ind.getByLabel('Sprints a partir de').fill(week);
  await ind.getByLabel('Até', { exact: true }).fill(week);
  await expect(ind.getByRole('region', { name: 'Cumprimento do planejamento' })).toContainText('Cumprimento do plano original');
  await expect(ind.getByRole('region', { name: 'Cumprimento do planejamento' })).toContainText('0%');
  await expect(ind).toContainText('não são horas trabalhadas');
  await expect(ind.getByRole('region', { name: 'Evolução das Sprints' })).toContainText('3h');
  await page.screenshot({ path: 'test-results/indicadores.png' });
  await ind.getByRole('button', { name: 'Fechar' }).last().click();

  // visão consolidada: a liderança não tem; a gerência geral tem
  expect((await page.request.get('/api/v1/quadros/visao-geral')).status()).toBe(403);
  await login(page, 'carlos@yepnet.test');
  await page.goto('/quadro/gestao');
  await expect(page.getByRole('heading', { name: 'Visão da gerência' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Departamento Comercial e Contratos' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Compromissos de negócio afetados' })).toContainText('cada oportunidade conta uma vez');
  await page.screenshot({ path: 'test-results/visao-gerencia.png', fullPage: true });
});
