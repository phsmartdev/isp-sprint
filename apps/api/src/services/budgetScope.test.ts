import { describe, expect, it } from 'vitest';
import { seesCostCenter } from './budget';

type CC = Parameters<typeof seesCostCenter>[1];
const makeCenter = (patch: Partial<CC> = {}): CC => ({ ownerIds: [], executorIds: [], memberIds: [], leaderId: null, managerId: null, directorId: null, directBudgetMembers: [], ...patch } as CC);
const user = (profiles: string[]) => ({ userId: 'leader', profiles });

describe('isolamento de centros no orçamento', () => {
  it('liderança vê somente associação direta, inclusive com proprietário herdado', () => {
    expect(seesCostCenter(user(['supervisor']), makeCenter({ ownerIds: ['leader'], directBudgetMembers: [] }))).toBe(false);
    expect(seesCostCenter(user(['supervisor']), makeCenter({ executorIds: ['leader'], directBudgetMembers: ['leader'] }))).toBe(true);
  });
  it('liderança não vê o centro de outra pessoa', () => {
    expect(seesCostCenter(user(['supervisor']), makeCenter({ ownerIds: ['other'], directBudgetMembers: ['other'] }))).toBe(false);
  });
  it('gerência pode consolidar centros atribuídos pela hierarquia, não os demais', () => {
    expect(seesCostCenter(user(['gerencia']), makeCenter({ ownerIds: ['leader'], directBudgetMembers: [] }))).toBe(true);
    expect(seesCostCenter(user(['gerencia']), makeCenter({ ownerIds: ['other'] }))).toBe(false);
  });
  it('diretoria pode consolidar; operação sem perfil autorizado não herda acesso por associação', () => {
    expect(seesCostCenter(user(['diretoria']), makeCenter())).toBe(true);
    expect(seesCostCenter(user(['analista']), makeCenter({ ownerIds: ['leader'], directBudgetMembers: ['leader'] }))).toBe(false);
  });
});
