# Gestão orçamentária: governança (fases 0 a 6)

Especificação de 23/12/2026, entregue em sete fases, uma por PR. Este documento registra o que cada fase mudou. O desempenho medido está em `docs/ORCAMENTO_DESEMPENHO.md`.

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

## Fase 2: evidências, validação e dossiê
- **Documento por operação.** Despesa, pagamento e compra têm documentos com versão. Trocar um arquivo guarda o anterior como "substituída". O conteúdo nunca é apagado nem alterado: um gatilho no banco recusa.
- **Situações:** sem documento, aguardando validação, validada, recusada (com motivo) e exceção autorizada (só Diretoria, com motivo).
- **Validação.** Quem lançou a despesa ou enviou o arquivo não valida. Validam o Financeiro, a Gestão e a Diretoria.
- **Arquivo repetido.** Cada arquivo tem SHA-256. O mesmo arquivo em duas despesas do centro gera aviso, sem bloquear.
- **Regra "Despesa só com documento".** Nasce desligada. Ligada, a despesa sem arquivo é recusada (a Diretoria pode lançar com exceção e motivo), e o mês com pendência não segue para validação no fechamento.
- **Compras.** Cada conferência (Financeiro, Jurídico, Diretoria, liberação) registra quem marcou, quando e sobre qual valor. Se o valor da compra sobe, a conferência cai e precisa ser refeita. Marcações anteriores a esta fase aparecem sem responsável, porque não há registro.
- **Dossiê** de item, despesa e compra: valores, participantes, decisões, documentos com hash e linha do tempo. O pacote ZIP (relatório, inventário e arquivos) exige permissão de exportar e de ver financeiro. Abrir um documento fica registrado.
- **Auditoria.** Cada evento do orçamento passa a guardar o papel de quem agiu e o código do pedido.
- **Telas:** aba Evidências no Planejamento orçamentário, botão Dossiê na linha do Central, nas compras e nas despesas, e "Anexar nota" nas Movimentações.

**Ainda não feito nesta fase:** registro das tentativas recusadas por falta de permissão; painel de conformidade (fase 4); "em validação" como situação separada.

**Publicação:** migração 0263. Só acrescenta colunas e uma tabela (`purchase_checks`). Os comprovantes já existentes entram como "aguardando validação", com hash calculado. Os arquivos ficam onde estão. Nada é apagado.

## Fase 3: etapas ligadas, sem retrabalho
- **Reserva da compra** (regra "Compra aprovada reserva o saldo", nasce desligada; a Diretoria liga em Compras). Ligada, aprovar a compra exige a conta do orçamento e reserva o valor escolhido no mês da necessidade (ou no atual), sob a mesma trava do saldo. Sem saldo, não aprova: o aviso manda acionar o Budget Guardião. Nada de disponível fictício.
- A reserva entra no **comprometido** do centro e sai do disponível. Trocar a cotação ajusta a reserva (aumentar exige saldo). Com reserva ativa, a conta não muda.
- **Despesa da compra**: "Lançar despesa desta compra" pede só valor, data, número da nota e arquivo; centro, conta, fornecedor e descrição vêm da compra. Cada despesa consome a reserva. "É a última entrega" encerra a compra e devolve o que sobrou. "Encerrar e liberar o resto" faz o mesmo sem nova despesa. Cancelar libera só o que não virou despesa. Compra encerrada não recebe despesa.
- O dossiê da compra mostra reservado, realizado e liberado, e as despesas; o da despesa já trazia os documentos da compra.
- **Duplicidade.** O mesmo envio (clique duplo, nova tentativa) não vira duas despesas: chave do envio, com índice único no banco. A mesma nota do mesmo fornecedor entra uma vez só (número comparado sem espaços, pontos e zeros à esquerda; índice único). Mesmo centro, valor e mês com o mesmo fornecedor ou a mesma descrição geram só um aviso.
- Uma regra só de lançamento para a despesa avulsa e a da compra (`services/budgetExpense.ts`).
- Compras aprovadas antes desta fase seguem como estavam (sem reserva) e continuam editáveis.

**Fica para depois:** central de aprovações única; cadastro do recurso a partir da compra recebida.

**Publicação:** migração 0265. Só acrescenta a tabela `budget_reservations` e três colunas em `budget_expenses`. Nada muda até a Diretoria ligar a regra.

## Fase 4: decisões, alertas e conformidade
Planejamento orçamentário → aba **Decisões** (Diretoria e Gestão).

