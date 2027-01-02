/**
 * Corpo da proposta em blocos (páginas geradas sobre a arte de fundo do modelo): títulos numerados, parágrafos
 * formatados, tabela de investimento com colunas escolhidas, duas colunas (dados da empresa e bancários),
 * encerramento, local e data, assinatura, espaço e quebra de página. Modelos sem blocos usam o layout antigo.
 */
import { itemTotal } from './items';

export const BODY_BLOCK_KINDS = ['servicos', 'investimento', 'texto', 'colunas', 'assinatura', 'espaco', 'quebra'] as const;
export type BodyBlockKind = (typeof BODY_BLOCK_KINDS)[number];
export const BODY_BLOCK_LABELS: Record<BodyBlockKind, string> = {
  servicos: 'Serviços propostos (texto e fotos de quem gera)', investimento: 'Tabela de investimento (itens da oportunidade)', texto: 'Título e parágrafo',
  colunas: 'Duas colunas (ex.: dados da empresa e bancários)', assinatura: 'Local, data e assinatura', espaco: 'Espaço', quebra: 'Quebra de página',
};
export type TextAlign = 'left' | 'center' | 'right' | 'justify';
export const TABLE_COLUMN_KEYS = ['item', 'descricao', 'unidade', 'quantidade', 'unitario', 'total'] as const;
export type TableColumnKey = (typeof TABLE_COLUMN_KEYS)[number];
export const TABLE_COLUMN_LABELS: Record<TableColumnKey, string> = { item: 'Item', descricao: 'Descrição', unidade: 'Unidade', quantidade: 'Quantidade', unitario: 'Valor unitário', total: 'Valor total' };
export type TableColumn = { key: TableColumnKey; label: string; width: number; align: 'left' | 'center' | 'right' };

export type BodyBlock =
  | { id: string; kind: 'servicos'; title: string }
  | { id: string; kind: 'investimento'; title: string; columns: TableColumn[]; totalLabel: string; note: string }
  | { id: string; kind: 'texto'; title: string; text: string; align: TextAlign; size: number }
  | { id: string; kind: 'colunas'; title: string; left: string; right: string; size: number }
  | { id: string; kind: 'assinatura'; place: string; signature: boolean }
  | { id: string; kind: 'espaco'; height: number }
  | { id: string; kind: 'quebra' };

/** A cidade da proposta é sempre Aracaju (capa, local e data, assinatura), qualquer que seja a filial (ADR-153). */
export const PROPOSAL_CITY = 'Aracaju';

/** Aparência do corpo: títulos com barra ou numerados, tabela em grade (bordas) ou listrada. */
export type BodyLook = { heading: 'barra' | 'numerado'; headingSize: number; table: 'grade' | 'listrada'; fontSize: number; justify: boolean };
export const DEFAULT_BODY_LOOK: BodyLook = { heading: 'numerado', headingSize: 16, table: 'grade', fontSize: 11, justify: false };
/** Aparência equivalente ao layout antigo (modelos sem blocos continuam iguais). */
export const LEGACY_BODY_LOOK: BodyLook = { heading: 'barra', headingSize: 13, table: 'listrada', fontSize: 10, justify: false };

let seq = 0;
export const bodyId = () => `b${Date.now().toString(36)}${(seq++).toString(36)}`;

export const DEFAULT_TABLE_COLUMNS: TableColumn[] = [
  { key: 'item', label: 'ITEM', width: 7, align: 'center' }, { key: 'descricao', label: 'DESCRIÇÃO', width: 45, align: 'center' },
  { key: 'unidade', label: 'UND', width: 11, align: 'center' }, { key: 'quantidade', label: 'QTD', width: 7, align: 'center' },
  { key: 'unitario', label: 'VALOR UNITÁRIO', width: 15, align: 'center' }, { key: 'total', label: 'VALOR TOTAL', width: 15, align: 'center' },
];
export const DEFAULT_DECLARATION = 'Declaramos que nestes valores estão incluídos todos os custos diretos e indiretos, tributos incidentes, taxa de administração, materiais, serviços, encargos sociais, trabalhistas, seguros, fiscais e comerciais, lucro e impostos (ICMS, ISS, PIS E COFINS) cujas alíquotas são as vigentes na data de composição desta proposta.';

