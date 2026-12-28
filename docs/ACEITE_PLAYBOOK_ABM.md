# Aceite — Playbook ABM no BKT RevOps

Data: 28/12/2026 · Especificação: "RevOps BKT — Prompt Claude — Playbook ABM" · ADRs 120 a 129

Este documento liga cada critério de aceite obrigatório da especificação (seção 9) à evidência que o comprova, e registra o que ficou de fora e o roteiro de implantação. Nada aqui foi publicado em produção sem a aprovação do responsável pelo RevOps: a atualização da VM é feita por ele, pelo script.

## 1. O que foi entregue

| Fase | O que é | PR | Migração |
|---|---|---|---|
| 1 | Plano trimestral, pirâmide de contas-alvo, faixas de Tier (T1 > 90, T2 80–90, T3 < 80) | #114 | 0272 |
| 2 | Clusters, ficha ABM da conta, evidências, canais e matriz por Tier | #115 | 0273 |
| 3 | Plays do trimestre: modelo, contas, plano de medição, revisão, aprovação e execução com tarefas reais | #119 | 0275 |
| 4 | Resultado por conta com evidência, validação, avaliação versionada, resultados do trimestre | #120 | 0276 |
| 5 | Investimento e retorno: estimativa, alocação no vigente, rateio, atribuição, ROI; requisição de compra e filtro "Play ABM" | #121, #122 | 0277, 0278 |
| 6 | Playbook ABM (manual com passo a passo) e apresentação didática "ABM sem complicação" | #113, #122 | — |
| 7 | Painel ABM (estratégico, tático, operacional) e este aceite | #123 | — |

## 2. Critérios de aceite obrigatórios

### 2.1 CRM, seleção trimestral e Tier

| Critério | Evidência |
|---|---|
| Leitura do CRM sem recadastro | `apps/api/test/abmPlan.test.ts` — "base elegível do CRM com Tier pelas faixas e filtros"; `abmCatalog.test.ts` — "ficha: CRM só leitura" |
| Seleção trimestral sem copiar contas | `abmPlan.test.ts` — "cria o plano do trimestre, sem copiar contas"; "reaproveitar é explícito e o próximo trimestre não vem preenchido" |
| Tier e tag atualizam sozinhos sem mudar o pertencimento | `abmPlan.test.ts` — "o CRM atualiza o Tier sem mudar o pertencimento" |
| Períodos isolados e fechamento histórico | `abmPlan.test.ts` — "encerrar congela score, Tier e classe; mudança posterior no CRM não muda o resultado" |
| Mapeamento aprovado (faixas) | `abmPlan.test.ts` — "faixas versionadas preservam o restante da configuração"; domínio `abmPlan.test.ts` — "acima de 90, 80 a 90, abaixo de 80" |
| Pontuação simulada só no Playbook | domínio `abmPlaybook.test.ts` — "score de 20 a 100, Tier só com a ficha completa". **Observação:** a especificação fala em 20–110; por decisão da gestão (potencial vale até 20), o total vai de 20 a 100. |

### 2.2 Plays, avaliação e taxa de sucesso

| Critério | Evidência |
|---|---|
| Play só com contas-alvo | `abmQuarterPlays.test.ts` — "candidatas são só as contas do trimestre; a play não aceita conta de fora" |
| Aprovação exige meta, prazo e evidência exigida | `abmQuarterPlays.test.ts` — "revisão exige dono, validador, prazo e medição válida"; domínio `abmQuarterPlay.test.ts` — "aprovação exige contas, dono, validador, prazo, ações e medição" |
| Execução independente da avaliação | `abmQuarterPlays.test.ts` — "andamento lido das tarefas"; `abmEvaluation.test.ts` — "enviar só depois da execução" |
| Bem-sucedida com meta e evidência | domínio `abmEvaluation.test.ts` — "exemplo B2G: 2 demandas comprovadas = bem-sucedida" |
| Parcial, sem sucesso, em avaliação | domínio `abmEvaluation.test.ts` — "exemplo B2B: 1 de 3 = parcial; sem evidência = em avaliação"; API — "janela encerrada com 1 de 2 = parcial" |
| Cancelada e deduplicação | domínio `abmEvaluation.test.ts` — "consolida só o validado com evidência, uma vez por conta" |
| Taxa 9/12 = 75% | domínio `abmEvaluation.test.ts` e `abmPlaybook.test.ts` |
| Sem dados não é zero | `abmEvaluation.test.ts` — "ausência de dado não é zero"; `abmPanel.test.ts` — "receita indisponível (não zero)", "sem plays, progresso indisponível" |

### 2.3 Acesso, integração e idempotência

