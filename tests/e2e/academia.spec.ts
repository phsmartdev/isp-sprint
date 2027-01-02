import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/**
 * Academia (Fase 1), ponta a ponta: a supervisão monta a trilha com vídeos do YouTube, a Gerência publica, a operação
 * assiste no player dentro do RevOps (reprodução parcial, pausa, retomada após sair e entrar, avanço na barra, conclusão,
 * vídeo indisponível) e a liderança acompanha. O player do YouTube é SIMULADO no navegador (mesma interface da IFrame API),
 * com o tempo andando pelo relógio real; o oEmbed é simulado na API.
 */
const DB = process.env.TEST_DATABASE_URL ?? 'postgres://isp:isp@localhost:5432/isp_sprint_test';
const psql = (q: string) => execFileSync('psql', [DB, '-Atc', q]).toString().trim();
const SHOTS = process.env.ACADEMIA_SHOTS; // pasta para capturas de tela (opcional)
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
async function login(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('Sprint@2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: /^Conta de / })).toBeVisible();
}

/** IFrame API simulada: window.__yt.p controla o player (play, pause, seek); duração de 20 s por vídeo. */
const FAKE_IFRAME_API = `
window.__yt = { start: null, p: null };
window.YT = { PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 }, Player: function (el, opts) {
  var dur = 20, pos = (opts.playerVars && opts.playerVars.start) || 0, playing = false, since = 0, rate = 1, done = false;
  window.__yt.start = pos;
  el.textContent = 'Player do YouTube (simulado) ' + opts.videoId; el.setAttribute('data-video', opts.videoId);
  var fire = function (s) { opts.events && opts.events.onStateChange && opts.events.onStateChange({ data: s }); };
  var cur = function () { return playing ? Math.min(dur, pos + (performance.now() - since) / 1000 * rate) : pos; };
  var self = this;
  this.getCurrentTime = function () { var c = cur(); if (playing && c >= dur && !done) { done = true; pos = dur; playing = false; setTimeout(function () { fire(0); }, 0); } return c; };
  this.getDuration = function () { return dur; };
  this.getPlayerState = function () { self.getCurrentTime(); return playing ? 1 : pos >= dur ? 0 : 2; };
  this.getPlaybackRate = function () { return rate; };
  this.seekTo = function (s) { pos = s; since = performance.now(); };
  this.pauseVideo = function () { pos = cur(); playing = false; fire(2); };
  this.destroy = function () { playing = false; };
  window.__yt.p = {
    play: function (r) { pos = cur(); rate = r || 1; since = performance.now(); playing = true; done = false; fire(1); },
    pause: function () { self.pauseVideo(); },
    seek: function (s) { pos = s; since = performance.now(); },
    pos: function () { return cur(); },
  };
} };
setTimeout(function () { window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(); }, 0);
`;

test('academia: montar trilha, aprovar, assistir com progresso real e acompanhar', async ({ page }) => {
  test.setTimeout(240_000);
  await page.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_IFRAME_API }));
  const st = Date.now().toString(36).slice(-5);
  const title = `Onboarding E2E ${st}`;
  const vids = ['a', 'b', 'c'].map((x) => `e2e${st}${x}`.padEnd(11, 'x').slice(0, 11));

  // 1) supervisão cria a trilha e inclui os vídeos
  await login(page, 'ana@yepnet.test');
  await page.goto('/playbooks?aba=academia');
  await expect(page.getByRole('tab', { name: 'Biblioteca de Playbooks' })).toBeVisible();
  await page.getByRole('button', { name: 'Nova trilha' }).click();
  await page.getByLabel('Nome da trilha').fill(title);
  await page.getByLabel('Descrição').fill('Primeiros passos do time comercial.');
  await page.getByRole('button', { name: 'Criar e incluir vídeos' }).click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  for (const v of vids) {
    await page.getByLabel('Link do YouTube (vídeo ou playlist) ou link de apoio').fill(`https://www.youtube.com/watch?v=${v}`);
    await page.getByRole('button', { name: 'Incluir', exact: true }).click();
    await expect(page.getByPlaceholder(`Aula simulada ${v}`)).toBeVisible();
  }
  await expect(page.getByTestId('ed-lesson')).toHaveCount(3);
  await shot(page, '1-editor');
  await page.getByRole('button', { name: 'Salvar estrutura' }).click();
  await expect(page.getByText('Estrutura salva')).toBeVisible();
  await page.getByRole('button', { name: 'Enviar para aprovação' }).click();
  await expect(page.getByText(/Versão 1 enviada/)).toBeVisible();

  // 2) Gerência aprova e publica
  await login(page, 'carlos@yepnet.test');
  await page.goto('/playbooks?aba=academia');
  const row = page.getByRole('region', { name: 'Aguardando a sua decisão' }).getByRole('listitem').filter({ hasText: title });
  await row.getByRole('button', { name: 'Decidir' }).click();
  await page.getByRole('button', { name: 'Aprovar e publicar' }).click();
  await expect(page.getByText('Trilha publicada')).toBeVisible();

  // 3) a operação se inscreve e assiste
  await login(page, 'lucas@yepnet.test');
  await page.goto('/playbooks?aba=trilhas');
  await page.getByTestId('track-card').filter({ hasText: title }).click();
  await page.getByRole('button', { name: 'Inscrever-me' }).click();
  await page.getByRole('button', { name: 'Começar' }).click();
  await expect(page.getByTestId('yt-player')).toContainText(vids[0]!);
  await page.waitForFunction(() => !!(window as any).__yt?.p);
  // reprodução parcial em 2x por ~6 s (≈12 s de vídeo) e pausa: o progresso salvo aparece
  await page.evaluate(() => (window as any).__yt.p.play(2));
  await page.waitForTimeout(6_000);
  await page.evaluate(() => (window as any).__yt.p.pause());
  await expect.poll(async () => Number((await page.getByTestId('lesson-pct').textContent())!.replace('%', '').replace(',', '.')), { timeout: 10_000 }).toBeGreaterThan(40);
  const partial = Number((await page.getByTestId('lesson-pct').textContent())!.replace('%', '').replace(',', '.'));
  expect(partial).toBeLessThan(90);
  await expect(page.getByText('Conclui com 90%')).toBeVisible();
  // anotação presa ao ponto em que o vídeo parou (~12 s)
  await page.getByLabel('Nova anotação').fill('Pergunta sobre orçamento');
  const at = (await page.getByTestId('note-at').textContent())!;
  expect(at).toMatch(/^0:1[0-4]$/);
  await page.getByRole('button', { name: 'Salvar anotação' }).click();
  await expect(page.getByTestId('notes')).toContainText('Pergunta sobre orçamento');
  await expect(page.getByRole('link', { name: `Ir para ${at} do vídeo` })).toBeVisible();
  await shot(page, '2-aula');

  // 4) sai, entra de novo: o progresso continua e o player retoma de onde parou
  await login(page, 'lucas@yepnet.test');
  await page.goto('/playbooks?aba=aprendizagem');
  await page.getByTestId('continue').click();
  await page.waitForFunction(() => !!(window as any).__yt?.p);
  await expect(page.getByTestId('lesson-pct')).toHaveText(`${partial.toLocaleString('pt-BR')}%`);
  const start = await page.evaluate(() => (window as any).__yt.start as number);
  expect(start).toBeGreaterThanOrEqual(10);
  // a anotação continua lá; clicar no tempo leva o vídeo àquele ponto
  await page.evaluate(() => (window as any).__yt.p.seek(2));
  await page.getByRole('link', { name: `Ir para ${at} do vídeo` }).click();
  const atSec = Number(at.split(':')[1]);
  expect(Math.floor(await page.evaluate(() => (window as any).__yt.p.pos() as number))).toBe(atSec);
  // termina o vídeo: chega a 100% e conclui a aula
  await page.evaluate(() => (window as any).__yt.p.play(2));
  await expect(page.getByText('Aula concluída')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('lesson-pct')).toHaveText('100%');

  // 5) segunda aula: arrastar a barra até o fim não conclui
  await page.getByRole('link', { name: 'Próxima aula' }).click();
  await expect(page.getByTestId('yt-player')).toContainText(vids[1]!);
  await page.waitForFunction(() => !!(window as any).__yt?.p);
  await page.evaluate(() => { const p = (window as any).__yt.p; p.play(1); });
  await page.waitForTimeout(2_200);
  await page.evaluate(() => { const p = (window as any).__yt.p; p.seek(18.5); });
  await page.waitForTimeout(2_500); // termina sozinho
  await expect.poll(async () => Number((await page.getByTestId('lesson-pct').textContent())!.replace('%', '').replace(',', '.')), { timeout: 10_000 }).toBeGreaterThan(5);
  const seeked = Number((await page.getByTestId('lesson-pct').textContent())!.replace('%', '').replace(',', '.'));
  expect(seeked).toBeLessThan(40);
  await expect(page.getByText('Aula concluída')).toHaveCount(0);
  // voltar para a aula anterior sem recarregar a página: a anotação continua lá (não usa cópia antiga da tela)
  await page.getByRole('link', { name: 'Aula anterior' }).click();
  await expect(page.getByTestId('notes')).toContainText('Pergunta sobre orçamento');

  // 6) terceiro vídeo ficou indisponível: sai da conta e a jornada avisa
  psql(`update academy_contents set state = 'removido' where external_id = '${vids[2]}'`);
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByText('Removido — fora do cálculo')).toBeVisible();
  await expect(page.getByTestId('track-pct')).toHaveText('50%'); // 1 de 2 obrigatórias disponíveis
  await expect(page.getByText('1 de 2 aulas obrigatórias concluídas · 1 indisponível(is) fora da conta')).toBeVisible();
  await expect(page.getByText('Ao concluir, você recebe o certificado')).toBeVisible();
  // anotações na página da trilha: o link abre a aula no ponto anotado
  await expect(page.getByRole('region', { name: 'Minhas anotações' })).toContainText('Pergunta sobre orçamento');
  await shot(page, '3-jornada');
  await page.evaluate(() => { const y = (window as any).__yt; if (y) { y.p = null; y.start = null; } }); // espera o player novo, não o da tela anterior
  await page.getByRole('region', { name: 'Minhas anotações' }).getByRole('link', { name: new RegExp(`Ir para ${at}`) }).click();
  await page.waitForFunction(() => !!(window as any).__yt?.p);
  expect(await page.evaluate(() => (window as any).__yt.start as number)).toBe(atSec);
  await page.goto('/playbooks?aba=trilhas'); // volta para o fluxo da liderança

  // 7) a liderança acompanha o progresso real
  await login(page, 'ana@yepnet.test');
  await page.goto('/playbooks?aba=academia');
  await page.getByRole('table', { name: 'Indicadores por trilha' }).getByRole('button', { name: title }).click();
  const person = page.getByRole('table', { name: 'Pessoas na trilha' }).getByRole('row').filter({ hasText: 'Lucas Lima' });
  await expect(person).toContainText('Em andamento');
  await expect(person).toContainText('50%');
  await shot(page, '4-acompanhamento');

  // 8) atribuição: a pessoa fica sabendo pelo sino (painel no lugar, sem trocar de tela) e o aviso leva à trilha
  await page.getByRole('row').filter({ hasText: title }).getByRole('button', { name: 'Atribuir' }).click();
  const dlg = page.getByRole('dialog', { name: `Atribuir: ${title}` });
  await dlg.getByRole('button', { name: 'Mariana Costa' }).click();
  await dlg.getByRole('button', { name: 'Atribuir', exact: true }).click();
  await expect(page.getByText(/1 pessoa\(s\) receberam a trilha/)).toBeVisible();
  await login(page, 'mariana@yepnet.test');
  const url = page.url();
  await page.getByRole('button', { name: /^Notificações/ }).click();
  const panel = page.getByRole('dialog', { name: 'Notificações' });
  await expect(panel).toBeVisible();
  expect(page.url()).toBe(url); // abriu no lugar
  await panel.getByRole('link').filter({ hasText: 'atribuiu uma trilha a você' }).first().click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText('Módulo não liberado')).toHaveCount(0);

  // 9) a Gerência tira a pessoa inscrita da trilha (com motivo); quem concluiu não tem como ser marcado
  await login(page, 'carlos@yepnet.test');
  await page.goto('/playbooks?aba=academia');
  await page.getByRole('region', { name: 'Acompanhamento' }).getByRole('button', { name: title }).click();
  const people = page.getByRole('table', { name: 'Pessoas na trilha' });
  await people.getByRole('checkbox', { name: 'Selecionar Mariana Costa' }).check();
  await page.getByRole('button', { name: 'Tirar da trilha (1)' }).click();
  const un = page.getByRole('dialog', { name: `Tirar da trilha: ${title}` });
  await un.getByLabel('Motivo').fill('Inscrita por engano');
  await un.getByRole('button', { name: 'Tirar 1 pessoa(s)' }).click();
  await expect(page.getByText('1 pessoa(s) retirada(s) da trilha')).toBeVisible();
  await expect(people.getByRole('row').filter({ hasText: 'Mariana Costa' })).not.toContainText('Não iniciada');
});

