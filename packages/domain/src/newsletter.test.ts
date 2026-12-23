import { describe, expect, it } from 'vitest';
import { fillNews, newsAudience, newsHeat, newsProblems, newsTopic, newsUrl, newsWinner, type NewsBlock } from './newsletter';
const block = (x: Partial<NewsBlock>): NewsBlock => ({ key: 'k', type: 'destaque', title: 'Título', text: '', link: 'https://grupobkt.com.br/a', button: 'Ler', topic: null, image: null, items: [], options: [], texts: {}, ...x });
describe('newsletter', () => {
  it('preenche nome e empresa sem deixar buraco quando falta', () => {
    expect(fillNews('Bom dia, {nome}. Para {empresa}.', { name: 'Marina Souza', company: 'Prefeitura X' })).toBe('Bom dia, Marina. Para Prefeitura X.');
    expect(fillNews('Bom dia, {nome}. Para {empresa}.', {})).toBe('Bom dia. Para sua organização.'); expect(fillNews('{nome}, veja o que mudou', {})).toBe('Veja o que mudou');
  });
  it('separa público e assunto', () => {
    expect([newsAudience('a@aracaju.se.gov.br'), newsAudience('a@empresa.com.br'), newsAudience('a@gmail.com'), newsAudience('a@gmail.com', 'publica')]).toEqual(['publico', 'empresas', 'outros', 'publico']);
    expect([newsTopic('Quanto economiza com energia solar'), newsTopic('Iluminação da praça'), newsTopic('Festa da BKT'), newsTopic('Festa', 'nuvem')]).toEqual(['energia', 'cidades', 'institucional', 'nuvem']);
  });
  it('aceita só link https de verdade', () => { expect(newsUrl('https://grupobkt.com.br/x')).toBeTruthy(); for (const u of ['http://a.com', 'javascript:alert(1)', 'https://10.0.0.1/x', 'https://a:b@c.com', 'https://localhost']) expect(newsUrl(u)).toBeNull(); });
  it('diz o que falta em cada bloco', () => { expect(newsProblems({ subject: 'Assunto bom', blocks: [block({})] })).toEqual([]); expect(newsProblems({ subject: '', blocks: [block({ link: '' }), block({ type: 'pergunta', link: '', options: ['Só uma'] })] }).map((p) => p.message)).toEqual(['Escreva o assunto.', 'Destaque: informe o link.', 'Pergunta de um clique: escreva pelo menos duas respostas.']); });
  it('teste A/B e sinal das contas', () => { const x = (sent: number, opens: number, clicks: number) => ({ sent, opens, clicks }); expect([newsWinner(x(10, 4, 0), x(10, 5, 0)), newsWinner(x(10, 4, 1), x(10, 4, 2)), newsWinner(x(10, 4, 1), x(10, 4, 1)), newsWinner(x(0, 0, 0), x(0, 0, 0))]).toEqual(['b', 'b', 'a', 'a']); expect([newsHeat(5, 1), newsHeat(3, 2), newsHeat(2, 1), newsHeat(1, 1)]).toEqual(['quente', 'quente', 'aquecendo', null]); });
});
