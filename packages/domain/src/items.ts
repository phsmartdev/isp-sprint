/**
 * Produtos e serviços lançados na oportunidade. O total dos itens é o valor da oportunidade.
 * Valores em centavos; quantidade em milésimos (aceita 2,5 h ou 0,750 km).
 */
export const ITEM_UNITS = ['un', 'km', 'rs', 'h'] as const;
export type ItemUnit = (typeof ITEM_UNITS)[number];
export const ITEM_UNIT_LABELS: Record<ItemUnit, string> = { un: 'Un', km: 'Km', rs: 'R$', h: 'H' };
export const BID_MODES = ['item', 'global'] as const;
export type BidMode = (typeof BID_MODES)[number];

export type ItemValues = { qtyMilli: number; unitCents: number; discountCents: number; surchargeCents: number };
/** Total da linha: quantidade × valor − desconto + acréscimo (nunca negativo). */
export function itemTotal(i: ItemValues): number {
  return Math.max(0, Math.round((i.qtyMilli * i.unitCents) / 1000) - i.discountCents + i.surchargeCents);
}
export function itemsTotals<T extends ItemValues & { bidUnitCents?: number | null }>(items: T[]) {
  const gross = items.reduce((t, i) => t + Math.round((i.qtyMilli * i.unitCents) / 1000), 0);
  const discount = items.reduce((t, i) => t + i.discountCents, 0);
  const surcharge = items.reduce((t, i) => t + i.surchargeCents, 0);
  const total = items.reduce((t, i) => t + itemTotal(i), 0);
  const withBid = items.filter((i) => i.bidUnitCents != null);
  const bidTotal = withBid.length ? items.reduce((t, i) => t + (i.bidUnitCents != null ? Math.round((i.qtyMilli * i.bidUnitCents) / 1000) : 0), 0) : null;
  return { count: items.length, gross, discount, surcharge, total, bidTotal, bidItems: withBid.length };
}

export type ItemInput = { priceDefined?: boolean; description: string; unit: ItemUnit; qtyMilli: number; unitCents: number; discountCents: number; surchargeCents: number; notes?: string | null; bidUnitCents?: number | null };
export function itemErrors(i: ItemInput): string | null {
  if (i.description.trim().length < 2) return 'Informe o produto ou serviço.';
  if (!(ITEM_UNITS as readonly string[]).includes(i.unit)) return 'Medida inválida.';
  if (!Number.isInteger(i.qtyMilli) || i.qtyMilli <= 0) return 'Quantidade precisa ser maior que zero.';
  for (const [k, v] of [['Valor', i.unitCents], ['Desconto', i.discountCents], ['Acréscimo', i.surchargeCents]] as const) if (!Number.isInteger(v) || v < 0) return `${k} inválido.`;
  if (i.discountCents > Math.round((i.qtyMilli * i.unitCents) / 1000) + i.surchargeCents) return 'O desconto não pode passar do valor da linha.';
  if (i.bidUnitCents != null && (!Number.isInteger(i.bidUnitCents) || i.bidUnitCents < 0)) return 'Lance inválido.';
  return null;
}

/** "1.234,56", "1234.56", "R$ 10" → centavos; vazio → 0; texto inválido → null. */
export function parseMoney(raw: string | number | null | undefined): number | null {
  if (raw == null || raw === '') return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw * 100) : null;
  const t = raw.replace(/R\$|\s/g, '');
  if (!t) return 0;
  // 1.234,56 (BR) · 1.500 (milhar BR) · 1234.56
  const norm = /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t.replace(/,/g, '');
  const n = Number(norm);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
/** Quantidade "2,5" → 2500 milésimos. */
export function parseQty(raw: string | number | null | undefined): number | null {
  if (raw == null || raw === '') return null;
  const t = String(raw).trim();
  const n = typeof raw === 'number' ? raw : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null;
}
export function parseUnit(raw: string | null | undefined): ItemUnit | null {
  const t = (raw ?? '').trim().toLowerCase().replace('.', '');
  if (!t || ['un', 'und', 'unid', 'unidade', 'unidades', 'uni', 'pç', 'pc'].includes(t)) return 'un';
  if (['km', 'quilometro', 'quilômetro', 'quilometros', 'quilômetros'].includes(t)) return 'km';
  if (['r$', 'rs', 'real', 'reais', 'valor'].includes(t)) return 'rs';
  if (['h', 'hr', 'hora', 'horas'].includes(t)) return 'h';
  return null;
}

