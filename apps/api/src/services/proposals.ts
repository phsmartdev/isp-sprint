/**
 * Propostas por modelo: a arte (páginas exportadas do Canva em PNG/JPG) vira o fundo e os campos
 * variáveis são escritos por cima nas posições marcadas. Gera PDF e anexa como proposta.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { bodyTable, columnFractions, fillRich, justifyLine, legacyBody, normalizeBreaks, layoutPhotos, layoutRich, normalizeSections, numberTitles, parseRich, type BodyBlock, type BodyItem, type ProposalSectionsConfig, type RichLine, type RichStyle, type TextAlign } from '@isp/domain';
import { and, asc, eq } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { DATE_TEMPLATE_VARIABLES, PROPOSAL_CITY, dateValues, isoToday } from '@isp/domain';

export const SYSTEM_VARIABLES = [
  ['cliente.nome', 'Nome / razão social do cliente'],
  ['cliente.documento', 'CPF / CNPJ'],
  ['cliente.telefone', 'Telefone'],
  ['cliente.email', 'E-mail'],
  ['cliente.endereco', 'Endereço de instalação'],
  ['plano.nome', 'Nome do plano'],
  ['plano.servico_fatura', 'Serviço na fatura'],
  ['plano.velocidade', 'Velocidade (Mbps)'],
  ['plano.valor', 'Mensalidade (R$)'],
  ['plano.valor_numero', 'Mensalidade sem "R$" (ex.: 729,90)'],
  ['plano.produtos', 'Produtos do plano (um por linha)'],
  ['oportunidade.taxa_ativacao', 'Taxa de ativação (R$)'],
  ['proposta.numero', 'Número da proposta (PC AAMMDD)'],
  ['proposta.titulo', 'Número da proposta + nome da conta'],
  ['proposta.validade_dias', 'Prazo da proposta (dias)'],
  ['proposta.validade_data', 'Proposta válida até (data)'],
  ['oportunidade.titulo', 'Nome do deal'],
  ['vendedor.nome', 'Vendedor responsável'],
  ['vendedor.email', 'E-mail do vendedor'],
  ['empresa.nome', 'Nome da sua empresa'],
  ['data.hoje', 'Data de hoje (dd/mm/aaaa)'],
  ['cliente.nome_maiusculo', 'Nome do cliente em maiúsculas'],
  ['oportunidade.titulo_maiusculo', 'Nome do deal em maiúsculas'],
  ['proposta.validade_extenso', 'Prazo da proposta por extenso (ex.: sessenta)'],
  ['cidade', 'Cidade (sempre Aracaju)'],
  ['empresa.razao_social', 'Razão social da filial'],
  ['empresa.cnpj', 'CNPJ da filial'],
  ['empresa.ie', 'Inscrição estadual da filial'],
  ['empresa.endereco', 'Endereço da filial'],
  ['empresa.cep', 'CEP da filial'],
  ['empresa.cidade_uf', 'Cidade/UF da filial'],
  ['empresa.telefone', 'Telefone da filial'],
  ['empresa.email', 'E-mail comercial da filial'],
  ['banco.nome', 'Banco (ex.: Banco Santander (033))'],
  ['banco.agencia', 'Agência'],
  ['banco.conta', 'Conta corrente'],
  ...DATE_TEMPLATE_VARIABLES.map((v) => [v.key, `${v.label} (ex.: ${v.example})`] as const),
] as const;

const brl = (c: number | null | undefined) => (c == null ? '' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' '));
const num = (c: number | null | undefined) => (c == null ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** Filial da oportunidade; sem filial, a primeira ativa. */
export async function branchOf(db: DbOrTx, tenantId: string, branchId: string | null | undefined) {
  if (branchId) { const [b] = await db.select().from(s.salesBranches).where(and(eq(s.salesBranches.id, branchId), eq(s.salesBranches.tenantId, tenantId))).limit(1); if (b) return b; }
  const [f] = await db.select().from(s.salesBranches).where(and(eq(s.salesBranches.tenantId, tenantId), eq(s.salesBranches.active, true))).orderBy(asc(s.salesBranches.position), asc(s.salesBranches.name)).limit(1);
  return f ?? null;
}

