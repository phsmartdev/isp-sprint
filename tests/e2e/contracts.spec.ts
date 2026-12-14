import zlib from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}

test('gestão de contratos: painel, funil, calendário, validação e etapa de implantação', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'carlos@yepnet.test');
  // no menu, Gestão de Contratos é um grupo; a Central de atenção é a entrada padrão
  await page.getByRole('button', { name: 'Gestão de Contratos' }).click();
  await page.getByRole('link', { name: 'Central de atenção' }).click();
  await expect(page.getByRole('heading', { name: 'Central de atenção' })).toBeVisible();
  await page.goto('/contracts?t=painel'); // aba agora fica no menu lateral
  await expect(page.getByText('Contratos ativos').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-painel.png', fullPage: true });
  await page.goto('/contracts?t=funil'); // aba agora fica no menu lateral
  await expect(page.getByRole('heading', { name: /Cadastro e validação/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-funil.png', fullPage: true });
  await page.goto('/contracts?t=calendario'); // aba agora fica no menu lateral
  await expect(page.getByRole('button', { name: 'Próximo mês' })).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-calendario.png', fullPage: true });
  await page.goto('/contracts?t=lista'); // aba agora fica no menu lateral
  await page.getByLabel('Buscar contratos').fill('CTR-2026-052');
  await page.getByRole('link', { name: 'CTR-2026-052' }).click();
  await expect(page.getByText('Cadastro aguardando validação')).toBeVisible();
  await page.getByRole('button', { name: 'Validar cadastro' }).click();
  await page.getByRole('button', { name: 'Validar e iniciar implantação' }).click();
  await expect(page.getByText('Cadastro validado', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ver o contrato' }).click();
  await page.getByRole('tab', { name: /Processos/ }).click();
  const erp = page.locator('li').filter({ hasText: 'Cadastrar/atualizar no ERP' }).first();
  await erp.getByRole('button', { name: 'Registrar' }).click();
  await page.getByLabel('Código/referência no ERP').fill('ERP-E2E-1');
  await page.getByRole('button', { name: 'Concluir etapa' }).click();
  await expect(page.getByText(/Feita por Carlos Silva .* ERP ERP-E2E-1/)).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-ficha.png', fullPage: true });
  await page.getByRole('tab', { name: /Versões/ }).click();
  await expect(page.getByText('v1')).toBeVisible();
  await page.getByRole('tab', { name: 'Linha do tempo' }).click();
  await expect(page.getByText('Cadastro validado', { exact: true })).toBeVisible();
});

test('oportunidade fechada: cadastrar contrato com os dados do CRM', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'carlos@yepnet.test');
  await page.goto('/opportunities?view=lista&status=encerradas');
  const rows = page.locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  // procura uma venda fechada ainda sem contrato
  let found = false;
  const total = Math.min(15, await rows.count());
  for (let i = 0; i < total && !found; i++) {
    await page.goto('/opportunities?view=lista&status=encerradas');
    await expect(rows.first()).toBeVisible();
    await rows.nth(i).click();
    await page.waitForURL(/\/opportunities\/[0-9a-f-]{36}$/);
    const btn = page.getByRole('button', { name: 'Cadastrar contrato' });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    if (await btn.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) { await btn.click(); found = true; }
  }
  expect(found).toBe(true);
  await expect(page.getByRole('heading', { name: 'Novo contrato' })).toBeVisible();
  await expect(page.getByText('Oportunidade de origem')).toBeVisible();
  await page.getByLabel('Número do contrato').fill('CT-E2E-900');
  await page.getByLabel('Prazo (meses)').fill('12');
  await page.getByLabel('Início da vigência').fill('2026-11-01');
  await expect(page.getByLabel('Término da vigência')).toHaveValue('2027-10-31');
  await page.getByRole('radiogroup', { name: 'Serviço do contrato' }).getByLabel('Serviços de telecom').check();
  const z = page.getByRole('group', { name: 'Cadastro Zenith' });
  await z.getByLabel('Empresa detentora do contrato').selectOption('UPNET');
  await z.getByLabel('Alias / apelido').fill('Contrato E2E');
  await z.getByLabel('Tipo de SLA').selectOption({ index: 1 });
  await z.getByRole('group', { name: 'Contrato de rede gerenciada' }).getByLabel('Não').check();
  await z.getByRole('group', { name: 'Possuirá IP público' }).getByLabel('Não').check();
  await z.getByLabel('Ilimitado').check();
  await z.getByRole('textbox', { name: 'Nome' }).first().fill('Técnico Fictício');
  await z.getByRole('textbox', { name: 'Nome' }).nth(1).fill('Administrativo Fictício');
  await page.screenshot({ path: 'test-results/contracts-novo.png', fullPage: true });
  await page.getByRole('button', { name: 'Cadastrar contrato' }).click();
  await expect(page.getByRole('heading', { name: 'Contrato CT-E2E-900' })).toBeVisible();
  await page.goto('/intelligence?v=contratos');
  await expect(page.getByText('Receita mensal contratada')).toBeVisible();
  await expect(page.getByText('Aguardando ERP').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-intel.png', fullPage: true });
});

test('vincula contrato validado a uma oportunidade ganha que já tem contrato', async ({ page }) => {
  await login(page, 'carlos@yepnet.test');
  const request = page.request;
  const me = await (await request.get('/api/v1/me')).json();
  const lookups = await (await request.get('/api/v1/meta/lookups')).json();
  const stamp = Date.now().toString(36);
  const createdOpp = await request.post('/api/v1/opportunities', { data: { newContact: { name: `Origem ${stamp}`, segment: 'empresarial' }, planId: lookups.plans[0].id } });
  expect(createdOpp.ok(), await createdOpp.text()).toBe(true);
  const o = await createdOpp.json();
  const initial = await (await request.get(`/api/v1/opportunities/${o.id}`)).json();
  const won = await request.post(`/api/v1/opportunities/${o.id}/transition`, { data: { toStage: 'ganha', confirm: true, rowVersion: initial.rowVersion } });
  expect(won.ok(), await won.text()).toBe(true);

  const createContract = async (suffix: string, opportunityId?: string) => {
    const response = await request.post('/api/v1/contracts', {
      data: {
        opportunityId, contactId: initial.contactId, commercialOwnerId: me.user.id, billingType: 'recorrente',
        version: {
          number: `VINC-${stamp}-${suffix}`, object: 'Teste de origem comercial', signedAt: '2026-10-01', startAt: '2026-10-01',
          termMonths: 12, monthlyCents: 10000, items: [{ description: 'Serviço recorrente', qty: 1, unitCents: 10000 }],
        },
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).id as string;
  };
  const first = await createContract('1', o.id);
  const second = await createContract('2', o.id);
  const avulso = await createContract('3');
  expect((await request.post(`/api/v1/contracts/${avulso}/validate`)).ok()).toBe(true);
  const before = await (await request.get(`/api/v1/contracts/${avulso}`)).json();

  await page.goto(`/contracts/${avulso}`);
  await page.getByRole('button', { name: 'Vincular oportunidade' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vincular oportunidade' });
  await dialog.getByLabel('Buscar por código ou título').fill(`OP-${initial.code}`);
  await dialog.getByRole('button', { name: new RegExp(`OP-${initial.code} ·`) }).click();
  await dialog.getByRole('button', { name: 'Confirmar vínculo' }).click();
  await expect(page.getByRole('link', { name: new RegExp(`OP-${initial.code} ·`) })).toBeVisible();

  const after = await (await request.get(`/api/v1/contracts/${avulso}`)).json();
  expect(after.stage).toBe(before.stage);
  expect(after.currentVersion).toBe(before.currentVersion);
  expect(after.processes.map((p: { id: string }) => p.id)).toEqual(before.processes.map((p: { id: string }) => p.id));
  expect((await request.put(`/api/v1/contracts/${avulso}/source-opportunity`, { data: { opportunityId: o.id } })).ok()).toBe(true);
  const timeline = await (await request.get(`/api/v1/contracts/${avulso}/timeline`)).json();
  expect(timeline.items.filter((i: { type: string }) => i.type === 'oportunidade_vinculada')).toHaveLength(1);

  await page.goto(`/opportunities/${o.id}`);
  const list = page.getByRole('region', { name: 'Contratos vinculados' });
  for (const id of [first, second, avulso]) await expect(list.locator(`a[href="/contracts/${id}"]`)).toBeVisible();
});

test('a medição usa só a franquia cadastrada e preserva quantidades manuais', async ({ page }) => {
  await login(page, 'carlos@yepnet.test');
  const request = page.request;
  const me = await (await request.get('/api/v1/me')).json();
  const createdOpp = await request.post('/api/v1/opportunities', { data: { newContact: { name: `Teste franquia ${Date.now()}`, segment: 'governamental' } } });
  expect(createdOpp.ok(), await createdOpp.text()).toBe(true);
  const created = await request.post('/api/v1/contracts', { data: {
    contactId: (await createdOpp.json()).contactId, commercialOwnerId: me.user.id, kind: 'publico', legalRegime: 'lei_14133',
    version: { number: `FRQ-${Date.now()}`, object: 'Teste das quantidades mensais', termMonths: 12, monthlyCents: 10000,
      items: [{ description: 'Licença com franquia', qty: 1, unitCents: 10000, kind: 'recorrente' }] },
  } });
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = await created.json();
  const lines = await request.post(`/api/v1/contracts/${id}/lines`, { data: { items: [
    { itemNumber: '20', description: 'Licença sem franquia', unit: 'UN', classification: 'recorrente', qty: 12, price: 100 },
    { itemNumber: '21', description: 'Instalação sob demanda', unit: 'UN', classification: 'demanda', qty: 5, price: 50 },
  ] } });
  expect(lines.ok(), await lines.text()).toBe(true);

  await page.goto(`/contracts/${id}?aba=empenhos`);
  await page.getByRole('button', { name: 'Nova medição', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Nova medição' });
  await modal.getByLabel('Quantidade do item 21', { exact: true }).fill('2');
  await modal.getByRole('button', { name: 'Preencher a franquia mensal' }).click();
  await expect(modal.getByLabel('Quantidade do item 1', { exact: true })).toHaveValue('1');
  await expect(modal.getByLabel('Quantidade do item 20', { exact: true })).toHaveValue('');
  await expect(modal.getByLabel('Quantidade do item 21', { exact: true })).toHaveValue('2');
  await expect(modal.getByText(/Franquia mensal não informada.*Licença sem franquia/)).toBeVisible();
});

test('confere itens e preços da emissão antes de registrar uma NE', async ({ page }) => {
  await login(page, 'carlos@yepnet.test');
  const request = page.request;
  const me = await (await request.get('/api/v1/me')).json();
  const opp = await request.post('/api/v1/opportunities', { data: { newContact: { name: `Órgão NE ${Date.now()}`, segment: 'governamental' } } });
  expect(opp.ok(), await opp.text()).toBe(true);
  const suffix = Date.now().toString(36);
  const created = await request.post('/api/v1/contracts', { data: {
    contactId: (await opp.json()).contactId, commercialOwnerId: me.user.id, kind: 'publico', legalRegime: 'lei_14133',
    version: { number: `NE-${suffix}`, object: 'Nota de empenho para conferência', termMonths: 12, monthlyCents: 0, items: [] },
  } });
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = await created.json();
  const root = `/api/v1/contracts/${id}`;
  const description = 'Serviço de manutenção da infraestrutura municipal, com instalação e conferência de conectores na unidade norte';
  const createdLines = await request.post(`${root}/lines`, { data: { items: [
    { itemNumber: '12', arpItemNumber: 'ARP-072', description, unit: 'UN', classification: 'demanda', qty: 20, price: 100 },
    { itemNumber: '13', description: 'Serviço de manutenção da infraestrutura municipal — credencial', unit: 'H', classification: 'demanda', qty: 20, price: 25 },
    { itemNumber: '14', description: 'Atendimento avulso', unit: 'UN', classification: 'demanda', qty: 20, price: 25 },
  ] } });
  expect(createdLines.ok(), await createdLines.text()).toBe(true);
  const control = await (await request.get(`${root}/commitment-control`)).json();
  const current = control.today.slice(0, 7);
  const [year, month] = current.split('-').map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 15)).toISOString().slice(0, 10);
  const adjusted = await request.post(`${root}/commitment-control/adjustments`, { data: {
    indexName: 'IPCA', mode: 'percentual', index: '20', baseDate: previous, startCompetence: current, repriceOpen: false,
  } });
  expect(adjusted.ok(), await adjusted.text()).toBe(true);

  await page.goto(`/contracts/${id}?aba=empenhos`);
  await page.getByRole('button', { name: 'Registrar empenho', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Registrar empenho (NE)' });
  const search = form.getByRole('searchbox', { name: 'Buscar item do contrato' });
  await search.fill('arp-072');
  const row = form.getByRole('listitem').filter({ hasText: 'ARP-072' });
  await expect(row).toContainText(/R\$\s*120,00/);
  await row.locator('summary').press('Enter');
  await expect(row.locator('details > p')).toHaveText(description);
  await form.getByLabel('Nº da NE').fill(`NE-${suffix}`);
  await form.getByLabel('Emissão').fill(previous);
  await expect(row).toContainText(/R\$\s*100,00/);
  await row.getByLabel('Qtde NE item 12').fill('2');
  await row.getByLabel('Código NE item 12').fill('NE-ITEM-A');
  await expect(row).toContainText(/R\$\s*200,00/);
  await search.fill('credencial');
  await form.getByLabel('Qtde NE item 13').fill('1');
  await search.fill('item inexistente');
  await expect(form.getByText('Nenhum item encontrado')).toBeVisible();
  await form.getByRole('button', { name: 'Limpar busca' }).click();
  await expect(form.getByLabel('Qtde NE item 12')).toHaveValue('2');
  await expect(form.getByLabel('Código NE item 12')).toHaveValue('NE-ITEM-A');
  await expect(form.getByLabel('Qtde NE item 13')).toHaveValue('1');
  await form.getByRole('button', { name: 'Conferir nota' }).click();

  const review = page.getByRole('dialog', { name: 'Conferir itens da nota de empenho' });
  await expect(review).toContainText('NE-ITEM-A');
  await expect(review).toContainText(/R\$\s*225,00/);
  await expect(review).not.toContainText('Atendimento avulso');
  await review.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(review).not.toBeVisible();
  const result = await (await request.get(`${root}/commitment-control`)).json();
  const note = result.commitments.find((n: { number: string }) => n.number === `NE-${suffix.toUpperCase()}`);
  expect(note.valueV4).toBe(2250000);
  expect(note.items.find((i: { code: string }) => i.code === 'NE-ITEM-A').price4).toBe(1000000);
});

test('modelos com timbrado, gerar contrato, saldo de medição, painel por tipo e relatório completo', async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, 'carlos@yepnet.test');
  await page.goto('/contracts?t=painel');
  await expect(page.getByText('Faturamento total no período')).toBeVisible();
  for (const t of ['Recorrente', 'Frequente', 'Medição']) await expect(page.getByLabel('Faturamento por tipo de contrato').getByText(t, { exact: false }).first()).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-painel2.png', fullPage: true });
  // modelo .docx
  await page.goto('/settings/modelos?aba=contratos'); // modelos de contrato ficam em Configurações → Modelos
  // modelo com a arte (mesmo editor dos modelos de proposta)
  await expect(page.getByRole('heading', { name: 'Modelos de contrato' })).toBeVisible();
  await page.getByRole('button', { name: 'Novo modelo' }).click();
  await expect(page.getByRole('heading', { name: 'Modelo: Contrato padrão' })).toBeVisible();
  await expect(page.getByLabel('Usado para contratos do tipo')).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-modelo-arte.png', fullPage: true });
  await page.getByRole('button', { name: 'Fechar', exact: true }).last().click();
  await page.getByRole('button', { name: 'Subir modelo' }).click();
  await page.getByLabel('Nome do modelo').fill('Contrato padrão Yepnet');
  await page.locator('#tm-file').setInputFiles('tests/e2e/fixtures/modelo-contrato.docx');
  await page.getByRole('button', { name: 'Salvar modelo' }).click();
  await expect(page.getByText(/Modelo salvo: \d+ campo/)).toBeVisible();
  await page.locator('section').filter({ hasText: 'Modelos em Word (opcional)' }).getByRole('button', { name: 'Editar' }).first().click();
  await expect(page.getByText('{{prazo_instalacao}}', { exact: true })).toBeVisible();
  await page.getByLabel('Rótulo').first().fill('Prazo de instalação');
  await page.getByRole('button', { name: 'Salvar modelo' }).click();
  await page.screenshot({ path: 'test-results/contracts-modelos.png', fullPage: true });
  // gera para um contrato vigente
  await page.goto('/contracts?t=lista'); // aba agora fica no menu lateral
  await page.getByLabel('Buscar contratos').fill('CTR-2025-031');
  await page.getByRole('link', { name: 'CTR-2025-031' }).click();
  await page.getByRole('tab', { name: 'Documentos' }).click();
  await page.getByRole('button', { name: 'Gerar pelo modelo' }).click();
  await page.getByLabel('Modelo', { exact: true }).selectOption({ label: 'Contrato padrão Yepnet (Word)' });
  await page.getByLabel('Prazo de instalação').fill('10 dias úteis');
  await page.getByRole('button', { name: 'Gerar documento' }).click();
  await expect(page.getByText(/Contrato gerado: .* - CONTRATO - /)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assinar (ZapSign)' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Assinar (ZapSign)' }).first().click();
  await expect(page.getByRole('heading', { name: 'Enviar para assinatura (ZapSign)' })).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-assinar.png', fullPage: true });
  await page.getByRole('button', { name: 'Cancelar' }).click();
  // medição
  await page.goto('/contracts?t=lista');
  await page.getByLabel('Buscar contratos').fill('ATA-2025-007');
  await page.getByRole('link', { name: 'ATA-2025-007' }).click();
  // consumo e extrato ficam dentro de Execução (14/12/2026)
  await page.getByRole('tab', { name: 'Execução' }).click();
  await page.getByRole('tab', { name: 'Consumo e saldo' }).click();
  await expect(page.getByText('Disponível', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-saldo.png', fullPage: true });
  // relatório completo
  await page.goto('/contracts?t=relatorios');
  await expect(page.getByRole('heading', { name: 'Relatório completo de contratos' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'ATA-2025-007' })).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-relatorio.png', fullPage: true });
});

test('oportunidade de cliente da base pergunta sobre Sucesso do Cliente', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page, 'carlos@yepnet.test');
  await page.goto('/opportunities/new');
  await page.getByRole('radio', { name: /Cliente da carteira/ }).click();
  await page.locator('#no-search').fill('Sérgio Torres');
  await page.getByRole('list', { name: 'Resultados' }).getByRole('button').filter({ hasText: 'Ativo' }).first().click();
  await expect(page.getByText('Acionar o processo de Sucesso do Cliente?')).toBeVisible();
  await page.getByLabel('Tipo de venda').selectOption({ label: 'Venda Consultiva' });
  await page.getByLabel('Filial').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Iniciar Negociação' }).click();
  await expect(page.getByText('Responda se aciona Sucesso do Cliente')).toBeVisible();
  await page.getByRole('radio', { name: 'Sim, acionar' }).check();
  await page.getByRole('button', { name: 'Iniciar Negociação' }).click();
  await expect(page.getByText(/Sucesso do Cliente acionado/)).toBeVisible();
  await expect(page).toHaveURL(/\/opportunities\/[0-9a-f-]{36}$/);
});

/** PNG pesado (ruído, sem compressão) para simular uma arte grande exportada do Canva. */
function heavyPng(w: number, h: number) {
  const crc = (b: Buffer) => { const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(b) >>> 0); return c; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([len, td, crc(td)]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w * 3; x++) raw[y * (w * 3 + 1) + 1 + x] = (x * 7 + y * 13 + ((x * y) % 251)) & 0xff ^ ((Math.random() * 40) | 0); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

test('arte grande do modelo é reduzida no navegador e cabe no limite de envio da hospedagem', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page, 'carlos@yepnet.test');
  await page.goto('/settings/contract-templates');
  await page.getByRole('button', { name: 'Novo modelo' }).click();
  const png = heavyPng(1700, 1150);
  expect(png.length).toBeGreaterThan(5_000_000);
  const sizes: number[] = [];
  page.on('request', (r) => { if (r.url().includes('/pages') && r.method() === 'POST') sizes.push(r.postDataBuffer()?.length ?? 0); });
  await page.locator('input[type="file"][accept="image/png,image/jpeg"]').setInputFiles({ name: 'timbrado.png', mimeType: 'image/png', buffer: png });
  await expect.poll(() => sizes.length, { timeout: 20_000 }).toBe(1);
  expect(sizes[0]).toBeLessThan(4_400_000);
  await expect(page.getByText(/Página 1|1 página|página 1/i).first()).toBeVisible({ timeout: 15_000 });
});

test('consumo e empenho: ritmo contra o tempo, esgotamento previsto e empenho com saldo', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'carlos@yepnet.test');
  const api = page.request;
  const today = new Date().toISOString().slice(0, 10);
  const shift = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const lk = await (await api.get('/api/v1/meta/lookups')).json();
  const o = await (await api.post('/api/v1/opportunities', { data: { newContact: { name: `Prefeitura E2E Consumo ${Date.now().toString(36)}`, segment: 'governamental' }, planId: lk.plans[0].id } })).json();
  const cur = await (await api.get(`/api/v1/opportunities/${o.id}`)).json();
  expect((await api.post(`/api/v1/opportunities/${o.id}/transition`, { data: { toStage: 'ganha', confirm: true, rowVersion: cur.rowVersion } })).ok()).toBe(true);
  const me = await (await api.get('/api/v1/me')).json();
  const created = await api.post('/api/v1/contracts', { data: { opportunityId: o.id, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_14133', initialBalanceCents: 1_200_000, commercialOwnerId: me.user.id, version: { number: `E2E-${Date.now().toString(36)}`, object: 'Medição pública', signedAt: shift(-185), startAt: shift(-180), termMonths: 12, monthlyCents: 0, items: [], publicTerms: { agency: 'Prefeitura E2E', processNumber: '1/2026', modality: 'pregao', commitmentNote: null, budgetLine: null, extensionMaxMonths: 120 } } } });
  expect(created.status(), await created.text()).toBe(201);
  const id = (await created.json()).id;
  expect((await api.post(`/api/v1/contracts/${id}/validate`)).ok()).toBe(true);
  expect((await api.post(`/api/v1/contracts/${id}/ledger`, { data: { kind: 'consumo', amountCents: 900_000, occurredOn: today, description: 'Medição do mês' } })).status()).toBe(201);

  await page.goto(`/contracts/${id}`);
  await page.getByRole('tab', { name: 'Execução' }).click();
  await page.getByRole('tab', { name: 'Consumo e saldo' }).click();
  const ind = page.getByRole('region', { name: 'Indicador de consumo' });
  await expect(ind).toContainText('75%');
  await expect(ind.getByRole('alert')).toContainText('antes do fim da vigência');
  const emp = page.getByRole('region', { name: 'Empenhos' });
  await emp.getByRole('button', { name: 'Registrar empenho' }).click();
  const dlg = page.getByRole('dialog', { name: 'Registrar empenho' });
  await dlg.getByLabel('Número da nota de empenho').fill('2026NE000777');
  await dlg.getByLabel('Valor (R$)').fill('10.000,00');
  await dlg.getByRole('button', { name: 'Registrar' }).click();
  await expect(emp).toContainText('2026NE000777');
  await expect(emp).toContainText('R$ 10.000,00 de R$ 10.000,00');
});

test('execução: item sem saldo, Converter mostra antes e depois pelo mesmo valor e a gestão pede aprovação', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'carlos@yepnet.test');
  const api = page.request;
  const year = new Date().getFullYear();
  const comp = new Date().toISOString().slice(0, 7);
  const me = await (await api.get('/api/v1/me')).json();
  const lk = await (await api.get('/api/v1/meta/lookups')).json();
  const o = await (await api.post('/api/v1/opportunities', { data: { newContact: { name: `Secretaria E2E Conversão ${Date.now().toString(36)}`, segment: 'governamental' }, planId: lk.plans[0].id } })).json();
  const cur = await (await api.get(`/api/v1/opportunities/${o.id}`)).json();
  expect((await api.post(`/api/v1/opportunities/${o.id}/transition`, { data: { toStage: 'ganha', confirm: true, rowVersion: cur.rowVersion } })).ok()).toBe(true);
  const created = await api.post('/api/v1/contracts', { data: { opportunityId: o.id, billingType: 'medicao', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: me.user.id, version: { number: `CV-${Date.now().toString(36)}`, object: 'Pontos e fibra', signedAt: `${year}-01-10`, startAt: `${year}-01-10`, termMonths: 12, monthlyCents: 0, totalCents: 1_000_000, items: [], publicTerms: { agency: 'Secretaria', processNumber: '1/2026', modality: 'Pregão', commitmentNote: null, budgetLine: null, extensionMaxMonths: null } } } });
  expect(created.status(), await created.text()).toBe(201);
  const id = (await created.json()).id;
  const rows = [
    { commitment: `${year}NE000501`, commitmentItem: '1', code: '1', itemNumber: '10', description: 'Lançamento de fibra óptica', unit: 'METRO', qty: 1000, unitPrice: 12.34, measured: [] },
    { commitment: `${year}NE000501`, commitmentItem: '2', code: '2', itemNumber: '20', description: 'Novo ponto RIGES', unit: 'UN', qty: 1, unitPrice: 7716.5, measured: [] },
  ];
  expect((await api.post(`/api/v1/contracts/${id}/commitment-control/import`, { data: { rows, measurements: [], importMeasurements: false } })).ok()).toBe(true);
  const g = await (await api.get(`/api/v1/contracts/${id}/commitment-control`)).json();
  const L = Object.fromEntries(g.lines.map((l: { itemNumber: string; id: string }) => [l.itemNumber, l.id]));
  expect((await api.post(`/api/v1/contracts/${id}/measurements`, { data: { competence: comp, kind: 'avulsa', title: 'Ponto entregue', items: [{ lineId: L['20'], qty: 1 }] } })).status()).toBe(201);

  await page.goto(`/contracts/${id}?aba=execucao&sub=itens`);
  const row = page.getByRole('row', { name: /Novo ponto RIGES/ });
  await expect(row).toContainText('Sem saldo');
  await page.getByRole('button', { name: 'Converter saldo para o item 20' }).click();
  const dlg = page.getByRole('dialog', { name: 'Converter saldo entre itens' });
  await dlg.getByLabel('3. De qual item sai o saldo (De)').selectOption({ index: 1 });
  await expect(dlg.getByRole('region', { name: 'Antes e depois' })).toContainText('Sai R$ 7.716,50 e entra R$ 7.716,50');
  await expect(dlg).toContainText('−625,3241 METRO');
  await dlg.getByLabel('4. Alinhamento com o cliente').fill('Cliente pediu mais um ponto por e-mail.');
  await page.screenshot({ path: 'test-results/contracts-converter.png', fullPage: true });
  await dlg.getByRole('button', { name: 'Enviar para aprovação da diretoria' }).click();
  await expect(page.getByRole('region', { name: 'Conversões aguardando aprovação' })).toContainText('CV-1');
  await expect(row).toContainText('Sem saldo'); // só muda depois da aprovação
});

test('aditivos: uso do limite legal de 25% e bloqueio acima dele em contrato público', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'carlos@yepnet.test');
  const api = page.request;
  const shift = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const lk = await (await api.get('/api/v1/meta/lookups')).json();
  const o = await (await api.post('/api/v1/opportunities', { data: { newContact: { name: `Câmara E2E Aditivo ${Date.now().toString(36)}`, segment: 'governamental' }, planId: lk.plans[0].id } })).json();
  const cur = await (await api.get(`/api/v1/opportunities/${o.id}`)).json();
  expect((await api.post(`/api/v1/opportunities/${o.id}/transition`, { data: { toStage: 'ganha', confirm: true, rowVersion: cur.rowVersion } })).ok()).toBe(true);
  const me = await (await api.get('/api/v1/me')).json();
  const created = await api.post('/api/v1/contracts', { data: { opportunityId: o.id, billingType: 'recorrente', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: me.user.id, version: { number: `AD-${Date.now().toString(36)}`, object: 'Link público', signedAt: shift(-40), startAt: shift(-35), termMonths: 12, monthlyCents: 100_000, items: [{ planId: null, description: 'Link', qty: 1, unitCents: 100_000 }], publicTerms: { agency: 'Câmara E2E', processNumber: '2/2026', modality: 'pregao', commitmentNote: null, budgetLine: null, extensionMaxMonths: 120 } } } });
  expect(created.status(), await created.text()).toBe(201);
  const id = (await created.json()).id;
  expect((await api.post(`/api/v1/contracts/${id}/validate`)).ok()).toBe(true);

  await page.goto(`/contracts/${id}`);
  await page.getByRole('tab', { name: 'Aditivos' }).click();
  const sec = page.getByRole('region', { name: 'Termos aditivos' });
  await expect(sec).toContainText('R$ 12.000,00');
  await sec.getByRole('button', { name: 'Registrar aditivo' }).click();
  const dlg = page.getByRole('dialog', { name: 'Registrar termo aditivo' });
  await dlg.getByRole('checkbox', { name: /Acréscimo de valor/ }).check();
  await dlg.getByLabel('Valor acrescido').fill('4000');
  await expect(dlg.getByRole('alert')).toContainText('Acima do limite legal de acréscimo');
  await expect(dlg).toContainText('Disponível no limite: R$ 3.000,00');
  await expect(dlg.getByRole('button', { name: 'Registrar aditivo' })).toBeDisabled();
  await dlg.getByLabel('Valor acrescido').fill('2400');
  await dlg.getByLabel('Diferença no valor mensal').fill('200');
  await dlg.getByLabel('Objeto do aditivo').fill('Inclusão de dois pontos de acesso');
  await dlg.getByRole('button', { name: 'Registrar aditivo' }).click();
  await expect(sec.getByText('Aditivo 1 · Acréscimo de valor/quantidade')).toBeVisible();
  await expect(sec).toContainText('20% de 25% · restam R$ 600,00');
  await expect(sec).toContainText('mensal +R$ 200,00');
  // valor do ano anterior (para o Booking não contar reajuste como crescimento)
  const yv = page.getByRole('region', { name: 'Valor por ano' });
  await yv.getByLabel('Valor mensal naquele ano').fill('900');
  await yv.getByLabel('Observação').fill('Antes do reajuste');
  await yv.getByRole('button', { name: 'Salvar valor' }).click();
  await expect(yv.getByText(/900,00\/mês/)).toBeVisible();
  // aditivo de prazo por duração (+12 meses) e reajuste só num item
  const endBefore = (await (await api.get(`/api/v1/contracts/${id}`)).json()).current.endAt as string;
  await sec.getByRole('button', { name: 'Registrar aditivo' }).click();
  const dlg2 = page.getByRole('dialog', { name: 'Registrar termo aditivo' });
  await dlg2.getByLabel('Número do aditivo').fill('2');
  await dlg2.getByRole('checkbox', { name: /Prorrogação de prazo/ }).check();
  await expect(dlg2.getByRole('radio', { name: 'Somar ao prazo atual' })).toBeChecked();
  await dlg2.getByLabel('Meses').fill('12');
  await expect(dlg2.getByLabel('Prazo do aditivo')).toContainText('novo término');
  await dlg2.getByRole('checkbox', { name: /^Reajuste/ }).check();
  await dlg2.getByRole('radio', { name: 'Itens específicos' }).check();
  await dlg2.getByLabel('Reajuste de Link (%)').fill('5');
  await dlg2.getByLabel('Objeto do aditivo').fill('Prorrogação por 12 meses e reajuste do link');
  await dlg2.getByRole('button', { name: 'Registrar aditivo' }).click();
  await expect(sec).toContainText('Prazo +12 meses');
  await expect(sec).toContainText('Reajuste por item: Link 5%');
  const after = (await (await api.get(`/api/v1/contracts/${id}`)).json()).current;
  expect(after.endAt > endBefore).toBe(true);
  await page.getByRole('tab', { name: /Versões/ }).click();
  await expect(page.getByText('Termo aditivo').first()).toBeVisible();
});

test('central de atenção: fila por gravidade, filtros, resolver na fila e visão executiva', async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, 'carlos@yepnet.test');
  const api = page.request;
  const shift = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const lk = await (await api.get('/api/v1/meta/lookups')).json();
  const me = await (await api.get('/api/v1/me')).json();
  const name = `Empresa E2E Atenção ${Date.now().toString(36)}`;
  const o = await (await api.post('/api/v1/opportunities', { data: { newContact: { name, segment: 'empresarial' }, planId: lk.plans[0].id } })).json();
  const cur = await (await api.get(`/api/v1/opportunities/${o.id}`)).json();
  expect((await api.post(`/api/v1/opportunities/${o.id}/transition`, { data: { toStage: 'ganha', confirm: true, rowVersion: cur.rowVersion } })).ok()).toBe(true);
  const created = await api.post('/api/v1/contracts', { data: { opportunityId: o.id, billingType: 'recorrente', kind: 'privado', commercialOwnerId: me.user.id, version: { number: `AT-${Date.now().toString(36)}`, object: 'Link', signedAt: shift(-345), startAt: shift(-340), termMonths: 12, monthlyCents: 300_000, items: [{ planId: null, description: 'Link', qty: 1, unitCents: 300_000 }] } } });
  expect(created.status(), await created.text()).toBe(201);
  const id = (await created.json()).id;
  expect((await api.post(`/api/v1/contracts/${id}/validate`)).ok()).toBe(true);
  expect((await api.post('/api/v1/contracts/alerts/run')).ok()).toBe(true);

  await page.goto('/contracts?t=atencao');
  await expect(page.getByRole('heading', { name: 'Central de atenção' })).toBeVisible();
  const summary = page.getByRole('region', { name: 'Resumo da central de atenção' });
  await expect(summary.getByRole('button', { name: /Crítico/ })).toBeVisible();
  const list = page.getByRole('list', { name: 'Itens que pedem ação' });
  const row = list.getByRole('listitem').filter({ hasText: `Renovação: ${name}` });
  await expect(row).toBeVisible();
  await expect(row).toContainText('R$ 36.000,00/ano');
  await page.screenshot({ path: 'test-results/contracts-atencao.png', fullPage: true });
  await page.getByRole('group', { name: 'Origem' }).getByRole('button', { name: /Notificação/ }).click();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Resolver' }).click();
  const dlg = page.getByRole('dialog', { name: 'Resolver notificação' });
  await dlg.getByLabel('Providência tomada').fill('Ofício de renovação enviado ao cliente');
  await dlg.getByRole('button', { name: 'Concluir notificação' }).click();
  await expect(row).toHaveCount(0);

  await page.goto('/contracts?t=painel'); // aba agora fica no menu lateral
  const ex = page.getByRole('region', { name: 'Visão executiva' });
  await expect(ex.getByText('Carteira contratada (12 meses)')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Receita em risco por janela' }).getByText('Vence em até 180 dias')).toBeVisible();
  await expect(ex.getByText('Dependência dos maiores clientes')).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-executivo.png', fullPage: true });
});

test('execução do contrato: SLA, ocorrência com multa, fiscal, cláusula e atestado no acervo', async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, 'carlos@yepnet.test');
  const api = page.request;
  const shift = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const lk = await (await api.get('/api/v1/meta/lookups')).json();
  const me = await (await api.get('/api/v1/me')).json();
  const name = `Órgão E2E Execução ${Date.now().toString(36)}`;
  const o = await (await api.post('/api/v1/opportunities', { data: { newContact: { name, segment: 'governamental' }, planId: lk.plans[0].id } })).json();
  const cur = await (await api.get(`/api/v1/opportunities/${o.id}`)).json();
  expect((await api.post(`/api/v1/opportunities/${o.id}/transition`, { data: { toStage: 'ganha', confirm: true, rowVersion: cur.rowVersion } })).ok()).toBe(true);
  const created = await api.post('/api/v1/contracts', { data: { opportunityId: o.id, billingType: 'recorrente', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: me.user.id, version: { number: `EX-${Date.now().toString(36)}`, object: 'Link', signedAt: shift(-200), startAt: shift(-195), termMonths: 12, monthlyCents: 200_000, items: [{ planId: null, description: 'Link', qty: 1, unitCents: 200_000 }], publicTerms: { agency: 'Órgão E2E', processNumber: '9/2026', modality: 'pregao', commitmentNote: null, budgetLine: null, extensionMaxMonths: 120 } } } });
  expect(created.status(), await created.text()).toBe(201);
  const id = (await created.json()).id;
  expect((await api.post(`/api/v1/contracts/${id}/validate`)).ok()).toBe(true);

  await page.goto(`/contracts/${id}?aba=execucao`);
  await expect(page.getByRole('tab', { name: 'Execução' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'SLA, ocorrências e atestados' }).click();
  const sla = page.getByRole('region', { name: 'SLA contratado e realizado' });
  await sla.getByRole('button', { name: 'Cadastrar SLA' }).click();
  let dlg = page.getByRole('dialog', { name: 'Cadastrar SLA' });
  await dlg.getByLabel(/Meta \(mínimo/).fill('99,5');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(sla).toContainText('até 3,6 h fora do ar por mês');
  await sla.getByRole('button', { name: 'Registrar mês' }).click();
  dlg = page.getByRole('dialog', { name: /Registrar mês/ });
  await dlg.getByLabel(/Realizado/).fill('99,1');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(sla.getByText(/99,1%/)).toBeVisible();

  const occ = page.getByRole('region', { name: 'Ocorrências e penalidades' });
  await occ.getByRole('button', { name: 'Registrar ocorrência' }).click();
  dlg = page.getByRole('dialog', { name: 'Registrar ocorrência' });
  await dlg.getByLabel('Tipo').selectOption('multa');
  await dlg.getByLabel('Resumo').fill('Multa por indisponibilidade em setembro');
  await expect(dlg.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  await dlg.getByLabel('Valor (obrigatório)').fill('1500');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(occ).toContainText('Multa por indisponibilidade em setembro');
  await expect(page.getByLabel('Resumo da execução')).toContainText('1.500,00');

  const parties = page.getByRole('region', { name: 'Fiscal e gestor do órgão' });
  await parties.getByRole('listitem').filter({ hasText: 'Fiscal técnico' }).getByRole('button', { name: 'Definir' }).click();
  dlg = page.getByRole('dialog', { name: 'Fiscal técnico' });
  await dlg.getByLabel('Nome').fill('Fiscal Fictício');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(parties).toContainText('Fiscal Fictício');

  const certs = page.getByRole('region', { name: 'Atestados de capacidade técnica' });
  await expect(certs).toContainText('Metade da vigência cumprida');
  await certs.getByRole('button', { name: 'Registrar atestado' }).click();
  dlg = page.getByRole('dialog', { name: 'Atestado de capacidade técnica' });
  await dlg.getByLabel('Situação').selectOption('recebido');
  await dlg.getByLabel('Emitente (órgão/empresa)').fill('Órgão E2E');
  await dlg.getByLabel('Serviços atestados').fill('Link dedicado de 1 Gbps fictício');
  await dlg.locator('input[type="file"]').setInputFiles({ name: 'atestado.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF') });
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(certs.getByText('Recebido').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/contracts-execucao.png', fullPage: true });

  await page.goto('/contracts?t=atestados');
  await page.getByLabel('Buscar atestados').fill('1 Gbps fictício');
  await expect(page.getByRole('cell', { name: new RegExp(name) })).toBeVisible();
});

test('linha do tempo única: próximos prazos, filtro por assunto, só críticos e busca', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'carlos@yepnet.test');
  const api = page.request;
  const shift = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const lk = await (await api.get('/api/v1/meta/lookups')).json();
  const me = await (await api.get('/api/v1/me')).json();
  const o = await (await api.post('/api/v1/opportunities', { data: { newContact: { name: `Órgão E2E Linha ${Date.now().toString(36)}`, segment: 'governamental' }, planId: lk.plans[0].id } })).json();
  const cur = await (await api.get(`/api/v1/opportunities/${o.id}`)).json();
  expect((await api.post(`/api/v1/opportunities/${o.id}/transition`, { data: { toStage: 'ganha', confirm: true, rowVersion: cur.rowVersion } })).ok()).toBe(true);
  const created = await api.post('/api/v1/contracts', { data: { opportunityId: o.id, billingType: 'recorrente', kind: 'publico', legalRegime: 'lei_14133', commercialOwnerId: me.user.id, version: { number: `LT-${Date.now().toString(36)}`, object: 'Link', signedAt: shift(-100), startAt: shift(-95), termMonths: 12, monthlyCents: 150_000, items: [{ planId: null, description: 'Link', qty: 1, unitCents: 150_000 }], publicTerms: { agency: 'Órgão E2E', processNumber: '11/2026', modality: 'pregao', commitmentNote: null, budgetLine: null, extensionMaxMonths: 120 } } } });
  expect(created.status(), await created.text()).toBe(201);
  const id = (await created.json()).id;
  expect((await api.post(`/api/v1/contracts/${id}/validate`)).ok()).toBe(true);
  expect((await api.post(`/api/v1/contracts/${id}/occurrences`, { data: { kind: 'glosa', occurredOn: shift(0), title: 'Glosa fictícia de outubro', amountCents: 80_000, responseDueAt: shift(3) } })).status()).toBe(201);
  expect((await api.post(`/api/v1/contracts/${id}/clauses`, { data: { kind: 'obrigacao', reference: 'Cláusula 9.1', title: 'Entrega do relatório trimestral', deadline: shift(20) } })).status()).toBe(201);
  expect((await api.post(`/api/v1/contracts/${id}/parties`, { data: { role: 'gestor', name: 'Gestor Fictício da Linha' } })).status()).toBe(201);

  await page.goto(`/contracts/${id}?aba=historico`);
  const up = page.getByRole('region', { name: 'Próximos prazos' });
  await expect(up).toContainText('Responder ocorrência: Glosa fictícia de outubro');
  await expect(up).toContainText('em 3 dias');
  await expect(up).toContainText('Cláusula 9.1: Entrega do relatório trimestral');
  const list = page.locator('li[data-critical]');
  await expect(list.filter({ hasText: 'Glosa fictícia de outubro' })).toBeVisible();

  const filters = page.getByRole('group', { name: 'Filtrar linha do tempo por assunto' });
  await filters.getByRole('button', { name: /^Execução/ }).click();
  await expect(page.getByText('Gestor Fictício da Linha', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('Cadastro validado', { exact: true })).toHaveCount(0);
  await filters.getByRole('button', { name: /^Tudo/ }).click();
  await expect(page.getByText('Cadastro validado', { exact: true })).toBeVisible();

  await page.getByLabel(/Só críticos/).check();
  await expect(page.getByText('Cadastro validado', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Glosa fictícia de outubro \(R\$/)).toBeVisible();
  await page.getByLabel(/Só críticos/).uncheck();
  await page.getByLabel('Buscar na linha do tempo').fill('9.1');
  await expect(page.getByText(/Cláusula crítica Cláusula 9.1/)).toBeVisible();
  await expect(page.getByText('Cadastro validado', { exact: true })).toHaveCount(0);
  await page.getByLabel('Buscar na linha do tempo').fill('');
  await page.screenshot({ path: 'test-results/contracts-linha-do-tempo.png', fullPage: true });
});