/** Título da coluna sem acento, caixa, pontuação e espaços repetidos ("VALOR UNITÁRIO (R$)" → "valor unitario r$"). */
export const itemHeader = (h: unknown) => String(h ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.:;()\[\]*º°ª]/g, ' ').replace(/\s+/g, ' ').trim();
type ColKey = 'itemNo' | 'description' | 'unitValue' | 'unit' | 'qty' | 'discount' | 'surcharge' | 'notes' | 'bid';
/** Como reconhecer cada coluna pelo título (já normalizado). A ordem das colunas na planilha não importa. */
const COL_MATCH: Record<ColKey, (h: string) => boolean> = {
  itemNo: (h) => ['item', 'itens', 'n', 'no', 'n item', 'item n', 'numero', 'num', 'nr', 'seq', 'sequencia', 'ordem', 'cod', 'codigo', 'lote item'].includes(h),
  description: (h) => /^(descricao|discriminacao|especificacao)/.test(h) || ['produto/servico', 'produto / servico', 'produto', 'servico', 'produtos', 'servicos', 'objeto', 'material', 'nome', 'denominacao'].includes(h),
  unitValue: (h) => !/total/.test(h) && (/^(valor|vlr|vl|preco|custo) ?unit/.test(h) || /^(valor|preco)( r\$| em r\$)?$/.test(h) || ['unitario', 'valor por unidade', 'preco por unidade'].includes(h)),
  unit: (h) => /^(unidade|unid|und)/.test(h) || ['un', 'u', 'um', 'u m', 'medida', 'unidade de medida'].includes(h),
  qty: (h) => /^(quantidade|quant|qtd|qtde|qde)/.test(h) || h === 'qt',
  discount: (h) => h.startsWith('desconto'),
  surcharge: (h) => h.startsWith('acrescimo'),
  notes: (h) => /^(observacao|observacoes|obs)$/.test(h),
  bid: (h) => /^lance/.test(h) || h === 'valor do lance',
};
/** Colunas obrigatórias para incluir itens; Item (número), Unidade, Desconto, Acréscimo, Observação e Lance são opcionais. */
export const ITEM_REQUIRED_COLUMNS = ['Descrição', 'Quantidade', 'Valor unitário'] as const;

/**
 * Lê uma tabela (planilha, CSV ou colado do Excel). A primeira linha precisa ter os títulos das colunas, em qualquer ordem
 * (ex.: ITEM, DESCRIÇÃO, UNIDADE, QUANTIDADE, VALOR UNITÁRIO ou DESCRIÇÃO, QUANTIDADE, UNIDADE, VALOR UNITÁRIO).
 * Obrigatórias: Descrição, Quantidade e Valor unitário. ITEM é o número do item no edital (vai para a observação);
 * sem coluna de descrição, ITEM vale como a descrição. Unidade em branco ou fora de Un/Km/R$/H vira Un e a unidade original
 * fica na observação. Devolve os itens válidos e, para cada linha recusada, o motivo — nada é inventado.
 */
