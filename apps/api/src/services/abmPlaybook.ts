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
const CO = (title: string, items: string[]): Block => ({ id: id(), type: 'checklist', mode: 'operacional', title, items: items.map((t, i) => ({ id: `o${i + 1}`, text: t })) });
const F = (path: string, label: string): Block => ({ id: id(), type: 'feature', path, label });
const Q = (items: [string, string][]): Block => ({ id: id(), type: 'faq', items: items.map(([q, a]) => ({ q, a })) });
const D = (): Block => ({ id: id(), type: 'divider' });
/** Versão do conteúdo criado pelo sistema: subir quando o texto mudar (empresas com a versão anterior intocada recebem a nova). */
export const ABM_PLAYBOOK_CONTENT_REV = 2;

export function abmPlaybookContent(): PlaybookContent {
  n = 0;
  return { blocks: [
    H('Como usar este playbook'),
    T('Este é o **manual de Account-Based Marketing (ABM)** da BKT, a partir do Workshop de Marketing 2027. A **Parte 1** explica os conceitos e as regras. A **Parte 2** é o passo a passo no RevOps, tela por tela, campo por campo, escrito para quem está no primeiro dia e nunca abriu o ABM.'),
    C('dica', 'Nunca ouviu falar de ABM?', 'Comece pelo botão **Apresentar** (no topo): ele abre a apresentação **ABM sem complicação**, curta e com analogias, feita para turmas e para quem está chegando. Depois volte aqui para o detalhe.'),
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
    D(),
    H('Parte 2 — Passo a passo no RevOps'),
    T('A partir daqui, o manual acompanha o trabalho real, na ordem em que ele acontece num trimestre. Cada capítulo diz **onde clicar**, **o que preencher em cada campo**, **quem pode fazer** e **os erros mais comuns**. Os nomes em negrito são os que aparecem na tela.'),
    ST([
      ['1. Conferir o acesso e as contas', 'Marketing › ABM › Contas. Ver se você enxerga as contas e se elas têm score IPC e classe.'],
      ['2. Planejar o trimestre', 'Aba Plano do trimestre: criar o plano, escrever o objetivo e escolher as contas-alvo.'],
      ['3. Aprovar e montar a pirâmide', 'Conferir pendências, ajustar Tier quando houver motivo, aprovar o plano.'],
      ['4. Preencher a ficha ABM de cada conta', 'Hipótese, próxima ação, clusters, receita potencial e evidências.'],
      ['5. Mapear stakeholders', 'Quem decide, quem influencia, quem compra e quem assina, em cada conta.'],
      ['6. Montar as plays do trimestre', 'Modelo da biblioteca, responsáveis, datas, contas e plano de medição.'],
      ['7. Executar', 'Enviar para revisão, aprovar, iniciar a execução e cumprir as tarefas.'],
      ['8. Registrar resultado e avaliar', 'Resultado por conta com evidência, validação e avaliação da play.'],
      ['9. Ligar ao orçamento', 'Estimar, alocar, vincular custos, abrir requisição e atribuir retorno.'],
    ]),
    C('importante', 'Antes de tudo', 'O ABM usa o **mesmo cadastro do CRM**. Ele não tem cadastro próprio de empresas, de contatos nem de notas. Se um dado está errado (nome, segmento, score, classe), a correção é na conta do CRM, e o ABM mostra o dado corrigido.'),

    H('P1. Conferir o acesso e as contas'),
    F('/abm?tab=contas', 'Abrir Marketing › ABM › Contas'),
    T('No menu lateral, abra **Marketing › ABM**. A tela **ABM — Contas Estratégicas** tem as abas **Plano do trimestre**, **Contas**, **Stakeholders**, **Relações entre contas**, **Canais**, **Plays**, **Sinais** e **Inteligência**. No primeiro dia, comece por **Contas**.'),
    ST([
      ['Veja a lista', 'Cada linha é uma conta no ABM: nome, mercado (B2G ou B2B), responsável, status ABM, prioridade e próximo passo. Use **Buscar conta** e os filtros (Responsável, Status, Prioridade) para achar as contas que você acompanha; o time vê todas as contas e pode apoiar umas às outras.'],
      ['Conta que já existe no CRM', 'Clique em **Adicionar conta existente**, busque pelo nome ou CNPJ e use **Usar esta conta**. Preencha **Objetivo principal**, **Motivo da seleção**, **Responsável** e **Próximo passo** e clique em **Adicionar**.'],
      ['Conta nova (prospecção)', 'Clique em **Nova conta**. Informe **Nome da organização**, **CNPJ**, **Natureza**, **Segmento** e **Cidade**. Se o sistema mostrar **Possíveis duplicidades**, abra cada uma: se for a mesma organização, use a existente; se não for, explique em **Por que não é a mesma organização**. Termine em **Cadastrar e incluir no ABM**.'],
      ['Abra a conta', 'Clique na linha para abrir a **Conta ABM**. Dali você vai para **Abrir Conta 360** ou **Abrir a conta no CRM** quando precisar ver contratos, oportunidades e histórico.'],
    ]),
    TB([['Campo', 'O que escrever', 'Exemplo'], ['Objetivo principal', 'O que queremos que aconteça com a conta, em uma frase.', 'Ampliar a conectividade para as 3 unidades novas.'], ['Motivo da seleção', 'Por que esta conta e não outra.', 'Score 88, expansão confirmada em notícia oficial.'], ['Responsável', 'Quem responde pela conta no ABM (normalmente o executivo da carteira).', 'Ana Souza'], ['Status ABM', 'Em que pé está o trabalho com a conta.', 'Em prospecção'], ['Próximo passo', 'A próxima ação concreta, com verbo.', 'Agendar café com o coordenador de TI.']]),
    C('atencao', 'Erros comuns', 'Cadastrar de novo uma organização que já existe (gera duplicidade). Escrever “prospectar” como próximo passo (não é ação concreta). Pedir correção de score no ABM: score e classe são do CRM.'),

    H('P2. Planejar o trimestre'),
    F('/abm?tab=plano', 'Abrir Marketing › ABM › Plano do trimestre'),
    T('O plano do trimestre diz **quais contas serão trabalhadas de forma especial** nos próximos três meses e **para quê**. Sem plano aprovado, não há pirâmide nem plays do trimestre.'),
    ST([
      ['Crie o plano', 'Na aba **Plano do trimestre**, clique em **Planejar trimestre**. Escolha **Ano** e **Trimestre**, o **Dono do plano** e escreva o **Objetivo do trimestre**. Clique em **Criar rascunho**.'],
      ['Escolha as contas-alvo', 'Clique em **Escolher contas**. Filtre por **Mercado**, **Classe**, **Cluster**, **Tier** ou **Origem**, marque as contas e clique em **Incluir no plano**. Prefira poucas contas bem trabalhadas a muitas esquecidas.'],
      ['Confira as pendências', 'O quadro **Pendências da origem** lista contas sem score IPC ou sem classe estratégica. Elas não entram na pirâmide até a correção no CRM. Avise o responsável da conta.'],
      ['Veja a pirâmide', 'A **Pirâmide do trimestre** separa as contas em Tier 1 (acima de 90 pontos), Tier 2 (80 a 90) e Tier 3 (abaixo de 80). As faixas ficam em **Faixas de Tier** e só a gestão muda.'],
      ['Ajuste de Tier (exceção)', 'Se uma conta precisa de mais ou menos atenção do que o score indica, use **Ajustar Tier**, escolha o **Tier no plano** e escreva o **Motivo**. O ajuste fica registrado, com autor e data.'],
      ['Aprove', 'Quem tem permissão usa **Aprovar plano**. Depois, **Iniciar execução** no começo do trimestre e **Encerrar trimestre** no fim. Para corrigir algo depois de aprovado, **Voltar para rascunho** com motivo.'],
    ]),
    TB([['Situação do plano', 'O que significa', 'O que dá para fazer'], ['Rascunho', 'Em montagem.', 'Mudar objetivo, contas e Tiers.'], ['Aprovado', 'Pronto para começar.', 'Montar e aprovar as plays.'], ['Em execução', 'O trimestre está rodando.', 'Executar plays e registrar resultados.'], ['Encerrado', 'Trimestre fechado.', 'Consultar; resultados tardios entram como nova versão.']]),
    C('exemplo', 'Objetivo bem escrito', '“Gerar 2 demandas qualificadas de segurança pública em prefeituras Tier 1 e 2 e ampliar 3 contratos B2B de expansão até 31/03.” Tem o quê, em quem e até quando.'),

    H('P3. A ficha ABM da conta'),
    T('Toda conta-alvo precisa de uma ficha preenchida. É ela que o time inteiro lê antes de qualquer ação.'),
    TB([['Campo da ficha', 'Como preencher'], ['Resumo do CRM', 'Vem pronto do CRM (mercado, segmento, dono, CSM, IPC, classe). Só leitura.'], ['Clusters da conta', 'Escolha os grupos de problema da conta (ex.: Segurança pública, Educação). Uma conta pode ter mais de um.'], ['Portfólio', 'O que a BKT pode oferecer para o problema da conta.'], ['Receita potencial (R$)', 'Estimativa do que a conta pode gerar a mais. É estimativa: não vira meta sozinha.'], ['Hipótese', 'O que achamos que a conta precisa e por quê. Ex.: “A prefeitura vai investir em videomonitoramento em 2027.”'], ['Próxima ação', 'A próxima ação concreta, com data em **Até**.'], ['Alertas', 'Riscos e cuidados (ex.: período eleitoral, contrato vencendo).']]),
    ST([
      ['Registre evidências', 'Em **Evidências**, clique em **Nova evidência**. Informe a **Origem** (de onde veio), a **Data**, o **Link (opcional)**, a **Observação** e o **Grau de validação**.'],
      ['Gradue com honestidade', '**Hipótese**: ainda é suposição. **Em validação**: há sinal, mas falta confirmar. **Validada**: confirmada por fonte confiável (ata, solicitação formal, contrato, registro no CRM).'],
      ['Arquive, não apague', 'Evidência errada ou vencida vai para **Arquivar evidência**, com **Motivo**. O histórico continua.'],
      ['Salve', 'Clique em **Salvar ficha**. A ficha mostra também a **Cobertura de stakeholders** (quantas funções já estão mapeadas).'],
    ]),
    C('atencao', 'Nunca na ficha', 'Dados pessoais sensíveis, opinião sobre a vida pessoal de alguém ou qualquer informação obtida fora dos canais oficiais (LGPD e integridade).'),

    H('P4. Mapear stakeholders'),
    F('/abm?tab=stakeholders', 'Abrir Marketing › ABM › Stakeholders'),
    T('Stakeholders são as pessoas que influenciam a decisão dentro da conta. A meta é cobrir as funções: **demandante**, **gestor técnico**, **administrativo/compras**, **decisor institucional** e, em B2B, **financeiro/operações**.'),
    ST([
      ['Adicione a pessoa', 'Na conta, use **Mapear stakeholders** ou, na aba **Stakeholders**, **Adicionar stakeholder**. Escolha um contato que já existe ou preencha **Nome (pessoa nova)**, **Cargo**, **Departamento** e **E-mail**.'],
      ['Defina o papel', 'Em **Papel**, marque um ou mais: Decisor, Influenciador, Avaliador técnico, Usuário, Aprovador financeiro, Patrocinador, Responsável por contratação, Fiscal de contrato, Gestor técnico, Gestor político-institucional ou Bloqueador.'],
      ['Classifique', 'Em **Classificação (influência × autoridade)** e **Interesse**, diga o quanto a pessoa pesa na decisão e o quanto se importa com o tema. Use **Justificativa** e **Evidência**: classificação sem motivo não ajuda ninguém.'],
      ['Registre as relações', 'Em **Rede de relacionamentos**, use **Registrar relação** para dizer quem conversa com quem e quem influencia quem. Isso revela **Agentes ocultos**: pessoas que pesam mas não aparecem no organograma.'],
      ['Mantenha as fontes', 'Em **Fontes do perfil**, use **Adicionar fonte** para dizer de onde veio cada informação (site oficial, reunião, Diário Oficial).'],
    ]),
    C('dica', 'Visões úteis', 'Alterne entre **Organograma**, **Por setor** e **Relacionamento**. Filtre por papel, posicionamento ou quadrante para achar quem falta convencer.'),

    H('P5. Canais'),
    F('/abm?tab=canais', 'Abrir Marketing › ABM › Canais'),
    T('A aba **Canais** é o catálogo dos meios que a BKT usa (site, LinkedIn, e-mail, WhatsApp corporativo, eventos, visitas). Normalmente quem mantém é a gestão de Marketing; no dia a dia você consulta.'),
    TB([['Campo do canal', 'O que significa'], ['Grupo', 'Próprios, Relacionamento, Experiência etc.'], ['Formato e Frequência', 'Como e de quanto em quanto tempo o canal é usado.'], ['Público', 'Para quem o canal serve.'], ['KPI', 'Como medir se o canal funcionou.'], ['Custo previsto (R$)', 'Referência para estimar o custo das plays.'], ['Regras de permissão', 'O que precisa de aprovação (ex.: material para órgão público).'], ['Integração', 'Se o canal está ligado a alguma ferramenta. Sem teste real, não conta como integrado.']]),
    T('A **Matriz de prioridade por Tier** (**Editar matriz**, com **Motivo da mudança**) diz quais grupos de canais têm prioridade em cada Tier. Use-a para escolher as ativações da play.'),

    H('P6. Montar uma play do trimestre'),
    F('/abm?tab=plano', 'Abrir o plano e ir em Plays do trimestre'),
    T('A play do trimestre é a sequência de ações que vai fazer as contas avançarem. Ela parte de um modelo da **Biblioteca de plays** (aba **Plays**) e ganha contas, responsáveis, datas e um plano de medição.'),
    ST([
      ['Crie', 'No plano do trimestre, no quadro **Plays do trimestre**, clique em **Nova play**.'],
      ['Modelo e responsáveis', 'Em **Modelo da biblioteca**, escolha o modelo. Dê o **Nome da play no trimestre**, escolha o **Mercado**, o **Dono do resultado** (quem responde pela meta) e quem **Valida a evidência** (outra pessoa, de preferência da gestão).'],
      ['Datas', 'Preencha **Início** e **Prazo**. O prazo não pode ser antes do início.'],
      ['Contas', 'Em **Contas-alvo da play**, marque as contas do trimestre que vão receber a play. Use **Marcar as filtradas** para marcar um grupo inteiro. Só aparecem contas que estão no plano.'],
      ['Confira as tarefas', 'A **Simulação das tarefas** mostra as tarefas que serão criadas em cada conta quando a execução começar. Nada é criado ainda.'],
      ['Salve', 'Clique em **Salvar rascunho**.'],
    ]),
    H2('O plano de medição, campo por campo'),
    TB([['Campo', 'O que escrever', 'Exemplo B2G'], ['Objetivo estratégico', 'O que a play quer mudar nas contas.', 'Prefeituras pedirem estudo de videomonitoramento.'], ['KPI principal', 'O número que diz se deu certo.', 'Demandas qualificadas.'], ['Unidade', 'Contas, Oportunidades, Reais (R$), Percentual (%) ou Confirmação (sim/não).', 'Contas'], ['Fonte de dados', 'Onde o número é conferido.', 'CRM'], ['Regra de cálculo', 'Como contar, sem ambiguidade.', 'Conta com solicitação formal registrada.'], ['Linha de base e Linha de base em', 'Quanto é hoje e em que data foi medido.', '0 em 01/01/2027'], ['Comparador e Meta', 'Atingir ou passar (≥), Reduzir até (≤) ou Evento comprovado (só para sim/não).', '≥ 2'], ['Avaliar até', 'Até quando o resultado é medido.', '31/03/2027'], ['O que conta como sucesso parcial', 'Evolução que vale registrar mesmo sem bater a meta.', '1 demanda ou 3 reuniões técnicas.'], ['Evidência exigida', 'O que precisa existir para validar.', 'Ofício ou e-mail institucional.'], ['Fontes de evidência', 'Registro no CRM, Ata de reunião, Solicitação formal, Case autorizado, Contrato ou Registro técnico.', 'Solicitação formal, Registro no CRM']]),
    C('atencao', 'O sistema não deixa avançar sem', 'Contas, dono do resultado, validador, início e prazo, ao menos uma ação, objetivo, KPI, fonte, regra de cálculo, evidência exigida, fonte de evidência, data da linha de base e prazo de avaliação.'),

    H('P7. Do rascunho à execução'),
    TB([['Situação da play', 'Quem age', 'Botão'], ['Rascunho', 'Dono da play', '**Enviar para revisão**'], ['Em revisão', 'Gestão', '**Aprovar** ou **Voltar para rascunho**'], ['Aprovada', 'Dono ou gestão', '**Iniciar execução** (hoje) ou **Agendar** (data futura)'], ['Em execução', 'Time', '**Pausar**, **Concluir execução** ou **Cancelar**'], ['Pausada', 'Dono ou gestão', '**Retomar**'], ['Concluída ou cancelada', '—', 'Só consulta e avaliação']]),
    ST([
      ['Ao iniciar', 'Cada conta ganha uma execução com as etapas do modelo como **tarefas reais**, com responsável e prazo. Elas aparecem em **Contas e andamento** e nas tarefas de cada pessoa.'],
      ['Durante', 'Cumpra as tarefas e registre o que aconteceu na conta (atividade no CRM, ata, e-mail). É isso que vira evidência depois.'],
      ['Mudou alguma coisa', 'Depois da aprovação, contas, datas e medição não mudam direto: volte para rascunho, explique o motivo e passe pela revisão de novo.'],
    ]),
    C('importante', 'Oportunidade não nasce sozinha', 'A play nunca cria oportunidade automaticamente. Quando a conta demonstra interesse real, o Comercial valida e cria a oportunidade no CRM.'),

    H('P8. Registrar o resultado e avaliar'),
    T('Na play em execução, a seção **Resultado e avaliação** mostra, lado a lado, a **Execução** (tarefas feitas), as **Contas engajadas** e o **Realizado** contra a meta.'),
    ST([
      ['Registre por conta', 'Em cada conta, clique em **Registrar**. Preencha **Valor realizado** (ou **Aconteceu?**, quando o KPI é sim/não), marque se a conta se engajou e **Como** (resposta, reunião ou participação), a **Fonte da evidência**, a **Referência**, o **Link (opcional)** e a **Data**. **Salvar**.'],
      ['Valide', 'Quem valida a evidência abre o resultado e clica em **Validar** ou **Devolver** (com motivo). Só o resultado **validado com evidência** entra na conta. Visualização avulsa de e-mail não é engajamento.'],
      ['Envie a avaliação', 'Ao fim da execução (ou antes, se a meta já estiver comprovada), o dono clica em **Enviar avaliação** e escreve **Aprendizados**, **Motivo do resultado**, a **Recomendação** e a **Ação para o próximo trimestre**.'],
      ['Validação final', 'O validador usa **Validar avaliação** ou **Devolver**. Para corrigir depois, **Reabrir para correção** cria uma nova versão; a anterior e as evidências ficam guardadas.'],
    ]),
    T('O card **Resultados do trimestre**, no plano, mostra a taxa de sucesso, as parciais, as que estão em avaliação e as contas com evolução comprovada.'),

    H('P9. Ligar a play ao orçamento'),
    T('Só a Diretoria e a Gestão do orçamento veem esta parte, e só dos centros de custo a que já têm acesso. A play não tem verba própria: ela é um recorte do orçamento de Marketing.'),
    ST([
      ['Estime', 'Na seção **Investimento e retorno** da play, use **Estimar custo**: ativação, competência, quantidade, custo unitário, centro de custo e conta orçamentária. Isso é o **previsto**.'],
      ['Aloque', 'Em **Alocar lançamento**, escolha um lançamento **já aprovado** na Gestão Orçamentária e o **Teto da play**. Outra pessoa da Diretoria ou da Gestão aprova. A soma das plays nunca passa do aprovado.'],
      ['Compre', 'Em **Requisições de compra**, **Abrir requisição** abre o pedido de compra já preenchido e ligado à play. Daí em diante vale a política de compras (Financeiro, cotação, Jurídico, Diretoria).'],
      ['Vincule o custo', 'Em **Vincular custo**, escolha a reserva, despesa ou pagamento e a parcela da play, com o **Critério do rateio**. Se a despesa for cancelada no orçamento, ela sai sozinha da play.'],
      ['Atribua o retorno', 'Em **Atribuir oportunidade**, diga se ela foi **originada** ou **influenciada** pela play, a parcela, a data e a evidência. Receita só quando reconhecida. Quem informa não valida.'],
      ['Confira no orçamento', '**Ver na Gestão Orçamentária** abre a Central do orçamento já filtrada pela play (filtro **Play ABM**).'],
    ]),
    F('/orcamento', 'Abrir a Gestão Orçamentária'),

    H('P10. Rotina da semana'),
    CO('Toda semana', [
      'Abrir Marketing › ABM › Contas e conferir o próximo passo das minhas contas.',
      'Concluir as tarefas das plays que estão comigo.',
      'Registrar no CRM o que aconteceu em cada contato (reunião, resposta, pedido).',
      'Registrar o resultado por conta com evidência quando algo mudar.',
      'Atualizar a hipótese e a próxima ação da ficha quando aprender algo novo.',
      'Conferir as pendências do plano (contas sem score ou sem classe) e avisar os responsáveis.',
    ]),
    Q([
      ['Não acho uma conta no ABM.', 'Ela ainda não foi incluída (busque em Adicionar conta existente) ou o seu perfil não tem nível Total em Contas. O ABM segue o mesmo nível de acesso do CRM, definido em Configurações › Segurança.'],
      ['A conta não aparece na pirâmide.', 'Falta score IPC ou classe estratégica no CRM. Ela fica nas Pendências da origem até a correção.'],
      ['Não consigo enviar a play para revisão.', 'O sistema mostra o primeiro item que falta: contas, dono, validador, datas, ações ou algum campo do plano de medição.'],
      ['Posso validar o resultado que eu mesmo registrei?', 'Não. Quem informa e quem valida são pessoas diferentes.'],
      ['Mandamos muitos e-mails. Isso é sucesso?', 'Não. Sucesso é a conta ter avançado (reunião, demanda, oportunidade), com evidência.'],
      ['Não vejo a parte de investimento.', 'Ela é só para a Diretoria e a Gestão do orçamento.'],
    ]),
    CK('Antes da sua primeira play', ['Sei a diferença entre Tier, score IPC e classe estratégica.', 'Sei que a pirâmide é só das contas-alvo do trimestre.', 'Sei distinguir canal, ativação e play.', 'Defino o indicador principal, a base, a meta, o prazo e a evidência antes de aprovar a play.', 'Sei que pipeline não é retorno e que ausência de dado não é zero.']),
  ] };
}

