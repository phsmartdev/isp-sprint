# Gestão orçamentária: desempenho medido (fase 6)

Medido em 24/12/2026, **no ambiente de desenvolvimento, não na VM**. Os números servem para comparar antes e depois e para achar gargalos. As metas da especificação (painel até 1,5 s, consultas simples com p95 abaixo de 300 ms) ainda precisam ser conferidas na VM, com os dados reais.

## Como medir de novo

```bash
cd apps/api
createdb -h localhost -U isp -T isp_sprint_test isp_sprint_bench      # cópia do banco de testes (nunca o de produção)
BENCH_DATABASE_URL=postgres://isp:isp@localhost:5432/isp_sprint_bench npx tsx bench/budgetVolume.ts resultado.json
# medir de novo sobre os mesmos dados: BENCH_REUSE=1 ...
```

- `bench/seed-volume.sql` gera o volume direto no banco. Tudo fica marcado com BENCH.
- `bench/budgetVolume.ts` mede cada rota com duas chamadas de aquecimento e 10 medidas. Registra p50, p95, máximo, consultas SQL por requisição e tamanho da resposta. Depois mede 10 pedidos simultâneos (painel e central), 3 rodadas, e lista as consultas mais lentas.
- O script recusa banco sem "bench" no nome.

## Ambiente e dados

| | |
|---|---|
| Máquina | 2 CPUs, 7,8 GB, Node 22, PostgreSQL local; API e banco na mesma máquina |
| Centros de custo | 20 de volume (36 no total) |
| Anos | 2038 a 2040 |
| Lançamentos | 17.286 |
| Despesas | 138.251 (metade com documento, 80% deles validados) |
| Pagamentos | 15.538 |
| Auditoria | 138.296 registros |
| Banco | 185 MB |

## Antes e depois

"Antes" é a primeira chamada com os dados acima e o código da fase 5, **já com o índice de documentos**. Sem esse índice, o painel nem terminava (ver a primeira linha abaixo). "Depois" é o p50 de 10 medidas.

| Rota | Perfil | Antes | Depois | O que mudou |
|---|---|---|---|---|
| Situação do documento de cada despesa (painel, checklist, evidências) | todos | > 45 s (interrompida) | 0,15 s | Índice `budget_documents (entity, entity_id, version)`. O índice que existia começava pelo tenant, que essa busca não informa |
| `/budget/painel` | Diretoria | 1,26 s | 1,14 s (p95 1,25 s) | Filtro de ano por intervalo de datas |
| `/budget/movements` | Diretoria | 9,49 s | 0,07 s | Índice de despesas por lançamento |
| `/budget/movements` | Gestão | 0,87 s | 0,01 s | idem |
| `/budget/closings/:mês` | Diretoria | 12,53 s | 0,41 s | Índice de pagamentos por título (checklist: 9,2 s → 0,13 s). A fotografia agrupa os dados uma vez, em vez de percorrer as listas para cada centro, título e lançamento (2,9 s → 0,35 s) |
| `/budget/closings/:mês` | Gestão | 13,56 s | 0,42 s | idem |
| `/budget/projection` | Diretoria | 2,59 s | 0,22 s | Somas por lançamento e por mês calculadas uma vez |
| `/budget/governanca` | Diretoria | 21,73 s | 3,78 s | Efeito da fotografia acima (o demonstrativo monta 12 meses) e índice de títulos por centro e vencimento |
| `/budget/central` | Diretoria | 0,52 s | 0,45 s | Sem mudança |
| `/budget/quarter`, `/report`, `/evidences`, `/events`, `/purchases`, `/revisions` | todos | até 0,18 s | até 0,16 s | Sem mudança |

Memória do processo ao fim da medição: 1,8 GB, puxada pela central da Diretoria (ver abaixo).

## O que continua acima do desejável (declarado, não resolvido)

1. **Central do ano, para a Diretoria:** devolve 5,1 MB (os 17 mil lançamentos de uma vez). A resposta sai em 0,45 s, mas pesa para a tela e para a memória. Com 10 pedidos simultâneos de painel e central, o p95 foi de 6,6 s em 2 CPUs. O caminho é paginar a lista da central no servidor. Isso muda a tela, então fica para uma entrega própria.
2. **Demonstrativo da governança, para a Diretoria:** 3,8 s. É um relatório anual sob demanda. O tempo vem do cálculo de atrasos dos títulos, mês a mês. Mexer nesse cálculo exige reescrever regra financeira, o que não foi feito sem um pedido.
3. **Painel da Diretoria:** 1,1 s, dentro da meta de 1,5 s mas perto dela. O maior custo é a conformidade documental do ano.

## Índices criados (migração 0267)

| Índice | Por quê |
|---|---|
| `budget_documents_entity_ver_idx` | Último documento de cada despesa ou pagamento |
| `budget_payments_payable_idx` | Pagamentos de cada título (checklist, fechamento, atrasos) |
| `budget_expenses_line_idx` | Realizado de cada lançamento (movimentações) |
| `budget_payables_cc_due_idx` | Títulos por centro e vencimento (fechamento, governança) |
| `budget_expenses_purchase_invoice_uq` | Integridade: a mesma nota não entra duas vezes na mesma compra |

Todos são só acréscimo. Na VM, com o volume atual, a criação deve levar segundos.