/** Dados da empresa no próprio modelo (ADR-153): só os campos preenchidos sobrepõem os da filial. */
export type TemplateCompanyData = { legalName?: string; cnpj?: string; ie?: string; address?: string; postalCode?: string; phone?: string; email?: string; bankName?: string; bankAgency?: string; bankAccount?: string };
export function companyVars(cd: TemplateCompanyData | null | undefined): Record<string, string> {
  const m: [keyof TemplateCompanyData, string][] = [['legalName', 'empresa.razao_social'], ['cnpj', 'empresa.cnpj'], ['ie', 'empresa.ie'], ['address', 'empresa.endereco'], ['postalCode', 'empresa.cep'],
    ['phone', 'empresa.telefone'], ['email', 'empresa.email'], ['bankName', 'banco.nome'], ['bankAgency', 'banco.agencia'], ['bankAccount', 'banco.conta']];
  return Object.fromEntries(m.filter(([k]) => cd?.[k]?.trim()).map(([k, v]) => [v, cd![k]!.trim()]));
}

export async function systemValues(db: DbOrTx, tenantId: string, oppId: string, timezone: string, company?: TemplateCompanyData | null) {
  const [o] = await db
    .select({
      title: s.opportunities.title, proposalNumber: s.opportunities.proposalNumber, valueCents: s.opportunities.valueCents, fee: s.opportunities.activationFeeCents,
      street: s.opportunities.installStreet, number: s.opportunities.installNumber, district: s.opportunities.installDistrict, city: s.opportunities.installCity, block: s.opportunities.installBlock, unit: s.opportunities.installUnit,
      contactName: s.contacts.name, document: s.contacts.document, phone: s.contacts.phone, email: s.contacts.email,
      ownerName: s.users.name, ownerEmail: s.users.email, planName: s.plans.name, invoice: s.plans.invoiceServiceName, speed: s.plans.speedMbps, products: s.plans.products, tenantName: s.tenants.name,
      condoName: s.condominiums.name, branchId: s.opportunities.branchId,
    })
    .from(s.opportunities)
    .innerJoin(s.contacts, eq(s.contacts.id, s.opportunities.contactId))
    .innerJoin(s.users, eq(s.users.id, s.opportunities.ownerId))
    .innerJoin(s.tenants, eq(s.tenants.id, s.opportunities.tenantId))
    .leftJoin(s.plans, eq(s.plans.id, s.opportunities.planId))
    .leftJoin(s.condominiums, eq(s.condominiums.id, s.opportunities.condominiumId))
    .where(and(eq(s.opportunities.id, oppId), eq(s.opportunities.tenantId, tenantId)))
    .limit(1);
  if (!o) return {};
  const dates = dateValues(isoToday(timezone || 'America/Sao_Paulo'), PROPOSAL_CITY);
  const br = await branchOf(db, tenantId, o.branchId);
  const pd = br?.proposalData ?? {};
  const cnpj = (br?.cnpj ?? '').replace(/\D/g, '');
  const addr = [o.condoName, [o.street, o.number].filter(Boolean).join(', '), o.block && `Bl. ${o.block}`, o.unit && `Ap. ${o.unit}`, o.district, o.city].filter(Boolean).join(' · ');
  return {
    'cliente.nome': o.contactName, 'cliente.documento': o.document ?? '', 'cliente.telefone': o.phone ?? '', 'cliente.email': o.email ?? '', 'cliente.endereco': addr,
    'plano.nome': o.planName ?? '', 'plano.servico_fatura': o.invoice ?? o.planName ?? '', 'plano.velocidade': o.speed ? `${o.speed} Mbps` : '',
    'plano.valor': brl(o.valueCents), 'plano.valor_numero': num(o.valueCents),
    'plano.produtos': (o.products ?? []).map((p) => `• ${p.qty > 1 ? `${p.qty}× ` : ''}${p.name}`).join('\n'),
    'oportunidade.taxa_ativacao': o.fee == null ? 'R$ 0,00' : brl(o.fee), 'oportunidade.titulo': o.title, 'proposta.numero': o.proposalNumber ?? '', 'proposta.titulo': o.proposalNumber ? `${o.proposalNumber} - ${o.contactName}` : '',
    'vendedor.nome': o.ownerName, 'vendedor.email': o.ownerEmail, 'empresa.nome': o.tenantName,
    'data.hoje': dates.data_hoje, ...dates,
    'cliente.nome_maiusculo': o.contactName.toLocaleUpperCase('pt-BR'), 'oportunidade.titulo_maiusculo': o.title.toLocaleUpperCase('pt-BR'),
    cidade: PROPOSAL_CITY, 'empresa.razao_social': pd.legalName || br?.name || o.tenantName,
    'empresa.cnpj': cnpj.length === 14 ? cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : br?.cnpj ?? '',
    'empresa.ie': pd.ie ?? '', 'empresa.endereco': pd.address ?? '', 'empresa.cep': pd.postalCode ?? '', 'empresa.cidade_uf': [br?.city, br?.state].filter(Boolean).join('/'),
    'empresa.telefone': pd.phone ?? '', 'empresa.email': pd.email ?? '', 'banco.nome': pd.bankName ?? '', 'banco.agencia': pd.bankAgency ?? '', 'banco.conta': pd.bankAccount ?? '',
    ...companyVars(company),
  } as Record<string, string>;
}

