import { describe, expect, it } from 'vitest';
import { EMPTY_ZENITH, normalizeZenith, zenithContractPayload, zenithErrors, zenithFields, zenithSlaCode, zenithSlaLabel, type ZenithContract } from './zenith';

const full: ZenithContract = { ...EMPTY_ZENITH, holderCompany: 'Empresa Fictícia Ltda', alias: 'Enlaces corporativos', managedNetwork: false, publicIp: true, cdiUnits: 3, cdmUnits: 0, slaType: 'Nenhum SLA definido', techContact: { name: 'Técnico Fictício', email: 'tec@exemplo.test', phone: null }, adminContact: { name: 'Adm Fictícia', email: null, phone: null } };

describe('cadastro Zenith', () => {
  it('em branco aponta todos os obrigatórios; completo não tem pendência', () => {
    expect(zenithErrors(EMPTY_ZENITH).map((e) => e.path)).toEqual(['holderCompany', 'alias', 'managedNetwork', 'publicIp', 'cdiUnits', 'cdmUnits', 'slaType', 'techContact.name', 'adminContact.name']);
    expect(zenithErrors(full)).toEqual([]);
    expect(zenithErrors({ ...full, unlimitedBalance: true, cdiUnits: null, cdmUnits: null })).toEqual([]);
    expect(zenithErrors({ ...full, techContact: { ...full.techContact, email: 'x' } }).map((e) => e.path)).toEqual(['techContact.email']);
  });
  it('P2P não pede saldo, IP público nem rede gerenciada e não guarda esses campos', () => {
    const p2p = { ...full, modality: 'pseudowire_p2p' as const, managedNetwork: null, publicIp: null, cdiUnits: null, cdmUnits: null };
    expect(zenithErrors(p2p)).toEqual([]);
    expect(normalizeZenith({ ...full, modality: 'pseudowire_p2p' })).toMatchObject({ managedNetwork: null, publicIp: null, cdiUnits: null, cdmUnits: null, unlimitedBalance: false });
  });
  it('espelho: ICP sai do IPC, CNPJ precisa de 14 dígitos e SLA definido exige os valores da aba SLA', () => {
    const base = { client: { name: 'Cliente Fictício', document: '12.345.678/0001-90', ipc: 72, subclients: [] }, contract: { number: '045/2026', zenith: full }, slas: { availabilityPct: null, packetLossPct: null } };
    const r = zenithFields(base);
    expect(r.missing).toEqual([]);
    expect(r.fields.find((f) => f.label.startsWith('ICP'))).toMatchObject({ value: '72', source: 'crm' });
    expect(zenithFields({ ...base, client: { ...base.client, ipc: null, document: '123.456.789-00' } }).missing).toEqual(['CNPJ', 'ICP (Ideal Customer Profile)']);
    expect(zenithFields({ ...base, contract: { ...base.contract, zenith: { ...full, slaType: 'TEMPO' } } }).missing).toEqual(['Prazo de atendimento (horas)', 'Disponibilidade mensal mínima (%)', 'Perda de pacote máxima admitida (%)']);
    expect(zenithErrors({ ...full, slaType: 'TEMPO' }).map((e) => e.path)).toEqual(['slaHours.unico', 'availabilityPct', 'packetLossPct']);
    expect(zenithFields({ ...base, contract: { ...base.contract, zenith: { ...full, slaType: 'TEMPO', slaHours: { unico: 4 }, availabilityPct: 99.8, packetLossPct: 2 } } }).missing).toEqual([]);
    // nome livre antigo sem equivalente no Zenith vira pendência
    expect(zenithErrors({ ...full, slaType: 'SLA Ouro' }).map((e) => e.path)).toEqual(['slaType']);
    expect(zenithFields({ ...base, contract: { number: '1', zenith: null } }).missing).toContain('Empresa detentora do contrato');
  });
  it('tipos de SLA do Zenith: código, nome antigo, prazos por tipo e envio', () => {
    expect(zenithSlaCode('Nenhum SLA definido')).toBe('NENHUM');
    expect(zenithSlaCode('CRITICIDADE')).toBe('CRITICIDADE');
    expect(zenithSlaCode('NOVO_TIPO')).toBe('NOVO_TIPO');
    expect(zenithSlaLabel('NENHUM', [{ value: 'NENHUM', label: 'Sem SLA' }])).toBe('Sem SLA');
    expect(normalizeZenith({ ...full, slaType: 'Nenhum SLA definido' }).slaType).toBe('NENHUM');
    const reg = normalizeZenith({ ...full, slaType: 'REGIAO', slaHours: { capital: 4, interior: 8, unico: 2 }, availabilityPct: 99.5, packetLossPct: 1 });
    expect(reg.slaHours).toEqual({ capital: 4, interior: 8 });
    expect(zenithErrors(reg)).toEqual([]);
    expect(zenithErrors({ ...reg, slaHours: { capital: 4, interior: 0 } }).map((e) => e.path)).toEqual(['slaHours.interior']);
    expect(zenithContractPayload(reg, { number: '1/2026', clienteId: 1, empresaId: 1 })).toMatchObject({ tipo_sla: 'REGIAO', sla_regiao_capital_horas: 4, sla_regiao_interior_horas: 8, sla_tempo_unico_horas: null, sla_disponibilidade_minima_pct: '99.50' });
  });
});
