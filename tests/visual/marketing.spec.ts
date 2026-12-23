import { expect, test } from '@playwright/test';
import { newsIssue, visualResponses } from './marketing-fixtures';
import { seoResponses } from './seo-fixtures';
import { reputationResponses } from './reputation-fixtures';

const responses={...visualResponses,...seoResponses,...reputationResponses};

const screens = [
 ['visao-geral','/marketing/digital','Redes sociais'],
 ['canais','/marketing/studio?tab=metrics&channel=search_console','O que as pessoas buscam'],
 ['trafego','/marketing/trafego','O que decidir agora'],
 ['seo-desempenho','/marketing/digital/seo','Ganharam posição'],
 ['seo-palavras','/marketing/digital/seo?aba=palavras','Palavras acompanhadas'],
 ['seo-paginas','/marketing/digital/seo?aba=paginas','Atualizar'],
 ['seo-auditoria','/marketing/digital/seo?aba=auditoria','Problemas encontrados'],
 ['rep-geral','/marketing/digital/reputacao','Precisa de atenção'],
 ['rep-mencoes','/marketing/digital/reputacao?aba=mencoes&mencao=m1','Exportar CSV'],
 ['rep-concorrentes','/marketing/digital/reputacao?aba=concorrentes','Lado a lado'],
 ['rep-termos','/marketing/digital/reputacao?aba=termos','Grupos de termos'],
 ['rep-riscos','/marketing/digital/reputacao?aba=riscos','Quando avisar'],
 ['news-resultado','/marketing/studio?tab=metrics&channel=newsletter','Contas que estão esquentando'],
 ['news-edicoes','/marketing/studio?tab=metrics&channel=newsletter&news=edicoes','Edições enviadas'],
 ['news-inscritos','/marketing/studio?tab=metrics&channel=newsletter&news=inscritos','Lista de inscritos'],
 ['news-montar','/marketing/studio?tab=metrics&channel=newsletter&news=edicoes&edicao=e13','Como chega'],
 ['conteudos','/marketing/digital?tab=content','Conteúdos publicados'],
 ['concorrentes','/marketing/studio?tab=competitors','Comparativo por perfil'],
 ['bio','/marketing/studio?tab=bio','Programar exibição'],
 ['calendario','/marketing/studio?tab=editorial','Sem vínculo com sprint'],
 ['aprovacoes','/marketing/studio?tab=review','Para eu aprovar'],
 ['brand-hub','/marketing/studio?tab=material','Materiais oficiais'],
] as const;

test.beforeEach(async ({page})=>{
 await page.route('**/api/v1/**',route=>{
  const key=new URL(route.request().url()).pathname.replace('/api/v1','');
  if(key.endsWith('/cover')||/\/(media\/|image$)/.test(key))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#2F5986"/><circle cx="200" cy="180" r="90" fill="#8FB4DB"/><rect y="300" width="400" height="100" fill="#1F3B5A"/></svg>'});
  const body=responses[key]??(key.includes('notifications')||key.includes('mentions')?{items:[],unread:0,total:0,unreadCount:0}:key.includes('approval')?{toDecide:0}:null);
  return route.fulfill({status:body===null||route.request().method()!=='GET'?404:200,contentType:'application/json',body:JSON.stringify(body??{title:'Fixture indisponível',status:404})});
 });
});
for(const [slug,url,heading] of screens){
 test(slug,async ({page},info)=>{
  await page.setViewportSize({width:1600,height:1000});
  await page.goto(url);
  await expect(page.getByText(heading,{exact:true}).first()).toBeVisible();
  if(slug==='concorrentes')await expect(page.getByAltText(/Capa da publicação/)).toHaveCount(4);
  await page.screenshot({path:info.outputPath('desktop.png'),fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:info.outputPath('mobile.png'),fullPage:true,animations:'disabled'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2)).toBeTruthy();
 });
}

