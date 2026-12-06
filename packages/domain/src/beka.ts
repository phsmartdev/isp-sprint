/**
 * Béka (ADR-099) — regras puras: escopo (só licitação), ciclo de vida e validação de Skills (padrão Agent Skills,
 * agentskills.io), leitura segura do frontmatter, roteamento de modelos, custo e orçamento. Nada aqui chama rede nem banco.
 */

// ------------------------------------------------------------------ escopo

/** A Béka só existe em oportunidades cujo Tipo de venda é Licitação (B2G não é sinônimo de licitação). */
export const BEKA_SALE_KIND = 'licitacao';
export const bekaEligible = (o: { saleKind?: string | null }) => o.saleKind === BEKA_SALE_KIND;

// ------------------------------------------------------------------ provedores, atividades e roteamento

export const AI_PROVIDERS = ['openai', 'anthropic'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const AI_PROVIDER_LABELS: Record<AiProvider, string> = { openai: 'OpenAI (GPT)', anthropic: 'Anthropic (Claude)' };

/** Classes de atividade usadas pelo roteador (a Skill declara a sua; a analista nunca escolhe modelo). */
export const AI_ACTIVITIES = [
  ['classificacao', 'Classificação'], ['extracao', 'Extração estruturada'], ['normalizacao', 'Normalização'], ['resumo', 'Resumo'],
  ['interpretacao_simples', 'Interpretação simples'], ['interpretacao_complexa', 'Interpretação complexa'], ['clausulas', 'Análise de cláusulas'],
  ['comparacao', 'Comparação documental'], ['avaliacao_tecnica', 'Avaliação de exigências técnicas'], ['conversa', 'Conversa com a analista'],
] as const;
export type AiActivity = (typeof AI_ACTIVITIES)[number][0];

/** Uma regra de roteamento: atividade → provedor e modelo preferidos e um fallback. Modelos vêm do cadastro, nunca do código. */
export type AiRoute = { activity: AiActivity; provider: AiProvider; modelId: string; fallbackProvider?: AiProvider | null; fallbackModelId?: string | null };
export type AiModel = { id: string; provider: AiProvider; modelId: string; label: string; active: boolean; contextTokens?: number | null; tier: 'economico' | 'avancado' };

/**
 * Escolhe o modelo da atividade: preferência da Skill > regra da atividade > padrão por classe (econômico GPT para
 * extração/resumo, avançado Claude para interpretação complexa) entre os modelos ATIVOS cadastrados. Null = nenhum configurado.
 */
export function pickModel(o: {
  activity: AiActivity; models: AiModel[]; routes: AiRoute[]; available: Record<AiProvider, boolean>;
  skillPref?: { provider?: AiProvider | null; modelId?: string | null; fallbackProvider?: AiProvider | null; fallbackModelId?: string | null } | null;
}): { primary: AiModel; fallback: AiModel | null } | null {
  const usable = o.models.filter((m) => m.active && o.available[m.provider]);
  const find = (p?: AiProvider | null, id?: string | null) => (p && id ? usable.find((m) => m.provider === p && m.modelId === id) ?? null : null);
  const route = o.routes.find((r) => r.activity === o.activity);
  const complex = ['interpretacao_complexa', 'clausulas', 'comparacao', 'avaliacao_tecnica'].includes(o.activity);
  const byClass = usable.filter((m) => m.provider === (complex ? 'anthropic' : 'openai') && m.tier === (complex ? 'avancado' : 'economico'))[0]
    ?? usable.filter((m) => m.tier === (complex ? 'avancado' : 'economico'))[0] ?? usable[0] ?? null;
  const primary = find(o.skillPref?.provider, o.skillPref?.modelId) ?? find(route?.provider, route?.modelId) ?? byClass;
  if (!primary) return null;
  const fb = find(o.skillPref?.fallbackProvider, o.skillPref?.fallbackModelId) ?? find(route?.fallbackProvider, route?.fallbackModelId)
    ?? usable.find((m) => m.provider !== primary.provider && m.tier === primary.tier) ?? null;
  return { primary, fallback: fb && fb.id !== primary.id ? fb : null };
}

// ------------------------------------------------------------------ custo e orçamento

/** Preço do modelo em US$ por 1 milhão de tokens (texto decimal, versionado no banco). */
export type AiPrice = { inputPerM: string; outputPerM: string; cacheReadPerM?: string | null };
/** Custo em micro-dólares (inteiro, sem ponto flutuante acumulando erro). Null quando não há preço cadastrado. */
export function costMicroUsd(usage: { input: number; output: number; cacheRead?: number }, price: AiPrice | null): number | null {
  if (!price) return null;
  const p = (s: string | null | undefined) => (s == null || s === '' ? null : Number(s));
  const i = p(price.inputPerM), out = p(price.outputPerM), cr = p(price.cacheReadPerM) ?? i;
  if (i == null || out == null || !Number.isFinite(i) || !Number.isFinite(out)) return null;
  return Math.round((usage.input - (usage.cacheRead ?? 0)) * i + usage.output * out + (usage.cacheRead ?? 0) * (cr ?? i));
}
export const microUsdToBrlCents = (micro: number, usdBrl: number) => Math.round((micro / 1_000_000) * usdBrl * 100);

export type AiBudget = { monthlyBrlCents?: number | null; perProviderBrlCents?: Partial<Record<AiProvider, number | null>>; perOpportunityBrlCents?: number | null; perRunBrlCents?: number | null; perRunTokens?: number | null; alertPct?: number | null };
export type AiSpend = { monthBrlCents: number; providerMonthBrlCents: Partial<Record<AiProvider, number>>; opportunityBrlCents: number };

/**
 * Pode gastar mais esta execução? Considera o gasto do mês + a estimativa (já reservada). Retorna o motivo do bloqueio.
 * Atingido o limite, atividades determinísticas e consulta ao conhecimento continuam: só a chamada de IA é suspensa.
 */
export function budgetCheck(b: AiBudget, spend: AiSpend, est: { provider: AiProvider; brlCents: number; tokens: number }, opts: { override?: boolean } = {}): { ok: true; alert: boolean } | { ok: false; reason: string } {
  if (opts.override) return { ok: true, alert: false };
  if (b.perRunTokens && est.tokens > b.perRunTokens) return { ok: false, reason: `Limite de tokens por execução (${b.perRunTokens.toLocaleString('pt-BR')}) seria ultrapassado.` };
  if (b.perRunBrlCents != null && est.brlCents > b.perRunBrlCents) return { ok: false, reason: 'Limite de custo por execução seria ultrapassado.' };
  if (b.monthlyBrlCents != null && spend.monthBrlCents + est.brlCents > b.monthlyBrlCents) return { ok: false, reason: 'Orçamento mensal de IA atingido.' };
  const pl = b.perProviderBrlCents?.[est.provider];
  if (pl != null && (spend.providerMonthBrlCents[est.provider] ?? 0) + est.brlCents > pl) return { ok: false, reason: `Limite mensal do provedor ${AI_PROVIDER_LABELS[est.provider]} atingido.` };
  if (b.perOpportunityBrlCents != null && spend.opportunityBrlCents + est.brlCents > b.perOpportunityBrlCents) return { ok: false, reason: 'Limite de custo da oportunidade atingido.' };
  const alert = !!(b.monthlyBrlCents && b.alertPct && spend.monthBrlCents + est.brlCents >= (b.monthlyBrlCents * b.alertPct) / 100);
  return { ok: true, alert };
}

/** Estimativa grosseira de tokens (≈4 caracteres por token) só para a reserva de orçamento antes da chamada. */
export const estimateTokens = (chars: number) => Math.ceil(chars / 4);

// ------------------------------------------------------------------ Skills: ciclo de vida

export const SKILL_STATUS = [
  ['importada', 'Importada'], ['aguardando_revisao', 'Aguardando revisão'], ['em_configuracao', 'Em configuração'], ['em_teste', 'Em teste'],
  ['aprovada', 'Aprovada'], ['ativa', 'Ativa'], ['inativa', 'Inativa'], ['incompativel', 'Incompatível'], ['arquivada', 'Arquivada'],
] as const;
export type SkillStatus = (typeof SKILL_STATUS)[number][0];

/** Transições permitidas (a Skill nunca muda o próprio status: só um administrador, pela API). */
export const SKILL_TRANSITIONS: Record<SkillStatus, SkillStatus[]> = {
  importada: ['aguardando_revisao', 'arquivada'],
  aguardando_revisao: ['em_configuracao', 'em_teste', 'incompativel', 'arquivada'],
  em_configuracao: ['em_teste', 'aguardando_revisao', 'arquivada'],
  em_teste: ['aprovada', 'em_configuracao', 'incompativel', 'arquivada'],
  aprovada: ['ativa', 'em_configuracao', 'arquivada'],
  ativa: ['inativa'],
  inativa: ['ativa', 'em_configuracao', 'arquivada'],
  incompativel: ['aguardando_revisao', 'arquivada'],
  arquivada: [],
};
export const canTransitionSkill = (from: SkillStatus, to: SkillStatus) => SKILL_TRANSITIONS[from].includes(to);

export const COMPATIBILITY = [['compativel', 'Compatível'], ['restricoes', 'Compatível com restrições'], ['requer_configuracao', 'Requer configuração'], ['requer_revisao', 'Requer revisão'], ['incompativel', 'Incompatível']] as const;
export type Compatibility = (typeof COMPATIBILITY)[number][0];

/** Ferramentas do RevOps que uma Skill pode pedir (a autorização é da configuração administrativa, nunca da Skill). */
export const BEKA_TOOLS = [
  ['get_opportunity', 'Ler a oportunidade', 'leitura'], ['get_opportunity_documents', 'Listar anexos da oportunidade', 'leitura'],
  ['get_document_content', 'Ler o texto de um anexo', 'leitura'], ['search_qualification_documents', 'Buscar no catálogo de habilitação', 'leitura'],
  ['get_playbook_rules', 'Ler as regras do playbook de licitações', 'leitura'], ['get_opportunity_history', 'Ler o histórico da oportunidade', 'leitura'],
  ['append_opportunity_history', 'Registrar no histórico', 'escrita'], ['create_opportunity_task', 'Criar atividade da oportunidade', 'escrita'],
  ['register_pending_issue', 'Registrar pendência', 'escrita'], ['register_evidence', 'Registrar evidência', 'escrita'],
] as const;
export type BekaTool = (typeof BEKA_TOOLS)[number][0];

// ------------------------------------------------------------------ Skills: frontmatter e validação

/**
 * Frontmatter YAML do SKILL.md, em subconjunto seguro: só chaves simples, textos (inclusive em várias linhas e
 * blocos `>`/`|`), listas de textos e um nível de mapa (metadata). Sem tags, âncoras, aliases nem tipos de objeto:
 * conteúdo fora disso é recusado (não executa nada).
 */
export type Frontmatter = Record<string, string | string[] | Record<string, string>>;
export function parseSkillMd(md: string): { ok: true; frontmatter: Frontmatter; body: string } | { ok: false; error: string } {
  const text = md.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) return { ok: false, error: 'SKILL.md sem frontmatter (bloco entre linhas ---).' };
  const lines = m[1]!.split('\n');
  const fm: Frontmatter = {};
  const unq = (v: string) => { const t = v.trim(); return (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")) ? t.slice(1, -1) : t; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/[&*!]\w|<<:/.test(line.split(':')[0] ?? '') || /:\s*[&*!]/.test(line)) return { ok: false, error: `Recurso de YAML não aceito na linha ${i + 1} (âncora, alias ou tag).` };
    const kv = /^([A-Za-z0-9_-]+):\s?(.*)$/.exec(line);
    if (!kv) return { ok: false, error: `Linha ${i + 1} do frontmatter não reconhecida.` };
    const key = kv[1]!, rest = kv[2]!;
    const child: string[] = [];
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]!) || lines[i + 1] === '')) child.push(lines[++i]!);
    if (rest.trim() === '>' || rest.trim() === '|' || rest.trim() === '>-' || rest.trim() === '|-') {
      const body = child.map((c) => c.trim());
      fm[key] = rest.trim().startsWith('|') ? body.join('\n').trim() : body.join(' ').replace(/\s+/g, ' ').trim();
    } else if (rest.trim() === '' && child.some((c) => /^\s+-\s/.test(c))) {
      fm[key] = child.filter((c) => c.trim()).map((c) => unq(c.replace(/^\s+-\s?/, '')));
    } else if (rest.trim() === '' && child.length) {
      const map: Record<string, string> = {};
      for (const c of child) { if (!c.trim()) continue; const kv2 = /^\s+([A-Za-z0-9_.-]+):\s?(.*)$/.exec(c); if (!kv2) return { ok: false, error: `Mapa "${key}" com linha não reconhecida.` }; map[kv2[1]!] = unq(kv2[2]!); }
      fm[key] = map;
    } else if (/^\[.*\]$/.test(rest.trim())) {
      fm[key] = rest.trim().slice(1, -1).split(',').map((x) => unq(x)).filter(Boolean);
    } else {
      fm[key] = unq([rest, ...child.map((c) => c.trim())].join(' ').replace(/\s+/g, ' '));
    }
  }
  return { ok: true, frontmatter: fm, body: m[2]!.trim() };
}

