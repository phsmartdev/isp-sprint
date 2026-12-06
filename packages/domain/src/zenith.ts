/**
 * Integração Zenith (modelagem de contrato e cadastro de cliente). Regras puras: campos que o Zenith pede e que o
 * BKT RevOps ainda não tinha ficam no contrato como "cadastro Zenith" (obrigatórios); o resto sai do CRM.
 * O envio depende da API do Zenith (ainda não recebida): aqui só se monta e confere o que seria enviado.
 */
/** Serviço do contrato: só Telecom vai para o Zenith. */
export const CONTRACT_SERVICE_TYPES = ['telecom', 'outro'] as const;
export type ContractServiceType = (typeof CONTRACT_SERVICE_TYPES)[number];
/** Rótulos (inclui valores antigos, que valem como outros serviços: versões de contrato não são reescritas). */
export const CONTRACT_SERVICE_LABELS: Record<ContractServiceType, string> & Record<string, string> = { telecom: 'Serviços de telecom', outro: 'Outros serviços', cloud: 'Outros serviços (cloud)', energia: 'Outros serviços (energia)', cidades_inteligentes: 'Outros serviços (cidades inteligentes)' };
export const needsZenith = (t: string | null | undefined) => t === 'telecom';

export const ZENITH_MODALITIES = ['convencional', 'pseudowire_p2p'] as const;
export type ZenithModality = (typeof ZENITH_MODALITIES)[number];
export const ZENITH_MODALITY_LABELS: Record<ZenithModality, string> = { convencional: 'Circuitos convencionais', pseudowire_p2p: 'Enlaces Pseudowire P2P' };
export const ZENITH_MODALITY_HINTS: Record<ZenithModality, string> = {
  convencional: 'MPLS, Internet (CDI), AntiDDoS e Satelital. Tem gestão de saldos, IP público e rede gerenciada.',
  pseudowire_p2p: 'Transporte ponto a ponto entre dois ou mais locais. Sem controle de saldo e sem IP público.',
};
/** Empresa detentora do contrato = filial que vendeu (Configurações → Filiais), já preenchida pela oportunidade. */
/** Rótulo do tipo NENHUM (valor antigo gravado nos contratos antes de os tipos virem do Zenith). */
export const ZENITH_NO_SLA = 'Nenhum SLA definido';

/** Prazos em horas que cada tipo de SLA do Zenith pede (campos sla_*_horas da API de contratos). */
export const ZENITH_SLA_HOURS = {
  capital: { label: 'Atendimento na capital (horas)', field: 'sla_regiao_capital_horas' },
  interior: { label: 'Atendimento no interior (horas)', field: 'sla_regiao_interior_horas' },
  unico: { label: 'Prazo de atendimento (horas)', field: 'sla_tempo_unico_horas' },
  critico: { label: 'Chamado crítico (horas)', field: 'sla_criticidade_critico_horas' },
  urgente: { label: 'Chamado urgente (horas)', field: 'sla_criticidade_urgente_horas' },
  normal: { label: 'Chamado normal (horas)', field: 'sla_criticidade_normal_horas' },
} as const;
export type ZenithSlaHourKey = keyof typeof ZENITH_SLA_HOURS;
export const ZENITH_SLA_HOUR_KEYS = Object.keys(ZENITH_SLA_HOURS) as ZenithSlaHourKey[];
const SLA_HOURS_BY_TYPE: Record<string, ZenithSlaHourKey[]> = { NENHUM: [], REGIAO: ['capital', 'interior'], TEMPO: ['unico'], CRITICIDADE: ['critico', 'urgente', 'normal'] };
/** Prazos pedidos pelo tipo (código do Zenith). Tipo novo do Zenith, sem mapeamento aqui: nenhum prazo. */
export const zenithSlaHourKeys = (code: string | null | undefined): ZenithSlaHourKey[] => SLA_HOURS_BY_TYPE[code ?? ''] ?? [];

/** Tipo de SLA como o Zenith lista (choices de tipo_sla em OPTIONS /api/contratos/). */
export type ZenithSlaOption = { value: string; label: string };
/** Usada quando o Zenith não responde (os 4 tipos da API em 06/12/2026). */
export const ZENITH_SLA_FALLBACK: ZenithSlaOption[] = [
  { value: 'NENHUM', label: ZENITH_NO_SLA }, { value: 'REGIAO', label: 'Por região (capital e interior)' },
  { value: 'TEMPO', label: 'Por tempo único' }, { value: 'CRITICIDADE', label: 'Por criticidade' },
];
/** Rótulo de um tipo para a tela (pela lista do Zenith, se houver). */
export function zenithSlaLabel(t: string | null | undefined, options: ZenithSlaOption[] = ZENITH_SLA_FALLBACK): string | null {
  if (!t?.trim()) return null;
  const code = zenithSlaCode(t);
  return (code && (options.find((o) => o.value === code) ?? ZENITH_SLA_FALLBACK.find((o) => o.value === code))?.label) || t;
}