test('calendário: + Conteúdo abre à vista e não perde o texto ao fechar',async ({page},info)=>{
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/marketing/studio?tab=editorial');
 await page.getByRole('button',{name:'Conteúdo',exact:true}).first().click();
 const dialog=page.getByRole('dialog',{name:'Novo conteúdo'});
 await expect(dialog).toBeInViewport();
 await dialog.getByLabel('Título').fill('Pauta de teste');
 await page.screenshot({path:info.outputPath('desktop.png'),animations:'disabled'});
 await page.keyboard.press('Escape');
 await page.getByRole('dialog',{name:'Descartar o que foi escrito?'}).getByRole('button',{name:'Cancelar'}).click();
 await expect(dialog.getByLabel('Título')).toHaveValue('Pauta de teste');
 await page.setViewportSize({width:390,height:844});
 await expect(dialog.getByRole('button',{name:'Salvar e enviar para aprovação'})).toBeAttached();
 await page.screenshot({path:info.outputPath('mobile.png'),animations:'disabled'});
 await dialog.getByRole('button',{name:'Cancelar'}).click();
 await expect(dialog).toHaveCount(0);
});

test('telas do conceito: aprovar, abrir conteúdo, buscar material e criar bloco da Bio',async ({page})=>{
 const sent:{url:string;body:any}[]=[];
 await page.route('**/api/v1/marketing/studio/entries/*/decision',route=>{sent.push({url:route.request().url(),body:route.request().postDataJSON()});return route.fulfill({contentType:'application/json',body:'{"id":"e0","state":"aprovado","approvalStage":"concluida"}'});});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/marketing/studio?tab=review&entry=e0');
 await page.getByRole('button',{name:'Solicitar ajustes'}).click();
 await expect(page.getByText('Escreva no comentário o que precisa mudar.')).toBeVisible();expect(sent).toHaveLength(0);
 await page.getByRole('button',{name:'Próxima imagem'}).click();await expect(page.getByAltText(/imagem 2 de 3/)).toBeVisible();
 await page.getByLabel('Comentário da revisão').fill('Conferido');
 await page.getByRole('button',{name:'Aprovar conteúdo'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Aprovar'}).click();
 await expect.poll(()=>sent.length).toBe(1);expect(sent[0]!.body).toMatchObject({action:'aprovar',confirmed:true,note:'Conferido'});
 await page.goto('/marketing/studio?tab=editorial');
 await page.getByTitle(/Vídeo manifesto/).first().click();await expect(page.getByRole('dialog',{name:'Conteúdo'})).toBeVisible();await page.keyboard.press('Escape');
 await page.goto('/marketing/studio?tab=material');
 await page.getByLabel('Buscar material').fill('catalogo');await expect(page.getByRole('row')).toHaveCount(2);
});

test('Brand Hub: gera link restrito, mostra quem baixou e a Bio entrega o link do Instagram',async ({page},info)=>{
 const sent:any[]=[];
 await page.route('**/api/v1/marketing/brandhub/links',route=>{if(route.request().method()!=='POST')return route.fallback();sent.push(route.request().postDataJSON());return route.fulfill({contentType:'application/json',body:JSON.stringify({id:'n',url:'https://revops.bktele.com.br/brandhub/N1b2C3d4E5f6G7h8I9j0Kl'})});});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/marketing/studio?tab=material');
 await page.getByRole('button',{name:'Publicação e acessos'}).click();
 await expect(page.getByText('Equipe BKT')).toBeVisible();await page.screenshot({path:info.outputPath('desktop.png'),animations:'disabled'});
 await page.getByRole('button',{name:'Acessos',exact:true}).first().click();
 await expect(page.getByRole('dialog').getByLabel('Baixou',{exact:true})).toHaveCount(1);await expect(page.getByRole('dialog').getByLabel('Não baixou')).toHaveCount(3);
 await page.screenshot({path:info.outputPath('acessos.png'),animations:'disabled'});await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Gerar link'}).click();await page.getByLabel('Nome do link').fill('Time comercial');
 await page.screenshot({path:info.outputPath('novo.png'),animations:'disabled'});
 await page.getByRole('dialog').getByRole('button',{name:'Gerar link'}).click();await expect(page.getByLabel('Link gerado')).toHaveValue(/brandhub\/N1/);
 expect(sent[0]).toMatchObject({audience:'colaborador',mode:'restrito',label:'Time comercial',entryIds:null,isMain:false});
 await page.goto('/marketing/studio?tab=bio');await page.getByRole('button',{name:'Link',exact:true}).click();
 await expect(page.getByLabel('Link da Bio')).toHaveValue('https://revops.bktele.com.br/bio');await page.screenshot({path:info.outputPath('bio.png'),animations:'disabled'});
});

test('tráfego: abre a campanha, liga ao RevOps e confere a planilha antes de importar',async ({page})=>{
 const sent:any[]=[];
 await page.route('**/api/v1/marketing/trafego/{importar,vinculo}',route=>{sent.push(route.request().postDataJSON());return route.fulfill({contentType:'application/json',body:JSON.stringify({saved:false,rows:2,skipped:0,first:'2026-12-01',last:'2026-12-02',campaigns:1,spendCents:12050,results:3})});});
 await page.setViewportSize({width:1440,height:900});await page.goto('/marketing/trafego');
 await page.getByRole('button',{name:/Mensagens \| Empresas/}).last().click();await page.getByLabel('Campanha no RevOps').selectOption('c1');await expect.poll(()=>sent.length).toBe(1);expect(sent[0]).toMatchObject({platform:'meta_ads',campaignKey:'2',campaignId:'c1'});
 await page.getByRole('button',{name:'Importar planilha'}).click();await page.getByLabel('Planilha de anúncios',{exact:true}).setInputFiles({name:'google.csv',mimeType:'text/csv',buffer:Buffer.from('\uFEFFCampanha\tDia\tCusto','utf16le')});
 await expect(page.getByText(/1 campanhas, de 01\/12\/2026/)).toBeVisible();expect(sent[1].text).toContain('Campanha\tDia');expect(sent[1].save).toBe(false);
});

test('SEO: filtra, abre a palavra, vê a prova do problema e manda para o quadro',async ({page},info)=>{
 const sent:any[]=[],asked:string[]=[];
 page.on('request',r=>{if(r.url().includes('/seo/desempenho'))asked.push(r.url());});
 await page.route('**/api/v1/marketing/digital/seo/atividade',route=>{sent.push(route.request().postDataJSON());return route.fulfill({status:201,contentType:'application/json',body:'{"id":"c9","code":45}'});});
 await page.setViewportSize({width:1440,height:900});await page.goto('/marketing/digital/seo');
 await page.getByRole('button',{name:'Posição',exact:true}).click();await expect(page.getByText('Quanto menor, melhor')).toBeVisible();
 await page.getByLabel('Dispositivo').selectOption('celular');await expect.poll(()=>asked.some(u=>u.includes('device=celular'))).toBe(true);
 await page.getByRole('button',{name:'Palavras-chave',exact:true}).click();await page.getByRole('button',{name:'link dedicado aracaju'}).click();await expect(page.getByText('/link-dedicado').first()).toBeVisible();await page.screenshot({path:info.outputPath('palavra.png'),fullPage:true,animations:'disabled'});
 await page.getByRole('button',{name:'+ Palavra-chave'}).click();await page.getByLabel('Buscas, uma por linha').fill('a b\nc d');await expect(page.getByRole('button',{name:'Acompanhar 2'})).toBeVisible();await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Páginas e conteúdos'}).click();await page.getByRole('button',{name:/Computação em nuvem/}).click();await expect(page.getByRole('dialog').getByText('Tem a marcação noindex.')).toBeVisible();await page.screenshot({path:info.outputPath('pagina.png'),animations:'disabled'});await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Auditoria técnica'}).click();await page.getByRole('button',{name:/Página importante bloqueada/}).click();await expect(page.getByText('Voltou uma vez.')).toBeVisible();await expect(page.getByRole('link',{name:/MKT-32/})).toBeVisible();await page.screenshot({path:info.outputPath('problema.png'),fullPage:true,animations:'disabled'});
 await page.getByRole('row',{name:/Página importante bloqueada/}).getByRole('button',{name:'Criar atividade'}).click();const dialog=page.getByRole('dialog',{name:'Nova atividade'});await expect(dialog.getByRole('button',{name:'Enviar para o quadro'})).toBeDisabled();await dialog.getByLabel('Responsável').selectOption('u1');await page.screenshot({path:info.outputPath('atividade.png'),animations:'disabled'});await dialog.getByRole('button',{name:'Enviar para o quadro'}).click();
 await expect(page.getByText('Atividade MKT-45 criada no Quadro do Marketing.')).toBeVisible();expect(sent[0]).toMatchObject({key:'problema:noindex',ownerId:'u1',priority:'alta',dueOn:null});expect(sent[0].briefing).toContain('https://grupobkt.com.br/nuvem');
});

