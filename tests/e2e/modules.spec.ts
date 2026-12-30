import { expect, test, type Page } from '@playwright/test';

/** Etapa 1 — módulos de negócio, funcionalidades e ações sensíveis. Restaura a configuração ao final. */
const SHOTS = process.env.E2E_SHOTS;
async function login(page: Page, email: string, password = 'Sprint@2026') {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await login(page, 'carlos@yepnet.test');
  const H = { origin: new URL(page.url()).origin };
  await page.request.put('/api/v1/admin/modules/contratos', { headers: H, data: { enabled: true, mode: 'todos', disabledFeatures: [], note: 'Restaura após o teste E2E' } });
  await page.close();
});

const H = (page: Page) => ({ origin: new URL(page.url()).origin });
const NOTE = 'Teste E2E da central de módulos';

test('Central de módulos: filtra, desliga funcionalidade com impacto e motivo, descarta, cria e retira regras, consulta matriz, prévia e auditoria', async ({ page }, info) => {
  test.setTimeout(120_000); page.setDefaultTimeout(8_000);
  await login(page, 'carlos@yepnet.test');
  // catálogo e filtros
  await page.goto('/settings/modulos');
  const cards = page.getByRole('group', { name: 'Situação dos módulos' });
  await expect(cards.getByRole('button', { name: /9 Módulos de negócio/ })).toHaveAttribute('aria-pressed', 'true');
  await cards.getByRole('button', { name: /Só liberados/ }).click();
  await expect(page.getByRole('button', { name: 'Configurar Pessoas & Gestão' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Configurar CRM' })).toHaveCount(0);
  await cards.getByRole('button', { name: /Módulos de negócio/ }).click();
  await page.getByLabel('Buscar módulo').fill('renovacoes'); await expect(page.getByRole('button', { name: /^Configurar / })).toHaveCount(1); await page.getByLabel('Buscar módulo').fill('');
  // descartar alteração pendente ao sair, por aba e por link do menu
  await page.getByRole('button', { name: 'Configurar Contratos' }).click(); await page.getByRole('tab', { name: 'Funcionalidades' }).click();
  await page.getByLabel(/Atas de registro de preços/).uncheck();
  await expect(page.getByText('1 alteração não salva')).toBeVisible(); await shot(page, 'modulo-funcionalidades');
  await page.getByRole('tab', { name: 'Matriz de acesso' }).click(); await page.getByRole('dialog', { name: 'Descartar as alterações?' }).getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.getByLabel(/Atas de registro de preços/)).not.toBeChecked();
  await page.getByRole('link', { name: 'Segurança', exact: true }).first().click(); await expect(page.getByRole('dialog', { name: 'Descartar as alterações?' })).toBeVisible(); await page.getByRole('button', { name: 'Cancelar' }).click(); await expect(page).toHaveURL(/modulos/);
  // impacto, motivo e gravação
  await page.getByRole('button', { name: 'Revisar e salvar' }).click(); const dlg = page.getByRole('dialog', { name: 'Revisar mudança em Contratos' });
  await expect(dlg.getByText(/Muda o acesso de \d+ de \d+ pessoas/)).toBeVisible(); await expect(dlg.getByRole('button', { name: 'Salvar Contratos' })).toBeDisabled(); await shot(page, 'modulo-impacto');
  expect((await page.request.get('/api/v1/arps')).status()).toBe(200);
  await dlg.getByLabel('Motivo').fill(NOTE); await dlg.getByRole('button', { name: 'Salvar Contratos' }).click(); await expect(page.getByText('Contratos: alteração salva')).toBeVisible();
  expect((await page.request.get('/api/v1/arps')).status()).toBe(403);
  await page.getByRole('tab', { name: 'Histórico' }).click(); await expect(page.getByText(/Desligou: Atas de registro de preços\. Motivo: Teste E2E/).first()).toBeVisible();
  await page.goto('/contracts'); await expect(page.getByRole('heading', { name: 'Painel', exact: true })).toBeVisible(); await expect(page.getByRole('link', { name: 'Atas de Registro de Preço' })).toHaveCount(0);
  // regras: liberar com validade, bloquear e retirar
  const next = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  await page.goto('/settings/modulos?modulo=projetos&secao=regras');
  for (const [effect, until] of [['liberar', next], ['bloquear', '']] as const) {
    await page.getByRole('button', { name: 'Nova regra' }).click(); const g = page.getByRole('dialog');
    await g.getByLabel('Para', { exact: true }).selectOption('usuario'); await g.getByLabel('Pessoa').selectOption({ label: 'Lucas Lima' });
    await g.getByLabel('Regra', { exact: true }).selectOption(effect); await g.getByLabel('Válida até (opcional)').fill(until); await g.getByLabel('Motivo').fill(NOTE);
    await g.getByRole('button', { name: 'Ver impacto' }).click(); await expect(g.getByText(effect === 'liberar' ? /Nenhuma das/ : /Muda o acesso de 1 de/)).toBeVisible(); await g.getByRole('button', { name: 'Registrar regra' }).click(); await expect(g).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Regras' }).getByRole('listitem')).toHaveCount(1); // a nova entra no lugar da anterior
    await expect(page.getByRole('list', { name: 'Regras' }).getByText(effect === 'liberar' ? /^Até/ : /^Sem prazo/)).toBeVisible();
  }
  // matriz e detalhe da célula
  await page.getByRole('tab', { name: 'Matriz de acesso' }).click(); await page.getByLabel('Buscar pessoa').fill('lucas');
  await page.getByRole('button', { name: /^Projetos, Lucas.*Bloqueado/ }).click(); await expect(page.getByRole('dialog').getByText(/Bloqueio da pessoa/)).toBeVisible(); await shot(page, 'matriz-celula');
  // dar ou retirar o acesso direto da matriz: abre o mesmo diálogo das regras, já com a pessoa e a regra
  const mud = page.getByRole('region', { name: 'Mudar acesso' });
  await expect(mud.getByRole('button', { name: 'Desfazer a regra' })).toBeVisible();
  await mud.getByRole('button', { name: 'Liberar Projetos' }).click();
  const gd = page.getByRole('dialog', { name: 'Liberar ou bloquear Projetos' });
  await expect(gd.getByLabel('Pessoa')).toHaveValue(/[0-9a-f-]{36}/); await expect(gd.getByLabel('Regra')).toHaveValue('liberar');
  await shot(page, 'matriz-liberar'); await gd.getByRole('button', { name: 'Cancelar' }).click();
  await page.keyboard.press('Escape');
  // item por item: no detalhe da célula, ajustar uma funcionalidade só para a pessoa e desfazer
  await page.getByRole('button', { name: /^Relatórios, Lucas/ }).click();
  const det = page.getByRole('dialog', { name: /Relatórios: Lucas/ });
  const act = det.getByRole('button', { name: /^(Liberar|Fechar) / }).first();
  const label = (await act.getAttribute('aria-label'))!;
  const item = label.replace(/^(Liberar|Fechar) /, '');
  await act.click();
  const it = page.getByRole('dialog', { name: new RegExp(`^(Liberar|Fechar) ${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} para Lucas`) });
  await it.getByLabel(/Motivo|Explique/).fill('Ajuste de teste item por item (fictício)');
  await it.getByRole('button', { name: /^(Liberar|Fechar)$/ }).last().click(); // o X do diálogo também se chama Fechar
  await expect(page.getByText(new RegExp(`${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (liberada|fechada) para Lucas`)).last()).toBeVisible();
  await expect(det.getByText(/(Liberada|Fechada) para a pessoa/).first()).toBeVisible();
  await shot(page, 'matriz-item');
  await det.getByRole('button', { name: `Desfazer ajuste de ${item}` }).click();
  const un = page.getByRole('dialog', { name: `Desfazer o ajuste de ${item}` });
  await un.getByLabel(/Motivo|Explique/).fill('Fim do teste item por item (fictício)');
  await un.getByRole('button', { name: 'Desfazer', exact: true }).click();
  await expect(page.getByText('Ajuste desfeito').last()).toBeVisible();
  await page.keyboard.press('Escape');
  for (const v of ['Por perfil', 'Por equipe']) { await page.getByRole('button', { name: v }).click(); await expect(page.getByRole('table').getByRole('button').first()).toBeVisible(); await shot(page, `matriz-${v.slice(4)}`); }
  // prévia
  await page.getByRole('tab', { name: 'Prévia de acesso' }).click(); await page.getByLabel('Usuário').selectOption({ label: 'Lucas Lima' });
  await page.getByLabel('Módulo', { exact: true }).selectOption('projetos'); await expect(page.getByRole('status').getByText('Acesso bloqueado')).toBeVisible(); await expect(page.getByRole('list', { name: 'Origem da decisão' }).getByText(new RegExp(`Bloqueado: ${NOTE}`))).toBeVisible(); await shot(page, 'previa');
  await page.getByLabel('Módulo', { exact: true }).selectOption('crm'); await page.getByLabel('Funcionalidade').selectOption('crm.oportunidades'); await page.getByLabel('Ação sensível').selectOption('aprovar_viabilidade'); await expect(page.getByRole('status').getByText('Acesso bloqueado')).toBeVisible(); await page.getByLabel('Ação sensível').selectOption('exportar'); await expect(page.getByRole('status').getByText('Acesso permitido')).toBeVisible();
  // retirar regra pela lista geral
  await page.getByRole('tab', { name: 'Liberações e bloqueios' }).click(); await page.getByRole('button', { name: /^Retirar regra de Lucas/ }).click(); await page.getByRole('dialog').getByLabel('Motivo').fill(NOTE); await page.getByRole('dialog').getByRole('button', { name: 'Retirar regra' }).click(); await expect(page.getByRole('button', { name: /^Retirar regra de Lucas/ })).toHaveCount(0);
  // ações sensíveis: desfazer e salvar em lote
  await page.getByRole('tab', { name: 'Ações sensíveis' }).click(); const box = page.getByLabel('Exportar planilhas (CSV) para Operação'); await box.uncheck(); await page.getByRole('button', { name: 'Desfazer' }).click(); await expect(box).toBeChecked();
  for (const want of [false, true]) { await box.setChecked(want); await page.getByRole('button', { name: 'Revisar e salvar' }).click(); const a = page.getByRole('dialog', { name: 'Revisar ações sensíveis' }); await expect(a.getByText(want ? 'Passam a poder' : 'Deixam de poder')).toBeVisible(); await a.getByLabel('Motivo').fill(NOTE); await a.getByRole('button', { name: 'Salvar permissões' }).click(); await expect(a).toHaveCount(0); }
  // auditoria
  await page.goto('/settings/logs'); await page.getByLabel('Tipo de registro').selectOption('acesso'); await expect(page.getByText(/Operação · Exportar planilhas: negada → permitida/).first()).toBeVisible(); await expect(page.getByText('Entrou no sistema')).toHaveCount(0);
  // link antigo da configuração de Contratos
  await page.goto('/settings/modulos?cfg=contratos'); await expect(page.getByRole('region', { name: 'Configuração do módulo Contratos' }).getByRole('heading', { name: 'Liberação por usuário' })).toBeVisible();
  // edição concorrente: quem abriu antes não apaga a mudança do outro
  await page.goto('/settings/modulos?modulo=produto'); await page.getByLabel(/Só equipes e pessoas liberadas/).check();
  await page.request.put('/api/v1/admin/modules/produto', { headers: H(page), data: { enabled: false, mode: 'todos', disabledFeatures: [], note: NOTE } });
  await page.getByRole('button', { name: 'Revisar e salvar' }).click(); await page.getByRole('dialog').getByLabel('Motivo').fill(NOTE); await page.getByRole('dialog').getByRole('button', { name: 'Salvar Produto' }).click(); await expect(page.getByText(/Outra pessoa mudou esta configuração/)).toBeVisible();
  await page.request.put('/api/v1/admin/modules/produto', { headers: H(page), data: { enabled: true, mode: 'todos', disabledFeatures: [], note: NOTE } });
  void info;
});

test('Quem não administra não abre a central nem as rotas dela', async ({ page }) => {
  await login(page, 'lucas@yepnet.test'); await page.goto('/settings/modulos'); await expect(page.getByRole('tab', { name: 'Matriz de acesso' })).toHaveCount(0);
  for (const u of ['modules', 'access-matrix', 'access-review', 'actions']) expect((await page.request.get(`/api/v1/admin/${u}`)).status()).toBe(403);
});
