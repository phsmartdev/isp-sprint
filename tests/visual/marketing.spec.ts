import { expect, test } from '@playwright/test';
import { visualResponses } from './marketing-fixtures';

const screens = [
 ['visao-geral','/marketing/digital','Redes sociais'],
 ['canais','/marketing/studio?tab=metrics','Publicações do canal'],
 ['conteudos','/marketing/digital?tab=content','Conteúdos publicados'],
 ['concorrentes','/marketing/studio?tab=competitors','Comparativo por perfil'],
 ['bio','/marketing/studio?tab=bio','Prévia em celular'],
 ['calendario','/marketing/studio?tab=editorial','Planejamento editorial recomendado · BKT'],
 ['aprovacoes','/marketing/studio?tab=review','Fila de aprovação'],
 ['brand-hub','/marketing/studio?tab=material','Biblioteca da marca'],
] as const;

test.beforeEach(async ({page})=>{
 await page.route('**/api/v1/**',route=>{
  const key=new URL(route.request().url()).pathname.replace('/api/v1','');
  if(key.endsWith('/cover'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#2F5986"/><circle cx="200" cy="180" r="90" fill="#8FB4DB"/><rect y="300" width="400" height="100" fill="#1F3B5A"/></svg>'});
  const body=visualResponses[key]??(key.includes('notifications')||key.includes('mentions')?{items:[],unread:0,total:0,unreadCount:0}:key.includes('approval')?{toDecide:0}:null);
  return route.fulfill({status:body===null||route.request().method()!=='GET'?404:200,contentType:'application/json',body:JSON.stringify(body??{title:'Fixture indisponível',status:404})});
 });
});
for(const [slug,url,heading] of screens){
 test(slug,async ({page},info)=>{
  await page.setViewportSize({width:1600,height:1000});
  await page.goto(url);
  await expect(page.getByText(heading,{exact:true}).first()).toBeVisible();
  if(slug==='bio'){
   await page.getByRole('button',{name:'Destaque',exact:false}).first().click();
   await expect(page.getByText('Destaque — Propriedades',{exact:true})).toBeVisible();
  }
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
 await expect(dialog.getByRole('button',{name:'Salvar revisão'})).toBeAttached();
 await page.screenshot({path:info.outputPath('mobile.png'),animations:'disabled'});
 await dialog.getByRole('button',{name:'Cancelar'}).click();
 await expect(dialog).toHaveCount(0);
});