test('reputação: filtra, revisa e cria atividade sem sair da tela',async ({page})=>{
 const asked:string[]=[],sent:{url:string;body:unknown}[]=[];
 page.on('request',r=>{if(/reputacao\/mencoes\?/.test(r.url()))asked.push(r.url());});
 await page.route('**/api/v1/marketing/digital/reputacao/**',route=>{if(route.request().method()==='GET')return route.fallback();sent.push({url:new URL(route.request().url()).pathname,body:route.request().postDataJSON()});return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,code:46,read:120,found:14,dropped:3,samples:[],droppedSamples:[{title:'Outra BKT',url:'https://exemplo.com.br/x',reason:'Sem contexto por perto.'}]})});});
 await page.setViewportSize({width:1440,height:900});await page.goto('/marketing/digital/reputacao');
 await page.getByRole('button',{name:/^Negativas/}).click();await expect(page).toHaveURL(/aba=mencoes&ver=negativas/);expect(asked.at(-1)).toContain('chip=negativas');
 await page.getByRole('combobox',{name:/^Marca/}).selectOption('BKT');await page.getByRole('combobox',{name:/^Risco/}).first().selectOption('critico');await expect.poll(()=>asked.at(-1)).toMatch(/brand=BKT.*risk=critico|risk=critico.*brand=BKT/);
 const panel=page.getByRole('region',{name:'Detalhe da menção'});await expect(panel.getByText('Por que foi classificada assim')).toBeVisible();await expect(panel.getByRole('link',{name:'Abrir publicação original'})).toHaveAttribute('rel',/noopener/);await expect(panel.getByRole('button',{name:'Salvar'})).toBeDisabled();
 await panel.getByRole('combobox',{name:/^Risco/}).selectOption('alto');await panel.getByRole('button',{name:'Salvar'}).click();await expect.poll(()=>sent.at(-1)).toMatchObject({url:'/api/v1/marketing/digital/reputacao/mencoes/m1',body:{risk:'alto',state:'nova'}});
 await panel.getByRole('button',{name:'Criar atividade'}).click();const dialog=page.getByRole('dialog',{name:'Nova atividade'});await dialog.getByRole('combobox',{name:/^Responsável/}).selectOption('u1');await dialog.getByRole('button',{name:'Enviar para o quadro'}).click();await expect(page.getByText('Atividade MKT-46 criada no Quadro do Marketing.')).toBeVisible();expect(sent.at(-1)!.body).toMatchObject({kind:'mencao',id:'m1',priority:'critica'});
 await page.getByRole('navigation',{name:'Seções de Reputação Digital'}).getByRole('button',{name:'Termos monitorados'}).click();await page.getByRole('button',{name:'Testar',exact:true}).click();await expect(page.getByText('Nas 120 publicações lidas em 7 dias')).toBeVisible();await page.getByRole('button',{name:'Ver o que foi descartado'}).click();await expect(page.getByText('Sem contexto por perto.')).toBeVisible();
});