test('integrações: a tela abre com o cartão do YouTube (Academia) e a chave não aparece', async ({ page }) => {
  await login(page, 'carlos@yepnet.test');
  await page.goto('/settings/integrations');
  await expect(page.getByRole('heading', { name: 'YouTube (Academia)' })).toBeVisible();
  await expect(page.getByText('Esta tela encontrou um erro')).toHaveCount(0);
});

test('academia: prova ao final — colar perguntas, aprovar, liberar após as aulas, reprovar, aprovar e receber o certificado com a nota', async ({ page }) => {
  test.setTimeout(180_000);
  await page.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_IFRAME_API }));
  const st = Date.now().toString(36).slice(-5);
  const title = `Código de Ética E2E ${st}`;
  const vid = `pv${st}a`.padEnd(11, 'x').slice(0, 11);

  // 1) supervisão monta a trilha e a prova (colando as perguntas em texto)
  await login(page, 'ana@yepnet.test');
  await page.goto('/playbooks/academia/gestao/nova');
  await page.getByLabel('Nome da trilha').fill(title);
  await page.getByRole('button', { name: 'Criar e incluir vídeos' }).click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  await page.getByLabel('Link do YouTube (vídeo ou playlist) ou link de apoio').fill(`https://www.youtube.com/watch?v=${vid}`);
  await page.getByRole('button', { name: 'Incluir', exact: true }).click();
  await page.getByRole('button', { name: 'Salvar estrutura' }).click();
  await expect(page.getByText('Estrutura salva')).toBeVisible();
  await page.getByTestId('quiz-on').check();
  await page.getByRole('button', { name: 'Colar perguntas em texto' }).click();
  await page.getByLabel('Texto das perguntas').fill(`1. Quem deve seguir o Código de Ética?
a) Só a diretoria
*b) Todos os colaboradores
c) Só o time comercial
Explicação: o Código vale para todos, em qualquer cargo.

2. Ao receber um presente acima do limite, você deve:
a) Aceitar e não contar
b) Recusar e comunicar ao gestor
Resposta: B
Explicação: recuse com educação e registre com o gestor.

3. O canal de denúncias é:
*a) Confidencial, sem retaliação
b) Só presencial`);
  await expect(page.getByTestId('paste-summary')).toHaveText('3 pergunta(s) reconhecida(s)');
  await page.getByRole('button', { name: 'Substituir as atuais' }).click();
  await expect(page.getByTestId('quiz-question')).toHaveCount(3);
  await page.getByLabel('Tentativas').selectOption('2');
  await expect(page.getByText('3 pergunta(s) · aprova com 70% (3 de 3 acertos) · 2 tentativa(s)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar para aprovação' })).toBeDisabled(); // salve antes
  await page.getByRole('button', { name: 'Salvar prova' }).click();
  await expect(page.getByText('Prova salva')).toBeVisible();
  await shot(page, 'prova-1-editor');
  await page.getByRole('button', { name: 'Enviar para aprovação' }).click();
  await expect(page.getByText(/Versão 1 enviada/)).toBeVisible();

  // 2) Gerência publica
  await login(page, 'carlos@yepnet.test');
  await page.goto('/playbooks?aba=academia');
  await page.getByRole('region', { name: 'Aguardando a sua decisão' }).getByRole('listitem').filter({ hasText: title }).getByRole('button', { name: 'Decidir' }).click();
  await page.getByRole('button', { name: 'Aprovar e publicar' }).click();
  await expect(page.getByText('Trilha publicada')).toBeVisible();

  // 3) a pessoa assiste; ao fim das aulas a prova libera; reprova, depois aprova
  await login(page, 'lucas@yepnet.test');
  await page.goto('/playbooks?aba=trilhas');
  await page.getByTestId('track-card').filter({ hasText: title }).click();
  await expect(page.getByTestId('quiz-card')).toContainText('3 pergunta(s) · nota mínima 70% · 2 tentativa(s)');
  await page.getByRole('button', { name: 'Inscrever-me' }).click();
  await expect(page.getByTestId('quiz-line')).toContainText('libera depois das aulas obrigatórias');
  await page.getByRole('button', { name: 'Começar' }).click();
  await page.waitForFunction(() => !!(window as any).__yt?.p);
  await page.evaluate(() => (window as any).__yt.p.play(2));
  await expect(page.getByTestId('quiz-pending')).toBeVisible({ timeout: 25_000 });
  await shot(page, 'prova-2-aula');
  await page.getByTestId('quiz-pending').click();
  await expect(page.getByRole('heading', { name: `Prova — ${title}` })).toBeVisible();
  await expect(page.getByTestId('quiz-q')).toHaveCount(3);
  const entregar = page.getByRole('button', { name: 'Entregar prova' });
  await expect(entregar).toBeDisabled();
  const q = page.getByTestId('quiz-q');
  await q.nth(0).getByText('Só a diretoria').click();
  await q.nth(1).getByText('Recusar e comunicar ao gestor').click();
  await q.nth(2).getByText('Só presencial').click();
  await entregar.click();
  await expect(page.getByTestId('quiz-result')).toContainText('33%');
  await expect(page.getByTestId('quiz-result')).toContainText('Abaixo da nota mínima.');
  await expect(page.getByText('Explicação:')).toHaveCount(0); // ainda tem tentativa: sem gabarito
  await shot(page, 'prova-3-reprovou');
  await page.getByRole('button', { name: /Tentar de novo/ }).click();
  await q.nth(0).getByText('Todos os colaboradores').click();
  await q.nth(1).getByText('Recusar e comunicar ao gestor').click();
  await q.nth(2).getByText('Confidencial, sem retaliação').click();
  await page.getByRole('button', { name: 'Entregar prova' }).click();
  await expect(page.getByTestId('quiz-result')).toContainText('100%');
  await expect(page.getByTestId('quiz-result')).toContainText('Aprovado! Trilha concluída.');
  await expect(page.getByText('o Código vale para todos, em qualquer cargo.')).toBeVisible();
  await shot(page, 'prova-4-aprovou');
  await page.getByRole('link', { name: 'Ver a trilha e baixar o certificado' }).click();
  await expect(page.getByTestId('certificate')).toContainText('nota 100%');
  await expect(page.getByTestId('quiz-line')).toHaveText('Prova aprovada · nota 100%');
  await shot(page, 'prova-5-trilha');

  // 4) liderança vê a nota no acompanhamento
  await login(page, 'carlos@yepnet.test');
  await page.goto('/playbooks?aba=academia');
  await page.getByRole('region', { name: 'Acompanhamento' }).getByRole('button', { name: title }).click();
  await expect(page.getByRole('table', { name: 'Pessoas na trilha' }).getByRole('row').filter({ hasText: 'Lucas Lima' }).getByTestId('follow-quiz')).toContainText('100% · aprovada');
  await shot(page, 'prova-6-acompanhamento');
});
