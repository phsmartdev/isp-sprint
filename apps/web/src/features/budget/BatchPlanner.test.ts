import { describe, expect, it } from 'vitest';
import { centsFromCell } from './BatchPlanner';
describe('valores da grade orçamentária',()=>{it('aceita reais brasileiros sem conversão ambígua',()=>{expect(centsFromCell('R$ 1.500,00')).toBe(150000);expect(centsFromCell('12,75')).toBe(1275);expect(centsFromCell('')).toBe(0);expect(centsFromCell('1.000')).toBe(100000);}); it('rejeita negativos, formato estrangeiro e textos',()=>{expect(centsFromCell('-10')).toBeNull();expect(centsFromCell('1,000.00')).toBeNull();expect(centsFromCell('abc')).toBeNull();});});
