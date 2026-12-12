import { describe, expect, it } from 'vitest';
import { CONTRACT_TABS, DASHBOARD_LAYOUT, DASHBOARD_SECTIONS, DEFAULT_CONTRACT_SETTINGS as C, adjustedCents, allowedContractTabs, dashboardFor, normalizeContractComm, normalizeDashboard, documentName, dueAlerts, endFromTerm, fillSubject, nextAnniversary, type AlertInput } from './contracts';

const base: AlertInput = { today: '2026-10-19', stage: 'vigente', endAt: null, closureExpected: false, closureAt: null, guaranteeExpiresAt: null, adjustmentBaseDate: null, signedAt: '2025-01-10', activationAt: '2025-02-01', validatedAt: null, hasSignedContractDoc: true, provisioningDone: true, openSignatureSince: null };
const kinds = (i: Partial<AlertInput>) => dueAlerts({ ...base, ...i }, C).map((a) => a.kind);

describe('contratos', () => {
  it('nome padrão do documento', () => {
    expect(documentName('2026-10-19', 'ADITIVO', 'Prefeitura de Aracaju', 'Link dedicado 1 Gbps')).toBe('261019 - ADITIVO - PREFEITURA DE ARACAJU - LINK DEDICADO 1 GBPS');
    expect(documentName('2026-01-05', 'contrato', 'A/B: Ltda', 'x')).toBe('260105 - CONTRATO - A B LTDA - X');
  });
  it('término pelo prazo e próximo aniversário', () => {
    expect(endFromTerm('2025-01-10', 12)).toBe('2026-01-09');
    expect(endFromTerm('2024-01-31', 1)).toBe('2024-02-28');
    expect(nextAnniversary('2024-03-15', '2026-10-19')).toBe('2027-03-15');
    expect(nextAnniversary('2024-11-01', '2026-10-19')).toBe('2026-11-01');
  });
  it('reajuste em centavos', () => {
    expect(adjustedCents(100_000, 4.5)).toBe(104_500);
    expect(adjustedCents(99_990, 3.33)).toBe(103_320);
  });
  it('renovação só a partir de 60 dias do término, com ciclo pela data de término', () => {
    expect(kinds({ endAt: '2026-12-19' })).toEqual([]);
    const a = dueAlerts({ ...base, endAt: '2026-12-18' }, C);
    expect(a).toEqual([{ kind: 'renovacao', cycleKey: '2026-12-18', dueAt: '2026-12-18' }]);
    expect(kinds({ endAt: '2026-12-01', closureExpected: true })).toEqual(['encerramento_90']);
    expect(kinds({ endAt: '2026-11-15', closureExpected: true })).toEqual(['encerramento_90', 'encerramento_30']);
    expect(kinds({ endAt: '2026-11-15', stage: 'arquivado' })).toEqual([]);
  });
  it('garantia, reajuste, provisionamento, implantação e documento pendente', () => {
    expect(kinds({ guaranteeExpiresAt: '2026-11-10' })).toEqual(['garantia']);
    expect(kinds({ adjustmentBaseDate: '2025-11-10' })).toEqual(['reajuste']);
    expect(kinds({ adjustmentBaseDate: '2026-11-10' })).toEqual([]);
    expect(kinds({ validatedAt: '2026-10-01T10:00:00Z', provisioningDone: false, activationAt: null, hasSignedContractDoc: false })).toEqual(['provisionamento', 'documento_pendente']);
    expect(kinds({ validatedAt: '2026-09-01T10:00:00Z', activationAt: null })).toEqual(['implantacao']);
    expect(kinds({ openSignatureSince: '2026-10-01' })).toEqual(['assinatura']);
  });
  it('assunto com número e cliente', () => {
    expect(fillSubject(C.renewalSubject, '12/2024', 'Prefeitura X')).toBe('Ofício de Renovação Contratual – Contrato 12/2024 – Cliente Prefeitura X');
  });
});

