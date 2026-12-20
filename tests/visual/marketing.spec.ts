import { expect, test } from '@playwright/test';
import { visualResponses } from './marketing-fixtures';

const screens = [
 ['visao-geral','/marketing/digital','Desempenho por canal'],
 ['canais','/marketing/studio?tab=metrics','Publicações do canal'],
 ['conteudos','/marketing/digital?tab=content','Conteúdos publicados'],
 ['concorrentes','/marketing/studio?tab=competitors','Comparativo de desempenho'],
 ['bio','/marketing/studio?tab=bio','Prévia em celular'],
 ['calendario','/marketing/studio?tab=editorial','Planejamento editorial recomendado · BKT'],
 ['aprovacoes','/marketing/studio?tab=review','Fila de aprovação'],
 ['brand-hub','/marketing/studio?tab=material','Biblioteca da marca'],
] as const;

test.beforeEach(async ({page})=>{
 await page.route('**/api/v1/**',route=>{
  const key=new URL(route.request().url()).pathname.replace('/api/v1','');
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
  await page.screenshot({path:info.outputPath('desktop.png'),fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:info.outputPath('mobile.png'),fullPage:true,animations:'disabled'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2)).toBeTruthy();
 });
}
