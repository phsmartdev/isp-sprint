/**
 * Monitoramento diário dos contratos (chamado pelo agendamento e pelo botão "Rodar agora").
 * Cada alerta existe uma vez por contrato + tipo + ciclo (controle de duplicidade no banco).
 * Nada é encerrado sozinho: o sistema avisa, abre o processo e cria tarefas; pessoas validam.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { ALERT_LABELS, addDays, daysBetween, dueAlerts, fillSubject, reportKindsLabel, type AlertKind, type ContractCommConfig, type ContractStage, type DueAlert, isMeasured } from '@isp/domain';
import { publicLink } from './alerts';
import { zapiCfg } from './contractNotify';
import { sendZapiText, waPhone } from './whatsapp';
import { waTemplateOn } from './waTemplateOn';
import type { Config } from '../config';
import { brl as brlOf } from './email';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { consumptionOf } from './contractLedger';
import { runCompanyDocAlerts } from './companyDocs';
import { adjustmentSuggestion } from './indices';
import { sendReportMessage } from './contractReports';
import { addEvent, contractCommOf, contractSettingsOf, contractSummary, createTask, mailTo, openProcess, sectorOwners, setStage, userById, type ContractRow } from './contracts';
import { notificationAllowed, SUPPRESSED_TEXT } from './notificationGate';

type Settings = Awaited<ReturnType<typeof contractSettingsOf>>;
const due = (iso: string) => new Date(`${iso}T12:00:00Z`);
const SYSTEM = null;

async function inputFor(db: DbOrTx, c: ContractRow, today: string) {
  const [v] = await db.select().from(s.contractVersions).where(and(eq(s.contractVersions.contractId, c.id), eq(s.contractVersions.version, c.currentVersion))).limit(1);
  const procs = await db.select().from(s.contractProcesses).where(and(eq(s.contractProcesses.contractId, c.id), eq(s.contractProcesses.status, 'aberto')));
  const impl = await db.select({ steps: s.contractProcesses.steps }).from(s.contractProcesses).where(and(eq(s.contractProcesses.contractId, c.id), eq(s.contractProcesses.kind, 'implantacao'))).orderBy(desc(s.contractProcesses.openedAt)).limit(1);
  const [doc] = await db.select({ id: s.contractDocuments.id }).from(s.contractDocuments).where(and(eq(s.contractDocuments.contractId, c.id), eq(s.contractDocuments.category, 'CONTRATO'), eq(s.contractDocuments.signed, true), sql`${s.contractDocuments.deletedAt} is null`)).limit(1);
  const ren = procs.find((p) => p.kind === 'renovacao');
  const asked = ren && (ren.steps.solicitar_aditivo ?? ren.steps.formalizacao);
  const signaturesOpen = ren && asked && (!ren.steps.assinatura_diretoria || !ren.steps.assinatura_cliente);
  const cons = isMeasured(c.billingType) || c.kind === 'publico' ? await consumptionOf(db, c, { startAt: v!.startAt, endAt: v!.endAt }, today) : null;
  return {
    v: v!,
    input: {
      today,
      stage: c.stage as ContractStage,
      endAt: v!.endAt,
      closureExpected: c.closureExpected,
      closureAt: c.closureAt,
      guaranteeExpiresAt: v!.guarantee?.expiresAt ?? null,
      adjustmentBaseDate: v!.adjustmentBaseDate,
      signedAt: v!.signedAt,
      activationAt: v!.activationAt,
      validatedAt: c.validatedAt ? c.validatedAt.toISOString() : null,
      hasSignedContractDoc: !!doc || !!impl[0]?.steps.documento_assinado,
      provisioningDone: !impl[0] || !!impl[0].steps.provisionamento,
      openSignatureSince: signaturesOpen ? (asked as { doneAt: string }).doneAt : null,
      consumption: cons?.indicator ?? null,
      isPublic: c.kind === 'publico',
      commitments: cons?.commitments ? cons.commitments.filter((x) => !x.cancelledAt).map((x) => ({ id: x.id, number: x.number, share: x.share, available: x.available })) : null,
      report: v!.reportTerms ?? null,
    },
    cons,
  };
}

/** Executa o que cada alerta pede. Devolve responsável, tarefas e e-mails para o registro do alerta. */
/** Alertas que têm e-mail próprio (texto específico); os demais, com o canal e-mail ligado, recebem o e-mail padrão. */
const OWN_EMAIL: readonly AlertKind[] = ['renovacao', 'encerramento_90', 'encerramento_30', 'consumo_acelerado', 'consumo_lento', 'saldo_baixo', 'esgotamento', 'empenho_baixo', 'sem_empenho', 'relatorio_mensal'];

