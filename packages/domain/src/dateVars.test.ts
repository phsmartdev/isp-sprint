import { describe, expect, it } from 'vitest';
import { dateValues, isoToday } from './dateVars';

describe('data de hoje nos modelos', () => {
  it('os cinco formatos', () => {
    expect(dateValues('2026-12-28', 'Aracaju')).toEqual({ data_hoje: '28/12/2026', data_extenso: '28 de Dezembro de 2026', data_mes_ano: 'Dezembro 2026', data_mes_abrev: 'Dez/2026', data_local: 'Aracaju, Dezembro 2026' });
    expect(dateValues('2027-03-05', null)).toMatchObject({ data_hoje: '05/03/2027', data_extenso: '5 de Março de 2027', data_mes_abrev: 'Mar/2027', data_local: 'Março 2027' });
  });
  it('dia no fuso da empresa, não em UTC', () => {
    expect(isoToday('America/Bahia', new Date('2026-12-29T01:30:00Z'))).toBe('2026-12-28');
  });
});