/** Cria o Playbook ABM BKT uma vez por empresa (idempotente, com trava para chamadas simultâneas). */
export async function ensureAbmPlaybook(db: DbOrTx, tenantId: string, tz = 'America/Sao_Paulo') {
  const done = await db.execute(sql`select 1 from playbook_versions where tenant_id = ${tenantId} and meta->'contexts' ? ${ABM_PLAYBOOK_CONTEXT} limit 1`);
  if (done.rows.length) { await upgradeAbmPlaybook(db, tenantId, tz); return null; }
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
      reviewPeriod: 'semestral', reviewCustomDays: null, nextReviewOn: next, requiresAck: false, contexts: [ABM_PLAYBOOK_CONTEXT], contentRev: ABM_PLAYBOOK_CONTENT_REV,
    };
    const [p] = await tx.insert(s.playbooks).values({ tenantId, code, categoryId: cat.id, title: meta.title, description: meta.description, visibility: 'corporativo', reviewPeriod: 'semestral', lastReviewOn: today, nextReviewOn: next, requiresAck: false }).returning();
    const [v] = await tx.insert(s.playbookVersions).values({ tenantId, playbookId: p!.id, number: '1.0', status: 'vigente', meta, content: content as unknown as { blocks: unknown[] }, searchText: contentText(content), changeSummary: 'Versão inicial criada pelo sistema a partir do Workshop de Marketing 2027 (ABM, Plays e Orçamento).', relevant: true, publishedAt: new Date(), effectiveFrom: today }).returning();
    await tx.update(s.playbooks).set({ currentVersionId: v!.id }).where(eq(s.playbooks.id, p!.id));
    await tx.insert(s.playbookEvents).values({ tenantId, playbookId: p!.id, versionId: v!.id, type: 'publicada', note: 'Versão 1.0 publicada pelo sistema: Playbook ABM BKT. Novas versões seguem a aprovação normal.', actorId: null });
    return p!.id;
  });
}

