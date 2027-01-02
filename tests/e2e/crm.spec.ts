import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'Sprint@2026';

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}

async function newOpportunity(page: Page, name: string, opts: { type?: string } = {}) {
  await page.goto('/opportunities/new');
  await page.getByLabel('Nome do cliente').fill(name);
  await page.getByLabel('Tipo de venda').selectOption({ label: opts.type ?? 'Venda Consultiva' });
  await page.getByLabel('Filial').selectOption({ index: 1 });
  // cliente novo: público ou privado é obrigatório na abertura
  await page.getByRole('radio', { name: /^Privado/ }).check({ force: true });
  await page.getByRole('button', { name: 'Iniciar Negociação' }).click();
  await expect(page).toHaveURL(/\/opportunities\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return page.url();
}

test('login inválido mostra erro e não entra', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill('lucas@yepnet.test');
  await page.getByLabel('Senha', { exact: true }).fill('errada');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toContainText('E-mail ou senha incorretos');
  await expect(page).toHaveURL(/\/login/);
});

test('login: mostrar senha, esqueci minha senha e link de redefinição inválido', async ({ page }) => {
  await page.goto('/login');
  const pwd = page.getByLabel('Senha', { exact: true });
  await pwd.fill('Sprint@2026');
  await expect(pwd).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Mostrar senha' }).click();
  await expect(pwd).toHaveAttribute('type', 'text');
  // o E2E sobe a API com o cliente Google (simulado) configurado: o botão aparece
  await expect(page.getByRole('link', { name: 'Entrar com Google' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Esqueci minha senha' }).click();
  await page.getByLabel('E-mail').fill('ninguem@exemplo.test');
  await page.getByRole('button', { name: 'Enviar link' }).click();
  await expect(page.getByRole('status')).toContainText('Se o e-mail estiver cadastrado');
  await page.goto('/redefinir-senha?token=token-invalido-de-teste-123');
  await page.getByLabel('Nova senha', { exact: true }).fill('NovaSenha@2026');
  await page.getByLabel('Repita a nova senha', { exact: true }).fill('NovaSenha@2026');
  await page.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect(page.getByRole('alert')).toContainText('Link inválido ou expirado');
  await page.goto('/login?erro=google_sem_usuario');
  await expect(page.getByRole('alert')).toContainText('Não há usuário ativo no CRM');
});

test('rota protegida redireciona para login e volta depois', async ({ page }) => {
  await page.goto('/opportunities');
  await expect(page).toHaveURL(/\/login\?next=%2Fopportunities/);
  await page.getByLabel('E-mail').fill('lucas@yepnet.test');
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/opportunities$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Oportunidades' })).toBeVisible();
});

test('menu segue o nível de acesso: vendedor, supervisão e gerência', async ({ browser }) => {
  const v = await (await browser.newContext()).newPage();
  await login(v, 'lucas@yepnet.test');
  const nav = v.getByRole('navigation', { name: 'Navegação principal' });
  await nav.getByRole('button', { name: /^Marketing/ }).click();
  await expect(nav.getByRole('link', { name: /Leads/ })).toBeVisible();
  await expect(nav.getByRole('link', { name: /Inteligência/ })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: /Configuração/ })).toHaveCount(0);
  await v.goto('/settings/security');
  await expect(v.getByText('Sem acesso a este módulo')).toBeVisible();
  await v.goto('/reports');
  await expect(v.getByText('Seu perfil vê apenas os próprios números.')).toBeVisible();

  const s = await (await browser.newContext()).newPage();
  await login(s, 'ana@yepnet.test');
  await expect(s.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: /Inteligência/ })).toBeVisible();
  await expect(s.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: /Configuração/ })).toHaveCount(0);

  const g = await (await browser.newContext()).newPage();
  await login(g, 'carlos@yepnet.test');
  await g.goto('/settings/security');
  await expect(g.getByRole('heading', { name: 'Níveis de acesso por módulo' })).toBeVisible();
  await expect(g.getByLabel('Gerência em Configurações')).toBeDisabled();
});

