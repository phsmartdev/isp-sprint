/**
 * MyMind (ADR-096): memória privada de gestão. Vocabulário compartilhado por API e tela.
 * Nada aqui depende de banco: categorias, esferas, vínculos, ciclos mensais e o reconhecimento
 * da tela do RevOps a partir do endereço (padrão de integração dos módulos).
 */

export const MYMIND_CATEGORIES = [
  ['problema', 'Problema'], ['ganho', 'Ganho'], ['decisao', 'Decisão'], ['risco', 'Risco'], ['aprendizado', 'Aprendizado'],
  ['marco', 'Marco'], ['oportunidade', 'Oportunidade'], ['intervencao', 'Intervenção'], ['compromisso', 'Compromisso assumido'],
  ['percepcao', 'Percepção'], ['reflexao', 'Reflexão'], ['observacao', 'Observação'],
] as const;
export type MyMindCategory = (typeof MYMIND_CATEGORIES)[number][0];

export const MYMIND_SPHERES = [
  ['dentro', 'Dentro da minha gestão'], ['fora', 'Fora da minha gestão'], ['compartilhada', 'Compartilhada'],
  ['externo', 'Externo à empresa'], ['nao_identificada', 'Ainda não identificada'],
] as const;
export type MyMindSphere = (typeof MYMIND_SPHERES)[number][0];

export const MYMIND_STATUS = [['aberto', 'Em aberto'], ['acompanhando', 'Acompanhando'], ['resolvido', 'Resolvido'], ['arquivado', 'Arquivado']] as const;
export type MyMindStatus = (typeof MYMIND_STATUS)[number][0];

export const MYMIND_CRITICALITY = [['baixa', 'Baixa'], ['media', 'Média'], ['alta', 'Alta'], ['critica', 'Crítica']] as const;

/** Linha do tempo interna de um acontecimento (append-only). */
export const MYMIND_UPDATE_KINDS = [
  ['registro', 'Registro inicial'], ['esclarecimento', 'Esclarecimento'], ['evidencia', 'Nova evidência'], ['decisao', 'Decisão tomada'],
  ['impacto', 'Novo impacto'], ['responsavel', 'Responsável identificado'], ['acao', 'Ação executada'], ['retorno', 'Retorno recebido'],
  ['status', 'Mudança de status'], ['resolucao', 'Resolução'], ['reabertura', 'Reabertura'], ['aprendizado', 'Aprendizado'], ['vinculo', 'Vínculo'],
] as const;
export type MyMindUpdateKind = (typeof MYMIND_UPDATE_KINDS)[number][0];

export const MYMIND_LINK_KINDS = [
  ['causa', 'É causa de'], ['consequencia', 'É consequência de'], ['dependencia', 'Depende de'], ['recorrencia', 'Repete'],
  ['resolucao', 'Resolve'], ['impacto', 'Impacta'], ['relacionado', 'Relacionado a'],
] as const;
export type MyMindLinkKind = (typeof MYMIND_LINK_KINDS)[number][0];

export const mymindLabel = (list: readonly (readonly [string, string])[], key: string | null | undefined) => list.find((x) => x[0] === key)?.[1] ?? key ?? '';

/** Ciclo mensal (AAAA-MM) de uma data AAAA-MM-DD. */
export const mymindCycle = (dateIso: string) => dateIso.slice(0, 7);
export function mymindShiftCycle(cycle: string, delta: number) {
  const [y, m] = cycle.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
/** Item vindo de ciclo anterior que continua vivo (não some na virada do mês). */
export const mymindCarried = (e: { cycle: string; status: string }, cycle: string) => e.cycle < cycle && (e.status === 'aberto' || e.status === 'acompanhando');

/**
 * Padrão de integração: cada tela do RevOps que pode virar fonte do MyMind declara aqui o endereço da tela,
 * o tipo da fonte e o endpoint de leitura (o snapshot é montado no servidor com a permissão de quem captura).
 * Telas sem registro viram fonte genérica "tela" (endereço + filtros aplicados).
 */
export type MyMindScreen = { kind: string; module: string; pattern: RegExp; api: (id: string) => string };
const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
export const MYMIND_SCREENS: MyMindScreen[] = [
  { kind: 'contrato', module: 'Contratos', pattern: new RegExp(`^/contracts/${UUID}$`), api: (id) => `/contracts/${id}` },
  { kind: 'oportunidade', module: 'Oportunidades', pattern: new RegExp(`^/opportunities/${UUID}$`), api: (id) => `/opportunities/${id}` },
  { kind: 'cliente', module: 'Clientes', pattern: new RegExp(`^/customers/${UUID}$`), api: (id) => `/contacts/${id}` },
  { kind: 'projeto', module: 'Projetos', pattern: new RegExp(`^/projetos/${UUID}$`), api: (id) => `/projects/${id}` },
];
/** Telas que abrem o registro por parâmetro da consulta (ex.: /tarefas?task=…). */
const QUERY_SCREENS: { kind: string; module: string; path: string; param: string; api: (id: string) => string }[] = [
  { kind: 'tarefa', module: 'Tarefas', path: '/tarefas', param: 'task', api: (id) => `/tasks/${id}` },
];

/** Nome do módulo pela primeira parte do endereço (para telas sem registro: listas, painéis, relatórios). */
const SECTION_LABELS: Record<string, string> = {
  '': 'Início', contracts: 'Contratos', opportunities: 'Oportunidades', customers: 'Clientes', leads: 'Leads', tarefas: 'Tarefas',
  projetos: 'Projetos', budget: 'Orçamento', orcamento: 'Orçamento', cs: 'Sucesso do Cliente', abm: 'ABM', reports: 'Relatórios',
  relatorios: 'Relatórios', settings: 'Configurações', pessoas: 'Pessoas', indicadores: 'Indicadores', 'integracao-ia': 'API e IA',
};

export type MyMindContextRef = { kind: string; module: string; entityId: string | null; path: string; filters: Record<string, string>; api: string | null };

/** Reconhece a tela a partir do endereço (caminho + consulta). Filtros = parâmetros da consulta, exceto os do próprio MyMind. */
export function mymindResolve(url: string): MyMindContextRef {
  const u = new URL(url, 'http://x');
  const path = u.pathname.replace(/\/+$/, '') || '/';
  const filters: Record<string, string> = {};
  u.searchParams.forEach((v, k) => { if (!k.startsWith('mm') && v) filters[k] = v.slice(0, 200); });
  for (const sc of MYMIND_SCREENS) {
    const m = sc.pattern.exec(path);
    if (m) return { kind: sc.kind, module: sc.module, entityId: m[1]!, path, filters, api: sc.api(m[1]!) };
  }
  for (const q of QUERY_SCREENS) {
    const id = u.searchParams.get(q.param);
    if (path === q.path && id && new RegExp(`^${UUID}$`).test(id)) { delete filters[q.param]; return { kind: q.kind, module: q.module, entityId: id, path, filters, api: q.api(id) }; }
  }
  const section = path.split('/')[1] ?? '';
  return { kind: 'tela', module: SECTION_LABELS[section] ?? section.replace(/-/g, ' '), entityId: null, path, filters, api: null };
}

/** Semelhança simples de títulos (para sugerir "vincular a um acontecimento existente" e evitar duplicidade). */
export function mymindSimilar(a: string, b: string) {
  const words = (s: string) => new Set(s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 3));
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return 0;
  let common = 0;
  x.forEach((w) => { if (y.has(w)) common++; });
  return common / Math.min(x.size, y.size);
}