async function act(db: DbOrTx, config: Config, c: ContractRow, a: DueAlert, cfg: Settings, today: string, comm: ContractCommConfig) {
  const sum = await contractSummary(db, c, config);
  const client = sum.contact?.name ?? '';
  const days = daysBetween(today, a.dueAt);
  const when = days >= 0 ? `em ${days} dia(s) (${a.dueAt})` : `há ${-days} dia(s) (${a.dueAt})`;
  const tasks: string[] = [];
  const emails: { to: string; status: string; error: string | null }[] = [];
  let owner: string | null = c.commercialOwnerId;
  let detail = '';
  // canais deste tipo de alerta (Configurações → Contratos → Comunicação); quem seria avisado fica em "reached"
  const ch = new Set(comm[a.kind as AlertKind] ?? []);
  const reached = new Map<string, { id: string; email?: string | null }>();
  const taskFor = async (people: { id: string; email?: string | null }[], title: string, notes: string, dueAt: string, priority: 'media' | 'alta' = 'media') => {
    for (const p of people.slice(0, 5)) {
      reached.set(p.id, p);
      if (ch.has('tarefa')) tasks.push(await createTask(db, c, p.id, title, notes, due(dueAt), SYSTEM, priority));
    }
    if (people[0]) owner = owner ?? people[0].id;
  };
  const mailPeople = async (people: { email: string; id?: string }[], kind: string, subject: string, text: string, cc: string | null = null) => {
    for (const p of people) {
      if (p.id) reached.set(p.id, { id: p.id, email: p.email });
      if (ch.has('email')) emails.push(await mailTo(db, c, kind, p.email, subject, text, SYSTEM, { cc }));
    }
  };
  const commercial = await sectorOwners(db, c.tenantId, ['comercial'], [c.commercialOwnerId]);
  const ownerUser = await userById(db, c.tenantId, c.commercialOwnerId);
  const csm = await userById(db, c.tenantId, c.csmId);

  switch (a.kind as AlertKind) {
    case 'renovacao': {
      const { process } = await openProcess(db, c, 'renovacao', a.cycleKey, SYSTEM, { previousEndAt: a.cycleKey, kind: c.kind, legalRegime: c.legalRegime }, a.dueAt);
      if (c.stage === 'vigente' || c.stage === 'reajuste') await setStage(db, c, SYSTEM, 'renovacao', `renovação aberta automaticamente (término ${a.dueAt})`);
      const ic = await sectorOwners(db, c.tenantId, ['inteligencia_comercial'], [c.commercialOwnerId]);
      owner = ic[0]?.id ?? c.commercialOwnerId;
      const legal = c.kind === 'publico' ? `\nContrato público (${c.legalRegime}). Verifique a possibilidade de prorrogação e o regime jurídico; a elegibilidade depende de validação responsável.` : '';
      await taskFor(ic, `Renovação: contrato ${sum.v.number} – ${client}`, `O contrato vence ${when}.${legal}\n\n${sum.text}`, addDays(today, 7), 'alta');
      if (c.kind === 'privado') {
        const people = [ownerUser, csm].filter(Boolean) as { id: string; email: string }[];
        await taskFor(people, `Revisar condições para renovação: ${client}`, `Revisão das condições atuais antes da renovação (vence ${when}).\n\n${sum.text}`, addDays(today, 10));
        await mailPeople(people, 'contrato_renovacao', `Renovação contratual – Contrato ${sum.v.number} – ${client}`, `O contrato abaixo vence ${when}. Revise as condições atuais com o cliente e registre a proposta de continuidade no RevOps.\n\n${sum.text}`);
      }
      detail = `Processo de renovação ${process.id.slice(0, 8)} aberto; vence ${when}.`;
      break;
    }
    case 'reajuste': {
      const { process: rp } = await openProcess(db, c, 'reajuste', a.cycleKey, SYSTEM, { baseDate: sum.v.adjustmentBaseDate, index: sum.v.adjustmentIndex, rule: sum.v.adjustmentRule, currentCents: sum.v.monthlyCents, anniversary: a.cycleKey }, a.dueAt);
      // já deixa o cálculo pronto pelo índice oficial (quando houver série e o índice já tiver sido divulgado)
      const sug = await adjustmentSuggestion(sum.v.adjustmentIndex, a.cycleKey, sum.v.monthlyCents).catch(() => null);
      if (sug?.ok) await db.update(s.contractProcesses).set({ data: { ...rp.data, suggestion: { index: sug.index, pct: sug.pct, newCents: sug.newCents, window: sug.window, source: sug.source } } }).where(eq(s.contractProcesses.id, rp.id));
      const fin = await sectorOwners(db, c.tenantId, ['financeiro', 'inteligencia_comercial'], [c.commercialOwnerId]);
      await taskFor(fin, `Reajuste: contrato ${sum.v.number} – ${client}`, `Data-base ${a.cycleKey} (${when}). Índice: ${sum.v.adjustmentIndex ?? 'não informado'}.${sug?.ok ? `\nAcumulado ${sug.index} (${sug.window.from.slice(0, 7)} a ${sug.window.to.slice(0, 7)}): ${sug.pct.toLocaleString('pt-BR')}% → ${brlOf(sum.v.monthlyCents)} passa a ${brlOf(sug.newCents)}.` : ''}${sum.v.adjustmentRule ? `\nRegra: ${sum.v.adjustmentRule}` : ''}\n\n${sum.text}`, a.dueAt);
      detail = `Reajuste na data-base ${a.cycleKey}.`;
      break;
    }
    case 'garantia': {
      const people = await sectorOwners(db, c.tenantId, ['financeiro'], [c.commercialOwnerId]);
      await taskFor([...(ownerUser ? [ownerUser] : []), ...people.filter((p) => p.id !== ownerUser?.id)], `Garantia/seguro vencendo: ${client}`, `A garantia (${sum.v.guarantee?.type ?? ''} ${sum.v.guarantee?.policy ?? ''}) vence ${when}. Providencie a renovação.\n\n${sum.text}`, addDays(a.dueAt, -7), 'alta');
      detail = `Garantia vence ${when}.`;
      break;
    }
    case 'encerramento_90': {
      const { process } = await openProcess(db, c, 'encerramento', a.cycleKey, SYSTEM, { reason: c.closureReason, closingAt: a.cycleKey }, a.dueAt);
      if (c.stage !== 'encerramento') await setStage(db, c, SYSTEM, 'encerramento', `encerramento previsto para ${a.cycleKey}`);
      const events = await db.select({ summary: s.contractEvents.summary, at: s.contractEvents.occurredAt }).from(s.contractEvents).where(eq(s.contractEvents.contractId, c.id)).orderBy(desc(s.contractEvents.occurredAt)).limit(8);
      const subject = fillSubject(cfg.closureSubject, sum.v.number, client);
      const body = `Encerramento previsto ${when}.\nMotivo: ${c.closureReason ?? 'não informado'}\n\nProvidências: confirmar com o cliente, planejar desmobilização, faturamento final e baixas no ERP.\n\n${sum.text}\n\nHistórico recente:\n${events.map((e) => `- ${e.at.toISOString().slice(0, 10)}: ${e.summary}`).join('\n')}`;
      const fin = cfg.financeEmail ? [{ email: cfg.financeEmail }] : await sectorOwners(db, c.tenantId, ['financeiro'], []);
      await mailPeople([...commercial, ...fin], 'contrato_encerramento', subject, body);
      const steps = { ...process.steps, aviso_90: { doneAt: new Date().toISOString(), doneBy: 'sistema', doneByName: 'Sistema', note: `Aviso enviado: ${emails.map((e) => `${e.to} (${e.status})`).join(', ') || 'sem destinatários'}`, value: null } };
      await db.update(s.contractProcesses).set({ steps }).where(eq(s.contractProcesses.id, process.id));
      detail = `Aviso de 90 dias a Comercial e Financeiro.`;
      break;
    }
    case 'encerramento_30': {
      const subject = `${fillSubject(cfg.closureSubject, sum.v.number, client)} – atualização (30 dias)`;
      const fin = cfg.financeEmail ? [{ email: cfg.financeEmail }] : await sectorOwners(db, c.tenantId, ['financeiro'], []);
      await mailPeople([...commercial, ...fin], 'contrato_encerramento', subject, `Faltam ${days} dia(s) para o encerramento (${a.dueAt}). Valide com Sucesso do Cliente e conclua a desmobilização e o faturamento final.\n\n${sum.text}`);
      const cs = await sectorOwners(db, c.tenantId, ['sucesso_cliente'], [c.csmId, c.commercialOwnerId]);
      const ops = await sectorOwners(db, c.tenantId, ['implantacao'], [c.operationalOwnerId, c.commercialOwnerId]);
      const finU = await sectorOwners(db, c.tenantId, ['financeiro'], [c.commercialOwnerId]);
      await taskFor(cs, `Validar encerramento com Sucesso do Cliente: ${client}`, sum.text, addDays(today, 5), 'alta');
      await taskFor(ops, `Cancelamento/desmobilização: ${client}`, sum.text, addDays(a.dueAt, -3), 'alta');
      await taskFor(finU, `Faturamento final: ${client}`, sum.text, a.dueAt, 'alta');
      detail = 'Atualização de 30 dias, validação e tarefas de desmobilização e faturamento final.';
      break;
    }
    case 'documento_pendente': {
      await taskFor([...(ownerUser ? [ownerUser] : [])], `Anexar contrato assinado: ${client}`, `Contrato validado sem o documento assinado anexado.\n\n${sum.text}`, a.dueAt);
      detail = 'Contrato assinado ainda não anexado.';
      break;
    }
    case 'assinatura': {
      const dir = await sectorOwners(db, c.tenantId, ['diretoria'], [c.commercialOwnerId]);
      await taskFor(dir, `Assinatura pendente: ${client}`, `Há assinaturas pendentes no aditivo/contrato desde ${a.cycleKey}.\n\n${sum.text}`, today, 'alta');
      detail = 'Assinaturas pendentes além do prazo.';
      break;
    }
    case 'provisionamento': {
      const fin = await sectorOwners(db, c.tenantId, ['financeiro'], [c.commercialOwnerId]);
      await taskFor(fin, `Provisionamento de faturamento pendente: ${client}`, sum.text, today, 'alta');
      detail = 'Provisionamento ainda não confirmado pelo Financeiro.';
      break;
    }
    case 'consumo_acelerado':
    case 'consumo_lento':
    case 'saldo_baixo':
    case 'esgotamento': {
      const cons = await consumptionOf(db, c, { startAt: sum.v.startAt, endAt: sum.v.endAt }, today);
      const k = cons.indicator;
      const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
      const facts = k ? `Consumido ${pct(k.share)} do saldo com ${pct(k.elapsedShare)} da vigência decorrida. Saldo restante: ${brlOf(k.remaining)}. Média mensal: ${k.avgMonthlyCents ? brlOf(k.avgMonthlyCents) : '—'}.${k.exhaustAt ? ` Projeção de esgotamento: ${k.exhaustAt}.` : ''}${k.unusedAtEndCents ? ` Sobra prevista no fim: ${brlOf(k.unusedAtEndCents)}.` : ''}` : '';
      const what = a.kind === 'consumo_acelerado' ? 'Consumo acima do ritmo da vigência: avalie aditivo de acréscimo ou novo contrato antes do saldo acabar.'
        : a.kind === 'consumo_lento' ? 'Consumo abaixo do ritmo: o saldo pode sobrar no fim da vigência (receita contratada sem faturamento). Converse com o cliente e o Sucesso do Cliente.'
        : a.kind === 'saldo_baixo' ? 'Saldo baixo: prepare o aditivo de acréscimo ou a renovação.'
        : 'Pelo ritmo atual, o saldo acaba antes do fim da vigência.';
      const people = [ownerUser, csm].filter(Boolean) as { id: string; email: string }[];
      const ic = await sectorOwners(db, c.tenantId, ['inteligencia_comercial'], [c.commercialOwnerId]);
      await taskFor([...people, ...ic.filter((p) => !people.some((x) => x.id === p.id))], `${ALERT_LABELS[a.kind as AlertKind]}: contrato ${sum.v.number} – ${client}`, `${what}\n${facts}\n\n${sum.text}`, a.dueAt, a.kind === 'consumo_lento' ? 'media' : 'alta');
      await mailPeople(people, 'contrato_consumo', `${ALERT_LABELS[a.kind as AlertKind]} – Contrato ${sum.v.number} – ${client}`, `${what}\n${facts}\n\n${sum.text}`);
      detail = `${what} ${facts}`.slice(0, 900);
      break;
    }
    case 'empenho_baixo':
    case 'sem_empenho': {
      const cons = await consumptionOf(db, c, { startAt: sum.v.startAt, endAt: sum.v.endAt }, today);
      const e = a.kind === 'empenho_baixo' ? cons.commitments?.find((x) => x.id === a.cycleKey) : null;
      const what = e ? `Empenho ${e.number} com ${Math.round((e.share ?? 0) * 100)}% usado; saldo ${brlOf(e.available)}. Peça reforço ou novo empenho ao órgão antes de faturar além do saldo.`
        : `Contrato público vigente sem empenho com saldo em ${a.cycleKey}. Sem empenho, o órgão não paga: solicite a nota de empenho.`;
      const fin = await sectorOwners(db, c.tenantId, ['financeiro', 'inteligencia_comercial'], [c.commercialOwnerId]);
      await taskFor([...(ownerUser ? [ownerUser] : []), ...fin.filter((p) => p.id !== ownerUser?.id)], `${ALERT_LABELS[a.kind as AlertKind]}: contrato ${sum.v.number} – ${client}`, `${what}\n\n${sum.text}`, a.dueAt, 'alta');
      if (ownerUser) await mailPeople([ownerUser], 'contrato_empenho', `${ALERT_LABELS[a.kind as AlertKind]} – Contrato ${sum.v.number} – ${client}`, `${what}\n\n${sum.text}`);
      detail = what;
      break;
    }
    case 'relatorio_mensal': {
      const t = sum.v.reportTerms;
      const people = t?.sector ? await sectorOwners(db, c.tenantId, [t.sector], [c.commercialOwnerId]) : [];
      await taskFor(people, `Enviar ${reportKindsLabel(t)}: contrato ${sum.v.number} – ${client}`, `Prazo de envio ${when}. Depois do envio, quem valida confere o relatório.\n\n${sum.text}`, a.dueAt, 'alta');
      if (!ch.has('email') && !ch.has('whatsapp')) { detail = `Relatório mensal com prazo ${when}. Lembrete desligado na parametrização da comunicação.`; break; }
      const r = await sendReportMessage(db, config, c, 'lembrete', a.cycleKey, today);
      detail = `Relatório mensal com prazo ${when}.${'skipped' in r && r.skipped === 'sem_modelo' ? ' Modelo de lembrete não configurado: só a tarefa foi criada.' : ` ${r.sent} aviso(s) enviado(s).`}`;
      break;
    }
    case 'implantacao': {
      const ops = await sectorOwners(db, c.tenantId, ['implantacao'], [c.operationalOwnerId, c.commercialOwnerId]);
      await taskFor(ops, `Implantação atrasada: ${client}`, `Sem ativação técnica registrada.\n\n${sum.text}`, today, 'alta');
      detail = 'Ativação técnica ainda não registrada.';
      break;
    }
  }
  await deliver(db, config, c, a, { ch, reached, client, number: sum.v.number, detail, summary: sum.text, emails });
  return { owner, tasks, emails, detail };
}