export const fill = (text: string, vars: Record<string, string>) => text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => vars[k] ?? '');

/** Largura de referência: tamanho da fonte é guardado em milésimos da largura da página. */
const A4_W = 595.28;

export function safeText(font: PDFFont, t: string) {
  // Helvetica só tem WinAnsi: troca o que não dá para escrever
  const MAP: Record<string, string> = { '\t': ' ', '\u00a0': ' ', '\u200b': '', '\u200c': '', '\u200d': '', '\ufeff': '', '\u2028': ' ', '\u2029': ' ', '\u2011': '-', '\u2010': '-', '•': '-', '→': '->', '←': '<-', '−': '-', '≥': '>=', '≤': '<=', '≈': '~', '×': 'x' };
  return [...t].map((ch) => { try { font.encodeText(ch); return ch; } catch { return MAP[ch] ?? '?'; } }).join('');
}
export function wrap(font: PDFFont, text: string, size: number, maxW: number) {
  const out: string[] = [];
  for (const para of normalizeBreaks(text).split('\n').map((x) => safeText(font, x))) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (const w of words) {
      const cand = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(cand, size) <= maxW || !line) line = cand;
      else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}
const hex = (c: string) => { const m = /^#?([0-9a-f]{6})$/i.exec(c); const n = m ? parseInt(m[1]!, 16) : 0; return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };

export async function imageSize(mime: string, data: Buffer) {
  const doc = await PDFDocument.create();
  const img = mime === 'image/png' ? await doc.embedPng(data) : await doc.embedJpg(data);
  return { width: img.width, height: img.height };
}

export type ProposalContent = { servicesText: string; photos: { data: Buffer; mime: string }[]; items: BodyItem[]; signer?: { image: { data: Buffer; mime: string } | null; name: string | null; role: string | null; legalName: string | null } | null };

/** Páginas geradas (seções automáticas) sobre a arte de fundo, com quebra de página em texto, fotos e tabela. */
type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont };
async function drawSections(doc: PDFDocument, cfg: ProposalSectionsConfig, bg: { img: PDFImage | null; W: number; H: number; drawFields: (page: PDFPage) => void }, content: ProposalContent, vars: Record<string, string>, fonts: Fonts) {
  const { W, H } = bg;
  const L = (cfg.margins.left / 100) * W, R = W - (cfg.margins.right / 100) * W, TOP = H - (cfg.margins.top / 100) * H, BOT = (cfg.margins.bottom / 100) * H;
  const CW = R - L;
  const look = cfg.look;
  const color = hex(cfg.color), ink = rgb(0.13, 0.15, 0.17), grid = rgb(0.55, 0.58, 0.62), white = rgb(1, 1, 1);
  const fontOf = (st: RichStyle) => (st.bold ? (st.italic ? fonts.boldItalic : fonts.bold) : st.italic ? fonts.italic : fonts.regular);
  let page!: PDFPage; let y = 0;
  const pages: PDFPage[] = [];
  const newPage = () => { page = doc.addPage([W, H]); if (bg.img) page.drawImage(bg.img, { x: 0, y: 0, width: W, height: H }); bg.drawFields(page); pages.push(page); y = TOP; };
  const need = (h: number) => { if (y - h < BOT) newPage(); };
  const atTop = () => y >= TOP - 0.5;

  /** Texto formatado (negrito, itálico, sublinhado, listas, justificado), linha a linha com quebra de página. */
  const lay = (text: string, size: number, width: number, base?: Partial<RichStyle>) => layoutRich(parseRich(fillRich(text, vars)), { maxW: width, size, base, words: true, measure: (t, st) => fontOf(st).widthOfTextAtSize(safeText(fontOf(st), t), size) });
  const drawLines = (lines: RichLine[], o: { x: number; width: number; size: number; align: TextAlign; color: ReturnType<typeof rgb>; lead?: number; top?: number; paginate?: boolean }) => {
    const lh = o.size * (o.lead ?? 1.4);
    let yy = o.top ?? y;
    for (const ln of lines) {
      if (o.paginate !== false && yy - lh < BOT) { newPage(); yy = y; }
      const avail = o.width - ln.indent, total = ln.indent + ln.width;
      const x0 = o.x + (o.align === 'center' ? (o.width - total) / 2 : o.align === 'right' ? o.width - total : 0);
      const base = yy - o.size;
      if (ln.marker?.kind === 'bullet' && ln.marker.text !== '-') page.drawCircle({ x: x0 + o.size * 0.35, y: base + o.size * 0.33, size: o.size * 0.14, color: o.color });
      else if (ln.marker) page.drawText(safeText(fonts.regular, ln.marker.text), { x: x0, y: base, size: o.size, font: fonts.regular, color: o.color });
      const xs = o.align === 'justify' ? justifyLine(ln, avail) : ln.runs.map((r) => r.x);
      ln.runs.forEach((r, i) => {
        const f = fontOf(r), x = x0 + ln.indent + xs[i]!;
        page.drawText(safeText(f, r.text), { x, y: base, size: o.size, font: f, color: o.color });
        if (r.underline) page.drawLine({ start: { x, y: base - o.size * 0.12 }, end: { x: x + r.w, y: base - o.size * 0.12 }, thickness: Math.max(0.5, o.size / 16), color: o.color });
      });
      yy -= lh;
    }
    if (o.paginate !== false) y = yy;
    return yy;
  };
  // um só alinhamento e uma só margem para toda a proposta (ADR-153): títulos, textos, colunas e tabela começam no mesmo ponto
  const A: TextAlign = look.justify ? 'justify' : 'left';
  const TI = 0, HI = 0;
  const rich = (text: string, size: number, align: TextAlign = A, x = L + TI, width = CW - TI) => { if (text.trim()) drawLines(lay(text, size, width), { x, width, size, align, color: ink, lead: 1.32 }); };

  const heading = (title: string) => {
    if (!title) return;
    need(look.headingSize * 3);
    if (look.heading === 'barra') {
      if (!atTop()) y -= 10;
      page.drawRectangle({ x: L, y: y - 22, width: 4, height: 22, color });
      page.drawText(safeText(fonts.bold, title.toUpperCase()), { x: L + 12, y: y - 16, size: look.headingSize, font: fonts.bold, color });
      y -= 34;
    } else {
      if (!atTop()) y -= look.headingSize * 0.6;
      page.drawText(safeText(fonts.bold, title), { x: L + HI, y: y - look.headingSize, size: look.headingSize, font: fonts.bold, color: ink });
      y -= look.headingSize * 1.7;
    }
  };

  const blocks = cfg.blocks ?? legacyBody(cfg);
  const tableOf = (b: Extract<BodyBlock, { kind: 'investimento' }>) => bodyTable(content.items, b.columns);
  const empty = (b: BodyBlock) => (b.kind === 'servicos' ? !content.servicesText.trim() && !content.photos.length : b.kind === 'investimento' ? !content.items.length : false);
  const titles = numberTitles(blocks, empty);
  const numbered = look.heading === 'numerado';
  newPage();
  for (const [bi, b] of blocks.entries()) {
    if (empty(b)) continue;
    const title = numbered ? titles[bi]! : 'title' in b ? b.title : '';
    if (b.kind === 'servicos') {
      heading(title);
      if (content.servicesText.trim()) { rich(content.servicesText, look.fontSize); y -= 8; }
      if (content.photos.length) {
        const imgs = await Promise.all(content.photos.map((p) => (p.mime === 'image/png' ? doc.embedPng(p.data) : doc.embedJpg(p.data))));
        const gap = 6, maxRow = (TOP - BOT) * 0.45;
        const lp = layoutPhotos(imgs.map((im) => im.width / im.height), CW, gap, maxRow);
        for (const row of lp.rows) {
          need(row.h + gap);
          for (const bx of lp.boxes.filter((x) => row.indexes.includes(x.index))) page.drawImage(imgs[bx.index]!, { x: L + bx.x, y: y - row.h, width: bx.w, height: bx.h });
          y -= row.h + gap;
        }
        y -= 6;
      }
    } else if (b.kind === 'investimento') {
      heading(title);
      const tb = tableOf(b);
      const fr = columnFractions(b.columns), widths = fr.map((f) => f * CW);
      const gridStyle = look.table === 'grade';
      const size = gridStyle ? Math.max(8, look.fontSize * 0.85) : 8.5, pad = gridStyle ? 3 : 4;
      const alignOf = (i: number) => b.columns[i]!.align;
      const cellLines = (txt: string, i: number, font: PDFFont) => wrap(font, txt, size, widths[i]! - pad * 2);
      const drawRow = (cells: string[], font: PDFFont, o: { fill?: ReturnType<typeof rgb>; text?: ReturnType<typeof rgb>; header?: boolean }) => {
        const wrapped = cells.map((c, i) => cellLines(c, i, font));
        const h = Math.max(...wrapped.map((w) => w.length)) * size * 1.25 + pad * 2 + (o.header ? 4 : 0);
        if (y - h < BOT) { newPage(); if (!o.header) drawHeader(); }
        if (o.fill) page.drawRectangle({ x: L, y: y - h, width: CW, height: h, color: o.fill });
        let x = L;
        wrapped.forEach((lines, i) => {
          const block = lines.length * size * 1.25;
          const top = y - (h - block) / 2;
          lines.forEach((ln, k) => {
            const lw = font.widthOfTextAtSize(ln, size), a = o.header ? 'center' : alignOf(i);
            const tx = a === 'right' ? x + widths[i]! - pad - lw : a === 'center' ? x + (widths[i]! - lw) / 2 : x + pad;
            page.drawText(ln, { x: tx, y: top - size - k * size * 1.25 + 1.5, size, font, color: o.text ?? ink });
          });
          if (gridStyle) page.drawRectangle({ x, y: y - h, width: widths[i]!, height: h, borderColor: grid, borderWidth: 0.5 });
          x += widths[i]!;
        });
        if (!gridStyle) page.drawLine({ start: { x: L, y: y - h }, end: { x: R, y: y - h }, thickness: 0.5, color: rgb(0.8, 0.82, 0.85) });
        y -= h;
      };
      const drawHeader = () => drawRow(gridStyle ? tb.header.map((h) => h.toUpperCase()) : tb.header, fonts.bold, { fill: color, text: white, header: true });
      need(70); drawHeader();
      tb.rows.forEach((r, i) => drawRow(r, fonts.regular, { fill: !gridStyle && i % 2 ? rgb(0.965, 0.97, 0.975) : undefined }));
      // total: faixa com o rótulo e o valor
      const th = gridStyle ? 26 : 22;
      need(th + 4);
      const lastW = widths[widths.length - 1]!;
      if (gridStyle) {
        page.drawRectangle({ x: L, y: y - th, width: CW, height: th, color });
        const lbl = safeText(fonts.bold, b.totalLabel.toUpperCase()), lw = fonts.bold.widthOfTextAtSize(lbl, 9.5);
        page.drawText(lbl, { x: L + (CW - lastW - lw) / 2, y: y - th / 2 - 3.5, size: 9.5, font: fonts.bold, color: white });
        page.drawLine({ start: { x: R - lastW, y }, end: { x: R - lastW, y: y - th }, thickness: 0.8, color: white });
        const tv = safeText(fonts.bold, tb.total), tw = fonts.bold.widthOfTextAtSize(tv, 10);
        page.drawText(tv, { x: R - lastW + (lastW - tw) / 2, y: y - th / 2 - 3.5, size: 10, font: fonts.bold, color: white });
      } else {
        page.drawRectangle({ x: L, y: y - th, width: CW, height: th, color: rgb(0.92, 0.94, 0.96) });
        const tl = safeText(fonts.bold, `${b.totalLabel.toUpperCase()}  ${tb.total}`), tw = fonts.bold.widthOfTextAtSize(tl, 10);
        page.drawText(tl, { x: R - pad - tw, y: y - 15, size: 10, font: fonts.bold, color: ink });
      }
      y -= th + 4;
      if (b.note.trim()) drawLines(lay(b.note, 7.6, CW), { x: L, width: CW, size: 7.6, align: A, color: ink, lead: 1.2 });
      y -= 4;
    } else if (b.kind === 'texto') {
      heading(title);
      rich(b.text, b.size);
      y -= b.size * 0.6;
    } else if (b.kind === 'colunas') {
      heading(title);
      const gap = CW * 0.04, cw = (CW - TI - gap) / 2;
      const left = lay(b.left, b.size, cw), right = lay(b.right, b.size, cw);
      const h = Math.max(left.length, right.length) * b.size * 1.3;
      need(Math.min(h, TOP - BOT));
      const top = y;
      const yl = drawLines(left, { x: L + TI, width: cw, size: b.size, align: A, color: ink, top, paginate: false, lead: 1.3 });
      const yr = drawLines(right, { x: L + TI + cw + gap, width: cw, size: b.size, align: A, color: ink, top, paginate: false, lead: 1.3 });
      y = Math.min(yl, yr) - b.size * 0.6;
    } else if (b.kind === 'assinatura') {
      const sg = content.signer;
      const imgH = 70;
      // a assinatura pode ocupar parte da margem de baixo (como no papel timbrado, entre os ícones do rodapé)
      if (y - (24 + (b.signature ? imgH + 6 : 0)) < BOT * 0.35) newPage();
      if (b.place.trim()) y = drawLines(lay(b.place, 12.5, CW), { x: L, width: CW, size: 12.5, align: 'center', color: ink, paginate: false }) - 4;
      if (b.signature) {
        if (sg?.image) {
          const im = sg.image.mime === 'image/png' ? await doc.embedPng(sg.image.data) : await doc.embedJpg(sg.image.data);
          const w = Math.min(CW * 0.5, (im.width / im.height) * imgH), hh = (w / im.width) * im.height;
          page.drawImage(im, { x: L + (CW - w) / 2, y: y - hh, width: w, height: hh }); y -= hh + 4;
        } else {
          y -= 30;
          page.drawLine({ start: { x: L + CW * 0.3, y }, end: { x: L + CW * 0.7, y }, thickness: 0.7, color: ink }); y -= 4;
          const lines = [sg?.name ? `**${sg.name}**` : '', sg?.role ?? '', sg?.legalName ?? ''].filter(Boolean).join('\n');
          if (lines) drawLines(lay(lines, 9.5, CW), { x: L, width: CW, size: 9.5, align: 'center', color: ink, lead: 1.3 });
        }
      }
    } else if (b.kind === 'espaco') {
      if (y - b.height < BOT) newPage(); else y -= b.height;
    } else if (b.kind === 'quebra') {
      if (!atTop()) newPage();
    }
  }
  return pages.length;
}