/** Estrutura da proposta comercial padrão (como o documento da BKT). */
export function standardBody(): BodyBlock[] {
  return [
    { id: bodyId(), kind: 'servicos', title: 'SERVIÇOS PROPOSTOS' },
    { id: bodyId(), kind: 'investimento', title: 'COMPOSIÇÃO DO INVESTIMENTO', columns: DEFAULT_TABLE_COLUMNS.map((c) => ({ ...c })), totalLabel: 'VALOR TOTAL', note: `**${DEFAULT_DECLARATION}**` },
    { id: bodyId(), kind: 'texto', title: 'CONDIÇÃO DA PROPOSTA', text: '- Proposta válida por {{proposta.validade_dias}} ({{proposta.validade_extenso}}) dias;', align: 'left', size: 12 },
    {
      id: bodyId(), kind: 'colunas', title: 'DADOS DA PROPOSTA', size: 11.5,
      left: '**{{empresa.razao_social}}**\n**CNPJ:** {{empresa.cnpj}}\n**IE:** {{empresa.ie}}\n\n**Endereço:** {{empresa.endereco}}\n**CEP:** {{empresa.cep}}',
      right: '**Telefone:** {{empresa.telefone}}\n**E-mail:** {{empresa.email}}\n**Dados Bancários:**\n{{banco.nome}}\nAgência {{banco.agencia}}\nConta corrente {{banco.conta}}',
    },
    { id: bodyId(), kind: 'espaco', height: 4 },
    { id: bodyId(), kind: 'texto', title: '', text: 'Ficamos à disposição para eventuais esclarecimentos que se façam necessários.', align: 'center', size: 12.5 },
    { id: bodyId(), kind: 'assinatura', place: '{{cidade}}, {{data_extenso}}', signature: true },
  ];
}

/** Blocos que reproduzem o layout antigo (serviços, investimento listrado e condição). */
export function legacyBody(cfg: { titles: { services: string; investment: string; condition: string }; conditionText: string }): BodyBlock[] {
  return [
    { id: 'l1', kind: 'servicos', title: cfg.titles.services },
    { id: 'l2', kind: 'investimento', title: cfg.titles.investment, totalLabel: 'TOTAL', note: '', columns: [
      { key: 'item', label: 'Item', width: 7, align: 'left' }, { key: 'descricao', label: 'Descrição', width: 43, align: 'left' }, { key: 'unidade', label: 'Und', width: 8, align: 'left' },
      { key: 'quantidade', label: 'Qtd', width: 10, align: 'right' }, { key: 'unitario', label: 'Valor unitário', width: 16, align: 'right' }, { key: 'total', label: 'Valor total', width: 16, align: 'right' }] },
    { id: 'l3', kind: 'texto', title: cfg.titles.condition, text: cfg.conditionText, align: 'left', size: 10 },
  ];
}

const str = (v: unknown, max: number, def = '') => (typeof v === 'string' ? v.slice(0, max) : def);
const num = (v: unknown, min: number, max: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def);
const ALIGNS: TextAlign[] = ['left', 'center', 'right', 'justify'];

