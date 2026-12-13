/** Formulário do contrato (cadastro e edição). Datas de assinatura, vigência, ativação e faturamento ficam separadas. */
import { useSectors } from '../../lib/hooks';
import { useMemo, useState } from 'react';
import { deliveryErrors, type DeliveryAddresses, EMPTY_ZENITH, zenithErrors, normalizeZenith, type ZenithContract, CONTRACT_SERVICE_TYPES, CONTRACT_SERVICE_LABELS, needsZenith, type ContractServiceType, isMeasured } from '@isp/domain';
import { ZenithFieldset } from './Zenith';
import { DeliveryEditor, EMPTY_DELIVERY } from './DeliveryAddresses';
import { AlertTriangle, ClipboardPaste, Download, FileSpreadsheet, Plus, Trash2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Modal } from '../../components/ui/overlay';
import { BILLING_TYPES, BILLING_TYPE_HINTS, BILLING_TYPE_LABELS, type BillingType, LEGAL_REFERENCE_MONTHS, LEGAL_REGIME_LABELS, LEGAL_REGIMES, addMonths, addDays, contractItemAmounts, contractValuesFromItems, parseContractItemsTable, type ContractItemDraft, CONTRACT_ITEM_KINDS, CONTRACT_ITEM_KIND_LABELS, itemKindOf, type ContractItemKind, endFromTerm, toCents, SECTORS, SECTOR_LABELS, type LegalRegime, type ReportTerms, type Sector, reportKinds } from '@isp/domain';
import { useLookups } from '../../lib/hooks';
import { fmtBRL, fmtDate } from '../../lib/format';
import { Button, FormField, Input, LoadingRows, Notice, Select, Textarea } from '../../components/ui/primitives';
import { dec, type ContractItem, type Guarantee, type PublicTerms, type Version } from './shared';
import { parseNum, qty, suggestMonthlyQty } from './commitmentShared';
import { ContractTableScroll } from './ContractTableScroll';

type ItemRow = { planId: string; description: string; qty: string; unit: string; kind: ContractItemKind; sourceTermQty4?: number; /** item/ARP/unidade do órgão: preservados ao editar (ADR-093) */ meta?: { itemNumber?: string | null; arpItemNumber?: string | null; unit?: string | null } };
const qtyOf = (t: string) => parseNum(t) ?? 0;
const itemPrice = (cents: number) => String(cents / 100).replace('.', ',');
const itemCents = (input: string) => Math.round((parseNum(input) ?? 0) * 10_000) / 100;
export type FormState = {
  kind: 'privado' | 'publico'; billingType: BillingType; initialBalance: string; legalRegime: LegalRegime; commercialOwnerId: string; operationalOwnerId: string; csmId: string; adminOwnerId: string; legalLimitAt: string; nextAction: string; nextActionAt: string; branchId: string; renewalClause: string;
  number: string; object: string; signedAt: string; startAt: string; termMonths: string; endAt: string; activationAt: string; billingStartAt: string; renewalAt: string;
  items: ItemRow[]; monthly: string; total: string; monthlyAuto: boolean; totalAuto: boolean; billingDay: string; billingTerms: string;
  hasReport: boolean; rTechnical: boolean; rMeasurement: boolean; rSector: string; rValidator: string; rDueDay: string; rAlertDays: string;
  hasGuarantee: boolean; gType: string; gAmount: string; gInsurer: string; gPolicy: string; gExpires: string; gRenewal: string;
  agency: string; processNumber: string; modality: string; commitmentNote: string; budgetLine: string; extensionMax: string;
  adjustmentIndex: string; adjustmentBaseDate: string; adjustmentRule: string; specialConditions: string; reason: string; /** correção de lançamento da vigência (contrato validado) */ correction?: boolean;
  delivery: DeliveryAddresses;
  zenith: ZenithContract;
  serviceType: ContractServiceType | '';
};

export function formFrom(h: Partial<{ kind: 'privado' | 'publico'; billingType: BillingType; legalRegime: LegalRegime; commercialOwnerId: string; operationalOwnerId: string | null; csmId: string | null; adminOwnerId: string | null; legalLimitAt: string | null; nextAction: string | null; nextActionAt: string | null; branchId: string | null; renewalClause: string | null }>, v: Partial<Version>): FormState {
  const g = v.guarantee, p = v.publicTerms;
  return {
    kind: h.kind ?? 'privado', billingType: h.billingType ?? 'recorrente', initialBalance: '', legalRegime: h.legalRegime ?? 'privado', commercialOwnerId: h.commercialOwnerId ?? '', operationalOwnerId: h.operationalOwnerId ?? '', csmId: h.csmId ?? '', adminOwnerId: h.adminOwnerId ?? '', legalLimitAt: h.legalLimitAt ?? '', nextAction: h.nextAction ?? '', nextActionAt: h.nextActionAt ?? '', branchId: h.branchId ?? '', renewalClause: h.renewalClause ?? '',
    number: v.number ?? '', object: v.object ?? '', signedAt: v.signedAt ?? '', startAt: v.startAt ?? '', termMonths: v.termMonths ? String(v.termMonths) : '', endAt: v.endAt ?? '', activationAt: v.activationAt ?? '', billingStartAt: v.billingStartAt ?? '', renewalAt: v.renewalAt ?? '',
    items: (v.items ?? []).map((i) => ({ planId: i.planId ?? '', description: i.description, qty: String(i.qty).replace('.', ','), unit: itemPrice(i.unitCents), kind: itemKindOf(i), meta: { itemNumber: i.itemNumber ?? null, arpItemNumber: i.arpItemNumber ?? null, unit: i.unit ?? null } })),
    monthly: dec(v.monthlyCents ?? null), total: dec(v.totalCents ?? null),
    // automático quando vazio ou igual ao cálculo pelos itens; valor diferente informado à mão continua manual
    ...(() => { const c = contractValuesFromItems(v.items ?? [], v.termMonths ?? null); return { monthlyAuto: v.monthlyCents == null || v.monthlyCents === c.monthlyCents, totalAuto: v.totalCents == null || v.totalCents === c.totalCents }; })(), billingDay: v.billingDay ? String(v.billingDay) : '', billingTerms: v.billingTerms ?? '',
    hasReport: !!v.reportTerms?.required, ...(() => { const k = reportKinds(v.reportTerms); return { rTechnical: k.technical, rMeasurement: k.measurement }; })(), rSector: v.reportTerms?.sector ?? '', rValidator: v.reportTerms?.validatorId ?? '', rDueDay: v.reportTerms?.dueDay ? String(v.reportTerms.dueDay) : '', rAlertDays: v.reportTerms?.alertDaysBefore != null ? String(v.reportTerms.alertDaysBefore) : '',
    hasGuarantee: !!g, gType: g?.type ?? '', gAmount: dec(g?.amountCents ?? null), gInsurer: g?.insurer ?? '', gPolicy: g?.policy ?? '', gExpires: g?.expiresAt ?? '', gRenewal: g?.renewalAt ?? '',
    agency: p?.agency ?? '', processNumber: p?.processNumber ?? '', modality: p?.modality ?? '', commitmentNote: p?.commitmentNote ?? '', budgetLine: p?.budgetLine ?? '', extensionMax: p?.extensionMaxMonths ? String(p.extensionMaxMonths) : '',
    adjustmentIndex: v.adjustmentIndex ?? '', adjustmentBaseDate: v.adjustmentBaseDate ?? '', adjustmentRule: v.adjustmentRule ?? '', specialConditions: v.specialConditions ?? '', reason: '',
    delivery: v.deliveryAddresses ?? EMPTY_DELIVERY,
    zenith: v.zenith ?? EMPTY_ZENITH,
    // valores antigos (cloud, energia, cidades inteligentes) passam a ser outros serviços
    serviceType: !v.serviceType ? '' : (CONTRACT_SERVICE_TYPES as readonly string[]).includes(v.serviceType) ? (v.serviceType as ContractServiceType) : 'outro',
  };
}