export async function buildProposalPdf(db: DbOrTx, tenantId: string, templateId: string, vars: Record<string, string>, content?: ProposalContent) {
  const [t] = await db.select().from(s.proposalTemplates).where(and(eq(s.proposalTemplates.id, templateId), eq(s.proposalTemplates.tenantId, tenantId))).limit(1);
  if (!t) return null;
  const pages = await db.select().from(s.proposalTemplatePages).where(and(eq(s.proposalTemplatePages.templateId, t.id), eq(s.proposalTemplatePages.tenantId, tenantId))).orderBy(asc(s.proposalTemplatePages.position));
  if (!pages.length) return null;
  const doc = await PDFDocument.create();
  doc.setTitle(fill('Proposta {{cliente.nome}}', vars));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const boldItalic = await doc.embedFont(StandardFonts.HelveticaBoldOblique);
  const fontOf = (st: RichStyle) => (st.bold ? (st.italic ? boldItalic : bold) : st.italic ? italic : regular);
  const cfg = normalizeSections(t.sections);
  const useSections = cfg.enabled && t.purpose === 'proposta' && !!content;
  const drawFields = (page: PDFPage, i: number, W: number, H: number) => {
    for (const f of t.fields.filter((x) => x.page === i)) {
      const size = (f.size / 1000) * W;
      const maxW = (f.w / 100) * W;
      const color = hex(f.color);
      // texto formatado: **negrito**, *itálico*, __sublinhado__, listas com "- " e "1. "
      const lines = layoutRich(parseRich(fillRich(f.text, vars)), { maxW, size, base: { bold: f.bold }, measure: (t, st) => fontOf(st).widthOfTextAtSize(safeText(fontOf(st), t), size) });
      let y = H - (f.y / 100) * H - size;
      const lw = Math.max(0.6, size / 14);
      for (const line of lines) {
        const total = line.indent + line.width;
        const x0 = (f.x / 100) * W + (f.align === 'center' ? (maxW - total) / 2 : f.align === 'right' ? maxW - total : 0);
        if (line.marker?.kind === 'bullet') page.drawCircle({ x: x0 + size * 0.35, y: y + size * 0.33, size: size * 0.14, color });
        else if (line.marker) page.drawText(safeText(regular, line.marker.text), { x: x0, y, size, font: f.bold ? bold : regular, color });
        for (const r of line.runs) {
          const font = fontOf(r), x = x0 + line.indent + r.x;
          page.drawText(safeText(font, r.text), { x, y, size, font, color });
          if (r.underline) page.drawLine({ start: { x, y: y - size * 0.12 }, end: { x: x + r.w, y: y - size * 0.12 }, thickness: lw, color });
          if (f.strike) page.drawLine({ start: { x, y: y + size * 0.32 }, end: { x: x + r.w, y: y + size * 0.32 }, thickness: lw, color });
        }
        y -= size * 1.25;
      }
    }
  };
  const bgIdx = useSections && cfg.backgroundPage !== null && cfg.backgroundPage < pages.length ? cfg.backgroundPage : null;
  const after = Math.min(cfg.insertAfter, pages.length - 1);
  const sectionsHere = async () => {
    const bgPg = bgIdx !== null ? pages[bgIdx]! : null;
    const W = A4_W, H = bgPg ? (bgPg.height / bgPg.width) * W : W * 1.4142;
    const img = bgPg ? (bgPg.mime === 'image/png' ? await doc.embedPng(bgPg.data) : await doc.embedJpg(bgPg.data)) : null;
    await drawSections(doc, cfg, { img, W, H, drawFields: (p) => { if (bgIdx !== null) drawFields(p, bgIdx, W, H); } }, content!, vars, { regular, bold, italic, boldItalic });
  };
  if (useSections && after < 0) await sectionsHere();
  for (const [i, pg] of pages.entries()) {
    if (i === bgIdx) { if (useSections && i === after) await sectionsHere(); continue; }
    const img = pg.mime === 'image/png' ? await doc.embedPng(pg.data) : await doc.embedJpg(pg.data);
    const W = A4_W, H = (pg.height / pg.width) * W;
    const page = doc.addPage([W, H]);
    page.drawImage(img, { x: 0, y: 0, width: W, height: H });
    drawFields(page, i, W, H);
    if (useSections && i === after) await sectionsHere();
  }
  return { pdf: Buffer.from(await doc.save()), name: t.name };
}