/** Valida e limpa os blocos salvos (dados do usuário). Bloco desconhecido é descartado. */
export function normalizeBody(v: unknown): BodyBlock[] | null {
  if (!Array.isArray(v)) return null;
  const out: BodyBlock[] = [];
  for (const raw of v.slice(0, 60)) {
    if (!raw || typeof raw !== 'object') continue;
    const b = raw as Record<string, unknown>;
    const id = str(b.id, 40) || bodyId();
    switch (b.kind) {
      case 'servicos': out.push({ id, kind: 'servicos', title: str(b.title, 120) }); break;
      case 'investimento': {
        const cols = (Array.isArray(b.columns) ? b.columns : []).map((c) => c as Record<string, unknown>)
          .filter((c) => (TABLE_COLUMN_KEYS as readonly string[]).includes(c.key as string))
          .map((c) => ({ key: c.key as TableColumnKey, label: str(c.label, 40, TABLE_COLUMN_LABELS[c.key as TableColumnKey]), width: num(c.width, 3, 90, 15), align: (['left', 'center', 'right'].includes(c.align as string) ? c.align : 'center') as TableColumn['align'] }));
        out.push({ id, kind: 'investimento', title: str(b.title, 120), columns: cols.length ? cols : DEFAULT_TABLE_COLUMNS.map((c) => ({ ...c })), totalLabel: str(b.totalLabel, 40, 'VALOR TOTAL'), note: str(b.note, 3000) });
        break;
      }
      case 'texto': out.push({ id, kind: 'texto', title: str(b.title, 120), text: str(b.text, 8000), align: ALIGNS.includes(b.align as TextAlign) ? (b.align as TextAlign) : 'left', size: num(b.size, 6, 30, 10.5) }); break;
      case 'colunas': out.push({ id, kind: 'colunas', title: str(b.title, 120), left: str(b.left, 4000), right: str(b.right, 4000), size: num(b.size, 6, 30, 10.5) }); break;
      case 'assinatura': out.push({ id, kind: 'assinatura', place: str(b.place, 300), signature: b.signature !== false }); break;
      case 'espaco': out.push({ id, kind: 'espaco', height: num(b.height, 2, 300, 12) }); break;
      case 'quebra': out.push({ id, kind: 'quebra' }); break;
    }
  }
  return out;
}
export function normalizeLook(v: unknown, fallback: BodyLook = DEFAULT_BODY_LOOK): BodyLook {
  const x = (v && typeof v === 'object' ? v : {}) as Partial<BodyLook>;
  return {
    heading: x.heading === 'barra' || x.heading === 'numerado' ? x.heading : fallback.heading, headingSize: num(x.headingSize, 8, 30, fallback.headingSize),
    table: x.table === 'grade' || x.table === 'listrada' ? x.table : fallback.table, fontSize: num(x.fontSize, 7, 16, fallback.fontSize), justify: typeof x.justify === 'boolean' ? x.justify : fallback.justify,
  };
}

/** Numeração dos títulos: só blocos com título contam ("1. SERVIÇOS PROPOSTOS"). O serviço sem conteúdo não entra. */
export function numberTitles(blocks: BodyBlock[], skip: (b: BodyBlock) => boolean = () => false) {
  let n = 0;
  return blocks.map((b) => { const t = 'title' in b ? b.title.trim() : ''; return t && !skip(b) ? `${++n}. ${t}` : t; });
}

// ------------------------------------------------------------------ tabela
const UNIT: Record<string, string> = { un: 'UNIDADE', km: 'KM', h: 'HORA', rs: 'R$' };
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
const qty = (m: number) => (m / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
export type BodyItem = { description: string; unit: string; qtyMilli: number; unitCents: number; discountCents: number; surchargeCents: number; itemCode?: string | null; unitLabel?: string | null };
/** Células por coluna escolhida. ITEM = número do item (contrato/ata) quando houver; senão a sequência. */
export function bodyTable(items: BodyItem[], columns: TableColumn[]) {
  const rows = items.map((it, i) => {
    const total = itemTotal(it);
    const v: Record<TableColumnKey, string> = {
      item: it.itemCode?.trim() || String(i + 1), descricao: it.description, unidade: (it.unitLabel?.trim() || UNIT[it.unit] || it.unit).toUpperCase(),
      quantidade: qty(it.qtyMilli), unitario: brl(it.qtyMilli ? Math.round((total * 1000) / it.qtyMilli) : it.unitCents), total: brl(total),
    };
    return { cells: columns.map((c) => v[c.key]), totalCents: total };
  });
  const totalCents = rows.reduce((t, r) => t + r.totalCents, 0);
  return { header: columns.map((c) => c.label), rows: rows.map((r) => r.cells), total: brl(totalCents), totalCents };
}
/** Larguras proporcionais (somam 1). */
export const columnFractions = (cols: TableColumn[]) => { const s = cols.reduce((t, c) => t + c.width, 0) || 1; return cols.map((c) => c.width / s); };

// ------------------------------------------------------------------ número por extenso (prazo da proposta)
const U = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const D = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const C = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
/** 0 a 999 por extenso ("sessenta", "cento e vinte"). */
export function numberWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n < 20) return U[n]!;
  if (n < 100) return D[Math.floor(n / 10)]! + (n % 10 ? ` e ${U[n % 10]}` : '');
  if (n === 100) return 'cem';
  if (n < 1000) return C[Math.floor(n / 100)]! + (n % 100 ? ` e ${numberWords(n % 100)}` : '');
  return String(n);
}

