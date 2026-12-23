import { joinCostCenters } from './budgetAccess';
import { expect, test, type Page } from '@playwright/test';

/** Orçamento, fase 2: documentos de cada despesa, validação, exceção da Diretoria, regra de obrigatoriedade e dossiê. */
const shots = process.env.E2E_SHOTS, shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/evidencias-${name}.png`, fullPage: true, animations: 'disabled' }); };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

test('evidências: anexar, validar, exceção, regra e dossiê', async ({ page, browser }) => {
  test.setTimeout(120_000); await page.setViewportSize({ width: 1440, height: 900 });
  // uma diretora fictícia, cadastrada pela Gerência: é quem aprova, valida e abre exceção
  const login = async (p: Page, email: string, pass: string) => { await p.goto('/login'); await p.getByLabel('E-mail').fill(email); await p.getByLabel('Senha', { exact: true }).fill(pass); await p.getByRole('button', { name: 'Entrar' }).click(); await expect(p).not.toHaveURL(/\/login/); };
  const boss = await (await browser.newContext()).newPage(); await login(boss, 'carlos@yepnet.test', 'Sprint@2026'); await boss.request.post('/api/v1/budget/setup', { headers: { origin: new URL(boss.url()).origin } });
  const email = `diretora-${Date.now().toString(36)}@yepnet.test`, made = await boss.request.post('/api/v1/admin/users', { headers: { origin: new URL(boss.url()).origin }, data: { name: 'Diretora Fictícia', email, profile: 'diretoria' } }); expect(made.ok(), await made.text()).toBeTruthy(); const pass = (await made.json()).temporaryPassword as string; await boss.context().close();
  await login(page, email, pass); await joinCostCenters(page);
  // saldo aprovado e três despesas fictícias sem documento
  const origin = { origin: new URL(page.url()).origin }, get = async (u: string) => (await page.request.get(`/api/v1${u}`)).json(), post = async (u: string, data: object) => { const r = await page.request.post(`/api/v1${u}`, { headers: origin, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()), year = Number(day.slice(0, 4)), quarter = Math.ceil(Number(day.slice(5, 7)) / 3);
  const st = await get('/budget/structure'), center = (st.allCostCenters as { id: string; kind: string }[]).find((c) => c.kind !== 'area')!, account = st.accounts.find((a: { leaf: boolean; active: boolean }) => a.leaf && a.active);
  // Ana (gestora do centro) planeja e lança; Carlos (diretor) aprova e valida
  const ana = await (await browser.newContext()).newPage(); await ana.goto('/login'); await ana.getByLabel('E-mail').fill('ana@yepnet.test'); await ana.getByLabel('Senha', { exact: true }).fill('Sprint@2026'); await ana.getByRole('button', { name: 'Entrar' }).click(); await expect(ana).not.toHaveURL(/\/login/);
  const anaId = (await (await ana.request.get('/api/v1/me')).json()).user.id; expect((await page.request.patch(`/api/v1/budget/cost-centers/${center.id}`, { headers: origin, data: { managerId: anaId, executorIds: [anaId] } })).ok()).toBeTruthy();
  const anaPost = async (u: string, data: object) => { const r = await ana.request.post(`/api/v1${u}`, { headers: origin, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  await anaPost('/budget/plan/lines', { costCenterId: center.id, accountId: account.id, what: 'Materiais fictícios do teste', month: day.slice(0, 7), amountCents: 500_000, itemType: 'material' });
  await anaPost('/budget/plan/submit', { costCenterId: center.id, year, quarter }); const planId = (await get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${center.id}`)).plan.id; await post('/budget/plan/decide', { planId, decision: 'aprovar' }); if ((await get(`/budget/plan?year=${year}&quarter=${quarter}&costCenterId=${center.id}`)).plan.status !== 'aprovado') await post('/budget/plan/decide', { planId, decision: 'aprovar' });
  for (const d of ['Cartuchos fictícios', 'Cabos fictícios', 'Etiquetas fictícias']) await anaPost('/budget/expenses', { costCenterId: center.id, accountId: account.id, occurredOn: day, description: d, amountCents: 12_000, financeCheck: true });
  // Ana manda a nota de uma delas
  const pend = (await get(`/budget/evidences?year=${year}&state=pendente`)).items as { id: string; description: string }[], sent = pend.find((x) => x.description === 'Etiquetas fictícias')!;
  await anaPost('/budget/evidences', { entity: 'gasto', entityId: sent.id, doc: { name: 'etiquetas.pdf', data: PDF.toString('base64') } }); await ana.context().close();
  await page.goto(`/orcamento?t=evidencias&y=${year}`);
  const counters = page.getByRole('group', { name: 'Situação dos documentos' }); await expect(counters).toBeVisible();
  const list = page.getByRole('region', { name: 'Documentos por operação' }); await expect(list.locator('li').first()).toBeVisible(); await shot(page, 'lista');

  // anexar numa pendente
  await counters.getByRole('button', { name: /Sem documento/ }).click(); await expect(list.getByRole('heading', { name: 'Sem documento' })).toBeVisible(); await expect(list.getByText('Etiquetas fictícias')).toHaveCount(0); const name = 'Cabos fictícios', first = list.locator('li').filter({ has: page.getByText(name, { exact: true }) });
  await first.locator('input[type=file]').setInputFiles({ name: 'nota-teste.pdf', mimeType: 'application/pdf', buffer: PDF }); await expect(page.getByText(/mesmo arquivo já está na despesa “Etiquetas fictícias”/)).toBeVisible(); await shot(page, 'repetido');

  // a nota da Ana: Carlos valida (a que ele mesmo anexou fica sem o botão)
  await counters.getByRole('button', { name: /Aguardando validação/ }).click(); await expect(list.locator('li').filter({ has: page.getByText(name, { exact: true }) }).getByRole('button', { name: 'Validar' })).toHaveCount(0);
  await shot(page, 'aguardando'); await list.locator('li').filter({ has: page.getByText('Etiquetas fictícias', { exact: true }) }).getByRole('button', { name: 'Validar' }).click(); await expect(page.getByText('Documento validado')).toBeVisible();
  await counters.getByRole('button', { name: /Validada/ }).click(); await expect(list.getByText('Etiquetas fictícias')).toBeVisible();

  // exceção da Diretoria noutra pendente
  await counters.getByRole('button', { name: /Sem documento/ }).click(); await list.locator('li').first().getByRole('button', { name: 'Exceção' }).click();
  const dlg = page.getByRole('dialog', { name: 'Autorizar sem documento' }); await expect(dlg.getByRole('button', { name: 'Autorizar' })).toBeDisabled();
  await dlg.getByLabel('Motivo').fill('Compra emergencial sem nota; fornecedor enviará depois.'); await shot(page, 'excecao'); await dlg.getByRole('button', { name: 'Autorizar' }).click(); await expect(page.getByText('Exceção registrada')).toBeVisible();

  // regra: despesa só com documento, e volta ao que estava
  const rule = page.getByRole('region', { name: 'Regra dos documentos' }); await rule.getByRole('button', { name: 'Tornar obrigatório' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Exigir documento' }).click(); await expect(rule.getByText('Obrigatório', { exact: true })).toBeVisible();
  const blocked = await page.request.post('/api/v1/budget/expenses', { headers: origin, data: { costCenterId: center.id, accountId: account.id, occurredOn: day, description: 'Sem nota', amountCents: 100, financeCheck: true } }); expect(blocked.status()).toBe(422); expect(await blocked.text()).toMatch(/documento/i);
  await rule.getByRole('button', { name: 'Tornar opcional' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Tornar opcional' }).click(); await expect(rule.getByText('Opcional', { exact: true })).toBeVisible();

  // dossiê da despesa
  await counters.getByRole('button', { name: /Aguardando validação/ }).click(); await list.locator('li').filter({ has: page.getByText(name, { exact: true }) }).first().getByRole('button', { name: 'Dossiê' }).click();
  const drawer = page.getByRole('dialog', { name: 'Dossiê' }); await expect(drawer.getByRole('heading', { name: 'Documentos' })).toBeVisible(); await expect(drawer.getByText('Nota fiscal ou recibo: nota-teste.pdf')).toBeVisible(); await expect(drawer.getByText(/SHA-256/).first()).toBeVisible(); await shot(page, 'dossie');
  await page.keyboard.press('Escape'); for (const t of await page.getByRole('button', { name: /fechar/i }).all()) await t.click().catch(() => undefined);

  // celular e modo escuro
  await page.setViewportSize({ width: 390, height: 844 }); await counters.getByRole('button', { name: /Sem documento/ }).click(); await shot(page, 'celular');
  await page.setViewportSize({ width: 1440, height: 900 }); await page.evaluate(() => localStorage.setItem('isp:theme', 'escuro')); await page.reload(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); await counters.getByRole('button', { name: /Aguardando validação/ }).click(); await list.locator('li').first().getByRole('button', { name: 'Dossiê' }).click(); await expect(page.getByRole('dialog', { name: 'Dossiê' }).getByRole('heading', { name: 'Documentos' })).toBeVisible(); await shot(page, 'escuro');
});