export type ZenithContact = { name: string; email: string | null; phone: string | null };
export type ZenithContract = {
  modality: ZenithModality;
  holderCompany: string;
  alias: string;
  /** Só circuitos convencionais (null no P2P). */
  managedNetwork: boolean | null;
  publicIp: boolean | null;
  unlimitedBalance: boolean;
  cdiUnits: number | null;
  cdmUnits: number | null;
  /** Código do tipo de SLA no Zenith (NENHUM, REGIAO, TEMPO, CRITICIDADE…). Contratos antigos podem ter o nome livre. */
  slaType: string;
  /** Prazos em horas do tipo escolhido (só os de zenithSlaHourKeys(slaType)). */
  slaHours?: Partial<Record<ZenithSlaHourKey, number | null>>;
  /** Metas digitadas no cadastro; ao salvar viram as metas de SLA do contrato (as mesmas da aba Execução). */
  availabilityPct: number | null;
  packetLossPct: number | null;
  techContact: ZenithContact;
  adminContact: ZenithContact;
};
/** slaTypes vêm do Zenith (slaSource 'zenith') ou, se ele não responder, da lista padrão. */
export type ZenithLists = { holders: string[]; slaTypes: ZenithSlaOption[]; slaSource: 'zenith' | 'padrao' };
export const DEFAULT_ZENITH_LISTS: ZenithLists = { holders: [], slaTypes: ZENITH_SLA_FALLBACK, slaSource: 'padrao' };

export const EMPTY_ZENITH: ZenithContract = {
  modality: 'convencional', holderCompany: '', alias: '', managedNetwork: null, publicIp: null, unlimitedBalance: false, cdiUnits: null, cdmUnits: null,
  slaType: '', slaHours: {}, availabilityPct: null, packetLossPct: null, techContact: { name: '', email: null, phone: null }, adminContact: { name: '', email: null, phone: null },
};

/** "Nenhum SLA definido" (NENHUM) dispensa prazos, disponibilidade e perda de pacote. */
export const slaDefined = (t: string | null | undefined) => !!t?.trim() && zenithSlaCode(t) !== 'NENHUM';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isUnits = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 1_000_000;

/** Pendências do cadastro Zenith no contrato (vazio = completo). No P2P não há saldo, IP público nem rede gerenciada. */
export function zenithErrors(z: Partial<ZenithContract> | null | undefined): { path: string; message: string }[] {
  const e: { path: string; message: string }[] = [];
  const add = (path: string, message: string) => e.push({ path, message });
  if (!z) return [{ path: 'zenith', message: 'Preencha o cadastro Zenith' }];
  if (!z.modality || !ZENITH_MODALITIES.includes(z.modality)) add('modality', 'Modalidade do contrato');
  if (!z.holderCompany?.trim()) add('holderCompany', 'Empresa detentora do contrato');
  if (!z.alias?.trim()) add('alias', 'Alias (apelido)');
  if (z.modality === 'convencional') {
    if (typeof z.managedNetwork !== 'boolean') add('managedNetwork', 'Contrato de rede gerenciada (sim ou não)');
    if (typeof z.publicIp !== 'boolean') add('publicIp', 'Possuirá IP público (sim ou não)');
    if (!z.unlimitedBalance) {
      if (!isUnits(z.cdiUnits)) add('cdiUnits', 'Saldo de unidades Internet (CDI)');
      if (!isUnits(z.cdmUnits)) add('cdmUnits', 'Saldo de unidades MPLS (CDM)');
    }
  }
  if (!z.slaType?.trim()) add('slaType', 'Tipo de SLA');
  else if (!zenithSlaCode(z.slaType)) add('slaType', `Tipo de SLA do Zenith ("${z.slaType}" não existe lá: escolha de novo)`);
  else if (slaDefined(z.slaType)) {
    const hours = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 10_000;
    for (const k of zenithSlaHourKeys(zenithSlaCode(z.slaType))) if (!hours(z.slaHours?.[k])) add(`slaHours.${k}`, `SLA: ${ZENITH_SLA_HOURS[k].label}`);
    const pct = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
    if (!pct(z.availabilityPct)) add('availabilityPct', 'Disponibilidade mensal mínima (%)');
    if (!pct(z.packetLossPct)) add('packetLossPct', 'Perda de pacote máxima admitida (%)');
  }
  for (const [k, label] of [['techContact', 'técnico'], ['adminContact', 'administrativo']] as const) {
    const c = z[k];
    if (!c?.name?.trim()) add(`${k}.name`, `Nome do contato ${label}`);
    if (c?.email && !EMAIL.test(c.email)) add(`${k}.email`, `E-mail do contato ${label} inválido`);
  }
  return e;
}

