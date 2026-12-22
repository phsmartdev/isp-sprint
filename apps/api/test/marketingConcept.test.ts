import { afterAll,beforeAll,describe,expect,it,vi } from 'vitest';
import { and,eq,inArray } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { studioEntries as e,studioVersions as v,studioDecisions as d,studioMedia as media } from '../src/db/marketingStudio';
import { buildRelease,entryUpdate,previewRelease,visibleAt } from '../src/services/marketingStudio';
import { login,makeApp,type Client } from './helpers';

// O antivírus roda no servidor; aqui só interessa a regra em volta dele.
vi.mock('../src/services/marketingStudioSecurity',()=>({scanStudioFile:async()=>{}}));
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const png=(name='arte.png')=>({name,mime:'image/png',data:PNG});
let ctx:Awaited<ReturnType<typeof makeApp>>,boss:Client,other:Client,tenantId:string,old:typeof s.tenantModules.$inferSelect|undefined;
const ids:string[]=[];
const ok=(r:{statusCode:number;body:string})=>expect(r.statusCode,r.body).toBe(200);
const create=async(body:object)=>{const r=await boss.post('/marketing/studio/entries',body);ok(r);ids.push(r.json().id);return r.json().id as string;};
const act=(id:string,action:string,extra:object={})=>boss.post('/marketing/studio/entries/'+id+'/decision',{revision:1,action,confirmed:true,note:'Conferido',...extra});
const release=async(id:string)=>{ok(await act(id,'enviar'));ok(await act(id,'aprovar'));ok(await act(id,'liberar'));};
const row=async(id:string)=>(await boss.get('/marketing/studio/entries')).json().find((x:{id:string})=>x.id===id);
beforeAll(async()=>{
 ctx=await makeApp();boss=await login(ctx.app,'carlos@yepnet.test');other=await login(ctx.app,'rafael@yepnet.test');tenantId=boss.me.tenant.id;
 const key=and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing'));[old]=await ctx.db.select().from(s.tenantModules).where(key);
 await ctx.db.insert(s.tenantModules).values({tenantId,module:'marketing',enabled:true,mode:'todos',disabledFeatures:[]}).onConflictDoUpdate({target:[s.tenantModules.tenantId,s.tenantModules.module],set:{enabled:true,mode:'todos',disabledFeatures:[]}});
});
afterAll(async()=>{if(!ctx)return;
 if(ids.length){await ctx.db.delete(d).where(inArray(d.entryId,ids));await ctx.db.delete(v).where(inArray(v.entryId,ids));await ctx.db.delete(e).where(inArray(e.id,ids));}
 const key=and(eq(s.tenantModules.tenantId,tenantId),eq(s.tenantModules.module,'marketing'));
 if(old)await ctx.db.update(s.tenantModules).set({enabled:old.enabled,mode:old.mode,disabledFeatures:old.disabledFeatures}).where(key);else await ctx.db.delete(s.tenantModules).where(key);
 await ctx.close();
});
describe('Marketing conforme o conceito',()=>{
 it('pauta recebe imagens só em rascunho e mostra a data da aprovação',async()=>{
  const id=await create({kind:'editorial',audience:'interno',title:'Carrossel com imagens',channel:'instagram'});
  const url='/marketing/studio/entries/'+id+'/media';
  expect((await boss.post(url,{...png(),data:Buffer.from('<svg>').toString('base64')})).statusCode).toBe(422);
  const a=await boss.post(url,png()),b=await boss.post(url,png('dois.png'));ok(a);ok(b);
  expect((await row(id)).mediaIds).toEqual([a.json().id,b.json().id]);
  const image=await boss.get(url+'/'+a.json().id);ok(image);expect(image.headers['content-type']).toContain('image/png');
  expect((await other.get(url+'/'+a.json().id)).statusCode).toBeGreaterThanOrEqual(403);
  ok(await act(id,'enviar'));expect((await boss.post(url,png())).statusCode).toBe(409);
  expect((await row(id)).approvedAt).toBeNull();ok(await act(id,'aprovar'));expect((await row(id)).approvedAt).toBeTruthy();
  ok(await act(id,'liberar'));
  expect((await act(id,'registrar',{link:'https://evil.test/x'})).statusCode).toBe(422);
  ok(await act(id,'registrar',{link:'https://www.instagram.com/p/abc/'}));expect((await row(id)).link).toBe('https://www.instagram.com/p/abc/');
 });
 it('Bio ordena, oculta e publica as últimas publicações com a mesma página da prévia',async()=>{
  const bio=(title:string,block:string)=>({kind:'bio',audience:'externo',title,channel:'institucional',link:'https://www.grupobkt.com.br/',bioDetails:{block,buttonLabel:'Conheça a BKT'}});
  const one=await create(bio('Bloco conceito um','links')),two=await create(bio('Bloco conceito dois','videos')),news=await create(bio('Últimas da BKT','ultimas_publicacoes'));
  for(const id of [one,two,news])await release(id);
  ok(await boss.put('/marketing/studio/bio/layout',{order:[two,one,news],hidden:[]}));
  const html=async()=>{const r=await boss.get('/marketing/studio/portal-preview?target=bio-public');ok(r);return r.json().html as string;};
  let page=await html();expect(page.indexOf('Bloco conceito dois')).toBeLessThan(page.indexOf('Bloco conceito um'));expect(page).toContain('Carrossel com imagens');expect(page).not.toContain('href="go/');
  ok(await boss.put('/marketing/studio/bio/layout',{order:[two,one,news],hidden:[two]}));page=await html();expect(page).not.toContain('Bloco conceito dois');
 });
 it('editar material preserva o arquivo verificado quando pedido',async()=>{
  const body={kind:'material',audience:'colaborador',title:'Logotipo teste',channel:'institucional',classification:{kind:'material',category:'identidade'}};
  const id=await create({...body,file:png('logo.png')});
  expect((await boss.put('/marketing/studio/entries/'+id,{revision:1,content:body})).statusCode).toBe(422);
  ok(await boss.put('/marketing/studio/entries/'+id,{revision:1,keepFile:true,content:{...body,title:'Logotipo oficial teste'}}));
  expect((await row(id)).fileName).toBe('logo.png');
  const history=await boss.get('/marketing/studio/material-history');ok(history);expect(history.json().versions.filter((x:{entryId:string})=>x.entryId===id)).toHaveLength(2);
 });
 it('agendamento abre e fecha a exibição',()=>{
  const now=new Date('2026-12-22T12:00:00Z'),at=(n:number)=>new Date(now.getTime()+n*3600000);
  expect(visibleAt({displayFrom:at(1)},now)).toBe(false);expect(visibleAt({displayFrom:at(-1),displayUntil:at(1)},now)).toBe(true);expect(visibleAt({displayUntil:at(-1)},now)).toBe(false);
  expect(entryUpdate.safeParse({revision:1,content:{kind:'bio',audience:'externo',title:'Bloco',link:'https://www.grupobkt.com.br/',displayFrom:at(2).toISOString(),displayUntil:at(1).toISOString()}}).success).toBe(false);
 });
 it('portal agrupa por categoria, mostra versão e tamanho e não perde material fora do menu',()=>{
  const item=(title:string,category:string,audience:string)=>({kind:'material',audience,state:'liberado',title,description:'',channel:'institucional',link:null,position:0,revision:3,classification:{kind:'material',category},fileName:'a.png',fileMime:'image/png',fileData:PNG});
  const html=previewRelease(buildRelease([item('Catálogo da casa','catalogo','externo'),item('Peça avulsa','outros','externo')],'externo','material'));
  for(const text of ['Conheça as soluções da BKT','Catálogo da casa','Peça avulsa','v3','PNG (1 KB)','Baixar kit','Fale conosco'])expect(html).toContain(text);
  expect(html).not.toMatch(/src="assets|url\(assets|<script/);
  const staff=previewRelease(buildRelease([item('Brandbook','identidade','colaborador')],'colaborador','material'));expect(staff).toContain('A marca que construímos juntos');expect(staff).not.toContain('Fale conosco');
 });
});