| Critério | Evidência |
|---|---|
| Isolamento por conta e carteira (URL direta, listas, contagens) | `abmPlan.test.ts` — "só vê as contas da própria carteira"; `abmCatalog.test.ts` — "conta fora da carteira não abre a ficha"; `abmPanel.test.ts` — "quem não vê as contas não recebe números delas" |
| RBAC financeiro sem permissão por acesso ao ABM | `abmInvestment.test.ts` — "sem permissão financeira não recebe valores nem consegue lançar"; `abmPanel.test.ts` — "investimento só com permissão financeira" |
| Segregação (quem propõe ou informa não aprova nem valida) | `abmInvestment.test.ts` — "quem propõe não aprova"; atribuição validada só por outra pessoa |
| Limites sem dupla contagem | `abmInvestment.test.ts` — "rateio de uma despesa entre duas plays não passa do valor"; alocação nunca passa do vigente |
| Idempotência | `abmPlaybook.test.ts` — criação e atualização em chamadas simultâneas geram uma versão só; clusters criados uma vez (`abmCatalog.test.ts`) |
| Integrações externas | Nenhuma foi declarada validada: não há disparo de e-mail, WhatsApp ou mídia por padrão, e canal só conta como integrado após teste real. |

### 2.4 Playbook independente do ABM

| Critério | Evidência |
|---|---|
| Capítulos, exemplos e simuladores de score e resultado | `abmPlaybook.test.ts` — "conteúdo válido: capítulos e as oito simulações" (21 capítulos: Parte 1 conceitos e Parte 2 passo a passo) |
| Modo apresentação | `tests/e2e/abmBasics.spec.ts` — os 11 slides com as interações e a navegação por teclado |
| Teclado e movimento reduzido | Setas, espaço, F e Esc; animações com `motion-reduce` desligadas quando o sistema pede menos movimento |
| Mobile | A apresentação escala em 16:9 e cabe em qualquer tela; num celular na vertical ela fica pequena. O ideal é apresentar no computador ou no projetor. |
| Não altera produção | As simulações são fictícias, ficam só na tela e não gravam nada |

### 2.5 Painel ABM

| Camada | O que mostra | Evidência |
|---|---|---|
| Estratégica | Pipeline aberto, novos negócios por aquisição/expansão, taxa de ganho = ganhos ÷ (ganhos + perdidos) | `abmPanel.test.ts`; domínio `abmPanel.test.ts` |
| Tática | Contas engajadas (base = contas-alvo), cobertura de stakeholders (papéis mapeados ÷ 4 por conta), reuniões, oportunidades do período | `abmPanel.test.ts` |
| Operacional | Tier, classe, pendências, plays por situação, progresso das ações, resultados, investimento (só com permissão) e próximos passos | `abmPanel.test.ts`; `tests/e2e/abmPanel.spec.ts` |

### 2.6 Verificações técnicas

| Item | Resultado |
|---|---|
| Typecheck (domínio, API, web) | Limpo |
| Testes de domínio | 739 passaram |
| Testes da web | 110 passaram |
| Testes de API | Suítes do ABM, orçamento e limpeza de base passaram; o CI roda a suíte completa em 4 partes a cada PR |
| E2E (Playwright) | Plano, plays, avaliação, investimento com requisição, painel e apresentação passaram |
| Migração e rollback | 0272 a 0278 aplicadas num banco descartável e revertidas uma a uma, em ordem inversa, pelo comando de "Reverter" de cada arquivo, sem erro |
| Lint | O repositório não tem script de lint; a checagem automática é o typecheck no CI |
| Desempenho | O painel faz cerca de 12 consultas por trimestre, todas filtradas por plano e por contas, sem varrer a base. Não houve medição formal contra uma referência. |

## 3. O que não foi feito e por quê

- **Receita realizada das contas-alvo:** aparece como "Indisponível". O RevOps não tem uma fonte financeira autorizada de faturamento, e contrato assinado não é receita.
- **Retenção no painel:** indisponível, porque não há sinal confiável de renovação. Aquisição e expansão vêm dos negócios ganhos.
- **GA4, redes sociais e newsletter:** não foram ligados ao ABM. Eles só entregam dados agregados e não identificam contas.
- **Exercício de orçamento dentro do Playbook interativo:** fica para uma próxima versão. O cálculo de ROI já está no simulador "orçamento" e na Parte 2 do manual.

## 4. Roteiro de implantação

1. Na VM, como root: `bash /opt/revops/deploy/vm/backup-banco.sh`
2. `bash /opt/revops/deploy/vm/instalar-revops.sh atualizar` (aplica as migrações 0275 a 0278).
3. Conferir:
   - Marketing › ABM abre na aba **Painel**;
   - o botão **O que é ABM?** abre a apresentação;
   - em Playbooks, o **Playbook ABM BKT** está na versão 2.0, com a Parte 2 (se ninguém tinha editado a 1.0).
4. Se algo der errado: restaurar o backup do passo 1. Para desfazer só o esquema, cada migração tem a linha "Reverter" com o comando exato; rodar da 0278 para a 0272.
