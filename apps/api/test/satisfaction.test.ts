import { describe, expect, it } from 'vitest';
import { satisfactionOf, isNegativeRating } from '../src/services/satisfaction';
describe('satisfação da conta',()=>{
  const row=(kind:string,score:number,respondent:string,respondedAt:string)=>({kind,score,scale:kind.toLowerCase()==='nps'?10:5,respondent,respondedAt});
  it('não confunde nota individual e NPS; deduplica por pessoa e tipo',()=>{
    const r=satisfactionOf([row('NPS',10,'A','2026-12-20'),row('nps',0,'A','2026-12-18'),row('nps',4,'B','2026-12-19'),row('csat',5,'B','2026-12-20')],'2026-12-20');
    expect(r).toMatchObject({nps:0,csatAvg:5,csatSatisfiedPct:100,npsResponses:2,csatResponses:1,participants:2,last:85});
  });
  it('ignora respostas futuras e expiradas sem inventar nota',()=>{
    expect(satisfactionOf([row('nps',10,'A','2026-01-01'),row('nps',10,'A','2026-12-21')],'2026-12-20')).toMatchObject({last:null,nps:null,participants:0});
    expect(isNegativeRating('NPS',6)).toBe(true);expect(isNegativeRating('csat',2)).toBe(true);expect(isNegativeRating('nps',7)).toBe(false);
  });
});