- **Para você decidir**: tudo que espera a decisão desta pessoa, com as mesmas regras de alçada e segregação das telas onde se decide: lançamentos (etapa da Gestão ou aprovação final), Budget Guardião, revisões e remanejamentos, compras sem a conferência do Financeiro ou a assinatura da Diretoria, documentos para validar e o fechamento esperando a Diretoria. Quem pediu ou enviou não vê o próprio item. "Decidir" abre direto o lançamento (na aprovação) ou a compra.
- **Alertas do Guardião** no trimestre: centro acima do aprovado (realizado mais comprometido), ritmo de gasto que fecha o trimestre acima do aprovado, gastos fora do planejamento, despesas sem documento há mais de 15 dias e reservas de compra paradas há mais de 30 dias.
- **Conformidade do ano**, sempre "quantos de quantos" (sem operação aparece como "Sem operações", não 100%): despesas com documento validado (exceção separada), despesas ligadas a item ou compra, decisões com responsável e data, eventos com autor, compras com conferência registrada e possíveis despesas em dobro. "Ver o que falta" lista os registros (até 200). Registros antigos sem autor ficam como pendência histórica: nada é inventado.
- Só leitura: o painel não decide nada, e não há endpoint novo de decisão.

**Fica para as próximas fases:** cenários (simular cortes e remanejamentos), a visão "minhas solicitações" da Liderança e o registro de tentativas negadas.

**Publicação:** sem migração.

## Fase 5: fechamento verificável, automações e avisos
- **Checklist do fechamento**, calculado dos fatos do mês (sem caixa para marcar): lançamentos decididos, Guardião decidido, desvios justificados, documentos validados, pagamentos conciliados, reservas conferidas e possíveis duplicidades. **Bloqueia** enviar para validação e fechar: lançamento do mês esperando decisão, pedido ao Guardião em aberto, desvio acima do limite sem justificativa e, com a regra "Despesa só com documento" ligada, despesa sem documento validado (inclusive o que só foi enviado). O resto é **aviso**: obrigação legítima em aberto continua classificada e fica gravada.
- **Versões do fechamento**: cada fechamento grava uma versão (fotografia e checklist), imutável no banco. Reabrir (Diretoria, com motivo) anota na versão vigente; fechar de novo cria a próxima. Fechamentos já gravados viraram a versão 1.
- **Automações na rotina diária** (avisos no sino, consolidados por pessoa e dia, sem valores no título, sem repetir e parando quando a pendência some):
  - decisão parada há mais de 3 dias, para quem decide (nunca quem pediu); mais de 7 dias, a Diretoria também recebe;
  - nos primeiros dias do mês, desvio do mês anterior sem justificativa, para os responsáveis do centro;
  - contrato ou licença que vence ou renova em até 30 dias, para o dono e os responsáveis do centro.
- **Alertas novos na aba Decisões**: renovação em até 30 dias e contrato recorrente sem item planejado no próximo trimestre.
- **Compra recebida**: "Cadastrar equipamento" já preenchido com centro, conta, valor, data e origem.
- Já existiam e foram mantidos: reserva ao aprovar e liberação ao cancelar (fase 3), conversão da reserva na despesa (fase 3), avisos de pagamento, relatório mensal por destinatário.

**Fica para depois:** sugerir o planejamento futuro a partir do contrato recorrente (hoje é só o alerta) e a central de preferências de aviso por pessoa.

**Publicação:** migração 0266 (cria `budget_closing_versions` e grava os fechamentos existentes como versão 1). Atenção: o checklist passa a impedir o envio para validação quando houver pendências reais do mês.

## Fase 6: testes, desempenho, segurança e publicação

### Segurança (testes automáticos, com a regra de papéis ligada)
- **Sem papel:** todas as rotas do orçamento são recusadas. A varredura percorre o registro de rotas, então rota nova entra no teste sozinha.
- **Acesso cruzado (IDOR):** a Diretoria cria no centro B uma linha, uma despesa com documento, uma compra, um equipamento, um software, um título e um pagamento. Alguém da Gestão que só tem o centro A tenta cada rota com identificador, inclusive downloads e dossiê com exportação. Nenhuma devolve sucesso, e nenhuma resposta traz o texto marcado do centro B. Controle: os mesmos identificadores abrem para a Diretoria.
- **Listagens e buscas:** nenhuma listagem, busca ou exportação traz o texto marcado do outro centro, mesmo pedindo o centro B pelo filtro.
- **Campos extras no corpo** (tenant, autor, situação, id, assinatura da Diretoria) não mudam o que é gravado.
- **Papel retirado** vale na requisição seguinte, sem cache. Devolvido, volta.
- Liderança fora da lista de rotas, segregação e Diretoria única já eram testadas desde a fase 1.

### Concorrência (6 pedidos iguais ao mesmo tempo)
O efeito acontece uma vez só, e quem perde a corrida recebe erro claro (nunca 500) em todas estas operações:
- aprovar a mesma compra (uma reserva);
- lançar a mesma entrega da compra (uma despesa);
- despesas avulsas além do saldo (o saldo não fica negativo);
- cancelar a mesma despesa (um cancelamento auditado);
- pagar com a mesma chave (um pagamento) e estornar o mesmo pagamento (um estorno);
- decidir o mesmo excedente do Guardião (uma aprovação);
- decidir o mesmo lançamento (uma decisão);
- fechar o mesmo mês (uma versão).

**Defeito encontrado e corrigido:** compra aprovada **sem fornecedor** aceitava a mesma nota quantas vezes fosse lançada, mesmo um pedido depois do outro. A conferência da nota só existia por fornecedor. Agora, sem fornecedor, a nota é conferida dentro da compra, e um índice no banco garante isso também sob concorrência.