import { ledgerTotals, recurringBilledInPeriod } from './contracts';
describe('tipos e extrato', () => {
  it('saldo de medição', () => {
    expect(ledgerTotals([{ kind: 'credito', amountCents: 100_000 }, { kind: 'consumo', amountCents: 30_000 }, { kind: 'estorno', amountCents: 10_000 }, { kind: 'faturamento', amountCents: 5_000 }])).toEqual({ credited: 100_000, consumed: 20_000, billed: 5_000, available: 80_000, usedShare: 0.2 });
  });
  it('recorrente fatura pelos meses ativos no período', () => {
    expect(recurringBilledInPeriod(1000, '2026-02-15', '2026-12-31', '2026-01-01', '2026-03-31')).toBe(2000);
    expect(recurringBilledInPeriod(1000, '2025-01-01', '2026-01-31', '2026-01-01', '2026-03-31')).toBe(1000);
    expect(recurringBilledInPeriod(1000, null, null, '2026-01-01', '2026-03-31')).toBe(0);
  });
});

import { commitmentBalances, consumptionIndicator, dueAlerts as dueAlerts2, monthlyConsumption, DEFAULT_CONTRACT_SETTINGS as CS2 } from './contracts';
describe('consumo e empenho', () => {
  const base = { credited: 1_200_000, startAt: '2026-01-01', endAt: '2026-12-31', today: '2026-07-01' };
  it('ritmo: acelerado, lento, no ritmo; projeção de esgotamento e sobra no fim', () => {
    const fast = consumptionIndicator({ ...base, consumed: 900_000, monthly: [{ month: '2026-04', cents: 150_000 }, { month: '2026-05', cents: 150_000 }, { month: '2026-06', cents: 150_000 }] });
    expect(fast.pace).toBe('acelerado');
    expect(fast.exhaustAt).toBe('2026-08-31');
    expect(fast.exhaustBeforeEnd).toBe(true);
    const slow = consumptionIndicator({ ...base, consumed: 100_000, monthly: [{ month: '2026-06', cents: 20_000 }] });
    expect(slow.pace).toBe('lento');
    expect(slow.unusedAtEndCents).toBeGreaterThan(900_000);
    const ok = consumptionIndicator({ ...base, consumed: 600_000, monthly: [{ month: '2026-06', cents: 100_000 }] });
    expect(ok.pace).toBe('no_ritmo');
    expect(consumptionIndicator({ ...base, consumed: 1_200_000, monthly: [] }).pace).toBe('esgotado');
    expect(consumptionIndicator({ ...base, consumed: 1_100_000, monthly: [] }).lowBalance).toBe(true);
  });
  it('consumo mensal líquido; saldo de empenho; alertas por mês e por empenho', () => {
    expect(monthlyConsumption([{ kind: 'consumo', amountCents: 100, occurredOn: '2026-05-03' }, { kind: 'estorno', amountCents: 30, occurredOn: '2026-05-20' }, { kind: 'credito', amountCents: 999, occurredOn: '2026-05-01' }])).toEqual([{ month: '2026-05', cents: 70 }]);
    const b = commitmentBalances([{ id: 'e1', amountCents: 1000, cancelled: false }, { id: 'e2', amountCents: 500, cancelled: true }], [{ commitmentId: 'e1', kind: 'consumo', amountCents: 900 }, { commitmentId: 'e1', kind: 'estorno', amountCents: 50 }]);
    expect(b).toEqual([{ id: 'e1', used: 850, available: 150, share: 0.85 }, { id: 'e2', used: 0, available: 0, share: 0 }]);
    const input = { today: '2026-07-01', stage: 'vigente' as const, endAt: '2026-12-31', closureExpected: false, closureAt: null, guaranteeExpiresAt: null, adjustmentBaseDate: null, signedAt: null, activationAt: null, validatedAt: null, hasSignedContractDoc: true, provisioningDone: true, openSignatureSince: null };
    const k = consumptionIndicator({ ...base, consumed: 900_000, monthly: [{ month: '2026-06', cents: 150_000 }] });
    const kinds = dueAlerts2({ ...input, consumption: k, isPublic: true, commitments: [{ id: 'e1', number: '2026NE1', share: 0.85, available: 150 }] }, CS2).map((a) => `${a.kind}:${a.cycleKey}`);
    expect(kinds).toEqual(expect.arrayContaining(['consumo_acelerado:2026-07', 'esgotamento:2026-08', 'empenho_baixo:e1']));
    expect(dueAlerts2({ ...input, isPublic: true, commitments: [] }, CS2).map((a) => a.kind)).toContain('sem_empenho');
  });
});

