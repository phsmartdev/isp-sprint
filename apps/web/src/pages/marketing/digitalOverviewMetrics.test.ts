import { describe,it,expect } from 'vitest';
import { latestObservation,type OverviewMetric } from './digitalOverviewMetrics';
const base:OverviewMetric={channel:'instagram',profile:'1',scope:'proprio',metric:'seguidores',basis:'estoque',startOn:'2026-12-20',endOn:'2026-12-20',value:10,method:'api'};
describe('digital overview',()=>{
 it('distinguishes absence from a measured zero',()=>{expect(latestObservation([],['seguidores'],'estoque').value).toBeNull();expect(latestObservation([{...base,value:0}],['seguidores'],'estoque').value).toBe(0);});
 it('combines only matching windows and prefers API duplicates',()=>{expect(latestObservation([base,{...base,value:90,method:'manual'},{...base,channel:'linkedin',value:20},{...base,profile:'2',startOn:'2026-12-19',endOn:'2026-12-19',value:100}],['seguidores'],'estoque').value).toBe(30);});
 it('excludes competitors, other channels and incompatible bases',()=>{expect(latestObservation([base,{...base,scope:'concorrente',value:100},{...base,basis:'acumulado',value:100},{...base,channel:'linkedin',value:100}],['seguidores'],'estoque','instagram').value).toBe(10);});
 it('shows cumulative publication counts separately from period totals',()=>{const rows=[{...base,metric:'publicacoes',basis:'acumulado',value:42}];expect(latestObservation(rows,['publicacoes'],'periodo').value).toBeNull();expect(latestObservation(rows,['publicacoes'],'acumulado').value).toBe(42);});
});
