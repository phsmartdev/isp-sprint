# MyMind — Personal Management Intelligence (ADR-096)

Memória privada de gestão **de uma pessoa**, dentro do RevOps. Registra problemas, ganhos, decisões, riscos, aprendizados e percepções com o contexto da tela de onde vieram, em uma timeline mensal visual. Esta é a análise pedida antes da implementação, seguida do que foi entregue na Fase 1.

## 1. Diagnóstico da arquitetura atual

- Monorepo pnpm. `apps/api` usa Fastify, Zod, Drizzle e Postgres. `apps/web` usa React, Vite, TanStack Query e Tailwind. Há ainda `packages/domain` (regras puras) e `packages/shared`.
- Rotas são declarativas (`defineRoute`). Cada rota declara módulo e nível mínimo, e a matriz nega por padrão. O registro alimenta o OpenAPI e o manual do sistema.
- A sessão vem do cookie `isp_session`. Também há tokens de integração (`api:`) e a IA via MCP (`mcp:`). Política de IP, proteção CSRF e ocultação de R$ (`redactMoney`) valem em todas as respostas.
- A auditoria corporativa (`audit`) é lida por administradores. A busca global, as notificações e as menções são transversais.
- **Risco principal para o MyMind:** tudo que é transversal (auditoria, busca, notificação, OpenAPI, perfis de admin) expõe dados por padrão. O MyMind precisa ficar fora de cada um desses caminhos.

## 2. Componentes reutilizados

- `defineRoute`/`registerRoutes`, com uma nova opção `hidden`: a rota fica fora do OpenAPI e do manual.
- Os endpoints de leitura de cada módulo (`GET /contracts/:id`, `/opportunities/:id`, `/contacts/:id`, `/projects/:id`, `/tasks/:id`) são a fonte do snapshot. Não há consulta paralela ao banco.
- Do design system: `Drawer`, `Chip`, `Button`, `FormField`, `Select`, `PageHeader`, `EmptyState` e os tons de cor.
- Utilitários: `todayIn` (fuso do tenant), `clientIp` (política de IP), base64 para arquivos (mesmo padrão dos documentos de contrato).

## 3. Posicionamento

- O MyMind não é um módulo do menu. Para quem não é dono, ele não existe.
- O acesso é feito pelo ícone de cérebro no topo, visível só ao dono (atalho Ctrl/⌘+Shift+M), e pela rota `/mymind`.
- Ele é uma camada pessoal por cima do RevOps: lê o que a pessoa já vê e não altera nada nos módulos.

## 4. Estratégia de captura transversal

1. Em qualquer tela, o ícone abre a captura com o endereço atual (caminho e filtros).
2. O **servidor** reconhece a tela (`mymindResolve`, em `packages/domain/src/mymind.ts`) e lê o registro chamando o endpoint do módulo **com a sessão da própria pessoa** (`app.inject` com o cookie e o IP real). Assim valem o escopo de registros, o financeiro oculto e a política de IP. O MyMind nunca vê mais do que a pessoa vê.
3. Com a leitura, ele monta um **snapshot legível** (campos rotulados, sem o JSON bruto), que fica imutável. A **referência dinâmica** (tipo, id e endereço) permite abrir a origem e comparar "na captura × hoje".
4. Telas sem registro (listas, painéis, relatórios) viram fonte do tipo "tela", com o módulo e os filtros aplicados.
5. **Contra duplicidade:** ao abrir a captura, aparecem os acontecimentos vivos do *mesmo registro* ou com título parecido. A pessoa escolhe entre registrar um acontecimento novo ou somar ao existente, como esclarecimento, ação, retorno etc.

## 5. Estratégia de autorização individual

- A liberação é pela **identidade**: a variável `MYMIND_OWNERS` (e-mails) no ambiente da hospedagem. Não há tela, perfil ou cargo que a conceda, então nenhum administrador do sistema consegue se liberar sozinho.
- Só vale a sessão do navegador. Tokens de integração e IA via MCP recebem 404.
- Para qualquer outra pessoa, administradores inclusive, toda rota `/mymind/*` responde **404 idêntico ao de rota inexistente**, e as rotas não aparecem no OpenAPI nem no manual.
- Cada tabela tem `tenant_id` e `owner_id`, e toda consulta filtra pelos dois. Se houver mais de um dono, um não enxerga o outro.
- A **auditoria é privada** (`mymind_audit`): registra só a ação e o id, nunca o conteúdo, e não vai para a auditoria corporativa.
- Nada notifica pessoas ou áreas, nada entra na busca global e o "limpar base" administrativo não toca nesses dados.

## 6. Modelo de dados (migration `0203_mymind`, só criação de tabelas)