import { docStatus } from './contracts';
describe('habilitação', () => {
  it('situação pela validade: 30/15/7 dias e vencida (o último dia ainda vale)', () => {
    expect(docStatus(null, '2026-10-24')).toEqual({ status: 'falta', days: null });
    expect(docStatus('2026-12-31', '2026-10-24').status).toBe('valida');
    expect(docStatus('2026-11-20', '2026-10-24').status).toBe('vence_30');
    expect(docStatus('2026-11-05', '2026-10-24').status).toBe('vence_15');
    expect(docStatus('2026-10-24', '2026-10-24')).toEqual({ status: 'vence_7', days: 0 });
    expect(docStatus('2026-10-23', '2026-10-24')).toEqual({ status: 'vencida', days: -1 });
  });
});

import { accumulatedPct, adjustmentWindow, amendmentError, amendmentLimits, indexCodeOf, originalValue } from './contracts';
describe('aditivos e reajuste', () => {
  it('limite legal: acréscimos e supressões separados; 25% ou 50% em reforma; supressão acima só com acordo', () => {
    const base = originalValue({ totalCents: null, monthlyCents: 100_000, termMonths: 12 });
    expect(base).toBe(1_200_000);
    const l = amendmentLimits(base, [{ kind: 'acrescimo', valueDeltaCents: 200_000 }, { kind: 'supressao', valueDeltaCents: -100_000 }]);
    expect(l.acrescimo).toMatchObject({ cents: 200_000, remainingCents: 100_000 });
    expect(l.supressao).toMatchObject({ cents: 100_000, remainingCents: 200_000 });
    expect(amendmentError(true, l, { kind: 'acrescimo', valueDeltaCents: 150_000 })).toMatch(/limite legal de acréscimo \(25%/);
    expect(amendmentError(true, l, { kind: 'acrescimo', valueDeltaCents: 100_000 })).toBeNull();
    expect(amendmentError(false, l, { kind: 'acrescimo', valueDeltaCents: 9_999_999 })).toBeNull();
    expect(amendmentError(true, l, { kind: 'supressao', valueDeltaCents: 300_000 })).toMatch(/acordo/);
    expect(amendmentError(true, l, { kind: 'supressao', valueDeltaCents: 300_000, acordo: true })).toBeNull();
    expect(amendmentLimits(base, [], true).acrescimo.remainingCents).toBe(600_000);
  });
  it('índice pelo nome, janela de 12 meses antes do aniversário e acumulado', () => {
    expect(indexCodeOf('IPCA/IBGE')).toEqual({ key: 'IPCA', code: 433 });
    expect(indexCodeOf('igp-m (FGV)')).toEqual({ key: 'IGP-M', code: 189 });
    expect(indexCodeOf('IST')).toBeNull();
    expect(adjustmentWindow('2026-03-10')).toEqual({ from: '2025-03-01', to: '2026-02-01' });
    expect(accumulatedPct([0.5, 0.5])).toBe(1.0025);
    expect(accumulatedPct(Array(12).fill(0.4))).toBe(4.9070);
  });
});

import { attentionLevel, attentionScore, backlogCents, concentration, revenueAtRisk, annualValueCents } from './contracts';
describe('central de atenção e painel executivo', () => {
  const today = '2026-10-24';
  it('vencido sobe um nível; perto do prazo "atenção" vira alto', () => {
    expect(attentionLevel('media', '2026-10-20', today)).toBe('alta');
    expect(attentionLevel('alta', '2026-10-20', today)).toBe('critica');
    expect(attentionLevel('media', '2026-10-26', today)).toBe('alta');
    expect(attentionLevel('media', '2026-11-20', today)).toBe('media');
  });
  it('crítico sempre antes de alto, e atraso e valor desempatam', () => {
    expect(attentionScore('critica', '2026-12-30', today, 0)).toBeGreaterThan(attentionScore('alta', '2026-08-01', today, 10_000_000_00));
    expect(attentionScore('alta', '2026-10-10', today, 0)).toBeGreaterThan(attentionScore('alta', '2026-10-30', today, 0));
    expect(attentionScore('alta', '2026-10-30', today, 5_000_000)).toBeGreaterThan(attentionScore('alta', '2026-10-30', today, 10_000));
  });
  it('backlog por tipo', () => {
    expect(backlogCents({ billingType: 'recorrente', monthlyCents: 100_000, totalCents: null, endAt: '2027-10-24' }, today, { available: 0, billed: 0 })).toBe(1_200_000);
    expect(backlogCents({ billingType: 'medicao', monthlyCents: 0, totalCents: null, endAt: '2027-01-01' }, today, { available: 345, billed: 0 })).toBe(345);
    expect(backlogCents({ billingType: 'frequente', monthlyCents: 0, totalCents: 1000, endAt: null }, today, { available: 0, billed: 400 })).toBe(600);
    expect(backlogCents({ billingType: 'recorrente', monthlyCents: 100, totalCents: null, endAt: '2026-01-01' }, today, { available: 0, billed: 0 })).toBe(0);
  });
  it('receita em risco: sem renovação dentro da janela e encerramento previsto', () => {
    const r = revenueAtRisk([
      { endAt: '2026-11-10', closureExpected: false, closureAt: null, renewed: false, monthlyCents: 100, annualCents: 1200 },
      { endAt: '2026-11-10', closureExpected: false, closureAt: null, renewed: true, monthlyCents: 999, annualCents: 9999 },
      { endAt: '2027-03-01', closureExpected: false, closureAt: null, renewed: false, monthlyCents: 50, annualCents: 600 },
      { endAt: '2027-09-01', closureExpected: true, closureAt: '2026-12-01', renewed: false, monthlyCents: 10, annualCents: 120 },
    ], today);
    expect(r.map((x) => x.n)).toEqual([1, 2, 2, 3]);
    expect(r[3]).toMatchObject({ monthlyCents: 160, annualCents: 1920 });
    expect(r[0]).toMatchObject({ closureN: 0 });
    expect(r[1]).toMatchObject({ closureN: 1, closureCents: 10 });
  });
  it('concentração: HHI e participação', () => {
    const c = concentration([{ key: 'a', name: 'A', cents: 50 }, { key: 'b', name: 'B', cents: 30 }, { key: 'c', name: 'C', cents: 20 }]);
    expect(c).toMatchObject({ top1Share: 0.5, top5Share: 1, hhi: 3800, level: 'alta', top1: { name: 'A' } });
    expect(concentration([]).hhi).toBeNull();
    expect(annualValueCents({ monthlyCents: 0, totalCents: 2400, termMonths: 24 })).toBe(1200);
  });
});

describe('abas e painel de contratos', () => {
  it('aba liberada se qualquer perfil libera, inclusive para a administração', () => {
    const d = { vendedor: ['painel' as const, 'funil' as const], implantacao: ['painel' as const] };
    expect(allowedContractTabs(d, ['vendedor'])).not.toContain('painel');
    expect(allowedContractTabs(d, ['vendedor', 'supervisor'])).toContain('painel');
    expect(allowedContractTabs(d, ['vendedor', 'implantacao'])).toContain('funil');
    expect(allowedContractTabs(d, ['vendedor', 'implantacao'])).not.toContain('painel');
    expect(allowedContractTabs(d, [])).toEqual([...CONTRACT_TABS]);
    expect(CONTRACT_TABS).not.toContain('modelos' as never); // parâmetros ficam em Configurações
    expect(CONTRACT_TABS).not.toContain('relatorios' as never); // viraram seções do Painel
  });
  it('liberação por usuário vale no lugar da regra por perfil', () => {
    const d = { vendedor: ['painel' as const] };
    expect(allowedContractTabs(d, ['vendedor'], ['painel', 'lista'])).toEqual(['painel', 'lista']);
    expect(allowedContractTabs({}, ['administrador'], [])).toEqual([]);
    expect(allowedContractTabs(d, ['vendedor'], null)).not.toContain('painel');
  });
  it('painel por usuário: ordem e ocultas próprias, valores da empresa', () => {
    const company = { ...normalizeDashboard(null), compactValues: false };
    const own = dashboardFor(company, { order: ['comunicacoes', 'indicadores'], hidden: ['executivo', 'xpto'] });
    expect(own.order.slice(0, 2)).toEqual(['comunicacoes', 'indicadores']);
    expect(own.hidden).toEqual(['executivo']);
    expect(own.compactValues).toBe(false);
    expect(dashboardFor(company, null)).toBe(company);
  });
  it('comunicação: padrão repete o comportamento anterior e respeita os canais de cada tipo', () => {
    const c = normalizeContractComm(null);
    expect(c.renovacao).toEqual(['tarefa', 'email']);
    expect(c.garantia).toEqual(['tarefa']);
    expect(c.tarefa_vencida).toEqual(['email']);
    expect(normalizeContractComm(null, false).resumo_diario).toEqual([]);
    const x = normalizeContractComm({ garantia: ['whatsapp', 'sistema', 'fax'], tarefa_criada: ['tarefa', 'sistema'], resumo_diario: ['whatsapp'] });
    expect(x.garantia).toEqual(['whatsapp', 'sistema']);
    expect(x.tarefa_criada).toEqual(['sistema']);
    expect(x.resumo_diario).toEqual([]);
  });
  it('painel: completa seções que faltam e ignora as desconhecidas', () => {
    // ordem gravada num arranjo anterior volta ao padrão novo; as ocultas ficam
    expect(normalizeDashboard({ order: ['executivo'], hidden: ['clientes'] }).order[0]).toBe('indicadores');
    expect(normalizeDashboard({ order: ['executivo'], hidden: ['clientes'] }).hidden).toEqual(['clientes']);
    const n = normalizeDashboard({ layout: DASHBOARD_LAYOUT, order: ['executivo', 'xpto', 'executivo'], hidden: ['clientes', 'nada'], compactValues: false });
    expect(n.order[0]).toBe('executivo');
    expect([...n.order].sort()).toEqual([...DASHBOARD_SECTIONS].sort());
    expect(n.hidden).toEqual(['clientes']);
    expect(n.compactValues).toBe(false);
    expect(normalizeDashboard(null).order.slice(-6, -4)).toEqual(['faturamento', 'executivo']);
    expect(normalizeDashboard(null).order.slice(-4)).toEqual(['comunicacoes', 'relatorio', 'vencem_mes', 'indicadores_link']);
  });
});

describe('valores do contrato pelos itens', () => {
  it('separa franquia mensal e vigência, com precisão de quatro casas no preço', async () => {
    const { contractItemAmounts } = await import('./contracts');
    expect(contractItemAmounts({qty: 1, unitCents: 10000}, 12))
      .toEqual({monthlyQty: 1, monthlyCents: 10000, quantityInTerm: 12, valueInTermCents: 120000});
    expect(contractItemAmounts({qty: 1, unitCents: 10000}, null))
      .toEqual({monthlyQty: 1, monthlyCents: 10000, quantityInTerm: null, valueInTermCents: null});
    // ordem pedida pelo Paulo (10/12): preço × quantidade = valor do mês (R$ 0,56), depois × 12 meses
    expect(contractItemAmounts({qty: 0.5, unitCents: 112.34}, 12).valueInTermCents).toBe(672);
    expect(contractItemAmounts({qty: 2, unitCents: 10000, kind: 'venda'}, 12).quantityInTerm).toBe(2);
  });
  it('mensal soma só recorrentes; global = mensal × prazo + únicos uma vez', async () => {
    const { contractValuesFromItems } = await import('./contracts');
    const items = [{ qty: 2, unitCents: 50000 }, { qty: 1, unitCents: 30000, recurring: true }, { qty: 1, unitCents: 200000, recurring: false }];
    expect(contractValuesFromItems(items, 12)).toEqual({ monthlyCents: 130000, oneTimeCents: 200000, consumptionCents: 0, totalCents: 130000 * 12 + 200000 });
    expect(contractValuesFromItems(items, null).totalCents).toBeNull();
    expect(contractValuesFromItems([], 12)).toEqual({ monthlyCents: 0, oneTimeCents: 0, consumptionCents: 0, totalCents: 0 });
    // consumo e venda entram uma vez no global; recorrência é só o recorrente
    expect(contractValuesFromItems([{ qty: 1, unitCents: 1000, kind: 'recorrente' }, { qty: 1, unitCents: 500, kind: 'venda' }, { qty: 2, unitCents: 300, kind: 'consumo' }], 12)).toEqual({ monthlyCents: 1000, oneTimeCents: 500, consumptionCents: 600, totalCents: 12000 + 500 + 600 });
  });
});

describe('relatório mensal', () => {
  it('próximo prazo: dia do mês (limitado ao fim do mês) ou o do mês seguinte', async () => {
    const { nextReportDue } = await import('./contracts');
    expect(nextReportDue(10, '2026-11-05')).toBe('2026-11-10');
    expect(nextReportDue(10, '2026-11-10')).toBe('2026-11-10');
    expect(nextReportDue(10, '2026-11-11')).toBe('2026-12-10');
    expect(nextReportDue(31, '2027-02-01')).toBe('2027-02-28');
    expect(nextReportDue(5, '2026-12-20')).toBe('2027-01-05');
  });
  it('alerta X dias antes, um por mês; sem antecedência não alerta; termos incompletos acusam', async () => {
    const { dueAlerts, reportTermsIssues, DEFAULT_CONTRACT_SETTINGS } = await import('./contracts');
    const base = { today: '2026-11-07', stage: 'vigente' as const, endAt: '2027-11-04', closureExpected: false, closureAt: null, guaranteeExpiresAt: null, adjustmentBaseDate: null, signedAt: null, activationAt: '2026-01-01', validatedAt: null, hasSignedContractDoc: true, provisioningDone: true, openSignatureSince: null };
    const report = { required: true, sector: 'financeiro' as const, validatorId: 'x', dueDay: 10, alertDaysBefore: 3 };
    expect(dueAlerts({ ...base, report }, DEFAULT_CONTRACT_SETTINGS).filter((a) => a.kind === 'relatorio_mensal')).toEqual([{ kind: 'relatorio_mensal', cycleKey: '2026-11', dueAt: '2026-11-10' }]);
    expect(dueAlerts({ ...base, today: '2026-11-06', report }, DEFAULT_CONTRACT_SETTINGS).some((a) => a.kind === 'relatorio_mensal')).toBe(false);
    expect(dueAlerts({ ...base, report: { ...report, alertDaysBefore: null } }, DEFAULT_CONTRACT_SETTINGS).some((a) => a.kind === 'relatorio_mensal')).toBe(false);
    expect(reportTermsIssues({ required: true, sector: null, validatorId: null, dueDay: null, alertDaysBefore: null }).map((x) => x.path)).toEqual(['reportTerms.sector', 'reportTerms.validatorId', 'reportTerms.dueDay']);
    expect(reportTermsIssues({ required: false, sector: null, validatorId: null, dueDay: null, alertDaysBefore: null })).toEqual([]);
  });
});

describe('mensalidade x medição', () => {
  it('linha recorrente: (franquia × preço) × meses; demais: quantidade × preço', async () => {
    const { lineContractedCents } = await import('./contracts');
    // 3 links × R$ 99,9999 = R$ 300,00/mês (arredonda o mês) × 12
    expect(lineContractedCents({ classification: 'recorrente', qty4: 36 * 10_000, monthlyQty4: 3 * 10_000 }, 999_999)).toBe(30_000 * 12);
    expect(lineContractedCents({ classification: 'demanda', qty4: 25_000, monthlyQty4: null }, 1_000_000)).toBe(25_000);
  });
  it('relatório mensal: recorrentes só quando pedidos e sem repetir o que já foi medido', async () => {
    const { monthlyCommitmentReport } = await import('./commitmentReport');
    const lines = [{ id: 'r', itemNumber: '1', description: 'Link 100M', unit: 'mês', classification: 'recorrente', qty4: 120_000, price4: 1_000_000 }, { id: 'm', itemNumber: '2', description: 'Hora técnica', unit: 'h', classification: 'demanda', qty4: 1_000_000, price4: 500_000 }] as never;
    const d = { lines, commitments: [], items: [], measurements: [], mItems: [] };
    expect(monthlyCommitmentReport(d, '2026-11', {}).groups).toHaveLength(0);
    const r = monthlyCommitmentReport(d, '2026-11', { recurring: [{ lineId: 'r', qty4: 10_000, price4: 1_000_000 }] });
    expect(r.groups[0]!.number).toBe('SERVIÇOS RECORRENTES (SEM EMPENHO)');
    expect(r.totals.opex.monthCents).toBe(10_000);
    expect(r.totals.capex.monthCents).toBe(0);
    // com NE do item: sai no grupo da NE, com o código do item, baixando do saldo
    const d2 = { ...d, commitments: [{ id: 'ne', number: '2026NE000001', fiscalYear: 2026, issuedOn: '2026-01-10', cancelled: false }], items: [{ id: 'ci', commitmentId: 'ne', lineId: 'r', code: '460233-1', itemNumber: '1', qty4: 120_000, adjust4: 0, price4: 1_000_000 }] } as never;
    const r2 = monthlyCommitmentReport(d2, '2026-11', { recurring: [{ lineId: 'r', qty4: 10_000, price4: 1_000_000 }] });
    expect(r2.groups).toHaveLength(1);
    expect(r2.groups[0]).toMatchObject({ number: '2026NE000001', monthCents: 10_000 });
    expect(r2.groups[0]!.rows[0]).toMatchObject({ code: '460233-1', qty4: 10_000, saldo4: 110_000 });
  });
});