const nul = (s: string) => (s.trim() ? s.trim() : null);
const itemsOf = (rows: ItemRow[]): ContractItem[] => rows.filter((r) => r.description.trim()).map((r) => ({ planId: r.planId || null, description: r.description.trim(), qty: qtyOf(r.qty), unitCents: itemCents(r.unit), kind: r.kind, ...(r.meta ?? {}) }));
/** Mensal e global calculados pelos itens (recorrentes × prazo + únicos uma vez). */
export const autoValues = (f: Pick<FormState, 'items' | 'termMonths'>) => contractValuesFromItems(itemsOf(f.items), f.termMonths ? Number(f.termMonths) : null);

/** Monta o corpo para a API. Erros de digitação de valores voltam como mensagem. */
/** `allowNoService`: contratos antigos, cadastrados antes do campo existir, salvam sem escolher o serviço. */
export function payloadOf(f: FormState, opts: { allowNoService?: boolean } = {}) {
  const items = itemsOf(f.items);
  for (const row of f.items.filter((r) => r.description.trim())) {
    const amount = qtyOf(row.qty);
    const unit = parseNum(row.unit);
    if (amount <= 0 || Math.round(amount * 10_000) / 10_000 !== amount) {
      throw new Error(`${row.description}: informe ${row.kind === 'recorrente' ? 'a franquia mensal' : 'a quantidade na vigência'} com até quatro casas decimais.`);
    }
    if (unit == null || unit < 0 || Math.round(unit * 10_000) / 10_000 !== unit) throw new Error(`${row.description}: informe um preço unitário válido com até quatro casas decimais.`);
  }
  const auto = autoValues(f);
  const monthlyCents = !f.monthlyAuto && f.monthly.trim() ? toCents(f.monthly) : isMeasured(f.billingType) && !auto.monthlyCents ? 0 : auto.monthlyCents;
  if (monthlyCents === null) throw new Error('Valor mensal inválido. Use o formato 1.500,00.');
  const totalCents = !f.totalAuto && f.total.trim() ? toCents(f.total) : f.totalAuto ? (items.length ? auto.totalCents : null) : null;
  if (!f.totalAuto && f.total.trim() && totalCents === null) throw new Error('Valor global inválido.');
  const guarantee: Guarantee | null = f.hasGuarantee ? { type: f.gType.trim() || 'Seguro-garantia', amountCents: f.gAmount.trim() ? toCents(f.gAmount) : null, insurer: nul(f.gInsurer), policy: nul(f.gPolicy), expiresAt: nul(f.gExpires), renewalAt: nul(f.gRenewal) } : null;
  const publicTerms: PublicTerms | null = f.kind === 'publico' ? { agency: nul(f.agency), processNumber: nul(f.processNumber), modality: nul(f.modality), commitmentNote: nul(f.commitmentNote), budgetLine: nul(f.budgetLine), extensionMaxMonths: f.extensionMax ? Number(f.extensionMax) : null } : null;
  const needsReport = f.rTechnical || f.rMeasurement;
  if (needsReport && (!f.rSector || !f.rValidator || !f.rDueDay)) throw new Error('Relatórios: informe o setor responsável pelo envio, quem valida e o dia do envio.');
  const reportTerms: ReportTerms = needsReport
    ? { required: true, technical: f.rTechnical, measurement: f.rMeasurement, sector: f.rSector as Sector, validatorId: f.rValidator, dueDay: Number(f.rDueDay), alertDaysBefore: f.rAlertDays.trim() === '' ? null : Number(f.rAlertDays) }
    : { required: false, technical: false, measurement: false, sector: null, validatorId: null, dueDay: null, alertDaysBefore: null };
  const dErr = deliveryErrors(f.delivery);
  if (dErr.length) throw new Error(`Endereços de entrega: ${dErr.slice(0, 3).join(' ')}`);
  if (!f.serviceType && !opts.allowNoService) throw new Error('Escolha o serviço do contrato.');
  const zErr = needsZenith(f.serviceType) ? zenithErrors(f.zenith) : [];
  if (zErr.length) throw new Error(`Cadastro Zenith: falta ${zErr.map((e) => e.message.toLowerCase()).join(', ')}.`);
  const initialBalanceCents = f.initialBalance.trim() ? toCents(f.initialBalance) : 0;
  if (initialBalanceCents === null) throw new Error('Saldo inicial inválido. Use o formato 100.000,00.');
  return {
    initialBalanceCents,
    header: { kind: f.kind, billingType: f.billingType, legalRegime: f.kind === 'privado' ? 'privado' : f.legalRegime, commercialOwnerId: f.commercialOwnerId, operationalOwnerId: f.operationalOwnerId || null, csmId: f.csmId || null, adminOwnerId: f.adminOwnerId || null, legalLimitAt: nul(f.legalLimitAt), nextAction: nul(f.nextAction), nextActionAt: nul(f.nextActionAt), branchId: f.branchId || null, renewalClause: f.renewalClause.trim() || null },
    version: {
      number: f.number.trim(), object: f.object.trim(), signedAt: nul(f.signedAt), startAt: nul(f.startAt), endAt: nul(f.endAt), termMonths: f.termMonths ? Number(f.termMonths) : null,
      activationAt: nul(f.activationAt), billingStartAt: nul(f.billingStartAt), renewalAt: nul(f.renewalAt), monthlyCents, totalCents, billingDay: f.billingDay ? Number(f.billingDay) : null, billingTerms: nul(f.billingTerms),
      items, guarantee, publicTerms, reportTerms, adjustmentIndex: nul(f.adjustmentIndex), adjustmentBaseDate: nul(f.adjustmentBaseDate), adjustmentRule: nul(f.adjustmentRule), specialConditions: nul(f.specialConditions),
      serviceType: f.serviceType || null, zenith: needsZenith(f.serviceType) ? normalizeZenith(f.zenith) : null,
      deliveryAddresses: { columns: f.delivery.columns.map((c) => c.trim()), rows: f.delivery.rows.map((r) => ({ ...r, address: r.address.trim(), service: r.service?.trim() || null })) },
    },
  };
}

