/**
 * Playbook institucional "Guia de Design RevOps" (pedido do Paulo, 15/12: a Zenith quer usar o mesmo visual do RevOps).
 * Explica, para quem aprova e para o desenvolvedor de outro sistema, como aplicar o visual sem mexer no back-end.
 * O código (tokens, preset Tailwind, base CSS e vitrine) fica em docs/design-kit; este playbook é a versão didática.
 * Criado uma vez por empresa; novas versões seguem a aprovação normal da Central de Playbooks.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { contentText, nextReview, playbookCode, type Block, type PlaybookContent } from '@isp/domain';
import type { DbOrTx } from '../db/client';
import * as s from '../db/schema';
import { todayIn } from './vacations';

export const DESIGN_GUIDE_CONTEXT = 'sistema:guia_design';
export const DESIGN_KIT_URL = 'https://github.com/phsmartdev/isp-sprint/tree/main/docs/design-kit';

let n = 0;
const id = () => `d${(n++).toString(36)}`;
const H = (text: string, level: 1 | 2 = 1): Block => ({ id: id(), type: 'heading', level, text });
const T = (text: string): Block => ({ id: id(), type: 'text', text });
const C = (kind: 'atencao' | 'importante' | 'exemplo' | 'dica', title: string, text: string): Block => ({ id: id(), type: 'callout', kind, title, text });
const TB = (rows: string[][]): Block => ({ id: id(), type: 'table', header: true, rows });

export function designGuideContent(): PlaybookContent {
  n = 0;
  return { blocks: [
    C('importante', 'Para que serve', 'Levar o **visual do RevOps** (cores, letras, botões, cards, tabelas, menus e tema escuro) para outro sistema, como a **Zenith**, **sem mexer no back-end** dele. Muda só a aparência: o que o sistema envia e recebe continua exatamente igual.'),
    H('BKT Design System 2.0.0'),
    T('O kit agora tem dois caminhos: CSS portátil escopado para qualquer tecnologia ou preset Tailwind 3. O código não depende dos módulos de negócio do RevOps. Baixe o kit nessa página, copie instruções para IA e abra a vitrine offline; o pacote não contém dados reais, credenciais ou autenticação.'),
    H('Em uma frase'),
    T('O desenvolvedor da Zenith instala o **kit de design**, troca a apresentação de cada tela, confere os contratos existentes e mantém uma versão anterior testada para reversão.'),
    H('O que vai no kit'),
    TB([
      ['Arquivo', 'O que é', 'Quem usa'],
      ['AGENTS.md / DESIGN_SYSTEM.md', 'Instruções obrigatórias para IA e especificação dos componentes.', 'Obrigatório'],
      ['tokens.json', 'Valores oficiais e pares de contraste, legíveis por máquinas.', 'Obrigatório'],
      ['skin.css / portable.css', 'CSS escopado e componentes HTML, sem dependência do Tailwind.', 'Qualquer stack'],
      ['patterns/SCREEN_PATTERNS.md', 'Modelos de telas e critérios para homologação.', 'Desenvolvedor'],
      ['tokens.css', 'Todas as cores, sombras e cantos, com tema claro e escuro. Funciona em qualquer tecnologia.', 'Obrigatório'],
      ['tailwind-preset.js', 'Liga as classes do Tailwind (bg-primary, text-muted…) às cores do kit.', 'Se a Zenith usa Tailwind'],
      ['base.css', 'Fonte, foco do teclado, card, campo de formulário, números alinhados, "nada estoura o card", impressão.', 'Se a Zenith usa Tailwind'],
      ['vitrine.html', 'Catálogo offline com dashboard, lista, ficha, Kanban, formulário e configurações interativos.', 'Referência visual para copiar'],
      ['README.md', 'Manual técnico completo, com as classes de cada componente.', 'Desenvolvedor'],
    ]),
    { id: id(), type: 'link', url: DESIGN_KIT_URL, label: 'Kit de design no repositório (docs/design-kit)' },
    C('dica', 'Para quem não tem acesso ao repositório', 'Use **Baixar Design System** nesta página. A distribuição é versionada e não exige acesso ao repositório. Compartilhe só com desenvolvedores autorizados.'),

    H('Regra de ouro: não quebrar o back-end'),
    T('O visual é uma "pintura" por cima do sistema. A pintura pode mudar à vontade; os canos não.'),
    TB([
      ['Pode mudar', 'Não pode mudar'],
      ['Classes e estilos (CSS)', 'Endereço (URL) e método das chamadas ao servidor'],
      ['Organização dos blocos da tela', 'Nomes dos campos enviados e recebidos'],
      ['Componentes de aparência (botão, card, tabela)', 'Formato dos valores enviados (datas, dinheiro, números)'],
      ['Ícones, letras e cores', 'Validações e regras de negócio'],
      ['Textos de tela', 'Login, permissões, endereços das telas e marcações usadas pelos testes'],
    ]),
    C('atencao', 'Formatar só na tela', 'Valores aparecem em português (R$ 1.234,56 e 15/12/2026), mas são **enviados** ao servidor no formato que ele já usa hoje. Trocar o formato de envio é o jeito mais comum de "quebrar o back" sem perceber.'),
    T('**Como separar:** o componente que busca e salva os dados continua igual; ele só passa os dados para um componente de aparência novo. Assim a troca visual nunca encosta na comunicação com o servidor.'),

    H('Passo a passo da migração'),
    { id: id(), type: 'steps', items: [
      { title: 'Instalar o kit', text: 'Copiar tokens.css (e, se usar Tailwind, o preset e o base.css), instalar as fontes Work Sans e Orbitron. Detalhes no README.md do kit.' },
      { title: 'Ligar por uma chave', text: 'Use o CSS escopado em data-bkt-ui ou um build/branch separado. Preserve markup e estilo antigos. Teste a reversão antes de publicar.' },
      { title: 'Começar pela moldura', text: 'Menu lateral, cabeçalho da página e fundo. Isso já muda a cara do sistema inteiro com pouco risco.' },
      { title: 'Uma tela por vez', text: 'Trocar botões, cards, tabelas, abas e formulários de uma tela, usando a vitrine como referência.' },
      { title: 'Conferir a tela', text: 'Abrir as ferramentas do navegador, aba Rede: as chamadas e os dados enviados têm de ser os mesmos de antes. Rodar os testes e fazer o fluxo completo (criar, editar, salvar, ver um erro).' },
      { title: 'Publicar e seguir', text: 'Só depois passar para a próxima tela. Tela publicada com problema: desliga a chave e corrige com calma.' },
    ] },

    H('A identidade visual'),
    H('Cores', 2),
    T('Use sempre o **nome** da cor (token), nunca o código hexadecimal. É isso que faz o tema escuro funcionar sozinho.'),
    TB([
      ['Token', 'Claro', 'Escuro', 'Onde usar'],
      ['primary', '#2F5986', '#4D8DCD', 'Preenchimento da ação principal'],
      ['on-primary', '#FFFFFF', '#14171B', 'Texto sobre botão principal'],
      ['primary-text', '#2F5986', '#9BCCF7', 'Links, seleção e texto sobre fundo suave'],
      ['on-danger', '#FFFFFF', '#14171B', 'Texto sobre botão de perigo'],
      ['ink', '#2D3339', '#ECEFF2', 'Títulos, valores, texto forte'],
      ['text', '#3A424A', '#D3D8DE', 'Texto corrido'],
      ['muted', '#5F6B76', '#A0A9B3', 'Texto secundário'],
      ['bg', '#F2F4F6', '#14171B', 'Fundo da página'],
      ['surface', '#FFFFFF', '#1E2228', 'Cards, modais, campos'],
      ['line', '#E1E5EA', '#343A42', 'Bordas'],
      ['navy', '#2D3339', '#101317', 'Menu lateral'],
      ['lime', '#4FBBFF', '#4FBBFF', 'Destaque sobre fundo escuro'],
      ['success', '#16A34A', '#34C76E', 'Ganho, ativo, tudo certo'],
      ['warning', '#EA7A12', '#F5973A', 'Atenção, vence logo'],
      ['danger', '#D23434', '#F46262', 'Erro, atraso, excluir'],
    ]),
    C('dica', 'Se a Zenith quiser a própria cor', 'Troca só as cores de marca (primary, primary-hover, primary-soft, primary-text, navy-active e lime) e o logo, recalculando os pares de contraste. Verde, laranja e vermelho continuam iguais, porque têm significado (ok, atenção, problema).'),
    H('Letras e números', 2),
    T('- **Work Sans** em tudo: corpo de 14 px, tabelas de 13 px, títulos de seção de 16 px em negrito.\n- **Orbitron** só no título grande da página e na marca. Nunca em tabela, botão ou texto corrido.\n- Números que se comparam em coluna usam algarismos de largura fixa (classe "num"), para alinhar.\n- Dinheiro: R$ 1.234,56 (nos indicadores, compacto: R$ 1,24 mi). Datas: dd/mm/aaaa.'),
    H('Forma e espaço', 2),
    T('- **Cantos retos em tudo.** Só foto, avatar e o ícone redondo dos indicadores são redondos.\n- Bordas finas e sombra leve nos cards; sombra forte só em janelas (modal).\n- Nada sai do quadro: números longos diminuem ou quebram dentro do card; tabelas largas rolam dentro do card.\n- No celular (390 px) a página nunca rola para os lados.'),

    H('Componentes'),
    TB([
      ['Componente', 'Como é', 'Regra de uso'],
      ['Botão principal', 'Azul cheio, texto on-primary conforme o tema', 'Uma ação principal por área (Salvar, Enviar)'],
      ['Botão contorno', 'Borda azul, fundo branco', 'Ação importante, mas não a principal'],
      ['Botão secundário', 'Borda cinza', 'Ações comuns (Cancelar, Filtrar) — é o padrão'],
      ['Botão perigo', 'Vermelho cheio, texto on-danger', 'Só para excluir ou cancelar algo, sempre com confirmação'],
      ['Etiqueta (chip)', 'Fundo suave + texto forte da mesma cor', 'Situação (Ativo, Em atraso, Renovação)'],
      ['Card / Seção', 'Fundo branco, borda fina, título em negrito', 'Agrupa um assunto; ação à direita do título'],
      ['Indicador (KPI)', 'Ícone redondo + valor grande + rótulo + variação', 'Mostra "vs. mês anterior" ou "sem comparação"; "?" explica o cálculo'],
      ['Abas', 'Linha embaixo; ativa em azul', 'Até ~6 abas; setas do teclado trocam'],
      ['Campo', 'Borda cinza; vermelha no erro', 'Rótulo em cima, * no obrigatório, erro logo abaixo'],
      ['Tabela', 'Cabeçalho cinza em maiúsculas', 'Valores à direita; linhas destacam ao passar o mouse'],
      ['Janela (modal)', 'Fundo escurecido, caixa branca', 'Ações no rodapé à direita; Esc fecha'],
      ['Menu lateral', 'Grafite com item ativo azul', 'Grupos que abrem e fecham; vira gaveta no celular'],
    ]),
    C('exemplo', 'Toda tela que busca dados tem 3 estados', '**Carregando:** barras cinzas no lugar do conteúdo (nunca tela em branco). **Vazio:** frase do que fazer + botão ("Cadastrar o primeiro cliente"). **Erro:** caixa vermelha com a mensagem do servidor, o código da requisição e "Tentar novamente".'),

    H('Acessibilidade e escrita'),
    T('- Contraste mínimo AA para texto normal: 4,5:1. Os pares oficiais são testados em tokens.json; validar todas as outras combinações.\n- Tudo funciona pelo teclado, com o contorno azul de foco visível.\n- Botão só com ícone tem nome para leitor de tela.\n- Quem pede "reduzir movimento" no sistema não vê animações.\n- Textos curtos e claros, verbo no botão ("Salvar", "Enviar para aprovação"), sem termos técnicos na tela.'),

    H('Padrões e interações'),
    T('Utilize o padrão de dashboard, listagem, ficha, quadro, formulário, configurações ou login. Siga o arquivo patterns/SCREEN_PATTERNS.md. Diálogos devem manter foco e devolvê-lo, abas aceitam setas/Home/End, Kanban tem alternativa por seletor, filtros têm estado vazio, e salvamento exibe feedback.'),
    H('Checklist de entrega de cada tela'),
    { id: id(), type: 'checklist', mode: 'operacional', title: 'Antes de publicar uma tela no visual novo', items: [
      { id: 'c1', text: 'Mesmas chamadas ao servidor na aba Rede (endereço, método e dados), antes e depois' },
      { id: 'c2', text: 'Testes automatizados existentes passando' },
      { id: 'c3', text: 'Nenhuma cor nova em código: só os tokens do kit' },
      { id: 'c4', text: 'Cantos retos e Orbitron só no título da página' },
      { id: 'c5', text: 'Estados de carregando, vazio e erro funcionando' },
      { id: 'c6', text: 'Conferida no tema claro e no escuro' },
      { id: 'c7', text: 'Conferida no celular: sem rolagem lateral e sem texto saindo do card' },
      { id: 'c8', text: 'Navegação só pelo teclado (Tab, Esc, setas nas abas)' },
      { id: 'c9', text: 'Comparação visual nos tamanhos 390, 768, 1024, 1280 e 1440 px; zoom, textos longos e contraste' },
      { id: 'c10', text: 'Versão do kit registrada e rollback efetivamente testado' },
    ] },

    H('Perguntas frequentes'),
    { id: id(), type: 'faq', items: [
      { q: 'A Zenith precisa usar React ou Tailwind?', a: 'Não. As cores (tokens.css) funcionam em qualquer tecnologia. Com Tailwind fica mais rápido, porque o preset e a vitrine usam as mesmas classes do RevOps.' },
      { q: 'O back-end da Zenith precisa mudar?', a: 'Não. Se alguma tela exigir mudança no servidor para ficar bonita, pare: isso está fora do escopo da troca visual e precisa de aprovação à parte.' },
      { q: 'E se o RevOps mudar uma cor depois?', a: 'O kit usa os tokens e o preset do RevOps, com testes de consistência. Cada versão é distribuída com CHANGELOG e deve ser homologada antes de atualizar.' },
      { q: 'Dá para voltar atrás?', a: 'Sim. O visual novo entra atrás de uma chave; desligar a chave volta ao visual anterior na hora, sem perder dados.' },
      { q: 'Pode usar o logo do RevOps ou da BKT?', a: 'Não. A Zenith usa o próprio logo. O kit traz o visual, não a marca BKT.' },
    ] },
  ] };
}

/** Cria o playbook uma vez (Governança e Compliance; se não houver, Administrativo; senão, a primeira categoria ativa). */
export async function ensureDesignGuide(db: DbOrTx, tenantId: string, tz = 'America/Sao_Paulo') {
  const done = await db.execute(sql`select 1 from playbook_versions where tenant_id = ${tenantId} and meta->'contexts' ? ${DESIGN_GUIDE_CONTEXT} limit 1`);
  if (done.rows.length) return null;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pb-design:${tenantId}`}))`);
    const again = await tx.execute(sql`select 1 from playbook_versions where tenant_id = ${tenantId} and meta->'contexts' ? ${DESIGN_GUIDE_CONTEXT} limit 1`);
    if (again.rows.length) return null;
    const cats = await tx.select().from(s.playbookCategories).where(and(eq(s.playbookCategories.tenantId, tenantId), eq(s.playbookCategories.active, true)));
    const pick = await tx.select().from(s.playbookCategories).where(and(eq(s.playbookCategories.tenantId, tenantId), eq(s.playbookCategories.active, true), inArray(s.playbookCategories.prefix, ['GOV', 'ADM'])));
    const cat = pick.find((c) => c.prefix === 'GOV') ?? pick[0] ?? cats[0];
    if (!cat) return null;
    const [st] = await tx.select().from(s.playbookSettings).where(eq(s.playbookSettings.tenantId, tenantId));
    const count = (await tx.select({ n: sql<number>`count(*)::int` }).from(s.playbooks).where(and(eq(s.playbooks.tenantId, tenantId), eq(s.playbooks.categoryId, cat.id))))[0]!.n;
    let seq = count + 1, code = playbookCode(st?.codePattern ?? '{CAT}-PB-{NUM}', cat.prefix, seq);
    while ((await tx.select({ id: s.playbooks.id }).from(s.playbooks).where(and(eq(s.playbooks.tenantId, tenantId), eq(s.playbooks.code, code)))).length) code = playbookCode(st?.codePattern ?? '{CAT}-PB-{NUM}', cat.prefix, ++seq);
    const today = todayIn(tz);
    const content = designGuideContent();
    const meta = {
      title: 'Guia de Design RevOps', description: 'Como aplicar o visual do RevOps em outro sistema (ex.: Zenith) sem mexer no back-end: kit, regras, cores, letras, componentes e checklist.',
      keywords: ['design', 'visual', 'front-end', 'zenith', 'cores', 'tokens', 'tailwind', 'componentes'], type: 'procedimento', criticality: 'media',
      ownerTeamId: null, costCenterId: null, maintainerId: null, visibility: 'corporativo', teamIds: [], costCenterIds: [], profiles: [], userIds: [],
      reviewPeriod: 'anual', reviewCustomDays: null, nextReviewOn: null, requiresAck: false, contexts: [DESIGN_GUIDE_CONTEXT],
    };
    const next = nextReview(today, 'anual', null);
    const [p] = await tx.insert(s.playbooks).values({ tenantId, code, categoryId: cat.id, title: meta.title, description: meta.description, visibility: 'corporativo', reviewPeriod: 'anual', lastReviewOn: today, nextReviewOn: next, requiresAck: false }).returning();
    const [v] = await tx.insert(s.playbookVersions).values({ tenantId, playbookId: p!.id, number: '1.0', status: 'vigente', meta, content: content as unknown as { blocks: unknown[] }, searchText: contentText(content), changeSummary: 'Versão inicial criada pelo sistema: guia para levar o visual do RevOps a outro sistema.', relevant: true, publishedAt: new Date(), effectiveFrom: today }).returning();
    await tx.update(s.playbooks).set({ currentVersionId: v!.id }).where(eq(s.playbooks.id, p!.id));
    await tx.insert(s.playbookEvents).values({ tenantId, playbookId: p!.id, versionId: v!.id, type: 'publicada', note: 'Versão 1.0 publicada pelo sistema: Guia de Design RevOps (o código fica em docs/design-kit). Novas versões seguem a aprovação normal.', actorId: null });
    return p!.id;
  });
}
