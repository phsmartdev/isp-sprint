import { describe, expect, it } from 'vitest';
import { budgetPace, decideCampaigns, parseAdSheet, parseAmount, parseDay, sameName, type AdCampaign, type AdTotals } from './adTraffic';
const t = (spend: number, results: number, impressions = 20000, clicks = 400): AdTotals => ({ spendCents: spend * 100, results, impressions, clicks });
const c = (key: string, now: AdTotals, x: Partial<AdCampaign> = {}): AdCampaign => ({ key, name: key, resultType: 'contato', now, before: t(0, 0, 0, 0), frequency: null, ...x });
const verdict = (list: AdCampaign[], key: string, target?: number) => decideCampaigns(list, { cprCents: target ? target * 100 : null }).get(key)!;
describe('Tráfego pago', () => {
  it('lê números e datas do Brasil e em inglês', () => {
    for (const [raw, n] of [['1.234,56', 1234.56], ['1,234.56', 1234.56], ['R$ 98,5', 98.5], ['1.234', 1234], ['12.50', 12.5], ['1.234.567', 1234567], ['', 0], ['--', 0]] as const) expect(parseAmount(raw), raw).toBe(n);
    expect(parseAmount('abc')).toBeNull(); expect(parseDay('05/12/2026')).toBe('2026-12-05'); expect(parseDay('2026-12-05')).toBe('2026-12-05'); expect(parseDay('31/02/2026')).toBeNull();
    expect(sameName('Cidades_Inteligentes', 'cidades  inteligentes')).toBe(true); expect(sameName('', '')).toBe(false);
  });
  it('importa a exportação do Meta e do Google, soma repetidas e ignora totais', () => {
    const meta = parseAdSheet('\uFEFF"Nome da campanha",Dia,"Valor usado (BRL)",Impressões,"Cliques no link",Resultados,Objetivo\n"Leads, prefeituras",2026-12-01,120.5,1000,30,3,OUTCOME_LEADS\n"Leads, prefeituras",2026-12-01,10,100,1,0,OUTCOME_LEADS\nMarca BKT,2026-12-01,50,9000,12,,OUTCOME_AWARENESS\n');
    expect(meta.rows).toHaveLength(2); expect(meta.rows[0]).toMatchObject({ campaign: 'Leads, prefeituras', spendCents: 13050, impressions: 1100, clicks: 31, results: 3, resultType: 'contato' }); expect(meta.rows[1]!.resultType).toBe('marca');
    const google = parseAdSheet('Relatório de campanha\n1 a 5 de dezembro\nDia\tCampanha\tCusto\tImpr.\tCliques\tConversões\n01/12/2026\tPesquisa BKT\t1.100,00\t2.000\t80\t4,00\nTotal\t\t1.100,00\t2.000\t80\t4,00\n');
    expect(google.rows).toHaveLength(1); expect(google.rows[0]).toMatchObject({ day: '2026-12-01', spendCents: 110000, impressions: 2000, results: 4 });
  });
  it('recusa planilha sem dia ou com o período somado, dizendo o que fazer', () => {
    expect(parseAdSheet('Campanha,Custo,Cliques\nA,10,1').error).toMatch(/Dia/); expect(parseAdSheet('Campaign name,Reporting starts,Reporting ends,Amount spent (BRL)\nA,2026-12-01,2026-12-30,10').error).toMatch(/por dia/); expect(parseAdSheet('a,b\n1,2').error).toMatch(/colunas/);
  });
  it('manda pausar gasto sem resultado, escalar o barato e não decide com pouca amostra', () => {
    const list = [c('boa', t(500, 25)), c('ruim', t(900, 0)), c('media', t(800, 20)), c('nova', t(30, 1))];
    expect(verdict(list, 'ruim')).toMatchObject({ verdict: 'pausar', wasteCents: 90000 }); expect(verdict(list, 'boa').verdict).toBe('escalar'); expect(verdict(list, 'nova').verdict).toBe('observar'); expect(verdict(list, 'media', 40).verdict).toBe('manter');
    expect(verdict([c('unica', t(500, 25))], 'unica').verdict).toBe('observar'); expect(verdict([c('unica', t(500, 25))], 'unica', 40).verdict).toBe('escalar');
  });
  it('caro e piorando pausa; caro e melhorando corrige', () => {
    expect(verdict([c('x', t(1000, 10), { before: t(600, 10) })], 'x', 40).verdict).toBe('pausar'); expect(verdict([c('x', t(1000, 10), { before: t(1500, 10) })], 'x', 40).verdict).toBe('corrigir'); expect(verdict([c('x', t(520, 10))], 'x', 40).verdict).toBe('corrigir'); expect(verdict([c('x', t(440, 10))], 'x', 40).verdict).toBe('manter');
  });
  it('campanha de marca nunca é cobrada por contato; cansaço pede criativo novo', () => {
    const brand = c('marca', t(900, 0, 90000, 300), { resultType: 'marca' }); expect(verdict([brand, c('leads', t(500, 25))], 'marca').verdict).toBe('manter');
    expect(verdict([{ ...brand, frequency: 5, before: t(900, 0, 90000, 900) }], 'marca')).toMatchObject({ verdict: 'corrigir' });
  });
  it('projeta a verba do mês', () => { expect(budgetPace({ budgetCents: 300000, spentCents: 200000, day: 10, daysInMonth: 30 })).toMatchObject({ projected: 600000, status: 'estoura' }); expect(budgetPace({ budgetCents: null, spentCents: 100, day: 1, daysInMonth: 30 }).status).toBe('sem_meta'); });
});