/** Canais além de tarefa e e-mail específico: e-mail padrão, aviso no sistema (sino) e WhatsApp (Z-API). */
async function deliver(db: DbOrTx, config: Config, c: ContractRow, a: DueAlert, o: { ch: Set<string>; reached: Map<string, { id: string; email?: string | null }>; client: string; number: string; detail: string; summary: string; emails: { to: string; status: string; error: string | null }[] }) {
  const ids = [...o.reached.keys()];
  if (!ids.length) return;
  const label = ALERT_LABELS[a.kind as AlertKind] ?? a.kind;
  const people = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, phone: s.users.phone }).from(s.users).where(and(inArray(s.users.id, ids), eq(s.users.active, true)));
  if (o.ch.has('email') && !OWN_EMAIL.includes(a.kind as AlertKind)) {
    for (const p of people) o.emails.push(await mailTo(db, c, 'contrato_alerta', p.email, `${label} – Contrato ${o.number} – ${o.client}`, `${o.detail}\n\n${o.summary}`, SYSTEM));
  }
  if (o.ch.has('sistema')) {
    await db.insert(s.userNotifications).values(people.map((p) => ({
      tenantId: c.tenantId, userId: p.id, module: 'contratos', event: `alerta_${a.kind}`, title: `${label}: ${o.client || `contrato ${o.number}`}`.slice(0, 200),
      body: `Contrato ${o.number} · ${o.detail}`.slice(0, 300), link: `/contracts/${c.id}`, dedupeKey: `ct:${c.id}:${a.kind}:${a.cycleKey}`,
    }))).onConflictDoNothing();
  }
  if (o.ch.has('whatsapp') && !(await waTemplateOn(db, c.tenantId, 'contrato_alerta'))) {
    const zapi = await zapiCfg(db, c.tenantId);
    for (const p of people) {
      const to = waPhone(p.phone);
      if (!to) { o.emails.push({ to: `WhatsApp ${p.name}`, status: 'sem_contato', error: 'Sem WhatsApp no cadastro do usuário.' }); continue; }
      if (!zapi) { o.emails.push({ to: `WhatsApp ${p.name}`, status: 'nao_configurado', error: 'WhatsApp (Z-API) não configurado.' }); continue; }
      if (!(await notificationAllowed(db, c.tenantId, 'whatsapp.contratos_alertas'))) { o.emails.push({ to: `WhatsApp ${p.name}`, status: 'nao_configurado', error: SUPPRESSED_TEXT }); continue; }
      try {
        await sendZapiText(zapi, to, `*${label}*\nContrato ${o.number} · ${o.client}\n${o.detail}\n\nAbrir no RevOps: ${publicLink(config, `/contracts/${c.id}`)}`);
        o.emails.push({ to: `WhatsApp ${p.name}`, status: 'enviado', error: null });
      } catch (e) { o.emails.push({ to: `WhatsApp ${p.name}`, status: 'falhou', error: (e as Error).message.slice(0, 300) }); }
    }
  }
}

