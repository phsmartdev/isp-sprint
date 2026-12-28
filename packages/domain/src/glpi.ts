/**
 * Chamados no GLPI 11 (API de alto nível, /api.php, OAuth 2.0). Regras puras: situação, validação do chamado,
 * leitura da linha do tempo e do webhook. Rotas conferidas no código-fonte do GLPI 11.0
 * (src/Glpi/Api/HL/Controller/ITILController.php e src/Webhook.php).
 */

/** Situação do chamado no GLPI (Ticket::getAllStatusArray). */
import { DATE_TEMPLATE_VARIABLES } from './dateVars';
export const GLPI_STATUS_LABELS: Record<number, string> = {
  1: 'Novo', 2: 'Em atendimento (atribuído)', 3: 'Em atendimento (planejado)', 4: 'Pendente', 5: 'Solucionado', 6: 'Fechado',
};
export const glpiStatusLabel = (n: number | null | undefined) => (n ? GLPI_STATUS_LABELS[n] ?? `Situação ${n}` : '—');
export const glpiOpen = (n: number | null | undefined) => !n || n < 5;

/** Tipo do chamado (Ticket::INCIDENT_TYPE = 1, Ticket::DEMAND_TYPE = 2). */
export const GLPI_TYPES = [1, 2] as const;
export const GLPI_TYPE_LABELS: Record<number, string> = { 1: 'Incidente', 2: 'Requisição' };
export const GLPI_URGENCY_LABELS: Record<number, string> = { 1: 'Muito baixa', 2: 'Baixa', 3: 'Média', 4: 'Alta', 5: 'Muito alta' };

/** Itens da linha do tempo que trazemos de volta. */
export const GLPI_TIMELINE_KINDS = ['Followup', 'Task', 'Solution', 'Document', 'Validation'] as const;
export type GlpiTimelineKind = (typeof GLPI_TIMELINE_KINDS)[number] | 'Status';
export const GLPI_KIND_LABELS: Record<GlpiTimelineKind, string> = {
  Followup: 'Acompanhamento', Task: 'Tarefa', Solution: 'Solução', Document: 'Documento', Validation: 'Validação', Status: 'Situação',
};

export type GlpiTicketInput = { entityId: number | null; title: string; content: string; type: number; urgency: number; categoryId?: number | null; groupId?: number | null };
export function glpiTicketErrors(t: GlpiTicketInput) {
  const e: { path: string; message: string }[] = [];
  if (t.entityId == null || !Number.isInteger(t.entityId) || t.entityId < 0) e.push({ path: 'entityId', message: 'Escolha a entidade do cliente no GLPI.' });
  if (t.title.trim().length < 5) e.push({ path: 'title', message: 'Título com pelo menos 5 caracteres.' });
  if (t.content.trim().length < 10) e.push({ path: 'content', message: 'Descreva o pedido (mínimo de 10 caracteres).' });
  if (!(GLPI_TYPES as readonly number[]).includes(t.type)) e.push({ path: 'type', message: 'Tipo inválido.' });
  if (!Number.isInteger(t.urgency) || t.urgency < 1 || t.urgency > 5) e.push({ path: 'urgency', message: 'Urgência de 1 a 5.' });
  return e;
}

/** HTML do GLPI → texto legível (sem marcação), para mostrar e guardar no histórico. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  return html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Descrição do chamado (campo content do GLPI) em texto. O GLPI às vezes devolve o HTML com as marcas codificadas
 * (&lt;p&gt;...): decodifica antes. Imagens coladas viram "[imagem]".
 */