const toRow = (i: ContractItemDraft): ItemRow => ({ planId: i.planId ?? '', description: i.description, qty: String(i.qty).replace('.', ','), unit: itemPrice(i.unitCents), kind: i.kind, meta: { unit: i.unit ?? null } });
type Source = { id: string; code: number; title: string; stage: string; items: ContractItemDraft[] };

/** Trazer os produtos: da oportunidade do cliente, de planilha (Excel/CSV) ou colando do Excel. */
function ItemsImport({ contactId, onItems }: { contactId: string | null; onItems: (rows: ItemRow[], mode: 'somar' | 'substituir') => void }) {
  const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [pasting, setPasting] = useState(false);
  const [paste, setPaste] = useState('');
  const [picking, setPicking] = useState(false);
  const sources = useQuery({ queryKey: ['contract-item-sources', contactId], enabled: picking && !!contactId, queryFn: () => api<{ items: Source[] }>(`/contracts/item-sources?contactId=${contactId}`) });
  const add = (table: (string | number | null)[][], from: string) => {
    const r = parseContractItemsTable(table);
    if (r.missing.length) { setMsg({ tone: 'warning', text: `${from}: faltam as colunas ${r.missing.join(', ')}. A primeira linha precisa ter os títulos, em qualquer ordem: Descrição, Quantidade e Valor unitário (obrigatórias) e Classificação (Recorrente, Venda ou Consumo, opcional; sem ela o item é recorrente).` }); return; }
    onItems(r.items.map((it, index) => {
      const info = r.quantities[index];
      const row = toRow(it);
      return {
        ...row,
        qty: it.kind === 'recorrente' && !info?.monthlyConfirmed ? '' : row.qty,
        sourceTermQty4: info?.termQty == null ? undefined : Math.round(info.termQty * 10_000),
      };
    }), 'somar');
    setMsg({ tone: r.errors.length ? 'warning' : 'info', text: `${from}: ${r.items.length} item(ns) incluído(s)${r.errors.length ? `; ${r.errors.length} linha(s) ignorada(s): ${r.errors.slice(0, 4).map((e) => `linha ${e.row} (${e.message})`).join('; ')}` : ''}. Confira antes de salvar.` });
  };
  const onFile = async (file: File) => {
    try {
      if (/\.xlsx?$/i.test(file.name)) {
        const { default: readXlsx } = await import('read-excel-file');
        add((await readXlsx(file)) as (string | number | null)[][], file.name);
      } else {
        const text = await file.text();
        const first = text.split('\n')[0] ?? '';
        const sep = text.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
        add(text.split(/\r?\n/).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, ''))), file.name);
      }
    } catch { setMsg({ tone: 'warning', text: `Não foi possível ler ${file.name}. Use Excel (.xlsx) ou CSV.` }); }
  };
  return (
    <div className="mb-3">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={<Download className="h-4 w-4" />} disabled={!contactId} title={contactId ? undefined : 'Escolha o cliente primeiro'} onClick={() => setPicking(true)}>Trazer da oportunidade</Button>
        <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm border border-line bg-surface px-3 text-sm font-semibold text-ink hover:bg-surface-2">
          <FileSpreadsheet className="h-4 w-4" aria-hidden />Importar planilha
          <input type="file" accept=".xlsx,.xls,.csv,.txt" className="sr-only" aria-label="Importar planilha de produtos do contrato" onChange={(e) => { const file = e.target.files?.[0]; if (file) void onFile(file); e.target.value = ''; }} />
        </label>
        <Button size="sm" icon={<ClipboardPaste className="h-4 w-4" />} onClick={() => { setPaste(''); setPasting(true); }}>Colar do Excel</Button>
      </div>
      {msg && <div className="mt-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
      <Modal open={pasting} onClose={() => setPasting(false)} title="Colar do Excel"
        footer={<><Button onClick={() => setPasting(false)}>Cancelar</Button><Button variant="primary" disabled={!paste.trim()} onClick={() => { add(paste.split(/\r?\n/).map((l) => l.split('\t')), 'Colado'); setPasting(false); }}>Incluir itens</Button></>}>
        <p className="mb-2 text-sm text-muted">Copie as linhas no Excel com a linha de títulos: Descrição, Quantidade e Valor unitário (em qualquer ordem) e, se quiser, Classificação (Recorrente, Venda ou Consumo).</p>
        <Textarea aria-label="Itens colados" rows={9} value={paste} onChange={(e) => setPaste(e.target.value)} />
      </Modal>
      <Modal open={picking} onClose={() => setPicking(false)} title="Trazer produtos da oportunidade" size="lg" footer={<Button onClick={() => setPicking(false)}>Fechar</Button>}>
        {sources.isLoading ? <LoadingRows rows={3} /> : !sources.data?.items.length ? <p className="text-sm text-muted">Nenhuma oportunidade deste cliente tem produtos lançados.</p> : (
          <ul className="space-y-2">{sources.data.items.map((o) => {
            const v = contractValuesFromItems(o.items, null);
            return (
              <li key={o.id} className="rounded-md border border-line p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0"><p className="font-semibold text-ink">OP-{o.code} · {o.title}</p><p className="text-xs text-muted">{o.items.length} item(ns) · {fmtBRL(v.monthlyCents)}/mês{v.oneTimeCents ? ` + ${fmtBRL(v.oneTimeCents)} venda` : ''}{v.consumptionCents ? ` + ${fmtBRL(v.consumptionCents)} consumo` : ''}</p></div>
                  <span className="flex gap-2">
                    <Button size="sm" variant="primary" onClick={() => { onItems(o.items.map(toRow), 'substituir'); setMsg({ tone: 'info', text: `${o.items.length} item(ns) da OP-${o.code} no lugar dos itens anteriores. Confira antes de salvar.` }); setPicking(false); }}>Usar estes itens</Button>
                    <Button size="sm" onClick={() => { onItems(o.items.map(toRow), 'somar'); setMsg({ tone: 'info', text: `${o.items.length} item(ns) da OP-${o.code} somados aos itens. Confira antes de salvar.` }); setPicking(false); }}>Somar</Button>
                  </span>
                </div>
                <ul className="mt-2 space-y-0.5 text-xs text-text">{o.items.slice(0, 6).map((i, k) => <li key={k}>{i.qty} × {i.description} · {fmtBRL(i.unitCents)} · {CONTRACT_ITEM_KIND_LABELS[i.kind].toLowerCase()}</li>)}{o.items.length > 6 && <li className="text-muted">+{o.items.length - 6} item(ns)</li>}</ul>
              </li>
            );
          })}</ul>
        )}
      </Modal>
    </div>
  );
}