test('gerência muda nível na matriz e o vendedor sente na hora', async ({ browser }) => {
  const g = await (await browser.newContext()).newPage();
  await login(g, 'carlos@yepnet.test');
  await g.goto('/settings/security');
  await g.getByLabel('Operação em Inteligência').selectOption('proprio');
  await expect(g.getByText('Operação · Inteligência: Próprio')).toBeVisible();
  const v = await (await browser.newContext()).newPage();
  await login(v, 'lucas@yepnet.test');
  await expect(v.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: /Inteligência/ })).toBeVisible();
  await g.getByLabel('Operação em Inteligência').selectOption('nenhum');
  await expect(g.getByText('Operação · Inteligência: Sem acesso')).toBeVisible();
});

test('Personalização: logo e cores BKT fixos; só as artes (login, banner, menu) podem ser trocadas', async ({ page }) => {
  await login(page, 'carlos@yepnet.test');
  await page.goto('/settings/branding');
  await expect(page.getByRole('heading', { name: 'Identidade visual BKT' })).toBeVisible();
  await expect(page.getByText('Mascote — Leads')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Fundo da tela de login', 'Banner do Início', 'Cartão do menu lateral', 'Selos e certificações']);
  await expect(page.getByRole('img', { name: 'BKT' }).first()).toBeVisible();
});

test('Sprint: cria, salva sozinho, sobrevive a refresh sem zerar o tempo', async ({ page }) => {
  await login(page, 'lucas@yepnet.test');
  await newOpportunity(page, 'Cliente E2E Autosave');
  await page.getByRole('button', { name: 'Editar Dados do deal' }).click();
  await page.getByLabel('Nome do deal').fill('Autosave — 500 Mega com Wi-Fi 6');
  await expect(page.getByRole('status').filter({ hasText: 'Salvo' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Informações do deal' })).toContainText('Autosave — 500 Mega com Wi-Fi 6');
  // no topo: os pontos que esta oportunidade já rendeu para quem está vendo (no lugar do cronômetro)
  await expect(page.getByRole('status', { name: 'Seus pontos nesta oportunidade' })).toBeVisible();
  await expect(page.getByTestId('my-opp-points')).not.toHaveText('…');
  await page.getByRole('tab', { name: 'Histórico' }).click();
  await expect(page.getByText('Oportunidade criada')).toBeVisible();
  // avançar pela faixa de etapas
  await page.getByRole('navigation', { name: 'Etapas do funil' }).getByRole('button', { name: /^Diagnóstico/ }).click();
  await expect(page.getByRole('navigation', { name: 'Etapas do funil' }).locator('[aria-current="step"]')).toContainText('Diagnóstico');
});

test('Nova oportunidade: tipo de venda obrigatório; os oito tipos; CNPJ e endereço do cliente; sem duplicar CNPJ', async ({ page }) => {
  await login(page, 'lucas@yepnet.test');
  await page.goto('/opportunities/new');
  const tipo = page.getByLabel('Tipo de venda');
  await expect(tipo.locator('option')).toHaveCount(9);
  const options = (await tipo.locator('option').allTextContents()).slice(1);
  expect(options).toEqual(['Licitação', 'Adesão à Ata', 'Consumo de Contrato', 'Venda Consultiva', 'Cortesia', 'Permuta', 'Upgrade', 'Downgrade']);
  // campanha saiu do CRM (pedido do Paulo, 01/01/2027)
  await expect(page.getByLabel('Campanha')).toHaveCount(0);
  await expect(page.getByText('O que motivou o contato?')).toHaveCount(0);
  await expect(page.getByText('Prévia da viabilidade')).toHaveCount(0);
  // endereços são opcionais na abertura: recolhidos até serem pedidos
  await expect(page.locator('#no-ad-street')).toHaveCount(0);
  await page.getByRole('button', { name: 'Informar endereço de entrega' }).click();
  await expect(page.getByRole('heading', { name: 'Endereço de entrega (opcional)' })).toBeVisible();
  await expect(page.getByLabel('Condomínio')).toHaveCount(0);
  const doc = `${Date.now()}`.slice(-14).padStart(14, '1');
  await page.getByLabel('Nome do cliente').fill('Prefeitura E2E Tipo');
  await page.getByLabel('CNPJ').fill(doc);
  await page.getByRole('button', { name: 'Informar endereço do cliente (opcional)' }).click();
  await page.locator('#no-acc-street').fill('Praça da Matriz');
  await page.getByRole('button', { name: 'Iniciar Negociação' }).click();
  await expect(page.getByText('Escolha o tipo de venda', { exact: true }).last()).toBeVisible();
  await expect(page.getByText('Escolha a filial da venda')).toBeVisible();
  await tipo.selectOption({ label: 'Licitação' });
  await expect(page.getByLabel('Etapa do funil')).toBeVisible();
  // o funil é o Corporativo: as etapas são as dele, não uma jornada por tipo
  await page.getByLabel('Etapa do funil').selectOption({ label: 'Diagnóstico' });
  const filiais = (await page.getByLabel('Filial').locator('option').allTextContents()).slice(1);
  expect(filiais).toEqual(['BKT Soluções', 'UPNET']);
  await page.getByLabel('Filial').selectOption({ label: 'UPNET' });
  await expect(page.getByRole('heading', { name: 'Informações de Licitação' })).toBeVisible();
  await page.getByLabel('Tipo de disputa').selectOption('Aberta');
  // logo abaixo do tipo de disputa: lance inicial, lance mínimo e a modalidade do pregão
  const order = await page.locator('select, input, textarea').evaluateAll((els) => els.map((e) => e.id));
  const at = (k: string) => order.indexOf(order.find((x) => x.endsWith(k))!);
  expect([at('lance_inicial'), at('lance_minimo'), at('modalidade_interna')]).toEqual([1, 2, 3].map((n) => at('tipo_disputa') + n));
  await page.getByLabel('Lance inicial').fill('100.000,00');
  await page.getByLabel('Lance mínimo').fill('80.000,00');
  await page.getByRole('radio', { name: /^Público/ }).check({ force: true });
  await page.getByRole('button', { name: 'Iniciar Negociação' }).click();
  await expect(page).toHaveURL(/\/opportunities\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('region', { name: 'Informações do deal' })).toContainText('Licitação');
  await expect(page.getByRole('region', { name: 'Informações do deal' })).toContainText('UPNET');
  await expect(page.getByRole('navigation', { name: 'Etapas do funil' }).locator('[aria-current="step"]')).toContainText('Diagnóstico');
  await expect(page.getByRole('region', { name: 'Informações do deal' })).toContainText('Corporativo');
  // na negociação: seção do tipo de venda com Salvar e leitura compacta; endereço de entrega não aparece
  await expect(page.getByRole('button', { name: 'Informações de Licitação', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Endereço de entrega' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Editar Informações de Licitação' }).click();
  await page.getByLabel('Órgão contratante').fill('Prefeitura de Teste');
  await page.locator('#ss-tipo').getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Editar Informações de Licitação' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Informações do deal' })).toContainText('Prefeitura de Teste');
  // nosso lance entra no ranking pelo campo Nosso lance
  await page.getByRole('button', { name: 'Editar nosso lance' }).click();
  await page.getByLabel('Valor do nosso lance 1').fill('95.000,00');
  await page.getByRole('button', { name: 'Salvar lance' }).click();
  await expect(page.getByRole('region', { name: 'Nosso lance' })).toContainText('R$ 95.000,00');
  // participantes do pregão: ranking pelo menor lance e vencedora
  const part = page.getByRole('region', { name: 'Participantes do pregão' });
  await part.getByRole('button', { name: 'Registrar participantes' }).click();
  const dlg = page.getByRole('dialog', { name: 'Participantes do pregão' });
  await expect(dlg.locator('tbody tr').first()).toContainText('(nós)');
  await expect(dlg.getByLabel('Lance 1')).toBeDisabled();
  await dlg.getByLabel('Empresa 2', { exact: true }).fill('Rede Concorrente');
  await dlg.getByLabel('Lance 2').fill('90.000,00');
  await expect(dlg.locator('tbody tr').nth(1)).toContainText('1º');
  await dlg.getByLabel('Vencedora 1').check();
  await dlg.getByLabel('Vencedora 2').check();
  await dlg.getByRole('button', { name: 'Salvar participantes' }).click();
  await expect(dlg.getByRole('alert')).toContainText('Lote único');
  await dlg.getByLabel('Vencedora 1').uncheck();
  await dlg.getByRole('button', { name: 'Salvar participantes' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(part).toContainText('Rede Concorrente');
  await expect(part).toContainText('R$ 90.000,00');
  await expect(page.getByRole('region', { name: 'Nosso lance' })).toContainText('2º');
  // valor do pregão vem dos produtos; valor vitorioso saiu
  await expect(page.getByRole('region', { name: 'Informações do deal' })).toContainText('Valor do pregão');
  await expect(page.getByText('Valor vitorioso')).toHaveCount(0);
  // mesmo CNPJ de novo: recusa e orienta a usar a conta existente
  await page.goto('/opportunities/new');
  await page.getByLabel('Tipo de venda').selectOption({ label: 'Venda Consultiva' });
  await page.getByLabel('Filial').selectOption({ index: 1 });
  await page.getByLabel('Nome do cliente').fill('Outra Prefeitura');
  await page.getByLabel('CNPJ').fill(doc);
  await page.getByRole('radio', { name: /^Público/ }).check({ force: true });
  await page.getByRole('button', { name: 'Iniciar Negociação' }).click();
  await expect(page.getByText(/Já existe uma conta com este CNPJ: Prefeitura E2E Tipo/).first()).toBeVisible();
});

test('Sprint: venda fechada pede confirmação e não confirma contrato', async ({ page }) => {
  await login(page, 'lucas@yepnet.test');
  await newOpportunity(page, 'Cliente E2E Ganho');
  // o funil Corporativo só fecha com produtos lançados
  await page.getByRole('tab', { name: /^Produtos/ }).click();
  const items = page.getByRole('region', { name: 'Produtos e serviços' });
  // a aba começa vazia: escolhe-se o tipo de venda e depois os produtos dele
  await items.getByRole('button', { name: 'Adicionar novo tipo de venda' }).click();
  await items.getByRole('button', { name: 'Adicionar produto ou serviço' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cadastrar item novo' }).click();
  await items.getByLabel('Produto ou serviço 1.1').fill('Link dedicado 100 Mb');
  await items.getByRole('button', { name: 'Editar valores' }).first().click();
  await items.getByLabel('Valor Link dedicado 100 Mb').fill('1.200,00');
  await items.getByRole('button', { name: 'Salvar produtos e custos' }).first().click();
  await expect(page.getByText(/^Produtos(, custos e viabilidade| e serviços| e custos) salvos$/)).toBeVisible();
  await page.getByRole('button', { name: 'Venda fechada' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('O contrato só conta como confirmado após validação no IXC');
  await dialog.getByRole('button', { name: 'Marcar venda fechada' }).click();
  // comemora o fechamento
  await expect(page.getByRole('status', { name: 'Venda fechada' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('navigation', { name: 'Etapas do funil' }).locator('[aria-current="step"]')).toContainText('Venda fechada');
  // depois de fechar: botão azul para cadastrar o contrato
  await expect(page.getByRole('button', { name: 'Cadastrar contrato' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Etapas do funil' }).locator('[aria-current="step"]')).toContainText('Venda fechada');
  const opp = await (await page.request.get(`/api/v1/opportunities/${page.url().split('/').pop()}`)).json();
  expect(opp.contractRequestStatus).not.toBe('confirmada');
  await expect(page.getByRole('navigation', { name: 'Etapas do funil' }).getByRole('button', { name: /Diagnóstico/ })).toBeDisabled();
});

test('Oportunidades: mover pelo menu (alternativa ao arrastar) e perder exige motivo', async ({ page }) => {
  await login(page, 'lucas@yepnet.test');
  await newOpportunity(page, 'Cliente E2E Kanban');
  const created = await (await page.request.get(`/api/v1/opportunities/${page.url().split('/').pop()}`)).json();
  await page.goto(`/opportunities?pipelineId=${created.pipelineId}&q=E2E%20Kanban`);
  const card = page.locator('li', { hasText: 'Cliente E2E Kanban' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: /Mover .* para outra etapa/ }).click();
  await page.getByRole('menuitem', { name: 'Diagnóstico' }).click();
  await expect(page.getByRole('region', { name: /Diagnóstico/ }).getByText('Cliente E2E Kanban').first()).toBeVisible();
  // o menu do cartão só move entre etapas abertas; perder é pela negociação, com motivo
  await expect(card.getByRole('button', { name: /Mover .* para outra etapa/ })).toBeVisible();
  await card.getByRole('button', { name: /Mover .* para outra etapa/ }).click();
  await expect(page.getByRole('menuitem', { name: /^Perdid/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto(`/opportunities/${created.id}`);
  await page.getByRole('button', { name: 'Venda perdida' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Marcar como perdida' })).toBeDisabled();
  await dialog.getByLabel('Motivo da perda').selectOption('preco');
  await dialog.getByRole('button', { name: 'Marcar como perdida' }).click();
  await expect(page.getByRole('navigation', { name: 'Etapas do funil' }).locator('[aria-current="step"]')).toContainText(/Perdid/);
});

test('edição simultânea gera conflito visível, não sobrescreve em silêncio', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  await login(a, 'lucas@yepnet.test');
  const url = await newOpportunity(a, 'Cliente E2E Conflito');
  const b = await (await browser.newContext()).newPage();
  await login(b, 'ana@yepnet.test');
  await b.goto(url);
  await b.getByRole('button', { name: 'Editar Dados do deal' }).click();
  await expect(b.getByLabel('Nome do deal')).toBeVisible();
  await a.getByRole('button', { name: 'Editar Dados do deal' }).click();
  await a.getByLabel('Nome do deal').fill('Versão da aba A');
  await expect(a.getByRole('status').filter({ hasText: 'Salvo' })).toBeVisible();
  await b.getByLabel('Nome do deal').fill('Versão da aba B');
  await expect(b.getByText('Outra pessoa alterou esta oportunidade')).toBeVisible();
  await b.getByRole('button', { name: 'Recarregar versão atual' }).click();
  await expect(b.getByRole('region', { name: 'Informações do deal' })).toContainText('Versão da aba A');
});

test('fora do time ou de outra empresa não abre a oportunidade por URL', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  await login(a, 'mariana@yepnet.test');
  const url = await newOpportunity(a, 'Cliente E2E Isolamento');
  for (const email of ['ana@yepnet.test', 'lucas@yepnet.test', 'vendedor@outro.test']) {
    const b = await (await browser.newContext()).newPage();
    await login(b, email);
    await b.goto(url);
    await expect(b.getByRole('alert')).toContainText('Oportunidade não encontrada');
  }
});

test('lead: criar, buscar e converter abre o workspace', async ({ page }) => {
  await login(page, 'lucas@yepnet.test');
  await page.goto('/leads');
  await page.getByRole('button', { name: 'Novo lead' }).first().click();
  await page.getByLabel('Nome').fill('Lead E2E Conversão');
  await page.getByRole('button', { name: 'Criar lead' }).click();
  await expect(page.getByText('Lead criado')).toBeVisible();
  await page.getByLabel('Buscar leads').fill('E2E Conversão');
  await page.getByRole('cell', { name: /^Lead E2E Conversão Internet/ }).click();
  await page.getByRole('button', { name: 'Converter em oportunidade' }).click();
  await expect(page).toHaveURL(/\/opportunities\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Lead E2E Conversão' })).toBeVisible();
});

test('agendar retorno não duplica e aparece na oportunidade', async ({ page }) => {
  await login(page, 'lucas@yepnet.test');
  await newOpportunity(page, 'Cliente E2E Retorno');
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Agendar retorno' }).first().click();
    await page.getByRole('dialog').getByLabel('O que fazer').fill('Retornar com comparação');
    await page.getByRole('dialog').getByRole('button', { name: 'Agendar' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await expect(page.getByText('Essa atividade já estava agendada')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Concluir: Retornar com comparação/ })).toHaveCount(1);
});

for (const width of [390, 768, 1280, 1440]) {
  test(`sem rolagem horizontal da página em ${width}px`, async ({ browser }) => {
    test.setTimeout(150_000); // 19 telas com networkidle: 45 s estourava na suíte completa
    const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
    await login(page, 'carlos@yepnet.test');
    for (const path of ['/', '/leads', '/opportunities', '/customers', '/activities', '/reports', '/intelligence', '/settings', '/settings/security', '/contracts', '/contracts?t=lista', '/contracts?t=funil', '/contracts?t=calendario', '/contracts?t=renovacoes', '/contracts?t=relatorios', '/intelligence?v=contratos', '/settings/contracts', '/aprovacoes', '/settings/approvals']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} em ${width}px`).toBeLessThanOrEqual(1);
    }
  });
}

test('gerência abre jornadas, viabilidade, área, modelo de instrução e e-mail; vendedor não', async ({ browser }) => {
  const g = await (await browser.newContext()).newPage();
  await login(g, 'carlos@yepnet.test');
  for (const [path, heading] of [
    ['/settings/journeys', 'Jornadas de vendas'],
    ['/settings/viability', 'Motor financeiro'],
    ['/settings/area', 'Área de atendimento'],
    ['/settings/instructions', 'Modelo de instrução da inteligência do negócio'],
    ['/settings/email', 'Servidor de e-mail (SMTP)'],
  ] as const) {
    await g.goto(path);
    await expect(g.getByRole('heading', { name: heading })).toBeVisible();
  }
  await g.goto('/settings/journeys');
  await g.getByRole('button', { name: 'Configurar' }).first().click();
  await g.getByRole('tab', { name: /Automações/ }).click();
  await expect(g.getByText(/Perdeu|Recupera/).first()).toBeVisible();

  const v = await (await browser.newContext()).newPage();
  await login(v, 'lucas@yepnet.test');
  await v.goto('/settings/viability');
  await expect(v.getByText('Sem acesso a este módulo')).toBeVisible();
});

test('digitar em campo de janela não troca de campo nem fecha a janela', async ({ page }) => {
  await login(page, 'carlos@yepnet.test');
  await page.goto('/settings/plans');
  await page.getByRole('button', { name: 'Cadastrar plano' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Linha').click();
  await page.keyboard.type('Yep Mais Família', { delay: 30 });
  await expect(dialog.getByLabel('Linha')).toHaveValue('Yep Mais Família');
  await expect(dialog.getByLabel('Linha')).toBeFocused();
  await dialog.getByRole('button', { name: 'Adicionar produto' }).click();
  await dialog.getByLabel('Valor unitário do produto 1').fill('');
  await dialog.getByLabel('Valor unitário do produto 1').pressSequentially('79,90', { delay: 30 });
  await expect(dialog.getByLabel('Valor unitário do produto 1')).toBeFocused();
  await expect(dialog).toBeVisible();
});