/** Normaliza para gravar: P2P não guarda saldo, IP nem rede gerenciada; ilimitado não guarda unidades. */
export function normalizeZenith(z: ZenithContract): ZenithContract {
  const t = (s: string) => s.trim();
  const c = (x: ZenithContact): ZenithContact => ({ name: t(x.name), email: x.email?.trim() || null, phone: x.phone?.trim() || null });
  const p2p = z.modality === 'pseudowire_p2p';
  return {
    ...z, holderCompany: t(z.holderCompany), alias: t(z.alias), slaType: zenithSlaCode(z.slaType) ?? t(z.slaType),
    slaHours: Object.fromEntries(zenithSlaHourKeys(zenithSlaCode(z.slaType)).map((k) => [k, z.slaHours?.[k] ?? null])),
    managedNetwork: p2p ? null : z.managedNetwork, publicIp: p2p ? null : z.publicIp,
    unlimitedBalance: p2p ? false : z.unlimitedBalance,
    availabilityPct: slaDefined(z.slaType) ? z.availabilityPct ?? null : null, packetLossPct: slaDefined(z.slaType) ? z.packetLossPct ?? null : null,
    cdiUnits: p2p || z.unlimitedBalance ? null : z.cdiUnits, cdmUnits: p2p || z.unlimitedBalance ? null : z.cdmUnits,
    techContact: c(z.techContact), adminContact: c(z.adminContact),
  };
}

export type ZenithSource = 'crm' | 'cadastro_zenith';
export type ZenithField = { group: 'cliente' | 'contrato' | 'sla' | 'contatos'; label: string; value: string | null; source: ZenithSource; from: string; missing: boolean; hint?: string };
export type ZenithInput = {
  client: { name: string; document: string | null; ipc: number | null; subclients: { name: string; document: string | null }[] };
  contract: { number: string | null; zenith: ZenithContract | null };
  /** SLAs vigentes do contrato (aba SLA). */
  slas: { availabilityPct: number | null; packetLossPct: number | null };
  /** Tipos de SLA do Zenith (para o rótulo); sem eles, a lista padrão. */
  slaOptions?: ZenithSlaOption[];
};

const yn = (b: boolean | null | undefined) => (b === true ? 'Sim' : b === false ? 'Não' : null);
const digits = (s: string | null) => (s ?? '').replace(/\D/g, '');

/**
 * Espelho das telas do Zenith (Novo Cliente e Assistente de Modelagem de Contrato), campo a campo, com a origem
 * de cada valor e o que falta. O ICP do Zenith sai do Score IPC da conta (Sucesso do Cliente).
 */