test('Bio: monta a página vendo tudo, salva sozinha e publica de uma vez',async ({page},info)=>{
 const sent:{url:string;method:string;body:any}[]=[],B='/api/v1/marketing/studio/bio/page';let version=0,blocks:any[]=[];
 const reply=()=>JSON.stringify({version,publishedVersion:null,publishedAt:null,updatedAt:null,problems:[],blocks:blocks.map(b=>({...b,image:b.image?'/brand/bkt-bio-city-preview.jpg':null}))});
 await page.route('**'+B+'**',route=>{const r=route.request(),url=new URL(r.url()).pathname;if(r.method()!=='GET')sent.push({url,method:r.method(),body:r.postDataJSON()});if(r.method()==='PUT'){version++;blocks=r.postDataJSON().blocks;}if(url.endsWith('/preview'))return route.fulfill({contentType:'application/json',body:JSON.stringify({html:'<p>Página completa</p>'})});return route.fulfill({contentType:'application/json',body:reply()});});
 await page.setViewportSize({width:1440,height:1000});await page.goto('/marketing/studio?tab=bio');
 await page.getByRole('button',{name:'Montar página pronta'}).click();const phone=page.getByLabel('Prévia em celular');await expect(phone.getByText('Tecnologia que sustenta o futuro de Sergipe')).toBeVisible();await expect(phone.getByText('Fale com a gente no WhatsApp')).toBeVisible();
 await expect(page.getByText('rascunho salvo')).toBeVisible();expect(sent.at(-1)!.body.blocks[0].image.mime).toBe('image/jpeg');
 await page.getByRole('button',{name:/^Publicar/}).click();await expect(page.getByRole('alert')).toContainText('Falta preencher: Fale com a gente no WhatsApp');expect(sent.some(x=>x.url.endsWith('/publish'))).toBe(false);
 await page.getByLabel(/^Destino/).fill('(79) 99999-1234');await page.getByLabel(/^Descrição/).fill('Resposta em horário comercial');await expect(phone.getByText('Resposta em horário comercial')).toBeVisible();
 await page.getByRole('button',{name:/^Publicar/}).click();await expect(page.getByLabel('Link da Bio')).toBeVisible();const put=sent.filter(x=>x.method==='PUT').at(-1)!;expect(put.body.blocks[2].link).toBe('https://wa.me/5579999991234');expect(put.body.blocks[0].image).toBe('manter');expect(sent.at(-1)).toMatchObject({url:B+'/publish',body:{version,confirmed:true}});
 await page.keyboard.press('Escape');await phone.getByRole('button',{name:'Editar Conheça o site da BKT'}).click();await expect(page.getByLabel(/^Título/)).toHaveValue('Conheça o site da BKT');await page.getByRole('button',{name:'Ver página'}).click();await expect(page.frameLocator('iframe[title="Página da Bio"]').getByText('Página completa')).toBeVisible();await page.screenshot({path:info.outputPath('bio-montada.png'),animations:'disabled'});
});
test('Newsletter: monta com o que já saiu, salva sozinha e agenda',async({page})=>{
 const sent:{url:string;method:string;body:any}[]=[],B='/api/v1/marketing/studio/news/edicoes/e13';let version=4;
 await page.route('**'+B,route=>{if(route.request().method()==='GET')return route.fallback();const body=route.request().postDataJSON();version++;sent.push({url:'salvar',method:'PUT',body});return route.fulfill({contentType:'application/json',body:JSON.stringify({...newsIssue,version,...body,blocks:newsIssue.blocks,recipients:1284})}).then(()=>undefined);});
 await page.route('**'+B+'/acao',route=>{const body=route.request().postDataJSON();sent.push({url:'acao',method:'POST',body});return route.fulfill({contentType:'application/json',body:JSON.stringify({...newsIssue,version,state:'agendada',sendAt:body.sendAt})});});
 await page.setViewportSize({width:1440,height:1000});await page.goto('/marketing/studio?tab=metrics&channel=newsletter&news=edicoes&edicao=e13');
 await page.getByRole('button',{name:'Usar BKT na imprensa'}).click();await expect.poll(()=>sent.at(-1)?.body.blocks.find((b:any)=>b.type==='leitura').items.length).toBe(2);
 await page.getByRole('button',{name:'Editar Pergunta de um clique'}).click();await page.getByLabel('Resposta 2').fill('Mais segurança');await expect.poll(()=>sent.at(-1)?.body.blocks.find((b:any)=>b.type==='pergunta').options[1]).toBe('Mais segurança');expect(sent.at(-1)!.body.blocks[0].image).toBe('manter');
 await expect(page.getByText('Rascunho salvo')).toBeVisible();const box=page.getByRole('dialog');await expect(async()=>{if(!await box.count())await page.getByRole('button',{name:'Aprovar e enviar'}).click();await expect(box).toBeVisible({timeout:800});}).toPass();await expect(box).toContainText('1.284 pessoas');await box.getByLabel('Data e hora').fill('2027-01-05T09:00');await box.getByRole('button',{name:'Agendar',exact:true}).last().click();await expect(page.getByText(/Agendada para/)).toBeVisible();expect(sent.at(-1)).toMatchObject({url:'acao',body:{action:'agendar'}});
});
test('SEO: libera o Search Console com o código no site',async({page},info)=>{
 const B='**/api/v1/marketing/digital/seo/dominios/*/google/';let tries=0;
 await page.route(B+'codigo',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({code:'AbC_123-exemplo',tag:'<meta name="google-site-verification" content="AbC_123-exemplo" />',both:'AbC_123-exemplo google12ab34cd56ef.html'})}));
 await page.route(B+'confirmar',r=>++tries===1?r.fulfill({status:422,contentType:'application/problem+json',body:JSON.stringify({title:'Dados inválidos',status:422,detail:'O Google ainda não encontrou o código na página inicial.'})}):r.fulfill({contentType:'application/json',body:'{"property":"https://grupobkt.com.br/"}'}));
 await page.setViewportSize({width:1440,height:900});await page.goto('/marketing/digital/seo');await page.getByRole('button',{name:'Domínios'}).click();await page.getByRole('button',{name:'Liberar o Search Console'}).first().click();
 const box=page.getByRole('dialog',{name:'Liberar o Search Console'});await box.getByRole('button',{name:'Gerar código'}).click();await expect(box.getByLabel('Código',{exact:true})).toHaveValue('AbC_123-exemplo google12ab34cd56ef.html');await box.getByRole('button',{name:'Conferir e liberar'}).click();await expect(box.getByRole('alert')).toContainText('ainda não encontrou');
 await page.screenshot({path:info.outputPath('desktop.png')});await box.getByRole('button',{name:'Conferir e liberar'}).click();await expect(box.getByRole('status')).toContainText('Acesso liberado');
});

