/** Histórico de versões do produto, revisado junto ao código. Não equivale a um registro de deploy. */
export type ReleaseCategory = 'novidade' | 'melhoria' | 'correcao' | 'seguranca';
export type ReleaseChange = { category: ReleaseCategory; module: string; title: string; detail: string };
export type ReleaseNote = { version: string; title: string; recordedOn: string | null; changes: readonly ReleaseChange[] };
export type BuildIdentity = { commit: string | null; builtAt: string | null; modified: boolean | null };

export const RELEASE_HISTORY: readonly ReleaseNote[] = [
  {
    version: '0.2.1', title: 'RevOps BKT — proteção de credenciais', recordedOn: '2026-12-20',
    changes: [
      { category: 'seguranca', module: 'Sistema', title: 'Sem senhas de demonstração no aplicativo', detail: 'A senha inicial é informada pelo operador; apenas hashes ficam no banco. Não é exibida no login nem nos logs.' },
      { category: 'seguranca', module: 'Integrações', title: 'Chaves fora do código', detail: 'Segredos das integrações continuam cifrados no banco; as chaves ficam fora dele. A chave vigente das instalações existentes é preservada.' },
      { category: 'seguranca', module: 'Desenvolvimento', title: 'Verificação de credenciais', detail: 'CI verifica novos commits e arquivos de credenciais rastreados, com saída redigida.' },
    ],
  },
  {
    version: '0.2.0', title: 'RevOps BKT — operação, governança e segurança', recordedOn: '2026-12-20',
    changes: [
      { category: 'novidade', module: 'Comunicação', title: 'SMTP por área', detail: 'Configuração independente para Comercial, Marketing, Sucesso e Sistema. Os novos canais precisam ser configurados antes de enviar.' },
      { category: 'novidade', module: 'Home', title: 'Início contextual por time', detail: 'Resumos próprios do Comercial, Marketing e carteira do CSM, com permissões existentes.' },
      { category: 'novidade', module: 'Marketing', title: 'Integrações digitais', detail: 'Campos e integrações para WordPress, newsletter e GA4, sujeitos à configuração das fontes.' },
      { category: 'melhoria', module: 'Sucesso do Cliente', title: 'Pesquisas com acompanhamento', detail: 'Histórico de tentativas, respostas e tratativas vinculadas à conta.' },
      { category: 'novidade', module: 'Playbooks', title: 'BKT Design System 2.0', detail: 'Kit de design, padrões de componentes e guia para reprodução visual por outros sistemas.' },
      { category: 'melhoria', module: 'Documentos', title: 'Document Studio BKT', detail: 'Editores de propostas e ofícios com visualização e preservação do timbrado.' },
      { category: 'melhoria', module: 'MyMind', title: 'Segundo cérebro da gestão', detail: 'Central privada de revisão, prioridades, buscas e recorrências.' },
      { category: 'novidade', module: 'Orçamento', title: 'Planejamento e governança', detail: 'Dashboard, grade anual em lote, execução, comprovação, auditoria e previsões.' },
      { category: 'seguranca', module: 'Orçamento', title: 'Centros de custo isolados', detail: 'Acesso e aprovações restritos ao escopo autorizado no servidor.' },
      { category: 'seguranca', module: 'Portal externo', title: 'Compartilhamento isolado', detail: 'Base independente de publicação de links de clientes; ativação depende de domínio, TLS e configuração da infraestrutura.' },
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
