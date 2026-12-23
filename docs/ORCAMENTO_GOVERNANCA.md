# Gestão orçamentária: governança (fases 0 e 1)

Especificação de 23/12/2026. Esta entrega cobre o diagnóstico (fase 0) e a autorização com integridade transacional (fase 1). As fases 2 a 6 **não** foram entregues aqui.

## Fase 0: diagnóstico

| Ponto | Situação encontrada | Agora |
|---|---|---|
| Auditoria gravada fora da transação (16 lugares) | Confirmado | Corrigido: a operação e o registro valem juntos ou nenhum vale |
| Conferência de saldo fora da transação | Confirmado: dois lançamentos simultâneos gastavam o mesmo saldo | Corrigido com trava |
| Valor comprometido fora do disponível | Confirmado | Corrigido: disponível = planejado − realizado − contratado ainda não pago |
| Decidir plano de centro que não vê, ou o próprio item | Confirmado | Corrigido |
| Administrador decidia o Budget Guardião | Confirmado | Corrigido: só a etapa da Diretoria, e nunca quem pediu |
| Gerência marcava a assinatura da Diretoria em compras | Confirmado | Bloqueado com os papéis ativos; sem eles, segue como era |
| Consultas que gravavam (plano, fechamento, centros de times) | Confirmado | Corrigido |
| Importação de recorrentes duplicava sob concorrência | Confirmado | Corrigido |
| Mês fechado aceitava pedido ao Guardião e remanejamento | Confirmado | Corrigido |
| Comprovante opcional; validações de compra como marcação simples; documento sem hash nem validação | Confirmado | Aberto: fase 2 |
| A tela recarrega todo o orçamento a cada gravação (25 lugares) | Confirmado | Aberto: fase 4 |
| Histórico do orçamento alterável | Refutado: já é só de inclusão, por gatilho no banco | Sem mudança |
| Almoxarifado | Não existe nesta instância | Fora do escopo |

## Fase 1: papéis do orçamento

Configurações → Módulos e liberação → Recursos e Orçamento → **Configurações do módulo**.

| | Diretoria | Gestão | Liderança | Sem papel |
|---|---|---|---|---|
| Quantidade | Uma pessoa | Várias | Várias | |
| Centros | Todos | Os atribuídos | Um | Nenhum |
| Movimentações, compras e recursos | Sim | Sim | Sim | Não |
| Planejamento, indicadores e fechamento | Sim | Sim | Não | Não |
| Aprova a etapa da Gestão | Sim | Sim, menos o próprio item | Não | Não |
| Aprovação final e Budget Guardião | Sim, menos o próprio pedido | Pede | Não | Não |
| Configura a estrutura | Sim | Só se autorizada | Não | Não |

- **A regra nasce desligada.** Até alguém ativar, valem os perfis do sistema. A sugestão só preenche o formulário.
- Antes de salvar, a prévia mostra quem ganha, perde ou muda, pela mesma decisão da sessão, e os centros sem Gestão.
- A pessoa da Diretoria não pode ser desativada, excluída nem virar TV de sala antes da troca.
- Dar papel não dá poder de administrador, e administrar o sistema não dá acesso ao orçamento.
- A Liderança só chama as rotas de uma lista. Rota nova fica recusada até entrar nela. TV de sala não recebe papel.

## Premissas adotadas (sem resposta ainda)
1. A Diretoria única só vale na ativação. Outras pessoas com perfil Diretoria perdem o orçamento se não receberem papel.
2. A ativação é decisão de quem administra, depois de conferir a prévia.

## Publicação e retorno
- Migração 0262: cria `budget_access` e `budget_access_settings`. Não altera nem apaga tabela existente.
- Efeito imediato, mesmo com a regra desligada: as correções da fase 0. O disponível pode aparecer menor onde houver valor contratado e não pago.
- Voltar aos perfis: **Desligar a regra**, na mesma tela.

## Fases seguintes
2: comprovantes com hash e validação, versões e dossiê. 3: integração das etapas. 4: painel, indicadores e cenários. 5: fechamento, automações e avisos. 6: testes de carga, segurança e publicação. As metas técnicas do documento ainda não foram medidas.