export type SkillFile = { path: string; size: number; kind: 'skill' | 'reference' | 'script' | 'asset' | 'other' };
export type SkillValidation = { ok: boolean; name: string | null; description: string | null; errors: string[]; warnings: string[]; compatibility: Compatibility; scripts: string[]; references: string[]; assets: string[]; requestedTools: string[]; needsNetwork: boolean; needsCredentials: boolean };

const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Caminho relativo seguro: sem raiz, sem "..", sem barras invertidas, sem nulos. */
export function safeRelPath(p: string) {
  if (!p || p.includes('\0') || p.includes('\\') || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return false;
  return !p.split('/').some((seg) => seg === '..' || seg === '.');
}
const EXEC_EXT = /\.(py|sh|bash|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd|exe|bin|dll|so|dylib|jar|php)$/i;

/** Valida um pacote (já desempacotado) segundo a especificação Agent Skills e as regras do RevOps. Só código, sem IA. */
export function validateSkillPackage(dir: string, files: { path: string; size: number; text?: string | null }[]): SkillValidation {
  const errors: string[] = [], warnings: string[] = [];
  const md = files.find((f) => f.path === 'SKILL.md');
  const res: SkillValidation = { ok: false, name: null, description: null, errors, warnings, compatibility: 'incompativel', scripts: [], references: [], assets: [], requestedTools: [], needsNetwork: false, needsCredentials: false };
  if (!md?.text) { errors.push('Falta o arquivo SKILL.md.'); return res; }
  const p = parseSkillMd(md.text);
  if (!p.ok) { errors.push(p.error); return res; }
  const name = typeof p.frontmatter.name === 'string' ? p.frontmatter.name : null;
  const description = typeof p.frontmatter.description === 'string' ? p.frontmatter.description : null;
  res.name = name; res.description = description;
  if (!name) errors.push('Frontmatter sem "name".');
  else {
    if (name.length > 64 || !NAME_RE.test(name)) errors.push('"name" deve ter até 64 caracteres: letras minúsculas, números e hífens (sem hífen no início, no fim ou repetido).');
    if (dir && dir !== name) warnings.push(`O nome (${name}) difere da pasta (${dir}).`);
  }
  if (!description) errors.push('Frontmatter sem "description".');
  else if (description.length > 1024) errors.push('"description" passa de 1024 caracteres.');
  if (!p.body) warnings.push('SKILL.md sem instruções no corpo.');
  for (const f of files) {
    if (!safeRelPath(f.path)) { errors.push(`Caminho inseguro: ${f.path}`); continue; }
    if (f.path === 'SKILL.md') continue;
    if (f.path.startsWith('references/')) res.references.push(f.path);
    else if (f.path.startsWith('scripts/') || EXEC_EXT.test(f.path)) res.scripts.push(f.path);
    else if (f.path.startsWith('assets/')) res.assets.push(f.path);
  }
  // referências citadas no SKILL.md precisam existir
  for (const ref of p.body.match(/\b(?:references|assets|scripts)\/[\w./-]+/g) ?? []) {
    const clean = ref.replace(/[.,;:)]+$/, '');
    if (!files.some((f) => f.path === clean)) warnings.push(`Arquivo citado no SKILL.md não está no pacote: ${clean}`);
  }
  const tools = p.frontmatter['allowed-tools'];
  res.requestedTools = Array.isArray(tools) ? tools : typeof tools === 'string' ? tools.split(/[\s,]+/).filter(Boolean) : [];
  const known = new Set(BEKA_TOOLS.map((t) => t[0] as string));
  const unknownTools = res.requestedTools.filter((t) => !known.has(t));
  const allText = [md.text, ...files.map((f) => f.text ?? '')].join('\n');
  res.needsNetwork = /\b(https?:\/\/(?!agentskills\.io)[^\s)]+\/api|curl |wget |requests\.(get|post)|fetch\()/i.test(allText);
  res.needsCredentials = /\b(api[_-]?key|secret|token|password|senha)\s*[:=]/i.test(allText) || /process\.env|os\.environ/.test(allText);
  if (errors.length) { res.compatibility = 'incompativel'; return res; }
  res.ok = true;
  if (res.scripts.length) warnings.push(`${res.scripts.length} script(s) armazenado(s) e bloqueado(s): scripts externos não são executados nesta versão.`);
  if (unknownTools.length) warnings.push(`Ferramentas que o RevOps não oferece: ${unknownTools.join(', ')}.`);
  if (res.needsNetwork) warnings.push('A Skill menciona acesso à internet: chamadas externas não são feitas pela Béka.');
  if (res.needsCredentials) warnings.push('A Skill menciona credenciais ou variáveis de ambiente: nunca são fornecidas a Skills.');
  res.compatibility = res.needsCredentials ? 'requer_revisao' : unknownTools.length ? 'requer_configuracao' : (res.scripts.length || res.needsNetwork) ? 'restricoes' : 'compativel';
  return res;
}

// ------------------------------------------------------------------ cache

/** Chave de cache determinística: tudo o que muda o resultado entra na chave (inclusive versões e modelo). */
export function cacheKeyParts(p: { skill: string; skillVersionHash: string; activity: string; docHashes?: string[]; schemaVersion?: string; rulesVersion?: string; context?: unknown; companyCnpj?: string | null; opportunityId?: string | null; modelId: string }) {
  return JSON.stringify({ ...p, docHashes: [...(p.docHashes ?? [])].sort() });
}