/** Campo de valor calculado pelos itens: mostra o cálculo; digitar passa a valor manual, com volta ao automático. */
function AutoValue({ id, label, auto, autoCents, value, autoHint, onManual, onAuto }: { id: string; label: string; auto: boolean; autoCents: number | null; value: string; autoHint: string; onManual: (v: string) => void; onAuto: () => void }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold text-ink">{label}</label>
      <Input id={id} inputMode="decimal" aria-describedby={`${id}-h`} value={auto ? (autoCents == null ? '' : dec(autoCents)) : value} onChange={(e) => onManual(e.target.value)} className={auto ? 'bg-surface-2' : undefined} />
      <p id={`${id}-h`} className="text-xs text-muted">{auto ? autoHint : <>Valor informado manualmente. <button type="button" className="link" onClick={onAuto}>Calcular automaticamente</button></>}</p>
    </div>
  );
}

function Fieldset({ title, children, hint, disabled }: { title: string; children: React.ReactNode; hint?: string; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled} className={`rounded-md border border-line p-4 ${disabled ? 'bg-surface-2/60' : ''}`}>
      <legend className="px-1 text-md font-bold text-ink">{title}</legend>
      {hint && <p className="-mt-1 mb-3 text-sm text-muted">{hint}</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </fieldset>
  );
}

