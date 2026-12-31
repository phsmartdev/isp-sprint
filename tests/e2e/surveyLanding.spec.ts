import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/** ADR-146: página da pesquisa com vídeo e botão, link universal com contas vinculadas, rastreio na conta e exclusão de conta. Dados fictícios. */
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

test('pesquisa como página: vídeo de convite, link universal por conta, rastreio na conta e exclusão da conta', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'carlos@yepnet.test');
  const H = { origin: new URL(page.url()).origin };
  const post = async (url: string, data: object) => { const r = await page.request.post(`/api/v1${url}`, { headers: H, data }); expect(r.status(), await r.text()).toBeLessThan(300); return r.json(); };
  const st = Date.now().toString(36);
  const acc = await post('/abm/new-account', { name: `Laboratório Ômega Landing ${st}`, reason: 'Teste da página da pesquisa' });
  const sv = await post('/surveys', { name: `Landing ${st}`, definition: { title: 'Como está a BKT para você?', intro: 'Leva um minuto.', thanks: 'Obrigado pela resposta!', questions: [{ key: 'nps', type: 'nps', text: 'De 0 a 10, quanto recomendaria a BKT?', required: true, destination: 'cs_nps', mode: 'automatica' }] } });

  // página: versão com vídeo
  await page.goto(`/sucesso/pesquisas/${sv.id}`);
  await page.getByRole('tab', { name: 'Página' }).click();
  await page.getByLabel(/Página com vídeo de convite/).check();
  await page.getByLabel('Endereço do vídeo (YouTube ou Vimeo)').fill('https://youtu.be/dQw4w9WgXcQ');
  await page.getByLabel('Chamada', { exact: true }).fill('Sua opinião move a BKT');
  await expect(page.getByRole('region', { name: 'Prévia da página' }).getByText('Sua opinião move a BKT')).toBeVisible();
  await page.getByRole('button', { name: 'Salvar página' }).click();
  await expect(page.getByText('Página da pesquisa salva')).toBeVisible();

  // link universal com a conta vinculada
  await page.getByRole('tab', { name: 'Links universais' }).click();
  await page.getByRole('button', { name: 'Novo link universal' }).click();
  const dlg = page.getByRole('dialog', { name: 'Novo link universal' });
  await dlg.getByLabel('Nome do link').fill('Campanha E2E');
  await dlg.getByLabel('Buscar conta').fill('Laboratório Ômega');
  await dlg.getByRole('list', { name: 'Contas encontradas' }).getByRole('button', { name: new RegExp(st) }).click();
  await dlg.getByRole('button', { name: 'Criar link' }).click();
  const sec = page.getByRole('region', { name: 'Link Campanha E2E' });
  await expect(sec.getByRole('link', { name: new RegExp(`Laboratório Ômega Landing ${st}`) })).toBeVisible();
  const [slug, key] = psql(`select l.slug || '|' || a.key from survey_links l join survey_link_accounts a on a.link_id = l.id where l.survey_id = '${sv.id}'`).split('|');

  // o cliente abre a variação da conta: vídeo, botão e formulário
  const anon = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await anon.goto(`/u/${slug}/${key}`);
  await expect(anon.getByRole('heading', { name: 'Sua opinião move a BKT' })).toBeVisible();
  await expect(anon.getByText(`Olá, equipe Laboratório Ômega Landing ${st}!`)).toBeVisible();
  await expect(anon.locator('iframe[title="Vídeo de convite da pesquisa"]')).toHaveAttribute('src', /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  await expect(anon.getByRole('button', { name: 'Enviar respostas' })).toHaveCount(0);
  await anon.getByRole('button', { name: /Responder pesquisa/ }).click();
  await anon.getByLabel('Seu nome').fill('Marta Fictícia');
  await anon.getByRole('radio', { name: '9' }).click();
  await anon.getByRole('button', { name: 'Enviar respostas' }).click();
  await expect(anon.getByRole('status')).toContainText('Obrigado pela resposta!');

  // rastreio: na pesquisa e na conta
  await page.reload();
  await page.getByRole('tab', { name: 'Links universais' }).click();
  await expect(sec.getByRole('row', { name: new RegExp(st) })).toContainText('1');
  expect(psql(`select count(*) from survey_invites where contact_id = '${acc.contactId}' and link_id is not null and responded_at is not null`)).toBe('1');

  // excluir a conta de forma definitiva
  await page.goto(`/customers/${acc.contactId}`);
  await page.getByRole('button', { name: 'Editar conta' }).click();
  await page.getByRole('button', { name: 'Excluir conta' }).click();
  const del = page.getByRole('dialog', { name: 'Excluir conta de forma definitiva' });
  await expect(del).toContainText('convite(s) de pesquisa');
  const go = del.getByRole('button', { name: 'Excluir definitivamente' });
  await expect(go).toBeDisabled();
  await del.getByLabel(/Digite o nome da conta/).fill(`Laboratório Ômega Landing ${st}`);
  await del.getByLabel('Motivo').fill('Conta criada só para o teste da página');
  await go.click();
  await expect(page).toHaveURL(/\/customers$/);
  expect(psql(`select count(*) from contacts where id = '${acc.contactId}'`)).toBe('0');
});