export function parseItemsTable(rows: (string | number | null)[][]): { items: ItemInput[]; errors: { row: number; message: string }[]; missing: string[] } {
  const clean = rows.filter((r) => r.some((c) => String(c ?? '').trim()));
  if (!clean.length) return { items: [], errors: [], missing: [...ITEM_REQUIRED_COLUMNS] };
  const head = clean[0]!.map(itemHeader);
  const used = new Set<number>();
  const find = (k: ColKey) => { const i = head.findIndex((h, j) => !used.has(j) && COL_MATCH[k](h)); if (i >= 0) used.add(i); return i; };
  // a descrição primeiro: "Item" só vira descrição quando não há outra coluna de descrição
  const idx = {} as Record<ColKey, number>;
  idx.description = find('description');
  idx.itemNo = find('itemNo');
  if (idx.description < 0 && idx.itemNo >= 0 && ['item', 'itens'].includes(head[idx.itemNo]!)) { idx.description = idx.itemNo; idx.itemNo = -1; }
  for (const k of ['unitValue', 'qty', 'unit', 'discount', 'surcharge', 'notes', 'bid'] as const) idx[k] = find(k);
  const missing = [idx.description < 0 && 'Descrição', idx.qty < 0 && 'Quantidade', idx.unitValue < 0 && 'Valor unitário'].filter(Boolean) as string[];
  if (missing.length) return { items: [], errors: [], missing };
  const items: ItemInput[] = [];
  const errors: { row: number; message: string }[] = [];
  clean.slice(1).forEach((r, k) => {
    const cell = (i: number) => (i < 0 ? null : r[i] ?? null);
    const rawUnit = cell(idx.unit) == null ? '' : String(cell(idx.unit)).trim();
    const known = parseUnit(rawUnit);
    const unit = known ?? 'un';
    const qty = parseQty(cell(idx.qty) as string | number | null);
    const unitCents = parseMoney(cell(idx.unitValue) as string | number | null);
    const discountCents = parseMoney(cell(idx.discount) as string | number | null);
    const surchargeCents = parseMoney(cell(idx.surcharge) as string | number | null);
    const bidRaw = cell(idx.bid);
    const bidUnitCents = bidRaw == null || bidRaw === '' ? null : parseMoney(bidRaw as string | number);
    const row = k + 2;
    if (qty == null) return errors.push({ row, message: 'Quantidade inválida.' });
    if (unitCents == null || discountCents == null || surchargeCents == null || (bidRaw != null && bidRaw !== '' && bidUnitCents == null)) return errors.push({ row, message: 'Valor, desconto, acréscimo ou lance em formato inválido.' });
    const itemNo = cell(idx.itemNo) == null ? '' : String(cell(idx.itemNo)).trim();
    const notes = [itemNo && `Item ${itemNo}`, !known && rawUnit && `Unidade: ${rawUnit}`, cell(idx.notes) == null ? '' : String(cell(idx.notes)).trim()].filter(Boolean).join(' · ');
    const it: ItemInput = { description: String(cell(idx.description) ?? '').trim(), unit, qtyMilli: qty, unitCents, priceDefined: String(cell(idx.unitValue) ?? '').trim() !== '', discountCents, surchargeCents, notes: notes || null, bidUnitCents };
    const err = itemErrors(it);
    if (err) return errors.push({ row, message: err });
    items.push(it);
  });
  return { items, errors, missing: [] };
}

// ------------------------------------------------------------------ itens do contrato a partir da oportunidade ou de planilha
/** Item do contrato: quantidade inteira, valor unitário e cobrança mensal (recorrente) ou única. */
export type ContractItemDraft = { planId: string | null; description: string; qty: number; unitCents: number; kind: 'recorrente' | 'venda' | 'consumo'; unit?: string | null };

/** Converte o item para o contrato preservando a quantidade real e a unidade. */
export function contractItemFromOpportunity(i: { description: string; unit?: string | null; qtyMilli: number; unitCents: number; discountCents?: number; surchargeCents?: number; bidUnitCents?: number | null; dealKind?: string | null }): ContractItemDraft {
  const unitCents = i.bidUnitCents ?? i.unitCents;
  const total = itemTotal({ qtyMilli: i.qtyMilli, unitCents, discountCents: i.discountCents ?? 0, surchargeCents: i.surchargeCents ?? 0 });
  // venda/serviço = pagamento único; valor em R$ (unidade "R$") = consumo; recorrência/locação = recorrente
  const kind: ContractItemDraft['kind'] = i.dealKind === 'consumo' ? 'consumo' : i.dealKind === 'venda' || i.dealKind === 'servico' ? 'venda' : i.unit === 'rs' && i.dealKind !== 'recorrencia' && i.dealKind !== 'locacao' ? 'consumo' : 'recorrente';
  const qty = i.qtyMilli / 1000;
  const description = i.description.trim().slice(0, 200);
  const effectiveUnitCents = qty > 0 && (i.discountCents || i.surchargeCents) ? Math.round(total / qty * 100) / 100 : unitCents;
  return { planId: null, description, qty, unitCents: effectiveUnitCents, kind,
    ...(i.unit ? { unit: ITEM_UNIT_LABELS[i.unit as ItemUnit] ?? i.unit } : {}) };

}

/** Classificação pelo texto: "Recorrente"/"Mensal"/"Locação"; "Venda"/"Única"/"Instalação"; "Consumo"/"Medição"/"Sob demanda". */
export function parseItemKind(raw: unknown): ContractItemDraft['kind'] | null {
  const t = itemHeader(raw);
  if (!t) return null;
  if (/^(consum|medic|sob demanda|demanda|franquia|estimat)/.test(t)) return 'consumo';
  if (/^(unic|pagamento unico|venda|servico|instalac|avulso|pontual|one)/.test(t)) return 'venda';
  if (/^(mensal|recorr|locac|aluguel|assinatura|mes)/.test(t)) return 'recorrente';
  return null;
}