test('reputação: adiciona menção por link e abre os 12 meses',async ({page},info)=>{
 const asked:string[]=[];page.on('request',r=>{if(/reputacao\/mencoes\?/.test(r.url()))asked.push(r.url());});
 await page.route('**/api/v1/marketing/digital/reputacao/mencoes/links',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({items:[{url:'https://exemplo.com.br/a',ok:true,title:'Exemplo: matéria encontrada',message:'Adicionada.'},{url:'https://exemplo.com.br/b',ok:false,title:null,message:'O texto não cita nenhum termo monitorado.'}]})}));
 await page.goto('/marketing/digital/reputacao?aba=mencoes');await page.screenshot({path:info.outputPath('mencoes.png')});await page.getByRole('button',{name:'Ver os 12 meses'}).click();
 await expect.poll(()=>{const u=new URL(asked.at(-1)!);return Math.round((Date.parse(u.searchParams.get('to')!)-Date.parse(u.searchParams.get('from')!))/86400000);}).toBe(364);await expect(page.getByRole('button',{name:'Ver os 12 meses'})).toHaveCount(0);
 await page.getByRole('button',{name:'Adicionar por link'}).click();const box=page.getByRole('dialog');await box.getByRole('textbox').fill('https://exemplo.com.br/a\nhttps://exemplo.com.br/b');await box.getByRole('button',{name:'Adicionar',exact:true}).click();await expect(box.getByText('Não entrou')).toBeVisible();await page.screenshot({path:info.outputPath('links.png')});
});

