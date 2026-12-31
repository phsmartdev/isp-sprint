import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import zlib from 'node:zlib';

/** ADR-147: Marketing unificado no Quadro de Tarefas (sem a tela "Cartões e orçamento"), esforço restante no cartão, aviso de pessoas e assinatura no pacto. Dados fictícios. */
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
function png(w: number, h: number) {
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [7, 32, 57]).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t: string, d: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('Marketing num quadro só: etiquetas, esforço restante no cartão, sem aviso falso de equipes, assinatura no pacto', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const tid = psql(`select tenant_id from users where email = 'carlos@yepnet.test'`);
  const hadMod = !!psql(`select 1 from tenant_modules where module = 'marketing' and tenant_id = '${tid}'`);
  if (!hadMod) psql(`insert into tenant_modules (tenant_id, module, enabled, mode, disabled_features) values ('${tid}', 'marketing', true, 'todos', '{}')`);
  psql(`delete from sprint_pact_signatures where board_key = 'marketing'`);
  try {
    await login(page, 'carlos@yepnet.test');
    const o = { origin: new URL(page.url()).origin };
    const me = (await (await page.request.get('/api/v1/me')).json()).user.id as string;
    const st = Date.now().toString(36).slice(-5);

    // o menu não tem mais "Cartões e orçamento"; o endereço antigo leva ao quadro
    await expect(page.getByRole('link', { name: 'Cartões e orçamento' })).toHaveCount(0);
    await page.goto('/marketing/quadro');
    await expect(page).toHaveURL(/\/quadro\/marketing$/);
    await expect(page.getByRole('heading', { name: 'Quadro do Marketing' })).toBeVisible();
    await expect(page.getByText('Este quadro ainda não tem')).toHaveCount(0);

    // etiquetas no próprio quadro
    await page.getByRole('button', { name: 'Etiquetas' }).click();
    const tg = page.getByRole('dialog', { name: /Etiquetas/ });
    await tg.getByLabel('Nova etiqueta').fill(`Campanha ${st}`);
    await tg.getByRole('button', { name: 'Criar' }).click();
    await expect(tg.getByText(`Campanha ${st}`)).toBeVisible();
    await tg.getByRole('button', { name: 'Fechar' }).last().click();

    // esforço restante no cartão e somado na coluna
    const res = await page.request.post('/api/v1/marketing/quadro/cards', { headers: o, data: { title: `Peças da campanha ${st}`, ownerId: me, verticals: ['arte'] } });
    expect(res.status(), await res.text()).toBe(201);
    const card = await (await page.request.get(`/api/v1/marketing/quadro/cards/${(await res.json()).id}`)).json();
    psql(`update activities set estimate_minutes = 240, remaining_minutes = 90 where id = '${card.activityId}'`);
    await page.reload();
    const cardEl = page.getByRole('button', { name: new RegExp(`^T-.* Peças da campanha ${st}`) });
    await expect(cardEl).toContainText('Restam 1h30');

    // a tarefa abre com a parte do Marketing
    await cardEl.click();
    const dr = page.getByRole('dialog', { name: 'Tarefa' });
    const mk = dr.getByRole('region', { name: 'Marketing' });
    await expect(mk).toContainText(`MKT-${card.code}`);
    await mk.getByRole('button', { name: `Campanha ${st}` }).click();
    await mk.getByRole('button', { name: 'Salvar dados do Marketing' }).click();
    await expect(page.getByText('Dados do Marketing salvos')).toBeVisible();
    expect(psql(`select count(*) from mkt_card_tags where card_id = '${card.id}'`)).toBe('1');
    await dr.getByRole('button', { name: 'Fechar' }).first().click();

    // assinatura em imagem no rodapé do pacto
    await page.getByRole('button', { name: 'Modelo do pacto' }).click();
    const ed = page.getByRole('dialog', { name: /Modelo do pacto de compromisso/ });
    const sig = ed.getByRole('group', { name: 'Assinatura no rodapé' });
    await sig.getByLabel('Largura (px)').fill('300');
    await sig.getByLabel('Imagem da assinatura').setInputFiles({ name: 'assinatura.png', mimeType: 'image/png', buffer: png(120, 30) });
    await expect(page.getByText('Assinatura do pacto salva')).toBeVisible();
    await expect(sig.getByRole('img', { name: 'Assinatura do pacto' })).toBeVisible();
    await expect(ed.frameLocator('iframe[title="Prévia do pacto"]').locator('img[alt="Assinatura"]')).toHaveAttribute('width', '300');
    expect(psql(`select width from sprint_pact_signatures where board_key = 'marketing' and tenant_id = '${tid}'`)).toBe('300');
    await sig.getByRole('button', { name: 'Tirar imagem' }).click();
    await expect(page.getByText('Imagem da assinatura retirada')).toBeVisible();
  } finally {
    if (!hadMod) psql(`delete from tenant_modules where module = 'marketing' and tenant_id = '${tid}'`);
  }
});