/**
 * Lê a planilha (ou o colado do Excel) dos produtos do contrato: mesmas colunas dos itens da oportunidade
 * (Descrição, Quantidade e Valor unitário obrigatórias, em qualquer ordem) e a coluna opcional "Classificação"
 * (Recorrente, Venda ou Consumo; sem a coluna, o item é recorrente). Linhas recusadas voltam com o motivo.
 */
export function parseContractItemsTable(rows: (string | number | null)[][]) {
  const clean = rows.filter((r) => r.some((c) => String(c ?? '').trim()));
  const head = (clean[0] ?? []).map(itemHeader);
  const ci = head.findIndex((h) => /^(classificacao|cobranca|tipo de cobranca|forma de cobranca|recorrencia|periodicidade|tipo)$/.test(h));
  const monthly = head.findIndex((h) => /^(quantidade mensal|qtd mensal|qtde mensal|franquia mensal)/.test(h));
  const term = head.findIndex((h) => /^(quantidade|qtd|qtde) (na vigencia|total|contratada)/.test(h));
  const quantity = head.findIndex((h, i) => i !== monthly && i !== term && COL_MATCH.qty(h));
  const description = head.findIndex(COL_MATCH.description);
  const unitValue = head.findIndex(COL_MATCH.unitValue);
  const unit = head.findIndex(COL_MATCH.unit);
  const discount = head.findIndex(COL_MATCH.discount);
  const surcharge = head.findIndex(COL_MATCH.surcharge);
  const missing = [
    description < 0 && 'Descrição',
    monthly < 0 && term < 0 && quantity < 0 && 'Quantidade',
    unitValue < 0 && 'Valor unitário',
  ].filter(Boolean) as string[];
  const errors: { row: number; message: string }[] = [];
  const items: ContractItemDraft[] = [];
  const quantities: { monthlyConfirmed: boolean; termQty: number | null }[] = [];
  const numeric = (raw: string | number | null | undefined, currency = false) => {
    const s = String(raw ?? '').trim().replace(/R\$|\s/g, '');
    if (!s) return null;
    const n = typeof raw === 'number' ? raw : Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.')
      : currency && /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s);
    return Number.isFinite(n) && Math.round(n * 10_000) / 10_000 === n ? n : null;
  };
  if (!missing.length) {
    clean.slice(1).forEach((r, k) => {
      const row = k + 2;
      const reject = (message: string) => { errors.push({ row, message }); };
      const name = String(r[description] ?? '').trim();
      const kind = parseItemKind(r[ci]) ?? (String(r[ci] ?? '').trim() ? null : 'recorrente');
      if (name.length < 2) return reject('Informe o produto ou serviço.');
      if (!kind) return reject('Classificação deve ser Recorrente, Venda ou Consumo.');
      const recurring = kind === 'recorrente';
      const monthlyQty = numeric(r[monthly]);
      const termQty = numeric(r[term]);
      const rawQty = recurring ? monthlyQty ?? numeric(r[quantity]) ?? termQty : termQty ?? numeric(r[quantity]);
      if (!recurring && (rawQty == null || rawQty <= 0)) return reject('Quantidade inválida.');
      const rawPrice = numeric(r[unitValue], true);
      const off = parseMoney(r[discount]);
      const extra = parseMoney(r[surcharge]);
      if (rawPrice == null || rawPrice < 0 || off == null || extra == null) return reject('Valor, desconto ou acréscimo inválido.');
      const qty = rawQty ?? 0;
      const rawCents = rawPrice * 100;
      const amount = Math.round(qty * rawCents) - off + extra;
      if (amount < 0) return reject('O desconto não pode passar do valor da linha.');
      const unitName = String(r[unit] ?? '').trim();
      items.push({ planId: null, description: name, qty, unitCents: Math.round((qty && (off || extra) ? amount / qty : rawCents) * 100) / 100, kind,
        ...(unitName ? { unit: unitName } : {}) });
      quantities.push({ monthlyConfirmed: !!(monthlyQty && monthlyQty > 0), termQty: termQty && termQty > 0 ? termQty : null });
    });
  }
  return { items, errors, missing, quantities };
}