export async function runContractAlerts(db: DbOrTx, config: Config, opts: { tenantId?: string; today?: string } = {}) {
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const list = await db.select().from(s.contracts).where(and(sql`${s.contracts.stage} not in ('arquivado','cadastro_validacao')`, opts.tenantId ? eq(s.contracts.tenantId, opts.tenantId) : undefined)).limit(5000);
  const settings = new Map<string, Settings>();
  const comms = new Map<string, ContractCommConfig>();
  let created = 0, resolved = 0;
  for (const c of list) {
    const cfg = settings.get(c.tenantId) ?? (await contractSettingsOf(db, c.tenantId));
    settings.set(c.tenantId, cfg);
    const comm = comms.get(c.tenantId) ?? (await contractCommOf(db, c.tenantId));
    comms.set(c.tenantId, comm);
    const { input } = await inputFor(db, c, today);
    const wanted = dueAlerts(input, cfg);
    const existing = await db.select().from(s.contractAlerts).where(eq(s.contractAlerts.contractId, c.id));
    for (const a of wanted) {
      if (existing.some((e) => e.kind === a.kind && e.cycleKey === a.cycleKey)) continue;
      // reserva o alerta antes de agir: execução simultânea não duplica
      const [row] = await db.insert(s.contractAlerts).values({ tenantId: c.tenantId, contractId: c.id, kind: a.kind, cycleKey: a.cycleKey, dueAt: a.dueAt }).onConflictDoNothing().returning({ id: s.contractAlerts.id });
      if (!row) continue;
      try {
        const r = await act(db, config, c, a, cfg, today, comm);
        await db.update(s.contractAlerts).set({ ownerId: r.owner, activityIds: r.tasks, emails: r.emails, detail: r.detail }).where(eq(s.contractAlerts.id, row.id));
        await addEvent(db, c.tenantId, c.id, null, 'alerta', `Alerta: ${ALERT_LABELS[a.kind]} — ${r.detail}${r.emails.length ? ` E-mails: ${r.emails.map((e) => `${e.to} (${e.status})`).join(', ')}.` : ''}${r.tasks.length ? ` ${r.tasks.length} tarefa(s) criada(s).` : ''}`, { alertId: row.id, kind: a.kind, cycleKey: a.cycleKey, emails: r.emails, tasks: r.tasks });
        created++;
      } catch (e) {
        await db.update(s.contractAlerts).set({ detail: `Falha ao executar: ${(e as Error).message}`.slice(0, 500) }).where(eq(s.contractAlerts.id, row.id));
      }
    }
    // alertas abertos cuja condição deixou de existir (ex.: renovou, anexou documento, registrou ativação)
    const procs = await db.select({ kind: s.contractProcesses.kind, cycleKey: s.contractProcesses.cycleKey, status: s.contractProcesses.status }).from(s.contractProcesses).where(eq(s.contractProcesses.contractId, c.id));
    const cleared = (e: typeof existing[number]) => {
      switch (e.kind as AlertKind) {
        case 'renovacao': return e.cycleKey !== input.endAt || input.closureExpected;
        case 'reajuste': return procs.some((p) => p.kind === 'reajuste' && p.cycleKey === e.cycleKey && p.status !== 'aberto');
        case 'garantia': return e.cycleKey !== input.guaranteeExpiresAt;
        case 'encerramento_90': case 'encerramento_30': return !input.closureExpected;
        case 'documento_pendente': return input.hasSignedContractDoc;
        case 'provisionamento': return input.provisioningDone;
        case 'implantacao': return !!input.activationAt;
        case 'assinatura': return !input.openSignatureSince;
        case 'consumo_acelerado': return input.consumption?.pace !== 'acelerado';
        case 'consumo_lento': return input.consumption?.pace !== 'lento';
        case 'saldo_baixo': return !input.consumption?.lowBalance || `${input.consumption.credited}` !== e.cycleKey;
        case 'esgotamento': return !input.consumption?.exhaustBeforeEnd;
        case 'empenho_baixo': return !input.commitments?.some((x) => x.id === e.cycleKey && x.available > 0 && (x.share ?? 0) >= 0.8);
        case 'sem_empenho': return !!input.commitments?.some((x) => x.available > 0);
        case 'relatorio_mensal': return !input.report?.required;
        default: return false;
      }
    };
    const stale = existing.filter((e) => e.status === 'aberto' && cleared(e));
    if (stale.length) {
      await db.update(s.contractAlerts).set({ status: 'concluido', resolvedAt: new Date(), resolution: 'Condição resolvida (verificação automática)' }).where(inArray(s.contractAlerts.id, stale.map((x) => x.id)));
      for (const x of stale) await addEvent(db, c.tenantId, c.id, null, 'alerta_resolvido', `Alerta resolvido: ${ALERT_LABELS[x.kind as AlertKind] ?? x.kind}`, { alertId: x.id });
      resolved += stale.length;
    }
  }
  // habilitação da empresa (certidões por filial)
  const tenants = opts.tenantId ? [opts.tenantId] : (await db.select({ id: s.tenants.id }).from(s.tenants)).map((t) => t.id);
  let companyDocAlerts = 0;
  for (const t of tenants) companyDocAlerts += (await runCompanyDocAlerts(db, t, today)).created;
  return { contractAlerts: created, contractAlertsResolved: resolved, companyDocAlerts };
}
