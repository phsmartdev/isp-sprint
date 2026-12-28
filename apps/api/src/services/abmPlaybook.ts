/**
 * Playbook ABM BKT: treinamento de Account-Based Marketing na Central de Playbooks (seção independente, não no ABM
 * nem no Brand Hub). Criado pelo sistema como a versão 1.0 vigente; novas versões seguem a aprovação normal.
 * Conteúdo do Workshop de Marketing 2027 (especificação de 28/12/2026). Modelos e simulações são ilustrativos.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { contentText, nextReview, playbookCode, type AbmWidget, type Block, type PlaybookContent } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { todayIn } from './vacations';

export const ABM_PLAYBOOK_CONTEXT = 'sistema:playbook_abm';
let n = 0;
const id = () => `abm${(++n).toString(36)}`;
const H = (text: string): Block => ({ id: id(), type: 'heading', level: 1, text });
const H2 = (text: string): Block => ({ id: id(), type: 'heading', level: 2, text });
const T = (text: string): Block => ({ id: id(), type: 'text', text });
const C = (kind: 'atencao' | 'importante' | 'exemplo' | 'dica', title: string, text: string): Block => ({ id: id(), type: 'callout', kind, title, text });
const TB = (rows: string[][]): Block => ({ id: id(), type: 'table', header: true, rows });
const I = (widget: AbmWidget, title?: string): Block => ({ id: id(), type: 'abm_interactive', widget, ...(title ? { title } : {}) });
const ST = (items: [string, string][]): Block => ({ id: id(), type: 'steps', items: items.map(([title, text]) => ({ title, text })) });
const CK = (title: string, items: string[]): Block => ({ id: id(), type: 'checklist', mode: 'aprendizagem', title, items: items.map((t, i) => ({ id: `c${i + 1}`, text: t })) });

export function abmPlaybookContent(): PlaybookContent {
  n = 0;
  return { blocks: [
    H('Como usar este playbook'),
    T('Este é o guia de **Account-Based Marketing (ABM)** da BKT, a partir do Workshop de Marketing 2027. Ele ensina a escolher contas, mapear quem decide, montar plays e medir o resultado. Use **Apresentar** (no topo) para ver em tela cheia, um capítulo por vez; as setas ← e → do teclado navegam e o Esc sai. O sistema guarda o capítulo onde você parou.'),
    C('importante', 'Simulações não são a operação', 'Todos os exemplos e simulações deste playbook usam dados fictícios. Nada aqui grava, envia mensagem ou consulta dados reais. A operação acontece em Marketing › ABM, com as contas-alvo do trimestre.'),

    H('1. ABM na BKT'),
    T('ABM seleciona contas relevantes e coordena **Marketing, Comercial, Pré-Vendas, Produto e Sucesso do Cliente** para gerar evolução comercial. A unidade da estratégia é a **conta**, não o lead.'),
    I('funil'),
    C('dica', 'A diferença em uma frase', 'No funil tradicional, cada área cuida de uma etapa e o volume se perde no caminho. Na ABM, todas as áreas trabalham a mesma conta, cada uma com o seu papel.'),

    H('2. A pirâmide de contas-alvo'),
    TB([['Tier', 'Capacidade', 'Atuação'], ['1 — 1:1', 'Definida no trimestre', 'Plano exclusivo, pesquisa profunda, conteúdo personalizado e relacionamento consultivo.'], ['2 — 1:Few', 'Definida no trimestre', 'Pequenos clusters por problema, plays compartilhadas e personalização setorial.'], ['3 — 1:Many', 'Definida no trimestre', 'Ações segmentadas em escala, conteúdo e educação de mercado.']]),
    T('Pelo score IPC, a conta é **Tier 1 acima de 90 pontos**, **Tier 2 de 80 a 90** e **Tier 3 abaixo de 80**. A capacidade de cada Tier é definida a cada trimestre pela gestão, sem cotas fixas. A pirâmide contém **somente as contas-alvo escolhidas para o período**, não a carteira inteira. Tier indica intensidade de personalização e investimento, **não** etapa do funil.'),
    I('piramide'),

    H('3. Score IPC e classe estratégica'),
    T('A categorização da BKT já existe no CRM e é a fonte oficial. O **score IPC** soma sete critérios (de 20 a 100 pontos numa ficha completa). O ABM só usa o resultado: não recebe notas novas e não tem formulário de avaliação.'),
    TB([['Critério', 'Pontos possíveis', 'O que avalia'], ['Tamanho da conta (ACV anual consolidado)', '10 / 20 / 30', 'Valor anual consolidado dos contratos atuais.'], ['Potencial de receita adicional', '10 / 15 / 20', 'Espaço real para crescimento de receita na conta.'], ['Segmento / setor de atuação', '0 / 5 / 10', 'Aderência ao foco estratégico e IPC da BKT.'], ['Necessidade / criticidade do serviço', '0 / 5 / 10', 'Criticidade do serviço para a operação do cliente.'], ['Tempo de relacionamento', '0 / 5 / 10', 'Histórico formal de contratos e projetos e continuidade.'], ['Grau de relacionamento / acesso', '0 / 5 / 10', 'Acesso a decisores e influenciadores e abertura do cliente.'], ['Nível de preparação / maturidade da conta', '0 / 5 / 10', 'Governança, orçamento e capacidade de contratação.']]),
    T('Além do score, cada conta tem a **classe estratégica**, uma tag qualitativa do CRM que diz para que serve a conta: Reputação, Potencial, Expansão ou Aposta Estratégica. Score e classe são coisas diferentes: a classe orienta a finalidade da play, sem mudar o score.'),
    I('score'),
    C('atencao', 'Correção é no CRM', 'Conta sem score ou sem classe fica nas pendências do plano. A correção é feita no CRM, nunca no ABM.'),

    H('4. Contas, clusters e stakeholders'),
    T('A ficha ABM de uma conta-alvo mostra mercado, segmento, dono, CSM, IPC, classe, Tier, clusters, receita potencial, hipótese, portfólio, evidências e próxima ação. Toda evidência tem origem, data e grau de validação: diferencie **hipótese**, **validação** e **ausência de informação**.'),
    TB([['Cluster', 'Portfólio / problema'], ['Segurança pública', 'Cidades inteligentes; conectividade crítica, videomonitoramento.'], ['Educação', 'Conectividade escolar, rede óptica e tecnologia educacional.'], ['Governo digital', 'Comunicação de dados e modernização de redes.'], ['Enterprise e utilities', 'Links dedicados, continuidade, BKLOUD, colocation, VDI e BK Box.']]),
    T('Mapeie as funções **demandante, gestor técnico, administrativo/compras, decisor institucional** e, em B2B, **financeiro/operações**. Um contato pode ter mais de uma função. Escolha uma função abaixo e veja como a mensagem, a prova e o canal mudam.'),
    I('stakeholders'),
    H2('Comunicação por tipo de conta'),
    ST([['B2G', 'Material educacional por canais oficiais. Jamais prometer contratação, favorecer agentes públicos ou buscar acesso privilegiado.'], ['B2B', 'Diagnóstico consultivo: “Sua operação possui unidades críticas? Podemos avaliar cenários de redundância e continuidade.”'], ['Carteira', 'O CSM revisa capacidade, satisfação e consumo antes de propor expansão. Se houver risco, a prioridade é recuperar o serviço, não vender.']]),

    H('5. Canais, mensagens e ativações'),
    T('**Canal** é o meio; **ativação** é a ação nesse meio; **play** é a sequência de ativações orientada a objetivo, conta e resultado. Ação que não pertence a uma play é registrada como avulsa e não infla os indicadores de plays.'),
    TB([['Grupo', 'Canais', 'Finalidade'], ['Próprios', 'Site, blog, LinkedIn, Instagram, YouTube, newsletter', 'Autoridade e conteúdo'], ['Relacionamento', 'E-mail, WhatsApp corporativo, visitas e reuniões', 'Diálogo autorizado e avanço'], ['Experiência', 'Workshops, eventos, webinars, demos', 'Educação e validação técnica'], ['Pagos', 'LinkedIn Ads, Google Ads, Meta Ads, mídia regional', 'Distribuição segmentada'], ['Conquistados', 'Imprensa, associações e cases autorizados', 'Credibilidade e reputação']]),
    I('canais'),

    H('6. Plays B2G e B2B'),
    T('Uma play é um plano reutilizável, executado por conta ou por cluster dentro do trimestre. As etapas típicas são **conhecer, construir autoridade, engajar, demonstrar e qualificar**. Oportunidade nunca é criada automaticamente: o Comercial valida a necessidade e o próximo passo. Os quatro modelos abaixo são ilustrativos (referência: piloto de jan–mar de 2027).'),
    I('plays'),
    C('atencao', 'Integridade em B2G', 'Em todas as ações com órgãos públicos: procedimentos oficiais, isonomia, integridade e as políticas de compliance da BKT.'),

    H('7. Critério de sucesso e avaliação'),
    T('Uma play é bem-sucedida quando provoca a **evolução esperada nas contas-alvo**. Concluir tarefas não é obter resultado.'),
    TB([['Dimensão', 'O que medir'], ['Execução', 'Ações obrigatórias concluídas ÷ ações obrigatórias não canceladas. Sem ações, “não iniciado”.'], ['Engajamento', 'Contas distintas com interação qualificada e comprovada (resposta, reunião, participação relevante). Visualização avulsa não conta.'], ['Resultado', 'Indicador principal definido antes da aprovação, comparado à linha de base, à meta e à janela de medição, com evidência válida.']]),
    TB([['Resultado', 'Regra'], ['Bem-sucedida', 'Meta principal atingida e evidência validada.'], ['Parcialmente bem-sucedida', 'Evolução relevante comprovada, mas meta não alcançada.'], ['Sem sucesso', 'Janela encerrada e evidências suficientes de que não houve evolução relevante.'], ['Em avaliação', 'Janela aberta ou prova pendente. Ausência de dado não é zero.'], ['Cancelada', 'Cancelada com justificativa; sai do denominador de sucesso.']]),
    C('exemplo', 'B2G — segurança pública', '5 prefeituras-alvo; indicador = demandas qualificadas; base 0; meta 2 até o fim do trimestre. Execução 10/10, contas engajadas 4/5, demandas qualificadas 2/2 comprovadas no CRM: **bem-sucedida**, mesmo sem licitação ou contratação imediata.'),
    C('exemplo', 'B2B — expansão da carteira', '5 contas; indicador = oportunidades adicionais qualificadas; meta 3. Com 1 validada acima da base 0: **parcial**. Sem evidência suficiente: **em avaliação**, não “sem sucesso”.'),
    T('Taxa de sucesso do trimestre = bem-sucedidas ÷ (bem-sucedidas + parciais + sem sucesso). Exemplo: 9 sucessos, 2 parciais e 1 sem sucesso = 12 avaliadas e **75%**. Em avaliação e canceladas aparecem à parte.'),
    I('canvas'),

    H('8. Investimento e retorno'),
    T('A play **não tem orçamento próprio**: é uma forma de olhar o investimento de Marketing. Ela usa itens da Gestão Orçamentária, que continua controlando reservas, requisições, despesas e pagamentos. Nada é aprovado automaticamente pelo ABM.'),
    TB([['Indicador', 'Regra'], ['Previsto', 'Estimativa inicial da play, não necessariamente aprovada.'], ['Vigente', 'Alocação aprovada mais ajustes aprovados, por competência.'], ['Comprometido', 'Reservas ativas ainda não realizadas.'], ['Realizado / pago', 'Despesa reconhecida por competência / liquidação comprovada, separados.'], ['Disponível', 'Vigente − realizado − comprometido. Desvio negativo é economia aparente, não retorno.']]),
    T('**Resultado estratégico não é retorno financeiro.** Pipeline, valor de proposta, contrato assinado e receita reconhecida são estágios diferentes. ROI = (margem de contribuição incremental atribuída − investimento realizado) ÷ investimento realizado × 100, só com valores, janela e atribuição validados.'),
    I('orcamento'),
    C('exemplo', 'Expansão de infraestrutura (B2B)', 'Previsto e vigente R$ 10.000; realizado R$ 8.000; comprometido R$ 1.000; disponível R$ 1.000. Pipeline influenciado de R$ 120.000 **não é retorno**. Receita incremental validada R$ 40.000, custos variáveis R$ 24.000, margem R$ 16.000: ROI = (16.000 − 8.000) ÷ 8.000 = **100%**.'),

    H('9. Indicadores, responsabilidades e controles'),
    ST([['Estratégico', 'Receita realizada das contas-alvo, pipeline aberto, novos negócios e taxa de ganho = ganhos ÷ (ganhos + perdidos). Receita influenciada e direta nunca somadas.'], ['Tático', 'Contas engajadas, cobertura de stakeholders (funções mapeadas com contato validado ÷ funções esperadas), reuniões qualificadas e oportunidades ligadas à conta.'], ['Operacional', 'Contas-alvo por Tier e classe, pendências, plays, progresso, resultados, investimento e próximos passos, sempre com fonte, período e denominador.']]),
    TB([['Perfil', 'O que pode'], ['Diretoria e gestão autorizada', 'Visão consolidada no próprio escopo; aprovar, publicar e revisar regras.'], ['Marketing', 'Gerir conteúdo, canais, modelos, contas permitidas e ativações; encaminhar para aprovação.'], ['Comercial / Pré-Vendas / Produto', 'Contas e ações atribuídas, evidências, diagnósticos e oportunidades conforme o acesso ao CRM.'], ['Sucesso do Cliente', 'Carteira autorizada, saúde, expansão e tarefas pertinentes.'], ['Demais usuários', 'Este playbook, quando liberado; sem dados de contas, custos ou execução.']]),
    C('atencao', 'Integridade e LGPD', 'Em B2G, todos os materiais, ofertas e eventos passam pelas regras internas de integridade e pelos canais institucionais. Respeite a LGPD: minimização, retenção, opt-out e base legal. Nunca infira dados sensíveis nem extraia contatos privados.'),
    CK('Antes da sua primeira play', ['Sei a diferença entre Tier, score IPC e classe estratégica.', 'Sei que a pirâmide é só das contas-alvo do trimestre.', 'Sei distinguir canal, ativação e play.', 'Defino o indicador principal, a base, a meta, o prazo e a evidência antes de aprovar a play.', 'Sei que pipeline não é retorno e que ausência de dado não é zero.']),
  ] };
}

/** Cria o Playbook ABM BKT uma vez por empresa (idempotente, com trava para chamadas simultâneas). */
export async function ensureAbmPlaybook(db: DbOrTx, tenantId: string, tz = 'America/Sao_Paulo') {
  const done = await db.execute(sql`select 1 from playbook_versions where tenant_id = ${tenantId} and meta->'contexts' ? ${ABM_PLAYBOOK_CONTEXT} limit 1`);
  if (done.rows.length) return null;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pb-abm:${tenantId}`}))`);
    const again = await tx.execute(sql`select 1 from playbook_versions where tenant_id = ${tenantId} and meta->'contexts' ? ${ABM_PLAYBOOK_CONTEXT} limit 1`);
    if (again.rows.length) return null;
    const pick = await tx.select().from(s.playbookCategories).where(and(eq(s.playbookCategories.tenantId, tenantId), eq(s.playbookCategories.active, true), inArray(s.playbookCategories.prefix, ['MKT', 'COM'])));
    const cat = pick.find((c) => c.prefix === 'MKT') ?? pick[0] ?? (await tx.select().from(s.playbookCategories).where(and(eq(s.playbookCategories.tenantId, tenantId), eq(s.playbookCategories.active, true))).limit(1))[0];
    if (!cat) return null;
    const [st] = await tx.select().from(s.playbookSettings).where(eq(s.playbookSettings.tenantId, tenantId));
    const count = (await tx.select({ n: sql<number>`count(*)::int` }).from(s.playbooks).where(and(eq(s.playbooks.tenantId, tenantId), eq(s.playbooks.categoryId, cat.id))))[0]!.n;
    let seq = count + 1, code = playbookCode(st?.codePattern ?? '{CAT}-PB-{NUM}', cat.prefix, seq);
    while ((await tx.select({ id: s.playbooks.id }).from(s.playbooks).where(and(eq(s.playbooks.tenantId, tenantId), eq(s.playbooks.code, code)))).length) code = playbookCode(st?.codePattern ?? '{CAT}-PB-{NUM}', cat.prefix, ++seq);
    const today = todayIn(tz), content = abmPlaybookContent(), next = nextReview(today, 'semestral', null);
    const meta = {
      title: 'Playbook ABM BKT', description: 'Account-Based Marketing na BKT: pirâmide de contas-alvo, score IPC e classe estratégica, stakeholders, canais, plays B2G e B2B, critério de sucesso e retorno. Com apresentação e simulações.',
      keywords: ['abm', 'account-based marketing', 'plays', 'pirâmide', 'tier', 'ipc', 'stakeholders', 'canais', 'b2g', 'b2b', 'workshop 2027'], type: 'treinamento', criticality: 'media',
      ownerTeamId: null, costCenterId: null, maintainerId: null, visibility: 'corporativo', teamIds: [], costCenterIds: [], profiles: [], userIds: [],
      reviewPeriod: 'semestral', reviewCustomDays: null, nextReviewOn: next, requiresAck: false, contexts: [ABM_PLAYBOOK_CONTEXT],
    };
    const [p] = await tx.insert(s.playbooks).values({ tenantId, code, categoryId: cat.id, title: meta.title, description: meta.description, visibility: 'corporativo', reviewPeriod: 'semestral', lastReviewOn: today, nextReviewOn: next, requiresAck: false }).returning();
    const [v] = await tx.insert(s.playbookVersions).values({ tenantId, playbookId: p!.id, number: '1.0', status: 'vigente', meta, content: content as unknown as { blocks: unknown[] }, searchText: contentText(content), changeSummary: 'Versão inicial criada pelo sistema a partir do Workshop de Marketing 2027 (ABM, Plays e Orçamento).', relevant: true, publishedAt: new Date(), effectiveFrom: today }).returning();
    await tx.update(s.playbooks).set({ currentVersionId: v!.id }).where(eq(s.playbooks.id, p!.id));
    await tx.insert(s.playbookEvents).values({ tenantId, playbookId: p!.id, versionId: v!.id, type: 'publicada', note: 'Versão 1.0 publicada pelo sistema: Playbook ABM BKT. Novas versões seguem a aprovação normal.', actorId: null });
    return p!.id;
  });
}