| Tabela | Papel |
|---|---|
| `mymind_events` | acontecimento: título, categoria (+extras), esfera, status, criticidade, datas (ocorrido, identificado, prazo, resolução), ciclo `AAAA-MM`, resumo, percepção privada, áreas, tags, "acompanhar" |
| `mymind_updates` | linha do tempo interna (append-only): registro, esclarecimento, evidência, decisão, ação, retorno, status, resolução, reabertura, aprendizado, vínculo |
| `mymind_sources` | fonte capturada: tipo, id, módulo, título, endereço e **snapshot jsonb imutável** |
| `mymind_evidences` | arquivo (até 4 MB) ou link, ligado ao acontecimento e à atualização |
| `mymind_links` | grafo entre acontecimentos: causa, consequência, dependência, recorrência, resolução, impacto, relacionado |
| `mymind_audit` | auditoria privada do dono |

**Ciclos mensais:** o ciclo é o mês da data do acontecimento. Na virada do mês nada some: o que segue **aberto ou acompanhando** aparece nos meses seguintes como "continua de meses anteriores", até ser resolvido.

## 7. Telas e módulos

- **Captura (gaveta):** mostra o contexto da tela com o snapshot, permite escolher se guarda a fonte e onde registrar (novo acontecimento, sugestões ou busca). Tem categoria, esfera, criticidade, data, resumo, percepção privada, tags, prazo, "acompanhar" e evidência.
- **/mymind:**
  - Navegação por ciclo (mês anterior e seguinte, lista de ciclos registrados).
  - Indicadores clicáveis: no mês, problemas, ganhos, riscos, decisões, em aberto, resolvidos, de meses anteriores, acompanhando, atrasados.
  - Filtros: busca, categoria, esfera, status e módulo de origem.
  - Três visões:
    - **Visual** (padrão): uma faixa por categoria sobre o eixo dos dias do mês. Cada acontecimento é uma barra do dia em que ocorreu até a resolução (ou até hoje, se aberto). Seta ‹ indica que veio de mês anterior e › que continua; tem linha de hoje e fins de semana sombreados.
    - **Timeline**: vertical, por semana e dia.
    - **Lista**: tabela.
- **Detalhe (gaveta):** status, acompanhar, edição, linha do tempo interna com fontes e evidências, "comparar com o estado atual", nova atualização com evidência, e vínculos nos dois sentidos.
- **Celular:** a visão visual tem rolagem horizontal; as gavetas ocupam a tela inteira.

## 8. Mockups

Não há mockups separados: as telas foram construídas direto com os componentes do design system (Drawer, Chip, FormField, PageHeader, tons de categoria) e conferidas em desktop (1440px) e celular (390px).

## 9. Plano de implementação

- **Fase 1 (entregue, branch `feat/mymind`):**
  - Exclusividade e isolamento; captura transversal com snapshot e referência.
  - Linha do tempo interna, evidências, vínculos, ciclos mensais com continuidade, filtros, indicadores, três visões e celular.
  - Auditoria privada.
  - Testes em `apps/api/test/mymind.test.ts`:
    - 404 para admin e não dono;
    - ausência no OpenAPI;
    - isolamento entre donos;
    - snapshot imutável × estado atual;
    - sugestão de duplicidade;
    - resolução e reabertura;
    - continuidade de ciclo;
    - vínculos;
    - filtros;
    - auditoria.
- **Fase 2 (proposta):**
  - Seleção campo a campo do snapshot.
  - Exportação do ciclo (PDF) sem a percepção privada.
  - Revisão mensal guiada (fechamento do ciclo com aprendizados).
  - Visão de grafo dos vínculos.
  - Mais telas registradas no padrão de integração (ARPs, leads, orçamento).

## 10. Riscos, dependências e limitações

- **Dependência:** sem `MYMIND_OWNERS` configurado, o MyMind fica desligado para todos. Isso é proposital.
- Quem tem acesso direto ao banco (DBA, provedor) consegue ler as tabelas. O isolamento vale para o sistema, não para a infraestrutura. Criptografia por dono pode entrar numa fase futura.
- O snapshot depende do formato do endpoint de leitura de cada módulo. Se um campo mudar de nome, ele deixa de aparecer em capturas novas, sem quebrar nada; as capturas antigas continuam intactas.
- Evidências ficam no banco (até 4 MB cada) e o corpo da requisição está limitado a cerca de 4,5 MB pela hospedagem.
- A comparação com o estado atual usa a permissão de hoje. Se a pessoa perdeu acesso ao registro, aparece "não está mais disponível".

## Padrão de integração para novos módulos

Para uma tela virar fonte com snapshot:

1. Registre a tela em `MYMIND_SCREENS` (ou `QUERY_SCREENS`, se o registro abre por parâmetro) em `packages/domain/src/mymind.ts`, com `kind`, nome do módulo, padrão do endereço e endpoint de leitura.
2. Escreva o resumo em `SUMMARIZE[kind]` (`apps/api/src/services/mymind.ts`): título, status e campos rotulados.

O módulo de origem não precisa saber que o MyMind existe.