test('SEO desligado some das abas e dos filtros',async ({page})=>{
 await page.route('**/api/v1/me',async route=>{const r=responses['/me'] as Record<string,unknown>;return route.fulfill({contentType:'application/json',body:JSON.stringify({...r,disabledFeatures:['marketing.seo']})});});
 await page.goto('/marketing/digital/reputacao?aba=riscos');await expect(page.getByText('Quando avisar')).toBeVisible();await expect(page.getByRole('link',{name:'Reputação Digital'}).or(page.getByRole('button',{name:'Reputação Digital'})).first()).toBeVisible();
 await expect(page.getByRole('link',{name:'SEO',exact:true})).toHaveCount(0);await expect(page.getByLabel('Origem')).toHaveCount(0);
});

test('tabela de fontes mostra os números dos cartões e o motivo da falha',async ({page},info)=>{
 await page.route('**/api/v1/marketing/studio/channel-status',route=>route.fulfill({contentType:'application/json',body:JSON.stringify([{channel:'instagram',status:'ready',last:'2026-12-22T02:14:00Z',reason:null},{channel:'linkedin',status:'error',last:null,reason:'O LinkedIn não autorizou a leitura da página.'},{channel:'newsletter',status:'waiting',last:null,reason:'Já funciona no RevOps, mas ainda não tem inscritos.'}])}));
 await page.setViewportSize({width:1440,height:900});await page.goto('/marketing/digital');const box=page.locator('section',{has:page.getByRole('heading',{name:'Resumo de todas as fontes'})}).last();await box.scrollIntoViewIfNeeded();
 await expect(box.getByRole('row',{name:/Instagram/})).toContainText('31.200');await expect(box.getByRole('row',{name:/Instagram/})).toContainText('2.592');await expect(box.getByText('O LinkedIn não autorizou a leitura da página.')).toBeVisible();await box.screenshot({path:info.outputPath('fontes.png')});
});

