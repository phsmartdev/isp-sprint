/**
 * Campos de formulário do site (WordPress: Contact Form 7, Elementor, WPForms, Gravity, formulário próprio).
 * Cada plugin manda os nomes de um jeito: "your-email", "form_fields[email]", "fields[email][value]", ou o rótulo
 * do campo ("E-mail", "Seu nome"). Aqui tudo vira uma chave simples (sem acento, minúscula, com _) para achar o dado certo.
 */

/** "form_fields[E-mail]" → "e_mail"; "Seu Nome" → "seu_nome"; "your-email" → "your_email". */
export function fieldKey(k: string) {
  let x = k.trim();
  const inner = /^(?:form_fields|fields|form|wpforms\[fields\]|input)\[([^\]]+)\](?:\[(?:value|raw_value)\])?$/i.exec(x) ?? /^([^[\]]+)\[(?:value|raw_value)\]$/i.exec(x);
  if (inner) x = inner[1]!;
  return x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : Array.isArray(v) ? v.map(str).filter(Boolean).join(', ') || null : null);

/**
 * Achata o corpo em { chave simples: valor }. Aceita o formato "avançado" do Elementor
 * ({ fields: { email: { title, value } } }) e guarda o valor também pelo rótulo do campo.
 */
export function flattenForm(body: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (k: string, v: unknown) => { const key = fieldKey(k), val = str(v)?.trim(); if (key && val && !(key in out)) out[key] = val.slice(0, 4000); };
  const walk = (o: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const f = v as Record<string, unknown>;
        if ('value' in f || 'raw_value' in f) { const val = f.value ?? f.raw_value; put(k, val); if (typeof f.title === 'string') put(f.title, val); if (typeof f.id === 'string') put(f.id, val); }
        else if (['fields', 'form_fields', 'form', 'data', 'meta'].includes(k.toLowerCase())) walk(f);
      } else put(k, v);
    }
  };
  if (body && typeof body === 'object' && !Array.isArray(body)) walk(body as Record<string, unknown>);
  return out;
}

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;
/** Apelidos de cada dado (já em chave simples). A ordem importa: o primeiro que existir vence. */
export const FORM_ALIASES = {
  name: ['nome', 'name', 'your_name', 'seu_nome', 'nome_completo', 'full_name', 'fullname', 'nome_e_sobrenome', 'first_name', 'primeiro_nome', 'contato', 'responsavel'],
  email: ['email', 'e_mail', 'your_email', 'seu_email', 'seu_e_mail', 'email_corporativo', 'e_mail_corporativo', 'endereco_de_email', 'email_address', 'mail'],
  phone: ['telefone', 'phone', 'whatsapp', 'celular', 'your_phone', 'your_tel', 'tel', 'fone', 'telefone_whatsapp', 'whatsapp_telefone', 'seu_telefone', 'seu_whatsapp', 'telefone_celular', 'numero'],
  message: ['mensagem', 'message', 'your_message', 'sua_mensagem', 'comentario', 'comentarios', 'duvida', 'assunto_mensagem', 'observacoes', 'descricao', 'como_podemos_ajudar'],
  interest: ['interesse', 'interest', 'servico', 'solucao', 'produto', 'assunto', 'subject', 'your_subject', 'area_de_interesse', 'servico_de_interesse'],
  company: ['empresa', 'company', 'razao_social', 'organizacao', 'orgao', 'your_company', 'instituicao', 'instituicao_ou_empresa', 'empresa_ou_orgao', 'nome_da_empresa', 'sua_empresa'],
  document: ['cnpj', 'cpf_cnpj', 'documento', 'document', 'cpf'],
  city: ['cidade', 'city', 'municipio', 'sua_cidade', 'cidade_uf'],
  sector: ['setor', 'sector', 'natureza', 'tipo_de_cliente', 'segmento', 'publico_ou_privado'],
  page: ['pagina', 'page', 'page_url', 'url_da_pagina', 'referer', 'referrer', 'source_url', 'url'],
} as const;
export type FormField = keyof typeof FORM_ALIASES;

/** Dados do formulário: pelos apelidos; o e-mail, se nenhum campo tiver nome de e-mail, é o único valor com cara de e-mail. */
export function readForm(body: unknown) {
  const flat = flattenForm(body);
  const pick = (f: FormField) => FORM_ALIASES[f].map((k) => flat[k]).find((v) => v) ?? null;
  const v = Object.fromEntries((Object.keys(FORM_ALIASES) as FormField[]).map((f) => [f, pick(f)])) as Record<FormField, string | null>;
  if (v.email && !EMAIL.test(v.email)) v.email = null;
  if (!v.email) { const found = [...new Set(Object.values(flat).filter((x) => EMAIL.test(x)).map((x) => x.toLowerCase()))]; if (found.length === 1) v.email = found[0]!; }
  if (!v.name) { const k = Object.keys(flat).find((x) => /(^|_)(nome|name)($|_)/.test(x) && !/empresa|company|orgao|organiza/.test(x)); if (k) v.name = flat[k]!; }
  if (!v.phone) { const k = Object.keys(flat).find((x) => /(tel|fone|whats|celular)/.test(x)); if (k) v.phone = flat[k]!; }
  const used = new Set<string>(Object.values(FORM_ALIASES).flat());
  const extra = Object.fromEntries(Object.entries(flat).filter(([k, x]) => !used.has(k) && !k.startsWith('_') && !/^(hp_|g_recaptcha|recaptcha|cf_turnstile|wpcf7|_wp|form_id|post_id|queried_id|referer_title|action|nonce)/.test(k) && x !== v.email && x !== v.name && x !== v.phone).slice(0, 15));
  return { ...v, email: v.email?.toLowerCase() ?? null, extra, flat };
}

/** Corpo multipart/form-data só com campos de texto (arquivos são ignorados). */
export function parseMultipart(body: Buffer, contentType: string): Record<string, string | string[]> {
  const b = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType); if (!b) return {};
  const boundary = `--${(b[1] ?? b[2])!.trim()}`, text = body.toString('latin1'), out: Record<string, string | string[]> = {};
  for (const part of text.split(boundary).slice(1)) {
    if (part.startsWith('--')) break;
    const sep = part.indexOf('\r\n\r\n'); if (sep < 0) continue;
    const head = part.slice(0, sep), name = /name="([^"]*)"/i.exec(head)?.[1]; if (!name || /filename=/i.test(head)) continue;
    const value = Buffer.from(part.slice(sep + 4).replace(/\r\n$/, ''), 'latin1').toString('utf8');
    const key = Buffer.from(name, 'latin1').toString('utf8'), prev = out[key];
    out[key] = prev === undefined ? value : Array.isArray(prev) ? [...prev, value] : [prev, value];
  }
  return out;
}

/** urlencoded mantendo campos repetidos (caixas de seleção). */
export function parseUrlencoded(body: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of new URLSearchParams(body)) { const prev = out[k]; out[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v]; }
  return out;
}