/**
 * Atualiza o conteúdo do Playbook ABM criado pelo sistema quando o texto do sistema muda (ABM_PLAYBOOK_CONTENT_REV).
 * Só quando ninguém mexeu: a vigente é do sistema (sem autor) e não há versão aberta. Se alguém já editou, nada muda
 * (a empresa segue o fluxo normal de versões). Cria a nova versão e a publica pelo mesmo caminho da aprovação.
 */
export async function upgradeAbmPlaybook(db: DbOrTx, tenantId: string, tz = 'America/Sao_Paulo') {
  const cur = await db.execute(sql`select v.id, v.playbook_id, v.number, v.meta, v.author_id from playbook_versions v
    where v.tenant_id = ${tenantId} and v.status = 'vigente' and v.meta->'contexts' ? ${ABM_PLAYBOOK_CONTEXT}
      and coalesce((v.meta->>'contentRev')::int, 1) < ${ABM_PLAYBOOK_CONTENT_REV} limit 1`);
  const row = cur.rows[0] as { id: string; playbook_id: string; number: string; meta: Record<string, unknown>; author_id: string | null } | undefined;
  if (!row || row.author_id) return null;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pb-abm-up:${tenantId}`}))`);
    const open = await tx.execute(sql`select 1 from playbook_versions where playbook_id = ${row.playbook_id} and status in ('rascunho','revisao_gerencia','homologacao_diretoria','aprovada') limit 1`);
    const still = await tx.execute(sql`select 1 from playbook_versions where id = ${row.id} and status = 'vigente' and coalesce((meta->>'contentRev')::int, 1) < ${ABM_PLAYBOOK_CONTENT_REV}`);
    if (open.rows.length || !still.rows.length) return null;
    const content = abmPlaybookContent(), today = todayIn(tz);
    const major = Number.parseInt(row.number, 10) || 1;
    const meta = { ...row.meta, contentRev: ABM_PLAYBOOK_CONTENT_REV, description: 'Manual de Account-Based Marketing na BKT: conceitos, regras e o passo a passo no RevOps, tela por tela. O botão Apresentar abre a apresentação didática ABM sem complicação.' };
    const [v] = await tx.insert(s.playbookVersions).values({ tenantId, playbookId: row.playbook_id, number: `${major + 1}.0`, status: 'aprovada', meta, content: content as unknown as { blocks: unknown[] }, searchText: contentText(content),
      changeSummary: 'Atualização do sistema: Parte 2 com o passo a passo de preenchimento do ABM no RevOps; Apresentar abre a apresentação didática.', relevant: true, basedOnVersionId: row.id, authorId: null, effectiveFrom: today }).returning();
    const { publishVersion } = await import('./playbooks');
    await publishVersion(tx, tenantId, v!.id, today, null);
    return v!.id;
  });
}