test('aprovações: acha a peça, segue para a próxima e mostra o aviso no sino e no menu',async ({page},info)=>{
 const me=responses['/me'] as {user:{id:string}},now=new Date().toISOString(),list=(responses['/marketing/studio/entries'] as Record<string,unknown>[]).map(e=>({...e,updatedAt:now,...(e.id==='e1'?{approvalStage:'supervisor'}:{})})),posts:{path:string;body:any}[]=[];
 await page.route('**/api/v1/marketing/studio/entries',route=>route.request().method()==='POST'?(posts.push({path:'nova',body:route.request().postDataJSON()}),route.fulfill({contentType:'application/json',body:'{"id":"n1","revision":1}'})):route.fulfill({contentType:'application/json',body:JSON.stringify(list)}));
 await page.route('**/api/v1/marketing/studio/entries/*/decision',route=>{const body=route.request().postDataJSON(),id=route.request().url().split('/').at(-2)!;posts.push({path:id,body});const e=list.find(x=>x.id===id) as Record<string,unknown>|undefined;if(e)Object.assign(e,{state:'aprovado',approvalStage:'concluida'});return route.fulfill({contentType:'application/json',body:'{"id":"x","state":"aprovado","approvalStage":"concluida"}'});});
 await page.route('**/api/v1/marketing/studio/pending',route=>route.fulfill({contentType:'application/json',body:'{"approve":2,"adjust":1}'}));
 await page.route('**/api/v1/me/mentions**',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({unread:1,items:[{kind:'aviso',opportunityId:null,taskId:'n',code:null,contactName:'/marketing/studio?tab=review&entry=m4',title:'Pedido de aprovação: Template de proposta',source:'marketing_marketing.studio.aprovacao',body:'Pessoa de teste enviou · Institucional',author:'Pessoa',at:now,unread:true}]})}));
 await page.setViewportSize({width:1600,height:1000});await page.goto('/marketing/studio?tab=review');void me;
 const groups=page.getByRole('navigation',{name:'Situação das peças'});await expect(groups.getByRole('button',{name:/Para eu aprovar/})).toHaveAttribute('aria-pressed','true');await expect(page.getByLabel('3 aguardando sua decisão').first()).toBeVisible();await expect(page.getByText(/Falta a sua aprovação desde hoje/)).toBeVisible();await page.screenshot({path:info.outputPath('fila.png')});
 await page.getByRole('button',{name:/^Notificações/}).click();await expect(page.getByRole('dialog',{name:'Notificações'}).getByText('Marketing',{exact:true})).toBeVisible();await page.screenshot({path:info.outputPath('sino.png')});await page.getByRole('link',{name:/Pedido de aprovação: Template/}).click();
 await expect(page.getByRole('heading',{name:'Template de proposta'})).toBeVisible();await page.getByLabel('Comentário da revisão').fill('Conferido');await page.getByRole('button',{name:'Aprovar conteúdo'}).click();await page.getByRole('dialog').getByRole('button',{name:'Aprovar'}).click();
 await expect(page.getByRole('heading',{name:'Cidades inteligentes — carrossel'})).toBeVisible();
 await groups.getByRole('button',{name:/Com outra pessoa/}).click();await expect(page.getByRole('heading',{name:'Vídeo manifesto'})).toBeVisible();await expect(page.getByText(/^Está com/)).toBeVisible();
 await page.getByLabel('Buscar peça').fill('zzz');await expect(page.getByText('Nenhuma peça com esta busca.')).toBeVisible();
 await page.getByRole('button',{name:'Conteúdo',exact:true}).click();const box=page.getByRole('dialog');await box.getByLabel('Título').fill('Peça nova');await box.getByRole('button',{name:'Salvar e enviar para aprovação'}).click();await expect(page.getByText(/Enviado para aprovação/)).toBeVisible();expect(posts.at(-1)).toMatchObject({path:'n1',body:{action:'enviar',revision:1}});
});