export function ContractForm({ value, onChange, editing, validated, contactId, accountName, accountNature }: { value: FormState; onChange: (patch: Partial<FormState>) => void; editing?: boolean; validated?: boolean; contactId?: string | null; /** conta do contrato: órgão contratante automático e natureza */ accountName?: string | null; accountNature?: 'publica' | 'privada' | null }) {
  const sectorList = useSectors().items;
  const lookups = useLookups();
  const f = value;
  const users = lookups.data?.users ?? [];
  // responsável comercial: só quem tem acesso a Contratos (o atual continua na lista)
  const owners = useQuery({ queryKey: ['contracts', 'commercial-owners'], queryFn: () => api<{ userIds: string[] }>('/contracts/commercial-owners'), staleTime: 60_000 });
  const [initialOwner] = useState(f.commercialOwnerId);
  const ownerIds = owners.data ? new Set([...owners.data.userIds, initialOwner].filter(Boolean)) : null;
  const plans = lookups.data?.plans ?? [];
  const auto = useMemo(() => autoValues(f), [f.items, f.termMonths]); // eslint-disable-line react-hooks/exhaustive-deps
  const setItem = (i: number, p: Partial<ItemRow>) => onChange({ items: f.items.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const setStart = (startAt: string) => { const patch: Partial<FormState> = { startAt }; if (startAt && f.termMonths) { patch.endAt = endFromTerm(startAt, Number(f.termMonths)); patch.renewalAt = addDays(patch.endAt, 1); } onChange(patch); };
  const setTerm = (termMonths: string) => { const patch: Partial<FormState> = { termMonths }; if (f.startAt && termMonths) { patch.endAt = endFromTerm(f.startAt, Number(termMonths)); patch.renewalAt = addDays(patch.endAt, 1); } onChange(patch); };
  const suggestLimit = () => { const m = LEGAL_REFERENCE_MONTHS[f.legalRegime]; if (m && f.startAt) onChange({ legalLimitAt: addDays(addMonths(f.startAt, m), -1) }); };
  const u = (id: string, label: string, key: 'commercialOwnerId' | 'operationalOwnerId' | 'csmId' | 'adminOwnerId', required = false) => (
    <FormField label={label} htmlFor={id} required={required}>
      <Select id={id} value={f[key]} onChange={(e) => onChange({ [key]: e.target.value })}>
        <option value="">{required ? 'Escolha' : key === 'adminOwnerId' ? 'Em aberto' : 'Ninguém'}</option>
        {users.filter((x) => key !== 'commercialOwnerId' || !ownerIds || ownerIds.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </Select>
    </FormField>
  );
  // contrato validado: dados contratuais só mudam por aditivo (a API recusa); fica editável o cadastro operacional
  const lock = !!(editing && validated);
  // vazio no contrato validado ainda pode ser preenchido (ex.: data-base do reajuste que faltou)
  const [initial] = useState(f);
  const lockIf = (v: string) => lock && v.trim() !== '';
  const lockTerm = lock && !f.correction;
  return (
    <div className="space-y-4">
      {lock && <p className="border-l-4 border-l-primary bg-primary-soft px-3 py-2 text-sm text-ink" role="note"><strong>Contrato validado.</strong> Objeto, vigência, produtos, valores, reajuste e condições só mudam por aditivo (aba Aditivos); campo de reajuste que ainda está vazio pode ser preenchido aqui. Aqui você ajusta responsáveis, próxima ação, ativação, faturamento, endereços, relatório, garantia e Zenith.</p>}
      <Fieldset title="Contrato" disabled={lock}>
        <FormField label="Número do contrato" htmlFor="cf-number" required><Input id="cf-number" value={f.number} onChange={(e) => onChange({ number: e.target.value })} placeholder="Ex.: 045/2025" /></FormField>
        <FormField label="Tipo de contrato" htmlFor="cf-btype" hint={BILLING_TYPE_HINTS[f.billingType]}>
          <Select id="cf-btype" value={f.billingType} onChange={(e) => onChange({ billingType: e.target.value as BillingType })}>{BILLING_TYPES.map((t) => <option key={t} value={t}>{BILLING_TYPE_LABELS[t]}</option>)}</Select>
        </FormField>
        <FormField label="Público ou privado" htmlFor="cf-kind" hint={accountNature ? `Definido pela conta (${accountNature === 'publica' ? 'pública' : 'privada'}).` : undefined}>
          <Select id="cf-kind" value={f.kind} onChange={(e) => onChange({ kind: e.target.value as FormState['kind'], legalRegime: e.target.value === 'privado' ? 'privado' : f.legalRegime === 'privado' ? 'lei_14133' : f.legalRegime, ...(e.target.value === 'publico' && !f.agency.trim() && accountName ? { agency: accountName } : {}) })}>
            <option value="privado">Privado</option><option value="publico">Público</option>
          </Select>
        </FormField>
        {f.kind === 'publico' && (
          <FormField label="Regime jurídico" htmlFor="cf-regime" hint="Informativo: a elegibilidade é validada por uma pessoa responsável.">
            <Select id="cf-regime" value={f.legalRegime} onChange={(e) => onChange({ legalRegime: e.target.value as LegalRegime })}>{LEGAL_REGIMES.filter((r) => r !== 'privado').map((r) => <option key={r} value={r}>{LEGAL_REGIME_LABELS[r]}</option>)}</Select>
          </FormField>
        )}
        <FormField label="Objeto" htmlFor="cf-object" required className="sm:col-span-2 lg:col-span-3"><Textarea id="cf-object" className="min-h-[64px]" value={f.object} onChange={(e) => onChange({ object: e.target.value })} /></FormField>
      </Fieldset>

      <fieldset disabled={lock} className={`rounded-md border border-line p-4 ${lock ? 'bg-surface-2/60' : ''}`}>
        <legend className="px-1 text-md font-bold text-ink">Serviço do contrato<span className="text-danger"> *</span></legend>
        <p className="-mt-1 mb-3 text-sm text-muted">Serviços de telecom são cadastrados também no Zenith; os demais não.</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Serviço do contrato">
          {CONTRACT_SERVICE_TYPES.map((t) => <label key={t} className={`flex cursor-pointer items-center gap-2 border px-3 py-2 text-sm font-semibold ${f.serviceType === t ? 'border-primary bg-primary-soft text-ink' : 'border-line text-text hover:border-primary/60'}`}><input type="radio" name="cf-service" className="accent-primary" checked={f.serviceType === t} onChange={() => onChange({ serviceType: t })} />{CONTRACT_SERVICE_LABELS[t]}</label>)}
        </div>
      </fieldset>

      {needsZenith(f.serviceType) && <ZenithFieldset z={f.zenith} set={(zenith) => onChange({ zenith })} />}

      <Fieldset title="Datas" hint="Assinatura, vigência, ativação técnica e início do faturamento são datas diferentes. O término sai do prazo; a renovação prevista é o dia seguinte ao término.">
        {lock && (
          <label className="flex items-start gap-2 border border-line bg-surface-2 p-3 text-sm sm:col-span-full">
            <input type="checkbox" className="mt-0.5 accent-primary" checked={!!f.correction} onChange={(e) => onChange({ correction: e.target.checked })} />
            <span><b className="text-ink">Correção de lançamento da vigência</b><span className="block text-xs text-muted">Início, prazo ou término foram gravados errado (não é aditivo de prazo). Libera esses campos; a quantidade na vigência dos itens recorrentes acompanha o prazo novo. Explique o erro no motivo.</span></span>
          </label>
        )}
        <FormField label="Assinatura" htmlFor="cf-signed" required><Input id="cf-signed" disabled={lock} type="date" value={f.signedAt} onChange={(e) => onChange({ signedAt: e.target.value })} /></FormField>
        <FormField label="Início da vigência" htmlFor="cf-start" required><Input id="cf-start" disabled={lockTerm} type="date" value={f.startAt} onChange={(e) => setStart(e.target.value)} /></FormField>
        <FormField label="Prazo (meses)" htmlFor="cf-term"><Input id="cf-term" disabled={lockTerm} inputMode="numeric" value={f.termMonths} onChange={(e) => setTerm(e.target.value.replace(/\D/g, ''))} /></FormField>
        <FormField label="Término da vigência" htmlFor="cf-end" required><Input id="cf-end" disabled={lockTerm} type="date" value={f.endAt} onChange={(e) => onChange({ endAt: e.target.value, renewalAt: e.target.value ? addDays(e.target.value, 1) : '' })} /></FormField>
        <FormField label="Renovação prevista" htmlFor="cf-renewal">
          <Input id="cf-renewal" type="date" disabled={lockTerm} aria-describedby="cf-renewal-alert" value={f.renewalAt} onChange={(e) => onChange({ renewalAt: e.target.value })} />
          <p id="cf-renewal-alert" className="flex items-start gap-1.5 rounded-md bg-warning-soft px-2 py-1.5 text-xs text-ink">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
            <span><strong>Atenção:</strong> valide no contrato se a renovação é no exato dia{f.renewalAt ? ` (${fmtDate(f.renewalAt)})` : ''} ou um dia antes{f.renewalAt ? ` (${fmtDate(addDays(f.renewalAt, -1))})` : ''}.</span>
          </p>
        </FormField>
        <FormField label="Ativação técnica" htmlFor="cf-activation" hint="Deixe em branco: a implantação registra."><Input id="cf-activation" type="date" value={f.activationAt} onChange={(e) => onChange({ activationAt: e.target.value })} /></FormField>
        <FormField label="Início do faturamento" htmlFor="cf-billing" hint="Deixe em branco: o Financeiro registra."><Input id="cf-billing" type="date" value={f.billingStartAt} onChange={(e) => onChange({ billingStartAt: e.target.value })} /></FormField>
        {f.kind === 'publico' && (
          <FormField label="Limite total de vigência" htmlFor="cf-limit" hint="Informe o limite validado. A sugestão usa o prazo de referência do regime.">
            <div className="flex gap-2"><Input id="cf-limit" disabled={lock} type="date" value={f.legalLimitAt} onChange={(e) => onChange({ legalLimitAt: e.target.value })} /><Button type="button" onClick={suggestLimit} disabled={lock || !f.startAt || !LEGAL_REFERENCE_MONTHS[f.legalRegime]}>Sugerir</Button></div>
          </FormField>
        )}
      </Fieldset>

      <fieldset disabled={lock} className={`min-w-0 rounded-md border border-line p-4 ${lock ? 'bg-surface-2/60' : ''}`}>
        <legend className="px-1 text-md font-bold text-ink">Produtos e serviços</legend>
        <ItemsImport contactId={contactId ?? null} onItems={(list, mode) => onChange({ items: mode === 'substituir' ? list : [...f.items.filter((x) => x.description.trim()), ...list] })} />
        {f.items.length > 0 && (
          <ContractTableScroll label="Edição de produtos e serviços" resetKey={false}>
            <table className="w-full min-w-[570px] table-fixed border-separate border-spacing-0 text-left text-sm">
              <thead className="sticky top-0 z-10 bg-surface-2 text-xs text-ink">
                <tr className="[&>th]:px-1 [&>th]:py-2">
                  <th scope="col" className="w-[100px]">Plano</th>
                  <th scope="col">Descrição</th>
                  <th scope="col" className="w-[85px]">Quantidade</th>
                  <th scope="col" className="w-[100px]">Preço unitário (R$)</th>
                  <th scope="col" className="w-[105px]">Classificação</th>
                  <th scope="col" className="w-9"><span className="sr-only">Remover</span></th>
                </tr>
              </thead>
              <tbody>{f.items.map((r, i) => {
                const recurring = r.kind === 'recorrente';
                const quantity = qtyOf(r.qty);
                return (
                  <tr key={i} className="align-top [&>td]:border-t [&>td]:border-line [&>td]:px-1 [&>td]:py-2">
                    <td>
                      <Select id={`cf-ip-${i}`} aria-label={`Plano do item ${i + 1}`} value={r.planId} onChange={(e) => { const p = plans.find((x) => x.id === e.target.value); setItem(i, { planId: e.target.value, ...(p && !r.description ? { description: p.name, unit: dec(p.priceCents) } : {}) }); }}>
                        <option value="">Sem plano</option>
                        {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </Select>
                    </td>
                    <td>
                      <Input id={`cf-id-${i}`} aria-label={`Descrição do item ${i + 1}`} title={r.description || undefined} value={r.description} onChange={(e) => setItem(i, { description: e.target.value })} />
                      {recurring && r.description.trim() && (() => {
                        const months = Number(f.termMonths) || null;
                        const amounts = contractItemAmounts({ qty: quantity, unitCents: itemCents(r.unit), kind: r.kind }, months);
                        const suggestion = !quantity ? suggestMonthlyQty(r.sourceTermQty4, months) : null;
                        const ready = !!quantity && parseNum(r.unit) != null;
                        return <div className="mt-1 space-y-0.5 text-xs text-muted">
                          <p>Prazo em meses {months ?? 'Pendente'}</p>
                          <p>Valor mensal {ready ? fmtBRL(amounts.monthlyCents) : '—'}</p>
                          <p>Quantidade na vigência {ready && amounts.quantityInTerm != null ? qty(Math.round(amounts.quantityInTerm * 10_000)) : r.sourceTermQty4 == null ? '—' : qty(r.sourceTermQty4)}</p>
                          <p>Valor na vigência {ready ? fmtBRL(amounts.valueInTermCents) : '—'}</p>
                          {suggestion != null && <button type="button" className="link text-left" onClick={() => setItem(i, { qty: String(suggestion).replace('.', ',') })}>
                            Confirmar {qty(Math.round(suggestion * 10_000))}/mês se uniforme ({qty(r.sourceTermQty4!)} ÷ {months} meses)
                          </button>}
                        </div>;
                      })()}
                    </td>
                    <td>
                      <Input id={`cf-iq-${i}`} aria-label={`${recurring ? 'Quantidade mensal (franquia)' : 'Quantidade na vigência'} do item ${i + 1}`} inputMode="decimal" value={r.qty} onChange={(e) => setItem(i, { qty: e.target.value.replace(/[^\d,.]/g, '') })} />
                      {recurring && <span className={`mt-1 block text-xs ${quantity ? 'text-muted' : 'text-danger'}`}>{quantity ? 'Mensal' : 'Franquia mensal não informada'}</span>}
                    </td>
                    <td>
                      <Input id={`cf-iu-${i}`} aria-label={`${recurring ? 'Preço unitário mensal (R$)' : 'Preço unitário (R$)'} do item ${i + 1}`} inputMode="decimal" value={r.unit} onChange={(e) => setItem(i, { unit: e.target.value })} />
                      {recurring && <span className="mt-1 block text-xs text-muted">Mensal</span>}
                    </td>
                    <td>
                      <Select id={`cf-ir-${i}`} aria-label={`Classificação do item ${i + 1}`} value={r.kind} title="Recorrente: mensalidade. Venda: pagamento único. Consumo: valor estimado sob demanda/medição." onChange={(e) => setItem(i, { kind: e.target.value as ContractItemKind })}>{CONTRACT_ITEM_KINDS.map((k) => <option key={k} value={k}>{CONTRACT_ITEM_KIND_LABELS[k]}</option>)}</Select>
                    </td>
                    <td><button type="button" className="rounded p-1.5 text-danger hover:bg-surface-2 disabled:opacity-60" aria-label={`Remover ${r.description || 'item'}`} onClick={() => onChange({ items: f.items.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" aria-hidden="true" /></button></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </ContractTableScroll>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => onChange({ items: [...f.items, { planId: '', description: '', qty: '', unit: '', kind: 'recorrente' }] })}>Adicionar item</Button>
          <p className="text-sm text-muted">Recorrente: <span className="num font-semibold text-ink">{fmtBRL(auto.monthlyCents)}</span>/mês{auto.oneTimeCents > 0 && <> · Venda: <span className="num font-semibold text-ink">{fmtBRL(auto.oneTimeCents)}</span></>}{auto.consumptionCents > 0 && <> · Consumo: <span className="num font-semibold text-ink">{fmtBRL(auto.consumptionCents)}</span></>}</p>
        </div>
      </fieldset>

      <section aria-label="Endereços de entrega" className="mb-5">
        <h3 className="mb-1 text-sm font-bold text-ink">Endereços de entrega</h3>
        <p className="mb-2 text-xs text-muted">Um ou vários pontos: sequência, endereço e banda/serviço. Crie colunas se precisar (ex.: contato local, prazo de ativação).</p>
        <DeliveryEditor value={f.delivery} onChange={(delivery) => onChange({ delivery })} />
      </section>

      <Fieldset title="Valores e faturamento" disabled={lock}>
        {isMeasured(f.billingType) && !editing && <FormField label="Saldo contratado (R$)" htmlFor="cf-balance" required hint="Crédito inicial do contrato; as oportunidades consomem esse saldo."><Input id="cf-balance" inputMode="decimal" value={f.initialBalance} onChange={(e) => onChange({ initialBalance: e.target.value })} placeholder="100.000,00" /></FormField>}
        <AutoValue id="cf-monthly" label={f.billingType === 'recorrente' ? 'Valor mensal (R$)' : 'Valor mensal estimado (R$)'} auto={f.monthlyAuto} autoCents={auto.monthlyCents} value={f.monthly}
          autoHint="Automático: soma dos itens recorrentes." onManual={(monthly) => onChange({ monthly, monthlyAuto: false })} onAuto={() => onChange({ monthlyAuto: true, monthly: '' })} />
        <AutoValue id="cf-total" label="Valor global (R$)" auto={f.totalAuto} autoCents={auto.totalCents} value={f.total}
          autoHint={auto.totalCents == null ? 'Informe o prazo (meses) para calcular.' : `Automático: recorrente × ${f.termMonths} meses${auto.oneTimeCents || auto.consumptionCents ? ' + venda e consumo (uma vez)' : ''}.`} onManual={(total) => onChange({ total, totalAuto: false })} onAuto={() => onChange({ totalAuto: true, total: '' })} />
        <FormField label="Dia de faturamento" htmlFor="cf-bday"><Input id="cf-bday" inputMode="numeric" value={f.billingDay} onChange={(e) => onChange({ billingDay: e.target.value.replace(/\D/g, '').slice(0, 2) })} /></FormField>
        <FormField label="Condições de faturamento" htmlFor="cf-bterms" className="sm:col-span-2 lg:col-span-3"><Textarea id="cf-bterms" className="min-h-[60px]" value={f.billingTerms} onChange={(e) => onChange({ billingTerms: e.target.value })} placeholder="Ex.: fatura mensal, vencimento em 30 dias, medição até o dia 5" /></FormField>
      </Fieldset>

      <Fieldset title="Reajuste" hint="Regra própria deste contrato. Reajuste é diferente de repactuação e revisão.">
        <FormField label="Índice" htmlFor="cf-idx"><Input id="cf-idx" disabled={lockIf(initial.adjustmentIndex)} value={f.adjustmentIndex} onChange={(e) => onChange({ adjustmentIndex: e.target.value })} placeholder="IPCA, IGP-M, IST..." /></FormField>
        <FormField label="Data-base" htmlFor="cf-base"><Input id="cf-base" disabled={lockIf(initial.adjustmentBaseDate)} type="date" value={f.adjustmentBaseDate} onChange={(e) => onChange({ adjustmentBaseDate: e.target.value })} /></FormField>
        <FormField label="Regra" htmlFor="cf-rule" className="sm:col-span-2 lg:col-span-1"><Input id="cf-rule" disabled={lockIf(initial.adjustmentRule)} value={f.adjustmentRule} onChange={(e) => onChange({ adjustmentRule: e.target.value })} placeholder="Ex.: anual, 12 meses da proposta" /></FormField>
        <FormField label="Cláusula de renovação" htmlFor="cf-renewal-clause" className="sm:col-span-2 lg:col-span-3" hint="Texto da cláusula do contrato. Vira a variável {{contrato.clausula_renovacao}} dos ofícios"><Textarea id="cf-renewal-clause" disabled={lockIf(initial.renewalClause)} rows={3} maxLength={4000} value={f.renewalClause} onChange={(e) => onChange({ renewalClause: e.target.value })} placeholder="Ex.: Cláusula Sexta – O presente contrato poderá ser prorrogado por iguais e sucessivos períodos, até o limite de 120 meses, nos termos do art. 107 da Lei nº 14.133/2021." /></FormField>
      </Fieldset>

      <Fieldset title="Responsáveis">
        <FormField label="Filial do contrato" htmlFor="cf-branch" hint="Emitente dos ofícios (no timbrado dela)"><Select id="cf-branch" value={f.branchId} onChange={(e) => onChange({ branchId: e.target.value })}><option value="">{f.branchId ? 'Sem filial' : 'Herda da negociação'}</option>{(lookups.data?.branches ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></FormField>
        {u('cf-owner', 'Responsável comercial', 'commercialOwnerId', true)}
        {u('cf-ops', 'Responsável operacional', 'operationalOwnerId')}
        {u('cf-csm', 'Sucesso do Cliente (CSM)', 'csmId')}
        {u('cf-adm', 'Responsável administrativo (Playbook)', 'adminOwnerId')}
        <FormField label="Próxima ação" htmlFor="cf-next" className="sm:col-span-2"><Input id="cf-next" value={f.nextAction} onChange={(e) => onChange({ nextAction: e.target.value })} /></FormField>
        <FormField label="Data da próxima ação" htmlFor="cf-next-at"><Input id="cf-next-at" type="date" value={f.nextActionAt} onChange={(e) => onChange({ nextActionAt: e.target.value })} /></FormField>
      </Fieldset>

      <fieldset className="rounded-md border border-line p-4">
        <legend className="px-1 text-md font-bold text-ink">Seguro/garantia</legend>
        <label className="mb-3 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.hasGuarantee} onChange={(e) => onChange({ hasGuarantee: e.target.checked })} />Este contrato tem garantia</label>
        {f.hasGuarantee && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <FormField label="Modalidade" htmlFor="cf-gtype"><Input id="cf-gtype" value={f.gType} onChange={(e) => onChange({ gType: e.target.value })} placeholder="Seguro-garantia, caução, fiança" /></FormField>
            <FormField label="Valor (R$)" htmlFor="cf-gamount"><Input id="cf-gamount" inputMode="decimal" value={f.gAmount} onChange={(e) => onChange({ gAmount: e.target.value })} /></FormField>
            <FormField label="Seguradora/banco" htmlFor="cf-gins"><Input id="cf-gins" value={f.gInsurer} onChange={(e) => onChange({ gInsurer: e.target.value })} /></FormField>
            <FormField label="Apólice/número" htmlFor="cf-gpol"><Input id="cf-gpol" value={f.gPolicy} onChange={(e) => onChange({ gPolicy: e.target.value })} /></FormField>
            <FormField label="Vencimento" htmlFor="cf-gexp"><Input id="cf-gexp" type="date" value={f.gExpires} onChange={(e) => onChange({ gExpires: e.target.value })} /></FormField>
            <FormField label="Renovação da garantia" htmlFor="cf-gren"><Input id="cf-gren" type="date" value={f.gRenewal} onChange={(e) => onChange({ gRenewal: e.target.value })} /></FormField>
          </div>
        )}
      </fieldset>

      <fieldset className="rounded-md border border-line p-4">
        <legend className="px-1 text-md font-bold text-ink">Envio de relatórios</legend>
        <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {([['rTechnical', 'Necessário relatório técnico?', 'Relatório técnico mensal do serviço (disponibilidade, chamados, desempenho).'], ['rMeasurement', 'Necessário relatório de medição?', 'Relatório de medição mensal (quantidades executadas para atesto e faturamento).']] as const).map(([k, label, hint]) => (
            <label key={k} className={`flex cursor-pointer items-start gap-2 border px-3 py-2 text-sm ${f[k] ? 'border-primary bg-primary-soft' : 'border-line'}`}>
              <input type="checkbox" className="mt-0.5 accent-primary" checked={f[k]} onChange={(e) => onChange({ [k]: e.target.checked, hasReport: e.target.checked || (k === 'rTechnical' ? f.rMeasurement : f.rTechnical) })} />
              <span><span className="block font-semibold text-ink">{label}</span><span className="block text-xs text-muted">{hint}</span></span>
            </label>
          ))}
        </div>
        {f.rTechnical || f.rMeasurement ? (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <FormField label="Setor responsável pelo envio" htmlFor="cf-rsector" required>
                <Select id="cf-rsector" value={f.rSector} onChange={(e) => onChange({ rSector: e.target.value })}><option value="">Escolha o setor</option>{sectorList.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
              </FormField>
              <FormField label="Responsável por validar" htmlFor="cf-rval" required>
                <Select id="cf-rval" value={f.rValidator} onChange={(e) => onChange({ rValidator: e.target.value })}><option value="">Escolha a pessoa</option>{users.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
              </FormField>
              <FormField label="Prazo de envio mensal (dia)" htmlFor="cf-rday" required hint="Dia do mês. Em meses mais curtos vale o último dia.">
                <Input id="cf-rday" inputMode="numeric" placeholder="ex.: 10" value={f.rDueDay} onChange={(e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 2); onChange({ rDueDay: d && Number(d) > 31 ? '31' : d }); }} />
              </FormField>
              <FormField label="Alertar quantos dias antes" htmlFor="cf-ralert" hint="Em branco: sem lembrete antes do prazo.">
                <Input id="cf-ralert" inputMode="numeric" placeholder="em aberto" value={f.rAlertDays} onChange={(e) => onChange({ rAlertDays: e.target.value.replace(/\D/g, '').slice(0, 2) })} />
              </FormField>
            </div>
            <p className="mt-2 text-xs text-muted">Ao salvar, o setor e quem valida recebem o aviso de que {f.rTechnical && f.rMeasurement ? 'os relatórios técnico e de medição entraram' : f.rMeasurement ? 'o relatório de medição entrou' : 'o relatório técnico entrou'} na rotina; depois, o lembrete chega antes de cada prazo. As mensagens (e-mail, WhatsApp e GLPI) são os modelos de Configurações → Comunicação de contratos → Relatório mensal.</p>
          </>
        ) : <p className="text-xs text-muted">Sem relatório técnico nem de medição: o contrato segue para salvar.</p>}
      </fieldset>

      {f.kind === 'publico' && (
        <Fieldset title="Contrato público" hint="Notas de empenho e dotação orçamentária são lançadas no Controle de Empenhos do contrato, uma ou várias por contrato.">
          <FormField label="Órgão contratante" htmlFor="cf-agency" required hint={accountName && f.agency === accountName ? 'Preenchido com a conta (cliente público).' : undefined}><Input id="cf-agency" value={f.agency} onChange={(e) => onChange({ agency: e.target.value })} /></FormField>
          <FormField label="Processo administrativo" htmlFor="cf-proc"><Input id="cf-proc" value={f.processNumber} onChange={(e) => onChange({ processNumber: e.target.value })} /></FormField>
          <FormField label="Modalidade" htmlFor="cf-mod"><Input id="cf-mod" value={f.modality} onChange={(e) => onChange({ modality: e.target.value })} placeholder="Pregão eletrônico, dispensa..." /></FormField>
        </Fieldset>
      )}

      <fieldset disabled={lock} className={`rounded-md border border-line p-4 ${lock ? 'bg-surface-2/60' : ''}`}>
        <legend className="px-1 text-md font-bold text-ink">Condições específicas</legend>
        <Textarea aria-label="Condições específicas" className="min-h-[80px]" value={f.specialConditions} onChange={(e) => onChange({ specialConditions: e.target.value })} placeholder="SLA, multas, cláusulas de rescisão, exigências do edital..." />
      </fieldset>

      {editing && validated && (
        <FormField label="Motivo da alteração" htmlFor="cf-reason" required hint="Mudou ativação, faturamento, endereços, relatório, garantia ou Zenith: gera uma nova versão e a anterior fica no histórico.">
          <Input id="cf-reason" value={f.reason} onChange={(e) => onChange({ reason: e.target.value })} placeholder="Ex.: correção do dia de faturamento" />
        </FormField>
      )}
    </div>
  );
}