export function glpiContentText(raw: string | null | undefined, max = 4000): string {
  if (!raw) return '';
  let html = raw;
  if (/&lt;\/?[a-z][^&]*&gt;/i.test(html)) html = html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
  html = html.replace(/<img[^>]*>/gi, '[imagem]');
  const t = htmlToText(html).replace(/\r/g, '').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Até quantos caracteres da descrição do chamado vão no WhatsApp (o resto fica no link do GLPI). */
export const GLPI_WA_DETAILS_MAX = 1000;
/** Descrição para o WhatsApp: cortada em GLPI_WA_DETAILS_MAX, avisando que continua no GLPI. */
export function glpiWaDetails(text: string | null | undefined, max = GLPI_WA_DETAILS_MAX): string {
  const t = (text ?? '').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}… _(continua no GLPI)_` : t;
}

/** Texto digitado no CRM → HTML simples para o GLPI (escapa e quebra linhas). */
/**
 * Cabeçalhos que identificam, no GLPI, o que foi enviado pela integração e quem do comercial fez (pedidos do Paulo, 23/10).
 * No GLPI tudo fica em nome do usuário de integração; o nome real vai no cabeçalho.
 */
export const glpiTicketHeader = (name: string) => `Ticket gerado a partir do RevOps por ${name}:`;
export const glpiReplyHeader = (name: string) => `Resposta enviada pelo RevOps por ${name}:`;
export const glpiValidationHeader = (approved: boolean, name: string) => `${approved ? 'Aprovado' : 'Recusado'} no RevOps por ${name}`;
const escHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Corpo enviado ao GLPI: cabeçalho em destaque e, abaixo, o texto escrito na ferramenta. */
export const glpiBody = (header: string, text: string) => `<p><strong>${escHtml(header)}</strong></p>${text.trim() ? textToHtml(text) : ''}`;

export function textToHtml(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return esc.split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
}

type Ref = { id?: number | null; name?: string | null } | null | undefined;
export type GlpiTimelineEntry = { kind: GlpiTimelineKind; externalId: string; author: string | null; text: string; isPrivate: boolean; occurredAt: string | null; validationId?: number; validationStatus?: number };

/** Validação (aprovação) do GLPI 11: status 1 nenhuma, 2 aguardando, 3 aceita, 4 recusada (esquema TicketValidation da API). */
export const GLPI_VALIDATION_LABELS: Record<number, string> = { 1: 'Sem aprovação', 2: 'Aguardando aprovação', 3: 'Aprovada', 4: 'Recusada' };
export const GLPI_VALIDATION_DECISIONS = ['aprovar', 'recusar'] as const;
export type GlpiValidationDecision = (typeof GLPI_VALIDATION_DECISIONS)[number];
/** Recusar exige motivo (o GLPI também pede); aprovar aceita comentário opcional. */
export function glpiValidationError(decision: GlpiValidationDecision, comment: string | null | undefined): string | null {
  if (decision === 'recusar' && (comment ?? '').trim().length < 5) return 'Diga o motivo da recusa (mínimo de 5 caracteres).';
  return null;
}
/** Situação atual de cada validação = a última leitura dela (cada mudança de situação vira um registro novo). */
export function pendingValidations<T extends { validationId?: number | null; validationStatus?: number | null; occurredAt: string }>(events: T[]): T[] {
  const last = new Map<number, T>();
  for (const e of events) if (e.validationId != null) { const cur = last.get(e.validationId); if (!cur || cur.occurredAt <= e.occurredAt) last.set(e.validationId, e); }
  return [...last.values()].filter((e) => e.validationStatus === 2);
}

const refName = (r: Ref) => (r && typeof r === 'object' ? (r.name ?? null) : null);

/** Normaliza a resposta de GET /Assistance/Ticket/{id}/Timeline ([{ type, item }]). Itens desconhecidos são ignorados. */
export function parseTimeline(raw: unknown): GlpiTimelineEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: GlpiTimelineEntry[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const type = (row as { type?: unknown }).type;
    const item = (row as { item?: unknown }).item as Record<string, unknown> | undefined;
    if (typeof type !== 'string' || !(GLPI_TIMELINE_KINDS as readonly string[]).includes(type) || !item || item.id == null) continue;
    const kind = type as GlpiTimelineKind;
    if (kind === 'Validation') {
      const st = typeof item.status === 'number' ? item.status : Number(item.status ?? 0);
      const decided = st === 3 || st === 4;
      const comment = htmlToText(String((decided ? item.approval_comment : item.submission_comment) ?? ''));
      const who = decided ? refName(item.approver as Ref) : refName(item.requester as Ref);
      const at = (decided ? item.approval_date ?? item.date_mod : item.submission_date ?? item.date_creation) as string | null;
      // a validação muda de situação no mesmo item: cada situação vira um registro (append-only) com id próprio
      out.push({ kind, externalId: `Validation:${item.id}:${st}`, author: who, text: comment.slice(0, 20_000), isPrivate: false, occurredAt: at ?? null, validationId: Number(item.id), validationStatus: st });
      continue;
    }
    const text = kind === 'Document' ? String(item.filename ?? item.name ?? 'Documento anexado') : htmlToText(String(item.content ?? item.comment ?? ''));
    const author = refName(item.user as Ref) ?? refName(item.user_tech as Ref) ?? refName(item.user_editor as Ref);
    const at = (item.date ?? item.date_creation ?? item.date_mod ?? null) as string | null;
    out.push({ kind, externalId: `${kind}:${item.id}`, author, text: text.slice(0, 20_000), isPrivate: item.is_private === true || item.is_private === 1, occurredAt: at });
  }
  return out.sort((a, b) => (a.occurredAt ?? '').localeCompare(b.occurredAt ?? ''));
}

/**
 * Webhook do GLPI (corpo padrão: { event, item, parent_item? }). Devolve o id do chamado afetado,
 * seja o próprio chamado, seja um item da linha do tempo dele (acompanhamento, solução, tarefa, validação).
 * Acompanhamento e solução de mudança/problema (itemtype ≠ Ticket) são ignorados.
 */
export function webhookTicketId(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as { item?: Record<string, unknown> };
  const it = p.item ?? {};
  const num = (v: unknown) => (typeof v === 'number' && v > 0 ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);
  if ('itemtype' in it) return it.itemtype === 'Ticket' ? num(it.items_id) : null;
  if (num(it.tickets_id)) return num(it.tickets_id);
  if (it.status && typeof it.status === 'object' && num(it.id)) return num(it.id); // o próprio chamado
  return null;
}

/** Endereço do chamado na interface do GLPI. */
export const glpiTicketUrl = (baseUrl: string, id: number) => `${baseUrl.replace(/\/+$/, '')}/front/ticket.form.php?id=${id}`;

// ------------------------------------------------------------------ modelos de chamado e anexos (06/12/2026)
/** Variáveis dos modelos de chamado. As de pagamento vêm do lançamento do orçamento e do título (conta a pagar). */
export const GLPI_TEMPLATE_VARS: { key: string; label: string; purpose: 'pagamento' | 'geral' }[] = [
  { key: 'solicitante', label: 'Quem abre o chamado', purpose: 'geral' },
  ...DATE_TEMPLATE_VARIABLES.map((v) => ({ key: v.key, label: `${v.label} (ex.: ${v.example})`, purpose: 'geral' as const })),
  { key: 'conta', label: 'Conta (cliente)', purpose: 'geral' },
  { key: 'oportunidade', label: 'Oportunidade (código e título)', purpose: 'geral' },
  { key: 'lancamento', label: 'Lançamento do orçamento (código)', purpose: 'pagamento' },
  { key: 'descricao', label: 'O que é (descrição do lançamento)', purpose: 'pagamento' },
  { key: 'centro_custo', label: 'Centro de custo', purpose: 'pagamento' },
  { key: 'conta_orcamentaria', label: 'Conta orçamentária', purpose: 'pagamento' },
  { key: 'fornecedor', label: 'Fornecedor', purpose: 'pagamento' },
  { key: 'documento_fornecedor', label: 'CNPJ/CPF do fornecedor', purpose: 'pagamento' },
  { key: 'valor', label: 'Valor a pagar', purpose: 'pagamento' },
  { key: 'vencimento', label: 'Vencimento', purpose: 'pagamento' },
  { key: 'nota_fiscal', label: 'Nota fiscal', purpose: 'pagamento' },
  { key: 'parcela', label: 'Parcela (ex.: 1/3)', purpose: 'pagamento' },
  { key: 'competencia', label: 'Competência', purpose: 'pagamento' },
  { key: 'valor_aprovado', label: 'Valor aprovado no orçamento', purpose: 'pagamento' },
];

/** Troca {{variavel}} pelos valores; variável sem valor vira "—" (nada é inventado) e a lista das que faltaram volta junto. */
export function renderGlpiTemplate(text: string, vars: Record<string, string | null | undefined>): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const out = text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => {
    const v = vars[k];
    if (v == null || String(v).trim() === '') { missing.add(k); return '—'; }
    return String(v);
  });
  return { text: out, missing: [...missing] };
}

/** Modelo padrão de "Pagamento de orçamento" (o admin ajusta categoria, grupo e textos). */
export const DEFAULT_PAYMENT_TEMPLATE = {
  name: 'Pagamento de orçamento',
  purpose: 'pagamento' as const,
  title: 'Pagamento: {{fornecedor}} · {{valor}} · vence {{vencimento}}',
  content: [
    'Solicito o pagamento abaixo, já lançado e aprovado no orçamento.',
    '',
    'Lançamento: {{lancamento}} — {{descricao}}',
    'Centro de custo: {{centro_custo}} · Conta: {{conta_orcamentaria}}',
    'Fornecedor: {{fornecedor}} ({{documento_fornecedor}})',
    'Nota fiscal: {{nota_fiscal}} · Parcela {{parcela}} · Competência {{competencia}}',
    'Valor: {{valor}} · Vencimento: {{vencimento}}',
    '',
    'Documentos (nota fiscal, boleto) em anexo.',
    'Solicitante: {{solicitante}}',
  ].join('\n'),
  type: 2,
  urgency: 3,
  entityMode: 'interno' as const,
};

/** Limites dos anexos enviados ao GLPI pelo RevOps. */
export const GLPI_ATTACHMENT_MAX_FILES = 10;
export const GLPI_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

// ------------------------------------------------------------------ catálogo de serviços do GLPI 11 (formulários nativos)
export type GlpiCatalogQuestion = { id: number; name: string; type: string; typeLabel: string; mandatory: boolean; description: string | null; options: string[] };
export type GlpiCatalogForm = { id: number; name: string; description: string | null; active: boolean; draft: boolean; categoryId: number | null; entityId: number | null; recursive: boolean; sections: { id: number; name: string; questions: GlpiCatalogQuestion[] }[]; destinations: { id: number; name: string; itemtype: string }[] };
export type GlpiCatalogCategory = { id: number; name: string; parentId: number | null; path: string; description: string | null };
export type GlpiCatalog = { categories: GlpiCatalogCategory[]; forms: GlpiCatalogForm[] };

const QUESTION_TYPE_LABELS: Record<string, string> = {
  ShortText: 'Texto curto', LongText: 'Texto longo', Email: 'E-mail', Number: 'Número', DateTime: 'Data e hora', Radio: 'Escolha única', Checkbox: 'Múltipla escolha',
  Dropdown: 'Lista', ItemDropdown: 'Lista do GLPI', Item: 'Item do GLPI', File: 'Arquivo', Actor: 'Pessoa/grupo', Requester: 'Solicitante', Observer: 'Observador', Assignee: 'Atribuído a',
  RequestType: 'Tipo (incidente/requisição)', Urgency: 'Urgência', UserDevice: 'Equipamento do usuário',
};
const num = (v: unknown) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (v == null ? null : String(v).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || null);
const bool = (v: unknown) => v === true || v === 1 || v === '1';
/** "Glpi\Form\QuestionType\QuestionTypeShortText" → "ShortText" */
const qType = (v: unknown) => String(v ?? '').split('\\').pop()!.replace(/^QuestionType/, '');
/** Opções de lista/escolha guardadas em extra_data (JSON com "options": {id: texto}). */
function qOptions(extra: unknown): string[] {
  let x: unknown = extra;
  if (typeof x === 'string') { try { x = JSON.parse(x); } catch { return []; } }
  const o = (x as { options?: unknown } | null)?.options;
  if (Array.isArray(o)) return o.map(String);
  if (o && typeof o === 'object') return Object.values(o as Record<string, unknown>).map(String);
  return [];
}

/** Monta o catálogo (categorias em árvore, formulários com seções, perguntas e destinos) a partir dos itens lidos do GLPI. */
export function normalizeGlpiCatalog(d: Partial<Record<'categorias' | 'formularios' | 'secoes' | 'perguntas' | 'destinos', Record<string, unknown>[]>>): GlpiCatalog {
  const cats = (d.categorias ?? []).map((c) => ({ id: num(c.id)!, name: str(c.name) ?? `Categoria ${c.id}`, parentId: num(c.forms_categories_id) || null, description: str(c.description), completename: str(c.completename) }));
  const byId = new Map(cats.map((c) => [c.id, c]));
  const pathOf = (c: (typeof cats)[number], seen = new Set<number>()): string => {
    if (c.completename) return c.completename;
    const p = c.parentId ? byId.get(c.parentId) : undefined;
    if (!p || seen.has(c.id)) return c.name;
    seen.add(c.id);
    return `${pathOf(p, seen)} > ${c.name}`;
  };
  const categories = cats.map((c) => ({ id: c.id, name: c.name, parentId: c.parentId, path: pathOf(c), description: c.description })).sort((a, b) => a.path.localeCompare(b.path, 'pt-BR'));
  const sections = (d.secoes ?? []).map((s) => ({ id: num(s.id)!, formId: num(s.forms_forms_id), name: str(s.name) ?? '', rank: num(s.rank) ?? 0 }));
  const questions = (d.perguntas ?? []).map((q) => ({ id: num(q.id)!, sectionId: num(q.forms_sections_id), name: str(q.name) ?? '', type: qType(q.type), mandatory: bool(q.is_mandatory), description: str(q.description), options: qOptions(q.extra_data), rank: (num(q.vertical_rank) ?? 0) * 100 + (num(q.horizontal_rank) ?? 0) }));
  const forms = (d.formularios ?? []).filter((f) => !bool(f.is_deleted)).map((f) => {
    const id = num(f.id)!;
    return {
      id, name: str(f.name) ?? `Formulário ${id}`, description: str(f.description) ?? str(f.header), active: bool(f.is_active), draft: bool(f.is_draft),
      categoryId: num(f.forms_categories_id) || null, entityId: num(f.entities_id), recursive: bool(f.is_recursive),
      sections: sections.filter((s) => s.formId === id).sort((a, b) => a.rank - b.rank).map((s) => ({
        id: s.id, name: s.name,
        questions: questions.filter((q) => q.sectionId === s.id).sort((a, b) => a.rank - b.rank).map(({ sectionId: _s, rank: _r, ...q }) => ({ ...q, typeLabel: QUESTION_TYPE_LABELS[q.type] ?? q.type })),
      })),
      destinations: (d.destinos ?? []).filter((x) => num(x.forms_forms_id) === id).map((x) => ({ id: num(x.id)!, name: str(x.name) ?? '', itemtype: String(x.itemtype ?? '').split('\\').pop()!.replace(/^FormDestination/, '') })),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return { categories, forms };
}
