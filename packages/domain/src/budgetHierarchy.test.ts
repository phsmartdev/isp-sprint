import { describe, expect, it } from 'vitest';
import { descendantsOf, hierarchyError, withHierarchy } from './budget';

const node = (id: string, kind: string, parentId: string | null, x: Partial<{ ownerIds: string[]; executorIds: string[]; leaderId: string | null; directorId: string | null }> = {}) =>
  ({ id, kind, parentId, ownerIds: x.ownerIds ?? [], executorIds: x.executorIds ?? [], leaderId: x.leaderId ?? null, managerId: null, directorId: x.directorId ?? null });

describe('orçamento hierárquico', () => {
  const all = [
    node('area', 'area', null, { ownerIds: ['gestor'], directorId: 'diretora' }),
    node('mkt', 'setor', 'area', { leaderId: 'lider-mkt', executorIds: ['lider2-mkt'] }),
    node('cs', 'setor', 'area', { leaderId: 'lider-cs' }),
    node('time', 'centro', 'mkt', { executorIds: ['sup-time'] }),
    node('solto', 'centro', null, { ownerIds: ['x'] }),
  ];
  const eff = new Map(withHierarchy(all).map((c) => [c.id, c]));
  it('gestores da área são donos de todos os setores; a liderança só do próprio setor', () => {
    expect(eff.get('mkt')!.ownerIds.sort()).toEqual(['gestor', 'lider-mkt', 'lider2-mkt']);
    expect(eff.get('cs')!.ownerIds.sort()).toEqual(['gestor', 'lider-cs']);
    expect(eff.get('area')!.ownerIds).toEqual(['gestor']);
  });
  it('o time vinculado herda área e setor; a diretoria responsável desce', () => {
    expect(eff.get('time')!.ownerIds.sort()).toEqual(['gestor', 'lider-mkt', 'lider2-mkt']);
    expect(eff.get('time')!.executorIds).toEqual(['sup-time']);
    expect(eff.get('cs')!.directorId).toBe('diretora');
  });
  it('centro solto não muda', () => { expect(eff.get('solto')).toBe(all[4]); });
  it('regras de onde cada nível fica', () => {
    expect(hierarchyError('area', null)).toBeNull();
    expect(hierarchyError('area', 'area')).toMatch(/topo/);
    expect(hierarchyError('setor', 'area')).toBeNull();
    expect(hierarchyError('setor', null)).toMatch(/dentro de uma área/);
    expect(hierarchyError('centro', 'setor')).toBeNull();
    expect(hierarchyError('centro', 'area')).toMatch(/dentro de um setor/);
  });
  it('descendentes da área', () => { expect(descendantsOf('area', all).sort()).toEqual(['cs', 'mkt', 'time']); });
});
