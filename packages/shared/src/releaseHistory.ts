/** Histórico de versões do produto, revisado junto ao código. Não equivale a um registro de deploy. */
export type ReleaseCategory = 'novidade' | 'melhoria' | 'correcao' | 'seguranca';
export type ReleaseChange = { category: ReleaseCategory; module: string; title: string; detail: string };
export type ReleaseNote = { version: string; title: string; recordedOn: string | null; changes: readonly ReleaseChange[] };
export type BuildIdentity = { commit: string | null; builtAt: string | null; modified: boolean | null };

export const RELEASE_HISTORY: readonly ReleaseNote[] = [
  {
    version: '0.2.0', title: 'Notificações, identidade visual e histórico de versões', recordedOn: '2026-12-20',
    changes: [
      { category: 'novidade', module: 'Sistema', title: 'Histórico de versões', detail: 'Consulte a versão do sistema, as mudanças por versão e compare atualizações acumuladas.' },
      { category: 'melhoria', module: 'Dados Planejados', title: 'Menos notificações, mais foco', detail: 'Resumo diário por pessoa e canal, com e-mail e WhatsApp na mesma régua. Menções e escalonamentos críticos são enviados uma vez; dias, horários e canais podem ser configurados.' },
      { category: 'correcao', module: 'Dados Planejados', title: 'Controle de repetição', detail: 'Chamados sem responsável e vencidos deixam de gerar avisos repetitivos. Os avisos são suspensos quando a leitura do GLPI falha.' },
      { category: 'melhoria', module: 'Dados Planejados', title: 'Prioridade para aprovações e menções', detail: 'Aprovações pendentes e menções ao Comercial passam a aparecer logo abaixo dos indicadores, antes da fila de chamados.' },
      { category: 'melhoria', module: 'Comunicação', title: 'Identidade visual dos e-mails BKT', detail: 'Modelos automáticos internos e externos passam a compartilhar um padrão visual institucional, com prévias nas configurações e logotipo oficial incorporado.' },
    ],
  },
  { version: '0.1.0', title: 'Base anterior do RevOps', recordedOn: null, changes: [] },
];
export const APP_VERSION = RELEASE_HISTORY[0]!.version;
export const UNKNOWN_BUILD: BuildIdentity = { commit: null, builtAt: null, modified: null };

/** Retorna mudanças das versões posteriores a `from`, até `to`, da mais nova para a mais antiga. */
export function releaseChangesBetween(from: string, to: string, history = RELEASE_HISTORY): readonly ReleaseNote[] {
  const start = history.findIndex((r) => r.version === from);
  const end = history.findIndex((r) => r.version === to);
  if (start < 0 || end < 0 || start <= end) return [];
  return history.slice(end, start);
}

export type BuildComparison = 'aligned' | 'different' | 'unknown' | 'modified';
export function compareBuilds(frontVersion: string, frontend: BuildIdentity, backVersion: string, backend: BuildIdentity): BuildComparison {
  if (frontVersion !== backVersion) return 'different';
  if (frontend.commit && backend.commit && frontend.commit !== backend.commit) return 'different';
  if (frontend.modified || backend.modified) return 'modified';
  if (!frontend.commit || !backend.commit) return 'unknown';
  return 'aligned';
}