### Desempenho
Medido com 138 mil despesas em 20 centros e 3 anos. Detalhes em `docs/ORCAMENTO_DESEMPENHO.md`.
- **Corrigido:** a situação do documento passou de mais de 45 s para 0,15 s; o fechamento do mês, de 12,5 s para 0,4 s; movimentações, de 9,5 s para 0,07 s; projeção, de 2,6 s para 0,2 s; governança, de 21,7 s para 3,8 s.
- **Declarado e não resolvido:** a central do ano devolve 5 MB para a Diretoria (precisa de paginação na tela); a governança leva 3,8 s; o painel da Diretoria leva 1,1 s.

### Antes de publicar (na VM)
1. **Cópia do banco, com a restauração testada:** `sudo bash /opt/revops/deploy/vm/backup-banco.sh`. Guarda em `/opt/revops-backups`, restaura numa base temporária, compara as contagens e apaga a base temporária.
2. **Relatório de inconsistências (só leitura):** `psql "$DATABASE_URL" -f /opt/revops/deploy/vm/orcamento-pre-publicacao.sql`. Mostra:
   - papéis e Diretoria única;
   - Liderança com mais de um centro;
   - centros sem Gestão;
   - perfis Diretoria sem papel;
   - despesas sem documento validado e sem origem;
   - compras aprovadas sem reserva;
   - notas repetidas na mesma compra;
   - possíveis duplicidades;
   - meses fechados sem versão;
   - títulos vencidos;
   - volume.

   Nada é corrigido automaticamente: o que aparecer é decisão de quem administra.
3. **Atualizar:** `sudo bash /opt/revops/deploy/vm/instalar-revops.sh atualizar` (migrações 0266 e 0267, só acréscimo).
4. **Depois de atualizar:** rodar o relatório de novo. O item 11 (meses fechados sem versão) tem que vir vazio. Abrir o orçamento como Diretoria, Gestão e Liderança. Abrir o fechamento do mês e conferir o checklist.

### Voltar atrás
- **Código:** voltar ao commit anterior e rodar o `atualizar` de novo. As migrações 0266 e 0267 só acrescentam (uma tabela e índices), então o código anterior funciona com o banco novo. Não é preciso restaurar o banco.
- **Banco** (só se algo grave acontecer): o comando de restauração aparece no fim do `backup-banco.sh`. Ele para o serviço, restaura a cópia e sobe de novo. Atenção: perde o que foi gravado depois da cópia.
- **Papéis:** "Desligar a regra", na tela de papéis, volta aos perfis do sistema.

### Manual rápido por perfil
- **Diretoria:** aba Decisões (aprovações, alertas do Guardião e conformidade). Fecha e reabre o mês, com motivo, e decide exceções de documento. Recebe a escalada das decisões paradas há mais de 7 dias.
- **Gestão:** planeja e decide a primeira etapa nos próprios centros. Conduz a conferência do fechamento e justifica desvios. Recebe aviso de decisões paradas há mais de 3 dias e de desvios sem justificativa.
- **Liderança:** lança despesas e pede compras no próprio centro, envia documentos e acompanha as próprias solicitações. Não vê planejamento, indicadores nem fechamento.
- **Financeiro:** títulos, pagamentos, conciliação e validação de documentos.

### Limitações que continuam
- A central do ano precisa de paginação para volumes grandes (ver o relatório de desempenho).
- O planejamento futuro sugerido a partir de contratos recorrentes e as preferências de aviso por pessoa não foram feitos.
- Os números de desempenho são do ambiente de desenvolvimento. A conferência na VM fica para depois da publicação, com os dados reais.

## Depois da fase 6: cancelar lançamento aprovado
- Botão **Cancelar lançamento**, no painel do lançamento aprovado. Pode usar a Diretoria ou a Gestão do centro; a Liderança não.
- A janela mostra antes o que será desfeito: as despesas canceladas, os pagamentos estornados (com a data de hoje) e os títulos encerrados. O motivo é obrigatório (mínimo de 10 caracteres).
- Tudo acontece numa ação só e numa transação. O lançamento sai das telas e dos saldos, e o valor aprovado volta a ficar livre. Nada é apagado: o lançamento continua no banco com autor, data e motivo; cada despesa e cada estorno ficam na auditoria com o motivo.
- **O que impede o cancelamento:**
  - compra em andamento ligada ao lançamento;
  - pedido ao Guardião esperando decisão;
  - revisão ou remanejamento pendente;
  - mês fechado (o do lançamento, de alguma despesa ou o mês atual, quando há estorno). Nesse caso, reabra o mês antes.
- Observação: aqui a Gestão do centro também estorna pagamentos, por decisão do Paulo. O estorno avulso continua só com o Financeiro.
- Migração 0268 (só acrescenta três colunas em `budget_lines`).

## Fases seguintes
Todas as fases foram entregues. Pendências na seção da fase 6.