export function zenithFields(i: ZenithInput): { fields: ZenithField[]; missing: string[] } {
  const z = i.contract.zenith;
  const conv = z?.modality !== 'pseudowire_p2p';
  const errs = new Set(zenithErrors(z).map((x) => x.path));
  const f: ZenithField[] = [];
  const crm = (group: ZenithField['group'], label: string, value: string | null, from: string, required = true, hint?: string) => f.push({ group, label, value, source: 'crm', from, missing: required && !value, hint });
  const zen = (group: ZenithField['group'], label: string, value: string | null, path: string) => f.push({ group, label, value, source: 'cadastro_zenith', from: 'Contrato · cadastro Zenith', missing: errs.has(path) || (!z && path !== '') });
  // Novo Cliente
  crm('cliente', 'Nome / razão social', i.client.name || null, 'Conta · nome');
  const doc = digits(i.client.document);
  crm('cliente', 'CNPJ', i.client.document, 'Conta · CPF/CNPJ', true, doc && doc.length !== 14 ? 'O Zenith pede CNPJ (14 dígitos)' : undefined);
  if (doc && doc.length !== 14) f[f.length - 1]!.missing = true;
  crm('cliente', 'ICP (Ideal Customer Profile)', i.client.ipc != null ? String(i.client.ipc) : null, 'Sucesso do Cliente · Score IPC', true, i.client.ipc == null ? 'Avalie o IPC da conta em Sucesso do Cliente' : undefined);
  crm('cliente', 'Subclientes', i.client.subclients.length ? i.client.subclients.map((s) => s.name).join(', ') : null, 'Conta · relações (matriz de)', false);
  // Modelagem do contrato
  zen('contrato', 'Modalidade', z ? ZENITH_MODALITY_LABELS[z.modality] : null, 'modality');
  crm('contrato', 'Cliente vinculado', i.client.name || null, 'Contrato · cliente');
  crm('contrato', 'Empresa detentora do contrato', z?.holderCompany || null, 'Oportunidade · filial');
  crm('contrato', 'Número do contrato', i.contract.number, 'Contrato · número');
  zen('contrato', 'Alias / apelido', z?.alias || null, 'alias');
  if (conv) {
    zen('contrato', 'Contrato de rede gerenciada', yn(z?.managedNetwork), 'managedNetwork');
    zen('contrato', 'Possuirá IP público', yn(z?.publicIp), 'publicIp');
    if (z?.unlimitedBalance) zen('contrato', 'Gestão de saldos', 'Ilimitado', '');
    else {
      zen('contrato', 'Saldo Internet (CDI)', z?.cdiUnits != null ? String(z.cdiUnits) : null, 'cdiUnits');
      zen('contrato', 'Saldo MPLS (CDM)', z?.cdmUnits != null ? String(z.cdmUnits) : null, 'cdmUnits');
    }
  }
  zen('sla', 'Tipo de SLA', zenithSlaLabel(z?.slaType, i.slaOptions), 'slaType');
  if (slaDefined(z?.slaType)) {
    for (const k of zenithSlaHourKeys(zenithSlaCode(z?.slaType))) zen('sla', ZENITH_SLA_HOURS[k].label, z?.slaHours?.[k] != null ? String(z.slaHours[k]) : null, `slaHours.${k}`);
    // metas de SLA do contrato (gravadas a partir do cadastro ou ajustadas na aba Execução)
    const av = i.slas.availabilityPct ?? z?.availabilityPct ?? null, pl = i.slas.packetLossPct ?? z?.packetLossPct ?? null;
    crm('sla', 'Disponibilidade mensal mínima (%)', av != null ? String(av) : null, 'Contrato · metas de SLA');
    crm('sla', 'Perda de pacote máxima admitida (%)', pl != null ? String(pl) : null, 'Contrato · metas de SLA');
  }
  const contact = (k: 'techContact' | 'adminContact', label: string) => {
    const c = z?.[k];
    zen('contatos', `Contato ${label} · nome`, c?.name || null, `${k}.name`);
    f.push({ group: 'contatos', label: `Contato ${label} · e-mail`, value: c?.email ?? null, source: 'cadastro_zenith', from: 'Contrato · cadastro Zenith', missing: errs.has(`${k}.email`) });
    f.push({ group: 'contatos', label: `Contato ${label} · telefone`, value: c?.phone ?? null, source: 'cadastro_zenith', from: 'Contrato · cadastro Zenith', missing: false });
  };
  contact('techContact', 'técnico');
  contact('adminContact', 'administrativo');
  return { fields: f, missing: f.filter((x) => x.missing).map((x) => x.label) };
}

// ------------------------------------------------------------------ envio pela API do Zenith (OpenAPI 2.16.0)

/** O Zenith pede o número no formato "Número/Ano" (ex.: 1017/2025). Sem barra, completa com o ano do início. */
export function zenithContractNumber(number: string | null | undefined, startAt: string | null | undefined): string | null {
  const n = (number ?? '').trim();
  if (!n) return null;
  const m = /^(\d+)\s*[/-]\s*(\d{4})$/.exec(n);
  if (m) return `${Number(m[1])}/${m[2]}`;
  const digitsOnly = n.replace(/\D/g, '');
  const year = (startAt ?? '').slice(0, 4);
  if (digitsOnly && /^\d{4}$/.test(year)) return `${Number(digitsOnly)}/${year}`;
  return n.slice(0, 20);
}

