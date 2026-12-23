import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { EditorialCalendar as EditorialMonth } from './studio/EditorialCalendar';
import { BioPhone, fixLink } from './studio/BioEditor';
import { ChannelPublications, InsightSummary, type DesignEntry } from './MarketingDesignPanels';

afterEach(cleanup);
const date = new Date().toISOString().slice(0, 10);
const item = (extra: Partial<DesignEntry> = {}): DesignEntry => ({
 id:'post', kind:'editorial', state:'publicado', title:'Publicação oficial', description:'Descrição',
 channel:'instagram', audience:'interno', scheduledOn:date, publishedOn:date, taskId:null, fileName:null,
 revision:1, position:0, updatedAt:date, link:'https://www.instagram.com/somosbkt/', approvalStage:'concluida',
 classification:{kind:'editorial',pillar:'autoridade',objective:'autoridade',format:'carrossel'}, ...extra,
});
describe('Marketing: regressão das interfaces dos mockups',()=>{
 it('filtra calendário por responsável, canal e situação e alterna semana/lista',()=>{
  const rows = [
   {...item(), ownerId:'a', supervisorId:null, managerId:null, traffic:null, reviewNote:null},
   {...item({id:'other', title:'Outro conteúdo',channel:'youtube',state:'rascunho'}),ownerId:'b',supervisorId:null,managerId:null,traffic:null,reviewNote:null},
  ] as unknown as Parameters<typeof EditorialMonth>[0]['rows'];
  render(<MemoryRouter><EditorialMonth rows={rows} loaded onNew={vi.fn()} owners={[{id:'a',name:'Ana'},{id:'b',name:'Bruno'}]}/></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Responsável pelo calendário'),{target:{value:'a'}});
  expect(screen.queryByText('Outro conteúdo')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Semana'}));
  expect(screen.getByRole('heading',{name:/Semana \d/})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Lista'}));
  expect(screen.getByText(/Publicação oficial/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Status do calendário'),{target:{value:'rascunho'}});
  expect(screen.queryByText(/Publicação oficial/)).toBeNull();
 });
 it('mostra publicações reais apenas do canal selecionado, sem inventar métricas individuais',()=>{
  render(<ChannelPublications rows={[item(),item({id:'other',title:'Outro canal',channel:'youtube'}),item({id:'private',title:'Rascunho reservado',state:'rascunho'})]} channel="instagram" loaded/>);
  expect(screen.getByText('Publicação oficial')).toBeTruthy();
  expect(screen.queryByText('Outro canal')).toBeNull();
  expect(screen.queryByText('Rascunho reservado')).toBeNull();
  expect(within(screen.getByRole('table')).getAllByText('—')).toHaveLength(3);
 });
 it('mostra formatos e referência pública sem alegar ranking por performance',()=>{
  const {rerender}=render(<InsightSummary rows={[]} publications={[item()]} competitors={false} channel="instagram" metric="" method="" basis="" onManage={vi.fn()}/>);
  expect(screen.getByRole('heading',{name:'Publicações por formato'})).toBeTruthy();
  expect(screen.getByText('Carrossel')).toBeTruthy();
  rerender(<InsightSummary rows={[]} competitors channel="instagram" metric="" method="" basis="" onManage={vi.fn()}/>);
  // O comparativo por perfil agora vive no placar de vantagem (CompetitiveScoreboard).
  expect(screen.queryByRole('heading',{name:'Comparativo de desempenho'})).toBeNull();
  expect(screen.getByRole('heading',{name:'Perfis de referência'})).toBeTruthy();
 });
 it('prévia da Bio mostra o que ainda não foi publicado, na ordem, e esconde o oculto',()=>{
  const b=(key:string,title:string,x={})=>({key,block:'links' as const,title,description:'',link:'https://www.grupobkt.com.br/',button:'Acessar',hidden:false,from:null,until:null,image:null,...x});
  const picked:string[]=[];render(<BioPhone posts={[]} profiles={[]} onSelect={k=>picked.push(k)} blocks={[b('a','Novo destaque',{block:'destaque',button:'Conheça a BKT',image:'data:image/jpeg;base64,abc'}),b('b','WhatsApp'),b('c','Não mostrar',{hidden:true})]}/>);
  expect(screen.getByText('Conheça a BKT')).toBeTruthy();expect(screen.getByRole('img',{name:'Imagem do destaque'}).getAttribute('src')).toBe('data:image/jpeg;base64,abc');expect(screen.queryByText('Não mostrar')).toBeNull();screen.getByRole('button',{name:'Editar WhatsApp'}).click();expect(picked).toEqual(['b']);
 });
 it('destino digitado do jeito comum vira link de verdade',()=>{expect(fixLink('(79) 99999-1234')).toBe('https://wa.me/5579999991234');expect(fixLink('instagram.com/somosbkt')).toBe('https://instagram.com/somosbkt');expect(fixLink('http://grupobkt.com.br')).toBe('https://grupobkt.com.br');expect(fixLink('')).toBe('');});

});