// ------------------------------------------------------------------ modelo pronto: proposta comercial padrão
export const STANDARD_INTRO = 'Prezados\n\nA **{{empresa.razao_social}}**, sediada em {{empresa.cidade_uf}}, é uma empresa especializada em soluções de tecnologia, conectividade e infraestrutura digital, atuando na entrega de projetos para os segmentos público, corporativo e privado.\n\nCom experiência em **Telecomunicações**, **Redes Corporativas**, **Videomonitoramento**, **Serviços Gerenciados** e **Soluções Inteligentes**, a BKT oferece soluções completas que integram tecnologia, operação e suporte especializado, garantindo disponibilidade, segurança e eficiência aos seus clientes.\n\nA **{{empresa.razao_social}}**, inscrita no CNPJ nº **{{empresa.cnpj}}**, apresenta sua proposta comercial conforme as condições e especificações descritas neste documento.';
/**
 * Proposta Comercial padrão (sem arte: a capa entra como página 1 e o timbrado como página 2).
 * Capa com campos editáveis; corpo: apresentação, quebra de página e as seções numeradas.
 */
export function standardTemplate(name = 'Proposta Comercial') {
  const blue = '#5AA9D6', white = '#FFFFFF';
  return {
    name, segments: [] as string[], purpose: 'proposta' as const, active: true, billingType: null,
    variables: [{ key: 'versao', label: 'Versão da proposta', type: 'texto' as const, default: '1.0' }],
    fields: [
      { id: 'capa-titulo-1', page: 0, x: 7, y: 33, w: 86, size: 100, color: white, align: 'left' as const, bold: true, text: 'PROPOSTA' },
      { id: 'capa-titulo-2', page: 0, x: 7, y: 41.2, w: 86, size: 100, color: white, align: 'left' as const, bold: true, text: 'COMERCIAL' },
      { id: 'capa-cliente', page: 0, x: 7, y: 50.3, w: 80, size: 41, color: white, align: 'left' as const, bold: false, text: 'À {{cliente.nome_maiusculo}}' },
      { id: 'capa-objeto', page: 0, x: 7, y: 71, w: 86, size: 27, color: blue, align: 'left' as const, bold: true, text: '{{oportunidade.titulo_maiusculo}}' },
      { id: 'capa-numero', page: 0, x: 40, y: 90.6, w: 57, size: 21, color: blue, align: 'right' as const, bold: true, text: 'Nº {{proposta.numero}} - Versão {{versao}}' },
      { id: 'capa-data', page: 0, x: 40, y: 93.2, w: 57, size: 21, color: white, align: 'right' as const, bold: false, text: '{{cidade}}, {{data_extenso}}' },
    ],
    sections: {
      enabled: true, backgroundPage: 1, insertAfter: 0, margins: { top: 12.5, bottom: 9, left: 4.5, right: 4 }, color: '#2B3D4F',
      titles: { services: 'SERVIÇOS PROPOSTOS', investment: 'COMPOSIÇÃO DO INVESTIMENTO', condition: 'CONDIÇÃO DA PROPOSTA' },
      validityDays: 60, conditionText: 'Proposta válida por {{proposta.validade_dias}} ({{proposta.validade_extenso}}) dias;',
      look: { ...DEFAULT_BODY_LOOK },
      blocks: [
        { id: bodyId(), kind: 'texto' as const, title: '', text: STANDARD_INTRO, align: 'justify' as const, size: 13 },
        { id: bodyId(), kind: 'quebra' as const },
        ...standardBody(),
      ] as BodyBlock[],
    },
  };
}