/** Código do tipo de SLA no Zenith a partir do valor gravado (código ou nome antigo); null = sem equivalente. Vazio conta como NENHUM. */
export function zenithSlaCode(t: string | null | undefined): string | null {
  const raw = (t ?? '').trim();
  if (!raw) return 'NENHUM';
  if (/^[A-Z][A-Z_]*$/.test(raw)) return raw; // código do Zenith (inclui tipos novos que ele venha a ter)
  const n = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (n === ZENITH_NO_SLA.toLowerCase() || n.startsWith('nenhum')) return 'NENHUM';
  if (n.includes('regiao')) return 'REGIAO';
  if (n.includes('criticidade')) return 'CRITICIDADE';
  if (n.includes('tempo')) return 'TEMPO';
  return null;
}

/**
 * Corpo do contrato para POST/PATCH /api/contratos/. P2P: sem saldo, sem IP público e sem rede gerenciada.
 * O Zenith (dev, 06/12/2026) recusa o contrato sem tipo_contrato, tipo_sla e contatos, com um 400 que o proxy esconde.
 */
export function zenithContractPayload(z: ZenithContract, a: { number: string; clienteId: number; empresaId: number | null }) {
  const p2p = z.modality === 'pseudowire_p2p';
  const year = Number(a.number.split('/')[1]);
  const unlimited = p2p ? true : z.unlimitedBalance;
  const balances = unlimited ? [] : [
    ...(z.cdiUnits != null ? [{ service_type: 'CDI', quantity: String(z.cdiUnits) }] : []),
    ...(z.cdmUnits != null ? [{ service_type: 'CDM', quantity: String(z.cdmUnits) }] : []),
  ];
  const sla = zenithSlaCode(z.slaType);
  const withGoals = sla !== 'NENHUM';
  // e-mail vazio não vai (o campo é do tipo e-mail no Zenith); telefone vazio vai como "", como nos contratos de lá
  const contact = (c: ZenithContact | null | undefined, k: 'tecnico' | 'administrativo') => ({
    [`contato_${k}_nome`]: (c?.name ?? '').trim().slice(0, 255),
    ...(c?.email?.trim() ? { [`contato_${k}_email`]: c.email.trim().slice(0, 255) } : {}),
    [`contato_${k}_telefone`]: (c?.phone ?? '').trim().slice(0, 50),
  });
  return {
    numero_original: a.number, ano: Number.isFinite(year) ? year : null, alias: z.alias.slice(0, 100) || null,
    tipo_contrato: p2p ? 'P2P' : 'CIRCUITOS',
    saldo_ilimitado: unlimited, is_rede_gerenciada: p2p ? false : !!z.managedNetwork, possui_ip_publico: p2p ? false : !!z.publicIp,
    ...(sla ? { tipo_sla: sla } : {}),
    ...Object.fromEntries(ZENITH_SLA_HOUR_KEYS.map((k) => [ZENITH_SLA_HOURS[k].field, sla && zenithSlaHourKeys(sla).includes(k) ? z.slaHours?.[k] ?? null : null])),
    sla_disponibilidade_minima_pct: withGoals && z.availabilityPct != null ? z.availabilityPct.toFixed(2) : null,
    sla_perda_pacote_max_pct: withGoals && z.packetLossPct != null ? Math.round(z.packetLossPct) : null,
    ...contact(z.techContact, 'tecnico'), ...contact(z.adminContact, 'administrativo'),
    cliente: a.clienteId, empresa_grupo: a.empresaId, balances,
  };
}

/** Dados do cadastro que a API do Zenith não recebe (ou recebe só em parte): ficam no RevOps e são listados na tela. */
export function zenithNotSent(z: ZenithContract | null): string[] {
  if (!z) return [];
  const out: string[] = [];
  const sla = zenithSlaCode(z.slaType);
  if (sla === null) out.push(`Tipo de SLA "${z.slaType}" (sem equivalente no Zenith: escolha um tipo do Zenith no contrato)`);
  if (z.packetLossPct != null && !Number.isInteger(z.packetLossPct) && sla !== 'NENHUM') out.push('Casas decimais da perda de pacote (o Zenith só aceita número inteiro)');
  return out;
}

const normName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Empresa do grupo no Zenith que corresponde à filial: pelo CNPJ ou pelo nome. */
export function matchZenithCompany<T extends { id: number; nome: string; cnpj?: string | null }>(list: T[], holder: { name: string; document?: string | null }): T | null {
  const doc = (holder.document ?? '').replace(/\D/g, '');
  if (doc) { const byDoc = list.find((e) => (e.cnpj ?? '').replace(/\D/g, '') === doc); if (byDoc) return byDoc; }
  const n = normName(holder.name);
  return list.find((e) => normName(e.nome) === n) ?? list.find((e) => n && (normName(e.nome).includes(n) || n.includes(normName(e.nome)))) ?? null;
}
