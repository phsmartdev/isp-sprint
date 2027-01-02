# Decisões de arquitetura (ADRs)

Formato: contexto → decisão → consequências. Decisões marcadas **(reversível)** podem mudar sem migração de dados.

## ADR-001 — Reescrever em vez de evoluir o v1.5
**Contexto:** auditoria (`AUDIT_LEGACY_v1.5.md`) encontrou falhas críticas de autenticação, XSS armazenado, estado de contrato forjável pela API, armazenamento JSON sem concorrência e código minificado sem testes.
**Decisão:** novo monorepo; do legado aproveitamos conteúdo de playbook e as salvaguardas do adaptador IXC. Dados legados entram pelo importador como `legacy_v1.5`, não verificados.

## ADR-002 — Monorepo pnpm com pacotes de domínio
`apps/web`, `apps/api`, `packages/domain` (regras puras: permissões, estados, temperatura de lead, formatação), `packages/shared` (schemas Zod/DTOs usados por web e API). Pacotes consumidos como fonte TypeScript (sem build intermediário) para simplificar o desenvolvimento local. **(reversível)**

## ADR-003 — Frontend: React + Vite (não Next.js)
**Contexto:** aplicação inteira atrás de login, sem necessidade de SEO/SSR; já existe API própria.
**Decisão:** React 18 + Vite + React Router + TanStack Query + Tailwind com tokens semânticos em CSS variables (`apps/web/src/styles/tokens.css`). Componentes próprios acessíveis (sem kit pesado), foco visível e navegação por teclado. **(reversível)**
**Consequência:** um único servidor de aplicação (a API); o web é estático e pode ir para CDN.

## ADR-004 — API: Fastify + Zod + Drizzle ORM + PostgreSQL
- Fastify: desempenho, hooks para auth/RBAC por rota, plugins maduros (cookie, rate-limit, helmet).
- Zod: validação de entrada compartilhada com o frontend; erros no formato `application/problem+json`.
- Drizzle: schema em TypeScript, SQL previsível, migrations SQL versionadas geradas pelo `drizzle-kit` e revisáveis.
- PostgreSQL 16 em Docker Compose (ou instância local).

## ADR-005 — Autenticação por sessão em cookie
Cookie `httpOnly`, `SameSite=Lax`, `Secure` em produção; token aleatório de 32 bytes, **armazenado apenas como hash SHA-256** na tabela `sessions`, com expiração e revogação (logout). Senhas com `scrypt` (Node nativo, sem dependência nativa). Proteção CSRF: toda requisição que altera estado exige `Origin` igual a `WEB_ORIGIN` **e** `Content-Type: application/json`. Rate limit global e mais estrito no login. MFA para admin fica para a Fase 7 (registrado em PROGRESS). OIDC pode substituir depois. **(reversível)**

## ADR-006 — Autorização: RBAC no backend, negação por padrão
Permissões granulares em `packages/domain/src/permissions.ts`; papéis no banco (`roles`, `role_permissions`, `user_roles`) com seed dos 6 papéis padrão. Cada rota declara a permissão exigida; escopo "próprios × todos" via `*.read_all`. O frontend só esconde o que não pode; a API sempre revalida.

## ADR-007 — Isolamento multiempresa por `tenant_id` em toda consulta
`tenant_id` vem **somente da sessão**, nunca do corpo/URL. Todo acesso por ID filtra por `(tenant_id, id)`; ID de outro tenant responde 404 (não 403, para não revelar existência). Testes de acesso cruzado obrigatórios. RLS no Postgres considerado para a Fase 7 como defesa em profundidade.

## ADR-008 — Estados separados e transições no servidor
`opportunity_stage`, `proposal_status`, `contract_request_status`, `coverage_status` são colunas distintas. Mudança de etapa só via `POST /opportunities/:id/transition`, com `row_version` (409 em conflito), validação (422) e evento append-only com ator, motivo e versão. Ganha/Perdida são terminais; reabrir exige `opportunity.reopen` e motivo. **Ganha ≠ contrato confirmado**: o contador de contratos usa exclusivamente `contract_request_status = 'confirmada'`, que nenhuma rota da Fase 1 consegue definir.

## ADR-009 — Dinheiro em centavos inteiros
Colunas `*_cents integer/bigint`; formatação BRL só na borda (UI/exportação).

## ADR-010 — Datas em UTC no banco, exibição no fuso do tenant
`timestamptz` em todas as colunas; `tenants.timezone` (padrão `America/Sao_Paulo`) usado na UI.

## ADR-011 — Seed 100% fictícia e determinística
Nomes, telefones e endereços gerados; nenhum dado real. A seed usa semente fixa para que testes e capturas sejam reproduzíveis.

## ADR-012 — Ambiente de desenvolvimento sem Docker disponível
Nesta sessão o daemon Docker não está acessível; foi usado o PostgreSQL 16 local com as mesmas credenciais do `docker-compose.yml`. O compose segue sendo o caminho documentado.

## ADR-013 — Paginação por offset nas tabelas da Fase 1
Tabelas com ordenação por várias colunas usam `page/pageSize` com total. Suficiente para milhares de registros; cursor entra onde o volume exigir (Fase 3+). **(reversível)**

## ADR-014 — Autosave do workspace com rascunho local
Debounce de 900 ms, `PATCH` só dos campos alterados com `rowVersion`; rascunho em `localStorage` (mesma versão do servidor) recuperado após refresh com aviso; flush com `keepalive` ao sair; 409 mostra banner e nunca sobrescreve em silêncio.

## ADR-015 — E2E isolado
Playwright sobe API (:3334) e web (:5174) próprios contra `isp_sprint_test`, recriado no início. `PW_CHROMIUM_PATH` permite usar Chromium local quando o download é bloqueado.

## ADR-016 — Níveis de acesso por módulo e por perfil (substitui as 31 permissões)
Pedido do cliente (17/10): “no painel de configuração consiga setar níveis de segurança por módulo”. Modelo: 9 módulos × 4 níveis (`nenhum`, `proprio`, `equipe`, `total`), por **perfil** (Vendedor, Supervisão, Gerência) — não por pessoa. Padrão: Vendedor = Próprio (sem Campanhas, Inteligência, Configurações); Supervisão = Equipe; Gerência = Total, inclusive Configurações. Configurações só aceita Sem acesso/Total, e a Gerência não pode perder Configurações (evita trancar a empresa fora). “Equipe” = membros dos times que o usuário **lidera** (`team_memberships.is_lead`), somados, mais registros sem dono. Cada rota declara `module` + nível mínimo; o filtro de dono (`ownerScope`) é aplicado em SQL em toda consulta. A tela esconde o que a API já recusa.

## ADR-017 — Dados sensíveis e ranking
Decisão do cliente: o vendedor vê os dados de venda completos da própria carteira (sem máscara de telefone) e só os próprios números — o ranking do time aparece a partir do nível Equipe. Removida a máscara de PII por papel da Fase 1.

## ADR-018 — Valor da oportunidade vem do catálogo de planos
O vendedor escolhe o plano; o servidor grava `plan_id` e copia `price_cents` do catálogo (`plans`, origem `catalogo_manual` até a integração IXC). Não existe mais valor digitado. Preço mudou depois? A oportunidade guarda o valor do momento em que o plano foi escolhido.

## ADR-019 — Funil Yepnet e “Venda fechada”
Etapas: Novo lead → Qualificação → Cobertura → Proposta → Fechamento → Venda fechada / Perdido (migration 0002 mapeia as etapas antigas). “Venda fechada” é ganho comercial; contrato só conta como confirmado com validação externa (IXC). Receita nos relatórios = soma do valor mensal de catálogo das vendas fechadas, não faturamento — explicado no “Como é calculado” de cada indicador.

## ADR-020 — Imagens da marca no banco, sem SVG
12 espaços (`brand_assets`, por empresa) e fotos de usuário (`user_avatars`) em `bytea`, até 2 MB, tipo detectado pelos bytes (PNG/JPEG/WebP). SVG recusado (pode carregar script). Só a logo e o favicon têm rota pública (tela de login); os demais exigem sessão. Textos dos balões são fixos (decisão do cliente: “não edita os balões”).

## ADR-021 — Insights por regra fixa
“Principais insights” da Inteligência são frases geradas por regras sobre os números exibidos, com amostra mínima de 10 registros e o `n` visível. Mostram associação, não causa. Nada de modelo generativo aqui.

## ADR-022 — Modelo de instrução versionado (exportar → adaptar → prévia → ativar)
A “inteligência do negócio” é um JSON (`isp-sprint/instrucao@1`) com jornadas (etapas, exigências, membros por e-mail, campos, automações), roteiro do Sprint (perguntas e dicas por etapa), objeções, regras dos insights e modelos de e-mail. Upload valida, calcula a prévia (`diffInstruction`) e grava rascunho; só a ativação aplica. Versões antigas ficam (`business_instructions`, uma ativa por empresa) e podem ser reativadas. Estrutura (jornadas/etapas/campos/automações) vive nas tabelas — fonte de verdade, editável também pelo painel; o JSON ativo guarda roteiro, objeções, insights e e-mails, e o export junta os dois. Ativação é bloqueada se remover etapa com oportunidade aberta.

## ADR-023 — Várias jornadas, etapas livres e membros
`pipelines` por empresa; oportunidade tem `pipeline_id` e etapa por chave livre da jornada (sem CHECK fixo). `ganha` e `perdida` são chaves reservadas dos tipos venda fechada/perda: relatórios e regras de contrato continuam valendo. Jornada sem membros = todos; quem não é membro só vê as próprias oportunidades daquela jornada; gerência vê tudo. A jornada é escolhida pelo tipo do deal (segmento) ou à mão.

## ADR-024 — Exigências por etapa e proposta anexada
Cada etapa declara o que exige para entrar (plano, proposta anexada, próxima ação, perguntas obrigatórias). O servidor confere na transição; a janela de avanço permite anexar a proposta ali mesmo. Anexos em `bytea` (até 5 MB, tipos conferidos pelos bytes).

## ADR-025 — Automações depois do commit
Gatilhos: criada, entrou na etapa, venda fechada, perdida, parada há X dias (cron). Ações: criar tarefa, enviar e-mail, mover etapa, duplicar em outro funil (copia eventos, atividades, respostas e anexos, com `duplicated_from_id`), trocar responsável. Rodam após a gravação; falha não desfaz a mudança e fica em `automation_runs`. Profundidade máxima 3 para evitar laço. Perdida não pode “mover etapa” na mesma jornada: usa duplicar.

## ADR-026 — Viabilidade: caminho por metragem e banda, comissão, CAC, payback, LTV
Função pura em `packages/domain/viability.ts`, centavos e pontos-base. O caminho de entrega sai da primeira regra ativa que casa metros de cabo e Mbps do plano (senão o padrão). Margem = mensalidade − tributos − parceiros − custo mensal do caminho. CAC = comissão + cabo + instalação + equipamentos − taxa de ativação (mín. 0). Payback = CAC ÷ margem. Comissão em três formatos (% da mensalidade, nº de mensalidades, valor fixo) por tipo de venda e faixa de preço. LTV histórico: carteira quando a amostra ≥ mínimo; senão vida média ou 1/churn do parâmetro. O resultado fica gravado na oportunidade; na venda fechada vale o cálculo do dia (comissão não muda retroativamente). Relatório de comissões respeita o nível: vendedor vê só as próprias.

## ADR-027 — Área de atendimento: região → condomínio
Decisão do cliente (“90% da área é condomínio”): hierarquia de dois níveis, com blocos e endereço no condomínio. O cadastro escolhe condomínio, bloco e apartamento; CEP consulta ViaCEP com 4 s de limite e segue manual se falhar.

## ADR-028 — E-mail por SMTP da empresa
Senha cifrada com AES-256-GCM (chave de `APP_ENCRYPTION_KEY` ou `COOKIE_SECRET`), nunca devolvida à tela. Todo envio, inclusive falha, vai para `email_messages` (append-only). Usos: proposta e follow-up ao cliente, alertas ao time (resumo diário, lead atribuído, venda fechada) e acesso de usuários. Textos vêm dos modelos de e-mail da instrução.

## ADR-029 — Gestão de Contratos: cabeçalho + versões só por INSERT (19/10/2026)
`contracts` guarda identidade, etapa, responsáveis e marcadores; os dados contratuais ficam em `contract_versions`, **append-only** por trigger (cada alteração é um INSERT com motivo e `change_kind`). Linha do tempo em `contract_events`, também append-only. Um contrato por oportunidade.

## ADR-030 — Processos paralelos com roteiro fixo por tipo
Implantação, renovação (pública/privada), reajuste e encerramento são `contract_processes` independentes, com etapas e exigências em `packages/domain/src/contracts.ts`. Arquivar só ao concluir o encerramento, com validação de Sucesso do Cliente.

## ADR-031 — Alertas contratuais sem duplicidade
Rotina diária e “Verificar agora” gravam um alerta por contrato + tipo + ciclo (`contract_alerts_uq`). Nada é encerrado por vencimento: o sistema avisa, abre o processo e cria tarefas.

## ADR-032 — Setores dos usuários (independentes do perfil)
`users.sectors` define quem recebe tarefas/e-mails e quem conclui cada etapa; documentos podem ser restritos a setores.

## ADR-033 — ERP e receita faturada sem simulação
Nenhum endpoint de ERP inventado: etapas de ERP viram tarefa com código informado por pessoa. Faturado/recebido ficam “Aguardando ERP”. E-mail que não sai aparece como “não enviado”.

## ADR-034 — Tipos de contrato e saldo por medição; modelos no editor de propostas
Recorrente, Frequente e Medição; movimentos em `contract_ledger` (append-only: crédito, consumo, estorno, faturamento). Consumo da medição acontece ao fechar a oportunidade e é estornado ao reabrir. Modelos de contrato reutilizam `proposal_templates` (`purpose = 'contrato'`) com a arte timbrada; assinatura pela ZapSign.

## ADR-035 — Login com Google, redefinição por e-mail e recuperação pelo deploy (20/10/2026)
- **Google (OIDC, code flow no servidor):** `state` aleatório em cookie assinado (HMAC, 10 min). Exige `email_verified`; domínios opcionais (`GOOGLE_ALLOWED_DOMAINS`). Não cria usuário: só entra em conta existente e ativa com o mesmo e-mail. O `sub` é vinculado no primeiro acesso, e outro `sub` para o mesmo e-mail é recusado. Trocar o e-mail do usuário desfaz o vínculo. `next` só aceita caminho interno.
- **Esqueci minha senha:** resposta idêntica exista ou não a conta. Token de 32 bytes guardado só como hash (`password_resets`), 1 h, uso único; um pedido invalida os anteriores. Redefinir desbloqueia e revoga as sessões.
- **Recuperação pelo deploy:** `ADMIN_RESET_EMAIL`/`ADMIN_RESET_PASSWORD` aplicados pelo `vercel-setup` em produção. A senha nunca vai para o log. As variáveis devem ser removidas após o uso.

## ADR-036 — Análise de aprovação sem base financeira paralela (20/10/2026)
A análise é calculada na hora a partir de cadastro, contratos, vendas e viabilidade (`services/approvals.ts`, regras puras em `packages/domain/src/approvals.ts`). Receita atual = contratos recorrentes ativos + vendas sem contrato (a venda com contrato conta só pelo contrato) + plano do cadastro quando não há nada. Custo atribuível = custo estimado na viabilidade da venda; se o valor atual diverge mais de 20% do vendido, o custo é tratado como desconhecido. Pagamentos, inadimplência, pontualidade, LTV realizado e rentabilidade realizada ficam “Aguardando IXC” (decisão do cliente: não importar planilha por enquanto).

## ADR-037 — Pedido = versão; decisão separada e append-only
`approval_requests` (imutável, versão por oportunidade, resumo financeiro e impressão digital) e `approval_decisions` (uma por pedido: aprovada, reprovada, correção, substituída). Alçada do usuário: setor Diretoria > perfil. Política configurável por alçada (desconto máximo e margem mínima opcional); acima da Diretoria = excepcional. Quem pede não decide. Mudança material (valor, preço de tabela, investimento, margem do novo serviço, receita atual, contratos ativos, classificação, situação, proposta anexada) exige confirmação explícita para aprovar e fica gravada na decisão.

## ADR-038 — Classificação, identidade e chat append-only
`contact_classifications` (vigente = mais recente), `contact_identity_links` (decisão humana “mesmo/diferente”; nada é consolidado sozinho) e `negotiation_messages` (chat interno; não entra no histórico do relacionamento). Avisos por WhatsApp/e-mail levam só o resumo seguro; o modelo recusa variáveis financeiras.

## ADR-039 — Atas de registro de preços dentro de Gestão de Contratos (20/10/2026)
- **Lugar:** aba “Atas de registro de preços” em Gestão de Contratos e ficha `/contracts/atas/:id`. Não é um módulo à parte: usa o mesmo nível de acesso de Contratos, mais os setores Comercial, Jurídico e Administração.
- **Saldo só pelo livro:** `arp_ledger` é append-only, com chave de idempotência única por tenant. O saldo é sempre recalculado (`computeBalances`), com a ata travada (`SELECT … FOR UPDATE`) em toda gravação. Correções entram como lançamentos compensatórios.
- **Reservar ≠ consumir:** a oportunidade reserva; a venda fechada não consome e gera tarefa de formalização. O consumo só acontece com empenho, contrato ou ordem de serviço anexado. Oportunidade de ata nunca gera negócio no Sucesso do Cliente; a perda libera a reserva.
- **Limites legais:** Lei 14.133/2021, art. 86, §§ 4º e 5º (50% por órgão e 200% no total, por item) são tetos fixos (`LEGAL_CAPS`). A configuração por regime só pode ser mais restritiva e é versionada; cada decisão guarda a versão usada. Acima do limite, só com exceção validada por alguém do setor Jurídico, com fundamento e parecer.
- **Operações entre itens** (conversão, remanejamento, correção, alteração de preço, cancelamento): simular → pedir → aprovar (outra pessoa) → efetivar com documento. Na efetivação o saldo é conferido de novo.
- **Importação em massa:** o arquivo (.xlsx ou .csv) é lido no navegador (`read-excel-file`, sem a biblioteca `xlsx` por causa de vulnerabilidades conhecidas). Só as linhas mapeadas vão ao servidor, que valida de novo. A prévia mostra o que entra, completa, corrige ou é bloqueado. Aplicar grava tudo ou nada. Ata vigente não aceita item, quantidade ou preço novos por planilha.

## ADR-040 — Identidade visual BKT (20/10/2026)
O visual segue o Brand Book BKT (GUIA_BKT_v4):
- **Cores e fontes:** azul #2F5986 e grafite #2D3339; Orbitron nos títulos e Work Sans no texto.
- **Grafismo:** hexágonos como elemento gráfico; o degradê grafite→azul aparece só em fundos.
- **Logo:** arquivos oficiais extraídos do guia, em `public/brand`; não é redesenhado.
- **Sem slogan e sem mascotes.** A Personalização deixou de aceitar imagens: a identidade é fixa para não ser alterada por engano.
- **Funil:** as cores padrão antigas das etapas são trocadas na exibição pela paleta da marca; cores escolhidas pelo admin são mantidas.

## ADR-041 — Ata atrelada pela própria oportunidade (20/10/2026)
- **Onde:** na oportunidade, quem edita a negociação pode atrelá-la a uma ata vigente sem precisar de acesso a Gestão de Contratos.
- **Usar saldo existente:**
  - cota do gerenciador ou de um participante;
  - ou adesão já autorizada de um não participante (consome só a quantidade aderida, dentro do prazo).
  - Refazer a escolha libera a reserva anterior e reserva a nova na mesma transação.
- **Pedir nova adesão:**
  - para órgão ou instituição não participante, já cadastrado ou novo;
  - o pedido fica ligado à oportunidade; quando o gerenciador autoriza, a quantidade autorizada é reservada para ela automaticamente (idempotente; só se a oportunidade estiver aberta e sem outra reserva).
- **Desatrelar:** libera as reservas; não é permitido se já houve consumo formalizado.
- **Formalizar** continua na ficha da ata, com documento e perfil de Contratos, Jurídico ou Administração.

## ADR-042 — Sucesso do Cliente integrado (jornada, inteligência da conta, cadência e cobertura) (21/10/2026)
- **Sem módulo paralelo.** Reaproveita o funil Sucesso do Cliente (ganhou a etapa *Planejamento*), contratos, clientes, oportunidades, atividades e a classificação estratégica existente (classes iniciais: Reputação, Potencial, Expansão, Aposta Estratégica; só Comercial ou Diretoria alteram).
- **Configuração versionada** (`cs_settings`, append-only, JSON validado no domínio): gatilho (funil, etapa, tipo de cliente e contrato, CSM padrão), modelos de jornada, faixas de Tier, pontos do IPC, pesos de saúde e criticidade, precedência da prioridade manual, cadências, pesos de cobertura, alertas, capacidade e scorecard. Cálculos e apurações guardam a versão usada.
- **Gatilho idempotente:**
  - Contrato validado vira negociação no funil Sucesso do Cliente, uma por contrato.
  - Ao entrar na etapa configurada, nasce a jornada, uma por contrato (chave única `contrato:<id>`), com marcos, tarefas, CSM, kickoff v1, avisos e histórico. Voltar à etapa não duplica.
  - Contratos de ata ficam fora (ADR-039).
- **Marcos e kickoff:**
  - Marcos de renovação ancorados na data real de fim da vigência.
  - Tarefas dos marcos nascem quando faltam 30 dias.
  - O kickoff é uma sequência de slides web com dados reais. O que falta entra como *pendente*, nada é inventado.
  - Cada edição gera uma versão nova (`cs_presentations`, append-only) e não altera o contrato.
  - Exporta PDF pelo navegador; link autorizado com token aleatório (só o hash é guardado), 30 dias, somente leitura.
- **Fotografia da conta** (`cs_accounts.snapshot`), recalculada diariamente e após cada ação:
  - **ACV/Tier:** consolidado por CNPJ raiz e vínculos "mesmo cliente", sem dupla contagem.
  - **IPC:** 7 critérios, 20 a 100. Tamanho e tempo são calculados; os demais são humanos. Incompleto não tem total.
  - **Saúde:** média ponderada só dos fatores com dado; inadimplência fica indisponível até o IXC.
  - **Criticidade:** explicada por motivos; a prioridade manual é separada, com prazo de revisão.
  - **Histórico:** mudanças de Tier, saúde, criticidade, prioridade manual, IPC e CSM ficam em `cs_assessments` (append-only).
- **Cadência e cobertura:**
  - Acompanhamentos são atividades com `cs_kind`, data prevista imutável (`cs_planned_at`), chave idempotente e o peso da criticidade da época.
  - Só conta o realizado *com resultado registrado* até a data prevista mais a tolerância. Reagendar não conta; extras ficam à parte; o resultado é limitado a 100%.
  - Recalcular remove só previstos futuros em aberto.
- **Alertas** (`cs_alerts`): um por chave e conta. Resolvem sozinhos quando o motivo some. E-mail ao CSM nos de nível alto; escalonamento configurável. Nunca usam dado ausente como confirmado.
- **Gestão:**
  - A carga de cada CSM considera frequência × esforço por interação, não só o número de contas.
  - O scorecard separa operacional, comercial, qualidade e risco.
  - A gamificação pontua só o realizado e comprovado.

## ADR-043 — Datas de eficácia, versão de item e conversão com parecer (21/10/2026)
- **Decisão:** toda movimentação guarda duas datas: `occurred_at` (sistema, imutável) e `effective_on` (quando vale juridicamente). Item de ata tem `version`; qualquer mudança em item já movimentado passa pela operação `alteracao_item` com aprovação de outra pessoa. Conversão entre itens exige critério escrito e, por regra versionada, parecer jurídico anexado na efetivação.
- **Por quê:** adesões e aditivos chegam com data anterior ao registro; auditoria precisa distinguir quando foi lançado de quando passou a valer. Alterar item movimentado sem trilha muda retroativamente o significado do saldo.
- **Consequência:** relatórios por período podem filtrar por qualquer das duas datas; a consolidação das atas lê o livro, não o item.

## ADR-044 — Tarefas de projeto são atividades do CRM (21/10/2026)
- **Decisão:** não existe tabela de tarefas separada. `activities` ganhou `project_id`, `project_stage_id`, `milestone_id`, `start_on` e `position`. Projeto, etapas, marcos, equipe, modelos e histórico têm tabelas próprias; vínculos com cliente/oportunidade/contrato/ata são colunas sem FK, validadas por empresa na API.
- **Por quê:** a pessoa tem uma agenda só; indicadores e o motor de eventos (Etapa 5) leem um lugar só. Vínculos sem FK não travam a limpeza da base.
- **Consequência:** concluir pela agenda move a tarefa no quadro (e o contrário). Responsável de tarefa precisa estar na equipe (observador não). Etapa 4 estende a mesma tabela (subtarefas, checklist, dependências, recorrência, tempo).

## ADR-045 — Regras de conclusão da tarefa num ponto só (21/10/2026)
- **Decisão:** toda conclusão passa por `applyStatus` (agenda, tela de tarefas, quadro do projeto): confere dependências e subtarefas, desvia para aprovação quando exigida, cria a próxima ocorrência da recorrência (chave `série:data`, idempotente) e move a tarefa no quadro do projeto. Um gatilho no banco mantém `status = 'concluida'` ⇔ `completed_at` preenchido.
- **Checklist** tem endpoint por item (incluir, marcar, renomear, retirar) com bloqueio de linha, sem `rowVersion`, para várias pessoas marcarem ao mesmo tempo sem conflito.
- **Avisos** reaproveitam o ícone de Menções (consulta única que une negociação e tarefas), sem criar um segundo sistema de notificação.
- **Por quê:** o mesmo registro aparece em várias telas; regra espalhada vira divergência.

## ADR-046 — Eventos de negócio por projeção, não por gancho em cada tela (21/10/2026)
- **Decisão:** os eventos são derivados das tabelas de origem por um projetor idempotente (`INSERT … ON CONFLICT DO NOTHING` pela chave), executado antes das telas de desempenho (se a última execução tiver mais de 1 minuto), na rotina diária e sob demanda. A mesma rotina faz a carga histórica.
- **Por quê:** um gancho em cada tela esquece caminhos (automação, importação, agenda, quadro) e duplica fatos; a projeção lê o estado gravado, que é a verdade. Reabrir a origem invalida o evento, em vez de apagar.
- **Atribuição:** créditos fixados na criação com a versão da regra; "Resultado" soma 100% (o arredondamento fica com o responsável); "Participação" e "Gestão" reconhecem sem somar no individual.
- **Imutabilidade:** gatilho permite mudar só a validação do evento; créditos, revisões e configuração são append-only.

## ADR-047 — Indicadores sobre eventos, fórmula interpretada e base para a Gestão de Resultados (21/10/2026)
- **Decisão:** indicadores leem só `business_events` válidos e créditos; campos e filtros vêm de listas fechadas no domínio e todo valor é parametrizado. Fórmulas usam um analisador próprio (sem `eval`/`Function`).
- **Metas** guardam alvo original, versão e consolidação; mudanças após o início exigem motivo e autorização. Resultado do período é fechado em `goal_results` (append-only) — é a "apuração oficial" que a Gestão de Resultados usará para as intervenções (vermelho; dois amarelos seguidos).
- **Objetivos** em três níveis, encadeados (substituíram o desenho inicial de OKR simples: OKR = objetivo + metas como resultados-chave).
- **Ordem combinada com o usuário:** Etapa 6 → fases da Gestão de Resultados → Etapas 7–10.


## ADR-048 — Menu em grupos, Gestão de Times, ABM e Produto (21/10/2026)
- **Decisão:** o menu segue a hierarquia definida pelo usuário, em grupos recolhíveis; módulos de permissão não mudaram — só rótulos e posição (ABM usa o nível de Contas; Produto é consulta para qualquer usuário autenticado e a edição continua em Configuração).
- **Renome:** "Gestão de Resultados" → **Gestão de Times** (rota `/times`, antiga redireciona); "Clientes" → **Contas**. Identificadores internos (`resultados`, `clientes`) ficam como estão para não quebrar perfis, auditoria e integrações.
- **ABM** reaproveita contas, oportunidades, tarefas e projetos existentes; só acrescenta a camada de "conta-alvo" (tier, situação, motivo, próximo passo) com histórico append-only. Uma conta só pode estar uma vez na lista.
- **Projetos** e **Gestão de Times** viraram grupos (Projetos/Tarefas; Visão geral/Objetivos e metas), conforme escolhido pelo usuário.

## ADR-049 — Intervenções por projeção da apuração oficial (21/10/2026)
- **Decisão:** intervenções são derivadas de `result_closings` (versão vigente por competência) por uma projeção idempotente, como os eventos de negócio (ADR-046). Avalia só as duas últimas competências de cada série — suficiente para "dois amarelos seguidos" e para retificação do mês anterior, sem reabrir histórico antigo.
- **Unicidade:** índice único parcial (uma intervenção aberta por série). Reincidência acrescenta competência; revisão que piora vira plano.
- **Responsabilidade:** dono e cadeia de escalonamento vêm da estrutura organizacional (líder → responsável da unidade → acima → Diretoria), fixados na abertura. Escalonar só aumenta o nível; todos os acionados continuam vendo.
- **Separação de papéis:** o avaliado não registra nem dispensa; dispensar exige alguém acima do responsável, com justificativa. Tudo fica em `intervention_events` (append-only).
- **Avisos** reaproveitam o sino de Menções (mesmo padrão de ADR-045), com leitura por intervenção.

## ADR-050 — Análise de causa como etapa obrigatória antes do plano (21/10/2026)
- **Decisão:** a análise (problema, Pareto, Ishikawa, 5 Porquês) é um documento por intervenção (`intervention_analyses`, conteúdo JSON validado no domínio e na API). Ações relevantes (iniciar, concluir, reabrir) ficam em `intervention_events`.
- **Regra de completude no domínio** (`analysisGaps`): problema descrito e dimensionado; Pareto com ≥2 itens; Ishikawa com ≥3 causas e ≥1 escolhida; ≥3 porquês e causa raiz por causa escolhida; ≥1 causa raiz confirmada com evidência.
- **Plano bloqueado sem análise concluída** por padrão (`interventions.requireAnalysis`), para evitar plano que trata sintoma. A empresa pode desligar.
- **Pareto com dado real** só onde o dado existe hoje: negociações perdidas (evento válido) por motivo no período da meta, das pessoas da meta. Outros recortes ficam manuais até haver fonte confiável.
- **Categorias do Ishikawa** são os 6M renomeados para o contexto comercial (Pessoas, Ferramentas, Oferta, Mercado…), fixas no domínio.

## ADR-051 — Ação do plano é tarefa (5W2H) (21/10/2026)
- **Decisão:** cada ação 5W2H cria uma tarefa em `activities`; `intervention_actions` guarda só o que a tarefa não tem (por quê, causa raiz, onde, como, custo, motivo de cancelamento) e aponta para ela. Responsável, prazo e situação são lidos da tarefa — sem cópia que diverge.
- **Por quê:** a execução acontece onde o time já trabalha (Tarefas, quadro do projeto, avisos, recorrência, aprovação); a intervenção só acompanha.
- **Conclusão** da intervenção depende das tarefas (`planConclusionBlockers`). Cancelar uma ação cancela a tarefa pelo mesmo caminho de status das tarefas (ADR-045).
- **Projeto** é opcional e ligado à intervenção; novas ações entram nele, respeitando a regra de equipe do projeto.

## ADR-052 — Intervenção manual sobre um indicador (21/10/2026)
- **Decisão (pedido do usuário):** além das intervenções disparadas pela apuração, qualquer pessoa com acesso à Gestão de Times abre uma intervenção por iniciativa própria (gatilho `manual`), escolhendo o indicador acompanhado e o escopo. Meta e série ficam opcionais; restrições no banco garantem título e motivo na manual e meta/série nas automáticas.
- Escopo limitado ao alcance de quem abre (pessoa/time/unidade); empresa toda só pela Diretoria. A cadeia de escalonamento vem da estrutura do escopo (ou do time de quem abre).
- A projeção das intervenções automáticas não dispensa a manual (ela não cobre competências).

## ADR-053 — Rituais com pauta automática e ata fotografada (21/10/2026)
- **Decisão:** ritual é a regra (cadência, escopo, pauta fixa); cada data vira uma reunião materializada sob demanda (as duas próximas, chave única ritual+data) e um compromisso na agenda. A pauta automática é calculada ao vivo enquanto a reunião está aberta e **fotografada** ao encerrar — a ata mostra o que se sabia naquele momento.
- **Decisões e impedimentos** herdam o escopo da reunião ou da intervenção de origem; visibilidade segue a estrutura (ADR da Fase 2) mais quem registrou e quem responde. Revogar/encerrar sempre com motivo; nada é apagado (`governance_events` append-only).
- **Escalonar impedimento** usa a mesma cadeia da estrutura das intervenções (líder → unidade → acima → Diretoria).

## ADR-054 — ABM como camada sobre o cadastro único (21/10/2026)
- **Decisão:** a organização continua sendo o registro de Contas; o ABM guarda só a estratégia (status ABM, prioridade, objetivo, origem, motivo) e aponta para a conta. Nova conta cria o registro de Contas normal (o mesmo que o CRM usa) e já a inclui no ABM.
- **Deduplicação** antes de criar: CNPJ igual bloqueia; raiz de CNPJ, nome parecido (normalizado, abreviações) e cidade geram aviso; seguir exige justificativa, guardada no histórico. Busca é na empresa toda (não só na carteira), mas dados de contas de outra carteira não são expostos.
- **Status comercial é derivado** (cliente, contratos ativos/encerrados, oportunidades abertas, última interação, prospecção registrada); o status ABM é independente e pode continuar ativo depois que a conta vira cliente.
- Fusão de cadastros duplicados fica para fase própria (exige confirmação humana e migração de referências).

## ADR-055 — Valores de indicador se ajustam ao cartão (21/10/2026)
- **Decisão (pedido do usuário):** número de indicador nunca quebra linha; reduz a fonte até caber (componente `FitText`, com `width:0; min-width:100%` para não alargar a grade). Ajuste por medição real, não por quantidade de caracteres.

## ADR-056 — Poder de influência é avaliação humana, nunca calculada (21/10/2026)
- **Contexto:** o mapa de influência do ABM orienta onde investir relacionamento. Se uma automação, importação ou pesquisa mudasse a influência, a equipe perderia o controle sobre uma avaliação política e subjetiva.
- **Decisão:** a influência só é gravada por uma função (`applyInfluence`) chamada a partir de uma avaliação manual com justificativa; o domínio recusa qualquer origem que não seja "manual"; a edição comum do stakeholder rejeita o campo. Avaliação por contexto (conta, departamento, processo). Histórico append-only. Quem vê/avalia e se exige aprovação são configuráveis e versionados; quem pede não aprova. O sistema pode recomendar ações, nunca alterar a avaliação.
- **Consequência:** "Não avaliado" é um estado legítimo e fica fora da matriz; posicionamento e interesse são dimensões independentes da influência.

## ADR-057 — Plays do ABM são roteiros que geram tarefas, sugeridos sem alterar avaliações (21/10/2026)
- **Contexto:** plays precisam virar trabalho real e acompanhável, e as recomendações não podem mexer em avaliações humanas (ADR-056). Já existe "Plays/Campanhas" para campanhas de marketing em massa.
- **Decisão:** plays do ABM ficam no ABM (por conta e por pessoa), separados das campanhas. Cada etapa vira uma tarefa do módulo de Tarefas (fonte única de situação, prazo e responsável). Definição versionada (append-only); execução guarda a versão. Sugestões são calculadas na hora a partir de critérios explícitos e mostram os motivos; leem influência/posicionamento só como entrada e nunca os gravam. Modelos copiados por empresa na primeira consulta (idempotente).
- **Consequência:** o resultado de um play é declarado por quem encerra (atingiu ou não o critério); métricas de efetividade por play saem dessas execuções (Fase 7).

## ADR-058 — Trilha da jornada lê os marcos; links externos são individuais, com código e registro (21/10/2026)
- **Contexto:** a jornada já tinha marcos, linha do tempo e um link único (kickoff). A trilha precisa ser apresentável ao cliente sem expor dados internos e sem criar uma segunda fonte de verdade.
- **Decisão:** a trilha é só uma visualização dos `cs_milestones` (situação calculada no domínio). Links da trilha ficam numa tabela própria (vários por jornada), com token e código guardados como hash (código com scrypt, mostrado uma vez), prazo, revogação com motivo, bloqueio após 5 códigos errados e registro append-only de cada uso. A página pública mostra marcos, fases e datas; observações só se o link permitir; responsáveis internos nunca. O histórico dos marcos passa a ser gravado em toda mudança (append-only); conclusões anteriores foram reconstituídas e sinalizadas.
- **Consequência:** o link de kickoff existente não mudou; a revogação e o prazo valem por link.

## ADR-059 — Vínculos de pessoas por registro, sem duplicar cadastro (21/10/2026)
- **Contexto:** a Fase 8 do ABM liga o mapa de pessoas ao trabalho comercial (oportunidades, contratos, leads) sem criar CRM paralelo.
- **Decisão:** uma tabela de vínculos (`stakeholder_links`) liga o stakeholder (pessoa na conta) a um registro existente, com papel válido para o tipo de registro; só pessoas da mesma conta; remover é marcar com motivo (histórico na pessoa). A influência por oportunidade usa o contexto "oportunidade" da avaliação manual existente. Plays podem apontar para uma oportunidade e suas tarefas recebem o vínculo. Códigos externos (origem do cadastro, IDs do cliente) são só exibidos.
- **Consequência:** relatórios de cobertura (Fase 7) podem medir quem decide em cada oportunidade a partir dos vínculos.

## ADR-060 — Pesquisas: destinos explícitos, revisão para dados sensíveis, influência fora (21/10/2026)
- **Contexto:** pesquisas por link podem atualizar o cadastro, mas não podem virar um caminho automático para mudar avaliações humanas.
- **Decisão:** cada pergunta declara um destino de uma lista fechada; influência não existe na lista e qualquer tentativa é recusada. Posicionamento, e-mail e telefone sempre passam por revisão; interesse e NPS/CSAT podem ser automáticos. NPS/CSAT gravam no registro de pesquisas existente do Sucesso do Cliente (sem tabela paralela de saúde). Convites são individuais, com token em hash, prazo e uso único; respostas e versões são append-only. A resposta vira evento de negócio para os indicadores.
- **Consequência:** o histórico da pessoa mostra o que mudou "via pesquisa"; a liderança decide o que é sensível.

## ADR-061 — Sinais calculados com chave estável, resolução automática e supressão (22/10/2026)
- **Contexto:** acompanhar contas estratégicas pede alertas acionáveis sem virar ruído nem duplicar.
- **Decisão:** regras puras no domínio geram candidatos com chave estável por conta (ex.: `pessoa:<id>`); a sincronização abre (um aberto por chave), atualiza, resolve sozinha quando a condição some e respeita supressão após tratado (7 dias) ou descartado (30 dias). Sinais registrados pela equipe só fecham por ação humana. Cadências geram tarefas reais (idempotentes por cadência e data). Interações reaproveitam atividades, e-mails, respostas de pesquisa e visitas; a atividade ganhou a lista de pessoas da conta envolvidas.
- **Consequência:** a inteligência (Fase 7) e futuros indicadores podem contar sinais tratados e tempo de resposta.

## ADR-062 — Indicadores do ABM como eventos do motor único de desempenho (22/10/2026)
- **Contexto:** a Fase 9 pede indicadores do ABM em metas, semáforo e intervenções; um painel de metas próprio do ABM duplicaria a Gestão de Times.
- **Decisão:** o projetor de eventos de negócio ganhou 7 tipos do módulo ABM, derivados de tabelas existentes (eventos do ABM, stakeholders, histórico de influência, atividades, execuções de play, sinais e oportunidades), com chave idempotente e invalidação quando a origem some. A influência entra só como "avaliação feita" — o nível avaliado não vira meta, para não incentivar avaliações infladas. Interações e oportunidades só contam após a entrada da conta no ABM. Indicadores sugeridos usam a mesma definição versionada dos demais.
- **Consequência:** metas, semáforo, scorecards e intervenções já funcionam para o ABM; os painéis por nível (Fase 10) podem ler desse motor.

## ADR-063 — E-mail corporativo pela Gmail API, com Google simulado até a validação real (22/10/2026)
- **Contexto:** a Funcionalidade 03 pede o Gmail dentro do CRM, mas o projeto no Google Cloud ainda não tem a Gmail API aprovada. Não podemos declarar funcionando o que não foi executado contra o Google.
- **Decisão:**
  - Integração direta com a Gmail API v1 e o OAuth oficiais: acesso offline, escopos `gmail.modify` e `gmail.send`, sincronização incremental por `history.list` e envio por `messages.send` na mesma conversa.
  - Usa o mesmo cliente OAuth do login com Google, com outro endereço de retorno.
  - Tokens cifrados no banco. A conta autorizada tem que ser a da caixa, e só domínios da empresa são aceitos.
  - Para testar, um servidor simulado com o mesmo formato da API, aceito só fora de produção.
  - Caixa pessoal é privada da dona, inclusive para a gerência.
  - Mensagens e execuções são append-only.
  - Vínculo automático com a conta só quando não há dúvida.
- **Consequência:**
  - A funcionalidade fica marcada como "validação real pendente" na tela e nos documentos, até conectar uma caixa real.
  - Sem Pub/Sub, a atualização depende de abrir a tela, do botão e da rotina diária.
  - Anexos são apenas indicados (abrir no Gmail).

## ADR-064 — Módulos de negócio sobre os módulos técnicos de acesso (22/10/2026)
- **Contexto:** a Etapa 1 pede sete módulos de negócio com ativação por empresa, equipe, perfil e pessoa, permissões por funcionalidade, ação e dado sensível, sem reconstruir o sistema nem separar bancos.
- **Decisão:**
  - Cada um dos 14 módulos técnicos ganhou um dono de negócio (ou "fundação"). O acesso efetivo é calculado na sessão: módulo de negócio desligado para a pessoa zera o nível dos módulos técnicos dele. Por isso, as 485 rotas e todas as telas obedecem sem alteração individual.
  - Funcionalidades que moram em módulos técnicos compartilhados são identificadas por regras de rota declaradas num só lugar (domínio), verificadas no registro de rotas.
  - Ações sensíveis ficam por perfil, com padrão por perfil; a ocultação financeira é aplicada na resposta da API, num único ponto.
  - A exceção individual (decisão do Paulo, 22/10) só abre ou fecha o módulo, nunca eleva nível, e é auditada com motivo e validade. Isso substitui a regra de 17/10 "sem exceção por usuário".
  - Contas, pessoas, atividades e catálogo são cadastros da fundação, para Contratos funcionar sem o CRM. As telas do CRM e do ABM sobre eles exigem nível num módulo técnico do próprio CRM ou Marketing.
- **Consequência:**
  - Desligar e religar não perde dados.
  - Um teste percorre o registro de rotas e garante que nenhuma rota protegida fica sem política.
  - Novas telas de módulos futuros entram declarando dono e funcionalidade, sem mexer no resto.

## ADR-065 — Frentes da implantação como projetos comuns, com progresso por homologação (22/10/2026)
- **Contexto:** a Etapa 1 pede acompanhar a implantação dos módulos no próprio BKT RevOps, com marcos, homologação, riscos e impedimentos, sem criar módulo paralelo.
- **Decisão:**
  - Cada frente é um projeto comum, criado a partir de um modelo nativo e agrupado por etiqueta. O painel é uma leitura agregada, não uma entidade nova.
  - O progresso real conta marcos homologados, não tarefas concluídas. Quem executou o marco não o homologa.
  - A decisão de homologação fica num registro append-only. Reprovar reabre o marco.
  - Impedimentos reaproveitam a tabela dos rituais (Gestão de Times), com vínculo opcional ao projeto. Riscos ganham tabela própria, porque não existia registro equivalente.
- **Consequência:**
  - As frentes têm todos os recursos de projeto: quadro, prazos, equipe, documentos e histórico.
  - Um impedimento registrado no projeto aparece também nos rituais.
  - O mesmo painel serve à Inteligência sem duplicar consulta.

## ADR-066 — Chamados no GLPI: o GLPI é a fonte, o CRM guarda o vínculo e os retornos (22/10/2026)
- **Contexto:** o Paulo quer abrir chamado no GLPI a partir da negociação e receber todo o retorno. A entidade deve ser a do cliente, escolhida entre as que já existem no GLPI.
- **Decisão:**
  - O CRM usa a API de alto nível do GLPI 11, com OAuth 2.0 (concessão por senha de um usuário de integração). As rotas foram conferidas no código-fonte do GLPI, sem endpoint inventado.
  - O CRM não replica o cadastro do GLPI: entidades, categorias e grupos são lidos na hora.
  - O chamado fica ligado à oportunidade. A entidade escolhida fica ligada ao cliente, pelo cadastro de IDs externos que já existia.
  - O retorno chega pelo webhook nativo do GLPI, com assinatura conferida, e pela releitura diária dos chamados abertos. Os itens entram uma vez só, em registro append-only.
  - O que o CRM envia (abertura e respostas) fica marcado como saída e não conta como retorno novo.
  - Em produção, o endereço do GLPI precisa ser público e em https, para o servidor não ser usado para sondar a rede interna.
- **Consequência:**
  - Funciona só com o GLPI acessível pela internet.
  - Enquanto não houver validação com a instância real, a integração fica marcada como "construída e testada com GLPI simulado".

## ADR-067 — Oportunidade em três áreas, sem redesenho (23/10/2026)
- **Contexto:** a diretriz de UX pede menos carga cognitiva na oportunidade: deal e conta à esquerda, acompanhamento no centro, viabilidade e chat à direita, sem alterar a linguagem visual.
- **Decisão:**
  - Só a distribuição muda. Os componentes existentes foram reposicionados: formulário, timeline, tarefas, projetos, anexos, chamados, chat, pessoas e viabilidade.
  - As seções da lateral abrem sozinhas quando falta informação e recolhem com resumo quando estão completas. Prazos, próxima ação e pendências nunca ficam recolhidos.
  - A visão completa da conta é uma gaveta sob demanda que lê as fontes existentes, sem novo cadastro.
- **Consequência:**
  - Os links antigos (`?aba=…`) continuam funcionando.
  - Abrir a oportunidade mostra o histórico e o chat, então comentários e mensagens passam a contar como lidos ao abrir. Entre 900 e 1280 px, o chat fica na gaveta "Viabilidade e chat".


## ADR-068 — Tipo de venda é opção do formulário, não funil (23/10/2026)
- **Contexto:** Licitação, Adesão à Ata, Consumo de Contrato e Venda Consultiva tinham virado jornadas próprias. O Paulo corrigiu: são opções do formulário dentro do funil de vendas Corporativo.
- **Decisão:**
  - A oportunidade guarda `sale_kind`. O campo da jornada guarda `sale_kinds`, para os campos aparecerem só no tipo certo.
  - Na primeira leitura de `/meta/lookups`, `ensureSaleTypeForm` faz a migração de cada base:
    - move as oportunidades das antigas jornadas para o Corporativo, com etapa equivalente e evento no histórico;
    - remove essas jornadas;
    - cria uma nova versão ativa da instrução.
  - As etapas do Corporativo deixam de exigir próxima ação e roteiro.
- **Consequência:**
  - Um funil só para relatórios e conversão.
  - O tipo de venda pode ser trocado na negociação, com registro no histórico.

## ADR-069 — Participantes do pregão (23/10/2026)
- **Contexto:** o Paulo precisa registrar as empresas que disputaram, os lances, o ranking e o(s) vencedor(es). É a base do histórico de concorrentes.
- **Decisão:**
  - Tabela `bid_participants` por oportunidade (só Licitação) com empresa, CNPJ, lote, lance, situação, "nós" e vencedora.
  - O ranking é calculado (menor lance por lote) e não é gravado.
  - Um vencedor por lote; em lote único, só um.
  - A lista é salva inteira, com controle de versão da oportunidade, e o quadro antes/depois entra no histórico.
  - Pode ser registrada depois do encerramento.
- **Consequência:** a inteligência por concorrente (pregões juntos, taxa de vitória, lances) virá do CNPJ dessas linhas, no Bloco 3.

## ADR-070 — Inteligência de licitação por concorrente (23/10/2026)
- **Contexto:** o Paulo precisa do histórico de cada concorrente nos pregões: quantas vezes disputamos juntos, a taxa de vitória dele, os valores de lance e as ações que tomou durante o pregão.
- **Decisão:**
  - Não existe cadastro paralelo de concorrentes. O concorrente é derivado dos participantes de cada pregão (`bid_participants`), identificado pelo CNPJ. Quando não há CNPJ, usa-se o nome normalizado, sem acento nem maiúsculas.
  - As ações do pregão ficam em `bid_actions`, em registro append-only: sem edição e sem exclusão; uma correção entra como nova ação.
  - Os indicadores são calculados na hora (`competitorStats` no domínio), dentro do alcance do módulo Inteligência.
- **Consequência:**
  - A ata ou o relatório dos portais poderá alimentar as mesmas tabelas quando houver arquivos de exemplo.
  - Um CNPJ informado errado separa o histórico. Corrigir o CNPJ nos participantes reúne tudo de novo.

## ADR-071 — E-mail vira negociação; Gmail particular (23/10/2026)
- **Contexto:** o Paulo quer transformar qualquer e-mail recebido, de caixa de departamento ou pessoal, em negociação. O e-mail deve virar anexo, e a resposta precisa sair pela conversa de origem. Cada pessoa também deve poder conectar o próprio Gmail: o corporativo e, se quiser, um particular.
- **Decisão:**
  - Novas rotas: `POST /mail/threads/:id/opportunity` cria a negociação, que nasce no funil Corporativo, usando o mesmo serviço de criação de oportunidade.
  - A negociação guarda a conversa de origem em `opportunities.origin_mail_thread_id`.
  - A primeira mensagem recebida vira um anexo `.eml` (RFC 5322, tipo `email`), com download sempre como anexo.
  - A conversa fica ligada à conta e à negociação.
  - A resposta pela negociação (`/opportunities/:id/origin-email/reply`) usa a mesma rotina da tela de E-mail. Ela sai pela caixa e na conversa de origem, e só quem atende aquela caixa pode responder.
  - Caixa pessoal pode ter um endereço diferente do login (Gmail particular), até 3 por pessoa. Ela fica fora da regra de domínio e só a dona vê. O Google confere se quem autoriza é a conta da caixa. Caixa compartilhada continua presa ao domínio da empresa.
- **Consequência:**
  - Conectar contas @gmail.com exige o app OAuth do Google Cloud em modo "Externo". Os escopos do Gmail são restritos: em modo de teste, só os usuários de teste cadastrados conseguem conectar; para todo mundo, o Google exige verificação do app.

## ADR-072 — Gmail por senha de app, cópia original, pastas e e-mail novo (24/10/2026)
- **Contexto:** o Paulo quis conectar o Gmail pessoal sem configurar o Google Cloud. Também pediu que o anexo da negociação fosse a cópia exata do e-mail e que todos pudessem lê-lo, pastas com regras na caixa, envio de e-mail novo e assinatura.
- **Decisão:**
  - Caixa pessoal pode usar `provider = 'gmail_senha'`. A leitura é pela IMAP do Gmail, na pasta "Todos os e-mails", com os ids X-GM-MSGID e X-GM-THRID, que são os mesmos da Gmail API. O envio é pelo SMTP do Gmail.
  - A senha de app fica cifrada. As mensagens entram pelo mesmo `ingestMessage`, e quem chega duas vezes pelo mesmo Message-ID é ignorado.
  - E-mail novo enviado por SMTP nasce numa conversa provisória (`smtp:`), que adota o id real do Gmail na próxima leitura.
  - O anexo `.eml` da negociação é a fonte original (`format=raw` na Gmail API, ou a fonte pela IMAP). Quem vê a negociação lê pelo CRM: o HTML abre num iframe isolado, sem scripts, com política de conteúdo restrita, e os anexos internos podem ser baixados.
  - Pastas (`mail_folders`) têm regra de armazenamento com as mesmas condições das regras de entrada. A primeira pasta que bater recebe a conversa nova; dá para aplicar a regra às conversas existentes e mover à mão. Excluir uma pasta devolve as conversas para a Entrada.
  - Assinatura por pessoa (`mail_signatures`), em texto, separada por "-- ". Ela vai nos e-mails novos e nas respostas e pode ser desligada a cada envio.
- **Consequência:**
  - A leitura por IMAP é feita em lotes: 50 mensagens na primeira vez e 100 nas seguintes, para caber no tempo da função.
  - A assinatura ainda não aceita imagem, porque os e-mails saem em texto simples.

## ADR-073 — Contratos: Painel com relatórios, liberação por usuário e comunicação por canal; exclusão de usuário (30/11/2026)
- **Contexto:** pedido do Paulo: Relatórios e Comunicações dentro do Painel; Quadro de Tarefas fora do módulo (é o mesmo time do Comercial); escolher por usuário o que aparece no Painel e cada subitem liberado; parametrizar tipos e canais de alerta/notificação; poder excluir usuário.
- **Decisão:**
  - `relatorios` e `comunicacoes` deixaram de ser abas (`CONTRACT_TABS`). Viraram seções do Painel: `comunicacoes`, `relatorio` (relatório completo), `vencem_mes` e `indicadores_link`. As rotas dos relatórios seguem a permissão do Painel.
  - Liberação por usuário em `contract_settings.settings`: `userTabs[userId]` (lista exata dos subitens, vale no lugar da regra por perfil) e `userDashboards[userId]` (ordem e seções ocultas). Sem registro, vale o perfil e o Painel da empresa. Edição em Configurações → Contratos e no botão "Liberação por usuário" do Painel (só administração). Rota `PUT /admin/contract-view/users/:userId`, auditada.
  - Comunicação: `commChannels[tipo]` com os canais `sistema` (sino), `email` (SMTP), `whatsapp` (Z-API) e `tarefa`, para os 16 alertas, os 6 avisos de atividade e o resumo diário. O padrão repete o comportamento anterior. Desligar todos os canais mantém o alerta na Central de atenção, sem avisar. Os avisos de atividade valem para os usuários; atores externos seguem os canais do cadastro deles. `dailyDigest` fica em sincronia com o resumo diário.
  - Excluir usuário (`DELETE /admin/users/:id`): sem histórico, o registro sai do banco. Com histórico (qualquer vínculo ou tabela append-only), o usuário perde acesso, contatos, times e setores, e o e-mail troca para `excluido.<id>@usuario-excluido.invalid` (sai da lista e libera o e-mail original). O nome fica nos registros antigos. Ninguém exclui a si mesmo.
- **Consequência:** nenhuma migration. Links antigos `?t=relatorios` e `?t=comunicacoes` abrem o Painel.

## ADR-074 — Comercial: endereços opcionais, busca de catálogo, SLA de chamado, consumo por itens, aba E-mail, encaminhamento da aprovação, novas ações e abas da conta (30/11/2026)
- Nova oportunidade: endereço do cliente e de entrega ficam recolhidos como opcionais (o servidor já não exigia).
- "Adicionar produto ou serviço" e "Adicionar custo" abrem a busca em pop-up (`GET /catalog-search?type=produto|custo`): nome, data de cadastro, último contrato em que o item entrou, documento fiscal e último preço. Escolhido do catálogo, nome, documento e medida ficam travados; o preço é informado na hora. "Cadastrar item novo" mantém a linha livre.
- Chamado GLPI aberto pela negociação cria a tarefa "Acompanhar chamado GLPI #N" com prazo de 48h (alta se urgência ≥ 4), concluída sozinha quando o chamado é solucionado.
- Consumo de contrato: o campo "Objeto ou item contratual" vira a lista dos itens do contrato (reserva do Controle de Empenhos); ao salvar, o texto do campo é preenchido com os itens e quantidades.
- Aba E-mail sempre visível ao lado de Chamados (`GET /opportunities/:id/emails`, que substitui a rota antiga do Sprint e mantém `items`): quem participou, conversa de origem, conversas ligadas e enviados pelo RevOps com aberturas.
- Aprovação: tabela `approval_routings` (append-only, migração 0194). Fluxo padrão = Gerência e, sem decisão em 24h, Diretoria (escalonamento na fila, na análise e nas rotinas). Aprovador escolhido = Gestão ou Diretoria, nunca abaixo da política. A Gestão (supervisão ou gerência) escala para a Diretoria com motivo. A alçada que decide é a do encaminhamento mais recente.
- Automações: novas ações enviar_whatsapp, enviar_pesquisa (convite pessoal da pesquisa, por e-mail ou WhatsApp) e notificar (responsável e/ou participantes; sino, e-mail, WhatsApp). Participantes = usuários com tarefa ou atividade na negociação.
- Abas Financeiro e Brindes da conta viram funcionalidades do módulo CRM (`crm.conta_financeiro`, `crm.conta_brindes`), com as rotas protegidas pela mesma chave.

## ADR-075 — Sucesso do Cliente: funil de contas, histórico da conta, revisão semestral do IPC e quadro de tarefas (30/11/2026)
- **Contexto:** pedido do Paulo (com o Playbook de Customer Success): o funil de CS sai do Comercial e vira o Funil do módulo Sucesso do Cliente, com as etapas Análise da Demanda → Planejamento → Entrega → Acompanhamento Inicial → Adoção e Engajamento → Consolidação de Valor → Expansão. Cada card é uma conta. Oportunidades, contratos e histórico ficam na conta. KPIs próprios de CS, revisão do IPC a cada 6 meses e quadro de tarefas no módulo.
- **Decisão:**
  - Migração 0195: o pipeline `sucesso_cliente` recebe as 7 etapas novas. Os cards abertos migram (acionado e diagnóstico → Análise da Demanda; plano de ação → Planejamento; acompanhamento → Acompanhamento Inicial) e as etapas antigas ficam inativas. As automações em código (card único por conta, handoff do contrato, gatilho de etapa) continuam e passam a usar `analise_demanda` como entrada; a configuração antiga de etapa é traduzida em `csConfigOf`.
  - O pipeline some do filtro de jornadas do Comercial e ganha a tela `/sucesso/funil` (`GET /cs/funnel`): card por conta com MRR, CSM, Health Score, faixa, IPC, revisão de IPC pendente, dias para o fim do contrato, oportunidades abertas, contratos e tarefas. Arrastar o card muda a etapa (mesma transição das oportunidades, com regras e automações).
  - KPIs: contas na carteira, contas saudáveis (Health ≥ 75), receita mensal sob gestão, receita em risco, renovações em 90 dias e expansão em negociação. Escopo "próprio" = conta em que o usuário é responsável ou CSM.
  - Histórico da conta (`GET /cs/accounts/:contactId/history`, no fim da Visão 360): eventos de todas as oportunidades da conta (inclusive o card de CS), eventos de contrato, atividades concluídas e avaliações de CS, em ordem cronológica.
  - IPC: é o Score IPC já existente (`cs_assessments` kind `ipc`). O padrão de revisão passou de 90 para 182 dias (configurações em 90 são convertidas). A rotina diária cria a tarefa "Revisão semestral do IPC" para o CSM (ou responsável) e registra o evento `ipc_revisao_agendada` no card da conta; registrar o IPC conclui a tarefa e grava `ipc_revisado`. A tarefa mensal antiga deixou de existir.
  - Quadro de Tarefas do Sucesso do Cliente (`crm.quadro_sucesso`) passa a vir ligado (deixa de ser opcional) e aparece no menu e no botão do Funil.
- **Consequência:** a migração 0195 só mexe em pipelines com chave `sucesso_cliente`; cards ganhos e perdidos mantêm a etapa.

## ADR-076 — Contratos e Comercial: Lei 13.303, várias NEs num lançamento completo, natureza da conta, relatórios separados, filtro avançado e consumo por empenho e item (30/11/2026)
- **Contexto:** pedido do Paulo (com print do Controle de Empenhos no celular).
- **Decisão:**
  - Regime jurídico ganha `lei_13303` (estatais; prazo de referência de 60 meses, art. 71; limite de 25% nos aditivos, art. 81 §1º). Migração 0196 refaz o CHECK.
  - Cadastro do contrato perde "Nota de empenho", "Dotação orçamentária" e "Prorrogação máxima prevista". Os valores antigos continuam guardados. Empenho e dotação passam a ser da NE (`contract_commitments.budget_line`).
  - Registrar empenho: um formulário com uma ou várias NEs (até 20), cada uma com número, emissão, fonte, dotação, observação e itens. Rota `POST /contracts/:id/commitment-control/commitments/batch`: tudo ou nada, e cada NE conta o que as anteriores do lote já empenharam.
  - Natureza da conta (pública/privada) é obrigatória nos cadastros de conta: Clientes, nova oportunidade, lead novo e e-mail → negociação. A API aceita sem ela e deduz (governamental = pública). As contas sem natureza foram preenchidas pela migração 0196. Oportunidade mostra "Cliente público/privado". O contrato segue a conta: pré-preenchimento pela natureza (ou licitação/ata), escolha do cliente ajusta público/privado, e o órgão contratante vem da conta quando não informado (também na API). Os dados do contrato público só aparecem se for público.
  - Relatórios: "Necessário relatório técnico?" e "Necessário relatório de medição?" marcados à parte (`reportTerms.technical`/`measurement`). Exigido = ao menos um. Setor, validador, dia e alerta são da rotina comum. Contratos antigos com relatório = técnico. Tarefas e mensagens dizem quais relatórios; nova variável `{{relatorios}}`.
  - Filtro avançado do funil (Kanban e lista): conta, solicitante (quem abriu a oportunidade), responsável, nome do deal, produto (itens lançados), plano, origem e qual data o período filtra (criação, fechamento, mudança de etapa, próxima ação).
  - Consumo de contrato: fica só a opção de itens do contrato (a de saldo em R$ some, salvo vínculo antigo). Cada item escolhe o empenho (NE) de onde sai; a reserva guarda `commitment_item_id` e, ao ganhar, a medição baixa primeiro nessa NE (o resto segue FIFO/rateio). Ao salvar, os itens entram nos Produtos da negociação (quantidade e preço do contrato); os que vieram do contrato são trocados a cada salvamento (`custom._produtos_do_contrato`) e os lançados à mão ficam. O valor da negociação passa a ser a soma dos produtos.
  - Celular: itens de grade podem encolher, números grandes diminuem e quebram em vez de estourar, e a página não rola para os lados.
- **Consequência:** migração 0196 (regime, `budget_line`, `commitment_item_id`, natureza das contas). Testes novos em `contratosEmpenhos.test.ts`. O teste de contrato público deixou de esperar a recusa por falta de órgão (agora vem da conta).

## ADR-077 — Produtos da negociação: sem "Item N", sem documento fiscal na linha, com preço do item (01/12/2026)
- Itens do consumo de contrato entram em Produtos só com o nome do item (sem o "Item N ·"). A migração 0197 limpa os que já tinham entrado.
- A coluna Documento fiscal saiu dos Produtos da negociação; o documento é do cadastro do produto. Na linha nova, vem do produto escolhido no catálogo ou do último uso do mesmo produto; sem isso, a API aplica o padrão da filial pelo tipo (o web manda o campo vazio como "não informado", não mais como "sem documento").
- A linha do produto mostra o preço unitário (edição continua em "Editar valores").

## ADR-078 — NE editável e excluível, modelo de NE para importar, valores por item na aba Contratos da conta (01/12/2026)
- **Editar NE** (`PUT /contracts/:id/commitment-control/commitments/:cid`): número, emissão, fonte, dotação, observação e itens. A quantidade de um item não fica abaixo do já consumido (medições) mais o reservado em oportunidade. Um item só sai da nota sem consumo, reserva ou movimentação. O preço da emissão é mantido nos itens existentes.
- **Excluir NE** (`DELETE …`): só sem consumo em medição e sem oportunidade usando o empenho. Leva junto os itens e as movimentações, e solta o vínculo de reempenho. Fica registrado no histórico e na auditoria.
- **Modelo de NE:** CSV com os itens do contrato (Nº da NE, emissão, fonte, dotação, observação, item, especificação, unidade, falta empenhar, qtde, código). Uma linha por item de cada NE; repetir o número junta as linhas na mesma nota. Importar NEs aceita .csv ou .xlsx e abre as notas no formulário de lançamento para conferir antes de registrar (lote tudo ou nada). Linhas com problema aparecem listadas.
- **Aba Contratos da conta** (`GET /contacts/:id/contract-values`): por contrato, valor global e a divisão recorrente/venda/consumo (classificação do item: recorrente, fornecimento, por demanda), empenhado e consumido (medições atestadas e em aberto, inclusive venda ganha). Expande item a item, com as NEs e o saldo de cada uma. Contrato sem itens usa o total da versão.

## ADR-079 — Excluir NE mesmo com oportunidade; negociação excluída libera a reserva (01/12/2026)
- A exclusão da NE não é mais bloqueada por oportunidade. As reservas que escolheram a nota perdem a escolha e passam a baixar pela regra do contrato (FIFO/rateio). As medições em aberto (elaboração/enviada, inclusive a de venda ganha) são refeitas sem a nota: o que não tiver outro empenho vira pendência. As canceladas ou substituídas só perdem a referência. Continua recusada se houver consumo em medição atestada ou faturada (nesse caso, use a anulação).
- Excluir a negociação agora libera o saldo reservado nos itens do contrato, como já acontecia na perda.

## ADR-080 — Reserva de negociação excluída não conta no saldo (01/12/2026)
- O Controle de Empenhos ignora reservas de negociações excluídas (coluna Pipeline e saldo do contrato). A migração 0198 libera as reservas das negociações excluídas antes da correção do ADR-079.

## ADR-081 — Resumo da conta pelos produtos do contrato; campos editáveis; incluir/excluir produtos e itens de NE (01/12/2026)
- **Tier e valor anual (ACV):**
  - Contrato com produtos vale pelo provisionamento dos produtos (qtd × preço), anualizado pela vigência. Sem produtos, vale pelo cadastro, como antes.
  - Contrato vencido em renovação ou reajuste continua contando.
  - Abaixo do ACV aparecem o total provisionado e quanto já foi consumido (medições atestadas e em aberto).
  - O snapshot é refeito quando produto ou medição mudam, e os snapshots antigos se refazem na primeira abertura.
- **Plano no Resumo:** é o objeto dos contratos vigentes da conta (sem contrato, o plano do ERP).
- **Edição no próprio Resumo:** telefone, e-mail e cidade têm edição em linha. Endereços podem ser incluídos, corrigidos e retirados: `POST/PATCH/DELETE /contacts/:id/addresses`; endereço em uso numa entrega fica encerrado com data. O CNPJ/CPF já tinha edição.
- **Excluir produto do contrato** (`DELETE /contracts/:id/lines/:lineId`): só sem medição. Sai das NEs (valor da NE refeito), das reservas, dos aditivos e dos preços de reajuste.
- **Tirar item da NE** (`DELETE /contracts/:id/commitment-items/:itemId`): mesmas regras da exclusão da NE (atestada ou faturada bloqueia; medição em aberto refeita). O último item não sai: exclua a nota.
- Incluir produto continua em "Incluir itens"; incluir item na NE, em "Editar" da nota.

## ADR-082 — Várias NEs no ano/mês: registrar acima do que falta empenhar com confirmação (01/12/2026)
- A NE (criação, lote e edição) que passa do que falta empenhar no item não é mais recusada de vez. O formulário lista os itens em excesso e pede "Registrar assim mesmo" (`allowOver`). Sem a confirmação, a API continua recusando.
- Cada NE fica registrada à parte, e o histórico do contrato anota o excesso por item. Atende várias NEs no mesmo exercício e mês, e NE do exercício anterior ainda com saldo sem virada.

## ADR-083 — Acesso por IA (MCP): ChatGPT e Claude autenticados por OAuth, atrelados ao usuário e liberados pelo administrador (01/12/2026)
- **Servidor MCP** em `/api/mcp` (Streamable HTTP, JSON-RPC, sem sessão). Ferramentas:
  - `search` e `fetch` (formato pedido pelo ChatGPT).
  - Contas, contratos da conta, oportunidades, contratos com Controle de Empenhos, funil de CS e minhas tarefas.
  - `criar_tarefa`, só com escrita.
  - As ferramentas chamam a própria API por dentro (`app.inject`), então valem o perfil, a matriz de acesso, os módulos, a máscara financeira e a auditoria do usuário.
- **OAuth 2.1 próprio**, com emissor em `/api/oauth`. A descoberta fica em `/api/oauth/.well-known/openid-configuration` e `oauth-authorization-server`, e o recurso em `/api/oauth/protected-resource`, apontado no `WWW-Authenticate` do MCP. A Vercel não encaminha `/.well-known` da raiz para a função; as rotas da raiz continuam registradas para ambientes que encaminham:
  - Registro dinâmico (RFC 7591) só para retornos do Claude (claude.ai/claude.com), do ChatGPT (chatgpt.com/chat.openai.com) ou de loopback (cliente no computador).
  - Cliente público com PKCE S256 obrigatório.
  - Código de uso único em 10 minutos, marcado como usado antes da emissão.
  - Acesso de 1 h; renovação de 30 dias girada a cada uso. Renovação reutilizada derruba a família inteira.
  - Só hashes no banco (`mcp_tokens`). Revogação em `/api/oauth/revoke`.
- **Liberação do administrador** (`mcp_grants`, Configurações → Acesso por IA): por usuário, leitura ou escrita, quais IAs (Claude, ChatGPT, outros) e validade.
  - Sem liberação ativa, a tela de consentimento recusa.
  - A liberação é conferida a cada chamada: retirar, vencer ou tirar a IA corta na hora.
  - O administrador vê e encerra cada conexão.
  - Usuário de webservice não recebe liberação.
- **Consentimento** em `/mcp/autorizar`: a própria pessoa, logada (sessão normal, nunca por token), vê quem pede, o que a IA fará e para onde volta o código.
- **Isolamento:**
  - O token da IA não abre a API direto; só o servidor MCP o usa, com uma chave interna do processo.
  - A IA nunca acessa Configurações, admin, login/senha nem a própria tela de consentimento.
  - Com leitura, nenhuma rota que grava.
  - A política de IP liberado não se aplica às chamadas da IA, que vêm dos servidores da OpenAI/Anthropic; o controle é a liberação do administrador.
- Migração 0199. Testes em `mcp.test.ts`.

## ADR-084 — Empenhos por exercício: várias NEs no ano até o saldo do contrato, reforço só em NE lançada, virada anular/seguir (02/12/2026)
- **Limite por exercício (substitui o `allowOver` da ADR-082).** O que dá para empenhar de um item no ano Y = contratado − o que as NEs ainda prendem. NE que vale em Y (ou é de ano posterior) prende tudo o que empenhou; NE de ano anterior que não seguiu prende só o que foi consumido (a sobra dela morreu na virada). Várias NEs no mesmo ano e mês passam, cada uma à parte, até esse total; acima dele a API recusa (o `allowOver` é aceito e ignorado). Regra única em `toCommitForYear` (domínio), usada na API (`toCommitIn`: criar, editar, reforçar, seguir) e na tela (`leftToCommit`). O "Falta empenhar" do contrato passa a ser o do exercício corrente.
- **Reforço só de NE já lançada.** O lançamento tem dois modos: "Nova NE" e "Reforço de NE já lançada" (escolhe a NE válida e reforça os itens dela, com data e justificativa). A API recusa reforço em NE anulada ou de exercício encerrado que não seguiu.
- **Lançamento ao lado dos itens.** Modal em duas colunas: à esquerda os itens do contrato com "Saldo p/ empenhar em {ano}", a quantidade e o código na NE e as NEs que já cobrem o item; à direita os dados completos da nota (número, emissão, **exercício/vigência** explícito, fonte, dotação, observação, total). Várias NEs viram abas no topo. A aba Itens ganhou a coluna "Empenhos (exercício)" e o extrato do item mostra o ano de cada NE.
- **Virada por NE: anular ou seguir.** Coluna `contract_commitments.carried_to_year` (migração 0200). `POST /contracts/:id/commitment-control/commitments/:cid/turnover` com `anular` (anulação do saldo em cada item, com histórico; o saldo volta a ficar livre no contrato), `seguir` (o saldo vale no ano seguinte — restos a pagar —, desde que não passe do saldo do contrato naquele ano) e `desfazer` (só se a NE não baixou consumo depois do seu ano). `coversYear` faz a baixa FIFO/rateio, as projeções e os alertas considerarem a NE que seguiu. A "Virada de exercício" guiada (suprimir e vincular a NE nova) continua.
- Testes: `contratosEmpenhos.test.ts` (várias NEs no ano, recusa acima do total, reforço indevido, seguir/desfazer/anular) e `commitments.test.ts` (regra do exercício).

## ADR-085 — Produtos do contrato com empenho; ACV pelo empenhado; produtos replicados no Controle de Empenhos (02/12/2026)
- **Produtos → Controle de Empenhos.** Em contrato público ou por medição, os produtos e serviços da versão vigente viram itens do Controle de Empenhos (`productsToLines`): no cadastro, em toda nova versão que muda os produtos e pelo botão "Trazer produtos do contrato" (`POST /contracts/:id/commitment-control/lines/from-products`) para os contratos já existentes. O casamento é pela especificação normalizada; item que já existe não é alterado (pode ter medição, aditivo ou reajuste). Quantidade e preço vêm do produto; venda → fornecimento, consumo → sob demanda, recorrente → recorrente pela vigência (qtd mensal × meses). O GET do controle devolve `unsyncedProducts`.
- **Resumo do contrato.** A tabela Produtos e serviços ganhou "Empenhado {ano}" (R$ e quantidade), "Saldo do empenho" e "Notas de empenho" (número · exercício · quantidade), com o total empenhado no exercício no título. Só nos contratos com Controle de Empenhos.
- **ACV pelo empenhado.** Com NE válida no exercício (do ano ou que seguiu na virada), o faturamento anual do contrato é o valor empenhado (com reforços e anulações); sem empenho, segue o provisionamento dos produtos (ADR-081) e, sem produtos, o cadastro. O Tier acompanha. O resumo da conta mostra "Empenhado em {ano} (base do ACV)" com o consumido. A fotografia é refeita quando há evento novo no contrato (todo lançamento de empenho registra um).
- Testes em `contratosEmpenhos.test.ts`.

## ADR-086 — Importar a relação de itens por NE; produtos fora do contrato; lances da licitação opcionais (02/12/2026)
- **Formato da relação de itens.** "Importar NEs" lê .xlsx ou .csv no formato da planilha do órgão: Nº do empenho · Código do item do empenho · Item da SEED (órgão) · Item da ARP · Especificação · Und · Valor unitário · Qtd · Total · Saldo · Total (data de emissão, fonte e dotação opcionais). Aceita a linha de grupos acima do cabeçalho ("Relação de itens / Contrato / Saldo"), valores em R$ e milhar com ponto. O "Modelo de NE" passa a sair nesse formato.
- **Casamento com os itens do contrato:** item do órgão + ARP com a mesma especificação → mesma especificação → só o número do item (+ ARP). O que ficar fora aparece numa lista para **relacionar com um item existente**, **incluir nos itens do contrato** (nº do item, quantidade contratada — começa pela soma das NEs —, classificação; unidade e valor da planilha) ou deixar de fora. NE com número já lançado é ignorada.
- **Saldo da planilha.** Com a opção marcada (padrão), Qtd − Saldo de cada item vira o consumo já feito: uma medição atestada "Consumo anterior às NEs de {ano}" por exercício, baixando na NE certa (alocação explícita), para o saldo de cada NE bater com a planilha.
- `POST /contracts/:id/commitment-control/commitments/import-relation` (tudo ou nada): inclui os itens novos, lança as NEs em sequência (respeitando o saldo do contrato no exercício, ADR-084) e registra o consumo anterior.
- **Licitação:** Lance inicial e Lance mínimo continuam no cadastro, sem obrigatoriedade (`ensureBidFields` cria nova versão da instrução para os tenants que ainda os exigiam).

## ADR-087 — Conferência da relação de itens antes de importar; desfazer importação (02/12/2026)
- **Conferência obrigatória.** A importação da relação de itens (ADR-086) tem dois passos: decidir os produtos fora do contrato e, depois, **conferir a tabela completa como no Excel** (Nº do empenho, código, item SEED, item ARP, especificação, item do contrato de destino, und, valor unitário, qtd, total, saldo, total do saldo, com os totais). Valor unitário, quantidade e saldo são editáveis; linhas com problema (saldo maior que a qtd, quantidade zerada, acima do saldo do contrato no exercício, mesmo item com dois preços na NE) bloqueiam o "Confirmar importação".
- **Preço da NE.** O valor unitário conferido vai para o item da NE (`price` opcional nos itens da NE); o preço do item do contrato não muda (reajuste/aditivo continuam sendo o caminho). O consumo anterior é valorado no preço da NE.
- **Casamento mais seguro.** Só o número do item igual (sem a especificação) não casa mais sozinho — os itens trazidos dos produtos do contrato (ADR-085) têm numeração própria e isso juntava produtos diferentes no mesmo item, somando quantidades. Agora vira sugestão na lista "relacionar ou incluir", com aviso quando a especificação do contrato é outra.
- **Desfazer.** Excluir uma NE importada leva junto o "Consumo anterior" que a importação criou (antes ficava bloqueado por ser medição atestada). Novo "Excluir várias NEs" (`POST .../commitments/bulk-delete`, tudo ou nada), com as NEs importadas já marcadas.

## ADR-088 — Seleção de itens para excluir no Resumo e no Controle de Empenhos (02/12/2026)
- **Resumo → Produtos e serviços:** caixa de seleção por produto (e "todos"); "Excluir selecionados" gera uma nova versão do contrato sem esses produtos (`POST /contracts/:id/products/remove`, motivo automático com os nomes; a versão anterior fica no histórico). Com a opção marcada (padrão), os itens correspondentes do Controle de Empenhos saem junto, menos os que já têm medição — esses ficam e são listados na resposta.
- **Controle de Empenhos → Itens:** caixa de seleção por item; "Excluir selecionados" (`POST /contracts/:id/lines/bulk-delete`, tudo ou nada) com a mesma regra da exclusão individual: item com medição não sai (caixa desabilitada, use a supressão por aditivo); as quantidades nas NEs, aditivos e preços de reajuste saem junto e as reservas são liberadas.
- Permissão: quem gerencia empenhos do contrato (Financeiro, gestão de contratos, responsáveis).

## ADR-089 — Exclusão em lote em poucas consultas (timeout de 30 s na Vercel) (02/12/2026)
- "Excluir selecionados" (itens do controle e produtos do Resumo) estourava o limite de 30 s da função na produção: cada item fazia ~10 idas ao banco, mais evento e auditoria. `deleteLines` passa a excluir qualquer quantidade de itens com consultas por conjunto (`inArray`), um evento e uma auditoria; `recomputeCommitmentAmounts` vira um único UPDATE. Mesmas regras: item com medição recusa (a mensagem lista os itens), tudo ou nada.

## ADR-090 — Inserir itens do contrato pelo Resumo (02/12/2026)
- Botão "Inserir itens" em Produtos e serviços: tabela editável (especificação, tipo venda/consumo/recorrente, qtd, unitário, total) e o atalho "Trazer N item(ns) do Controle de Empenhos", que preenche com os itens do controle que ainda não são produtos (quantidade contratada — mensal no recorrente —, preço do item e tipo pela classificação). `POST /contracts/:id/products/add` gera nova versão do contrato; nos contratos com controle, os produtos que ainda não existem lá viram itens (ADR-085). Mesma permissão de quem gerencia empenhos.

## ADR-091 — Consumo do contrato na oportunidade: seleção de todos os itens e ida imediata para Produtos (02/12/2026)
- "Itens do contrato a consumir" vira uma lista com caixa de seleção por item e **"Selecionar todos"** (com filtro quando há muitos itens). Item sem saldo disponível fica desabilitado.
- Ao marcar, o item entra com **100% do que dá para consumir**: o saldo da NE quando há uma só com saldo (já escolhida), senão o disponível no contrato; trocar a NE refaz a quantidade pelo saldo dela. Quantidade e NE continuam editáveis.
- **Sem botão "Salvar":** cada mudança salva sozinha (~0,7 s), reserva o saldo e atualiza na hora os Produtos da negociação (mesma rota `PUT /opportunities/:id/contract-items`); mudança feita durante o salvamento é salva em seguida. Com um único contrato, ele já vem escolhido.

## ADR-092 — Consumo de contrato sem cadastro de contrato; relatório mensal de medição por empenho ao Financeiro (02/12/2026)
- **Consumo de contrato ganho** não mostra "Cadastrar contrato": consome o contrato escolhido e vira medição nele; o botão passa a ser "Ver medição no contrato" (Controle de Empenhos do contrato consumido).
- **Relatório mensal de medição** (no módulo de contratos, Controle de Empenhos → "Relatório mensal"), no formato que vai ao Financeiro: "Relação de itens" com Nº do empenho (mesclado por NE), Código do item do empenho, Item do órgão (sigla tirada do nome da conta, ex.: SEED), Especificação, Und, Valor unitário e, em "Medição Mensal {mês}", Qtd, Valor total e Saldo (quantidade que resta no item da NE ao fim do mês; negativo em vermelho). Rodapé: Valor total, CAPEX (itens de fornecimento) e OPEX (sob demanda e recorrentes), com o mês e o saldo em R$. Consumo sem empenho aparece à parte ("SEM EMPENHO"). Opção de incluir os itens das NEs sem consumo no mês; aviso de medições ainda não atestadas. Regra em `monthlyCommitmentReport` (domínio).
- **Excel** gerado no servidor com mesclagens, bordas e formatos (R$, quantidade) — `writeXlsx` sem dependência nova. **Envio por e-mail** (`POST .../monthly-report/send`): para o setor Financeiro por padrão, com cópia, assunto e mensagem editáveis; o quadro vai no corpo, a planilha e as **notas de empenho originais** vão anexas; fica no histórico do contrato e na auditoria.
- **NE original:** `contract_commitments.document_id` (migração 0201). No cartão da NE, "Anexar NE original" (PDF/PNG/JPG) salva como documento do contrato (NOTA DE EMPENHO) e liga à NE; "NE original" baixa; "Trocar" substitui.

## ADR-093 — Produtos do contrato (100%) com inclusão por digitação, colagem do Excel ou planilha; falta empenhar; desempenho (03/12/2026)
- **Modelo:** os Produtos e serviços do Resumo são 100% do contrato. O Controle de Empenhos recebe o que foi de fato empenhado no exercício (NE por item); o que não foi empenhado — item inteiro sem NE ou saldo do item — aparece como **Falta empenhar** no Resumo (coluna e total) e no Controle (filtro "Falta empenhar").
- **Inserir itens:** "Digitar", **"Colar do Excel"** (linhas com tabulação; com cabeçalho as colunas são achadas pelo nome — item/SEED/órgão, ARP, especificação/descrição, und, qtd, valor unitário, tipo; sem cabeçalho, na ordem Item · Especificação · Und · Qtd · Valor unitário · Tipo), **"Importar planilha"** (.xlsx/.csv) e "Trazer do Controle de Empenhos". Valores em R$ e milhar com ponto; repetidos (no contrato ou no lote) entram desmarcados.
- **Produto com item/ARP/unidade do órgão:** `ContractItem` ganhou `itemNumber`, `arpItemNumber` e `unit` (jsonb, sem migração); vão para o item do controle com a numeração do órgão (antes: sequencial, o que confundia a importação de NE). Quantidade fracionada, especificação até 1.000 caracteres e até 2.000 itens por contrato; o formulário de edição preserva esses campos.
- **Desempenho:** inclusão em lote num pedido só (uma versão nova + uma inserção no controle; 600 itens: ~0,3 s no teste local, incluindo a leitura); cruzamento produto × item × NE montado uma vez (mapas, O(n)) em vez de busca por linha; tabelas mostram 100/150 linhas por vez ("Mostrar mais/todos") com busca; limite de corpo de 3 MB nas rotas de lote.
- **Smart Document Import (PDF/imagem/OCR/IA):** proposta em `docs/SMART_DOCUMENT_IMPORT.md`, aguardando decisões (provedor, autorização de envio externo, armazenamento, MyMind, documentos de teste).

## ADR-094 — Importar documentos pela IA via MCP (sem enviar documento) e módulo "API e IA" (03/12/2026)
- **Decisão:** o Smart Document Import não terá motor próprio de OCR/IA nem envio de documentos a provedores. A IA do usuário (Claude/ChatGPT, conectada pelo MCP da ADR-083, na conta dele) lê o PDF ou a imagem e chama o RevOps com os dados estruturados.
- **Ferramentas MCP novas:** `itens_do_contrato` (leitura enxuta para casar com o que existe), `preparar_itens_contrato` e `preparar_notas_empenho` (tipo **conferência**: valem também na liberação de leitura, porque não gravam no contrato). Elas criam uma **importação preparada** (`import_drafts`, migração 0202) e devolvem o link "conferir". A descrição das ferramentas instrui a IA a copiar a especificação integral, informar a página de origem e não inventar valores (dúvidas em "observacao").
- **Conferência obrigatória:** o link abre o Resumo (itens) ou o Controle de Empenhos (NEs) com a mesma tela de conferência da planilha/colagem (repetidos desmarcados, campos editáveis, página de origem, observação da IA); só o "Inserir"/"Lançar" grava. A importação fica pendente com faixa "A IA preparou…" (Conferir e importar · Descartar) e é fechada como confirmada ou descartada, com histórico e auditoria. Rotas: `POST/GET /contracts/:id/import-drafts`, `POST /contracts/:id/import-drafts/:draftId/resolve`. Flag `mcpProposal` na rota libera a IA de leitura só para preparar.
- **Módulo "API e IA"** (menu lateral, `/integracao-ia`): Conectar a IA (endereço do servidor MCP, sua liberação, passo a passo Claude/ChatGPT, segurança), Ferramentas da IA (catálogo gerado de `GET /mcp/tools`, com parâmetros), Importar documentos (fluxo e pedidos prontos para copiar) e API REST (o guia de integração da Wiki, com a referência gerada do OpenAPI).

## ADR-095 — Linha do tempo do contrato: assunto "Itens, empenhos e medições" e marca "via IA" (03/12/2026)
- Nova categoria da Linha do tempo: **Itens, empenhos e medições** (eventos `empenho`, `medicao`, `medicao_vinculada` e `item`): inclusão/exclusão de produtos e itens, lançamento/edição/exclusão de NE, reforço e anulação, virada (anular/seguir), NE original anexada, consumo anterior, importação da relação de itens, importações preparadas (criada, confirmada, descartada) e envio do relatório mensal. Antes, itens e medições caíam em "Contrato e versões" e empenhos em "Financeiro".
- Evento originado pela IA via MCP leva `payload.via = 'ia'` e aparece com "· via IA (MCP)" ao lado de quem autorizou. O e-mail do relatório mensal aparece em "E-mails" (status de envio).

## ADR-096 — MyMind: memória privada de gestão, liberada pela identidade (03/12/2026)
- Liberação por e-mail na variável de ambiente `MYMIND_OWNERS` (não por perfil/cargo; nenhum admin se libera pela tela). Só sessão do navegador (token de integração e IA via MCP: 404).
- Para não-donos, inclusive administradores, `/mymind/*` responde 404 igual a rota inexistente; rotas `hidden` (fora do OpenAPI e do manual). Tudo filtrado por tenant + dono; auditoria privada `mymind_audit`; sem notificação, busca global ou "limpar base".
- Captura transversal: o servidor lê o registro da tela pelo próprio endpoint do módulo com a sessão de quem captura (`app.inject` + cookie + IP real) e guarda snapshot legível imutável + referência (tipo/id/endereço) para comparar com o estado atual.
- Ciclo mensal pela data do acontecimento; abertos/acompanhando continuam nos meses seguintes. Visão **Visual** (faixas por categoria × dias do mês, barras até a resolução), Timeline e Lista.
- Migration não destrutiva `0203_mymind`. Detalhes e padrão de integração: `docs/MYMIND.md`.

## ADR-097 — Envio de contratos ao Zenith pela API 2.16 (05/12/2026)
- Integração `zenith` em Configurações → Integrações: endereço, usuário e senha (cifrada). Autenticação JWT em `/api/auth/token/`; renovação automática em 401.
- Aba Zenith do contrato (só serviços de telecom): botão "Enviar/Atualizar no Zenith", liberado quando não há pendências.
  - Cliente: reaproveita o id do último envio, senão procura pelo CNPJ, senão cria (nome, CNPJ formatado, ICP = Score IPC, data no CRM). Atualiza nome e ICP.
  - Empresa detentora: filial da oportunidade, encontrada em `/api/empresas-grupo/` pelo CNPJ da filial ou pelo nome. Não existe lá → envio para com mensagem (não cria empresa).
  - Contrato: `numero_original` "Número/Ano", alias, rede gerenciada, IP público, saldo ilimitado e `balances` CDI/CDM. P2P vai sem saldo, sem IP e sem rede gerenciada. Reaproveita o id; apagado no Zenith → procura pelo número ou recria. Nunca duplica.
- SLA (tipo e metas) e contatos não existem na API do Zenith: ficam no RevOps e a tela avisa.
- Histórico append-only em `zenith_syncs` (migration 0208, não destrutiva), evento na linha do tempo do contrato e auditoria.

## ADR-098 — Zenith: reenvio automático e erros legíveis (05/12/2026)
- **Reenvio automático:** depois do primeiro envio manual, toda mudança no que o Zenith recebe vai sozinha.
  - O que conta como mudança: número, alias, saldos, rede, IP, filial, nome, CNPJ e ICP.
  - Quando é reenviado: ao salvar o contrato, ao salvar a conta (nome ou CNPJ) e na rotina diária, que pega mudanças feitas por fora, como o Score IPC.
  - Uma impressão digital do que foi enviado evita reenvio sem mudança.
  - Falhas ficam no histórico com o prefixo "Atualização automática", e a aba avisa quando o Zenith está desatualizado.
- **Erros:** a mensagem do Zenith aparece mesmo quando não vem como objeto JSON (texto, lista ou HTML).
- **Número já existente:** se o número do contrato já existe no Zenith para outro cliente, o envio para com o nome desse cliente; o RevOps não troca o cliente do contrato lá.

## ADR-099 — Béka: fundação multi-LLM e Biblioteca de Skills (05/12/2026)
- **Escopo:** a Béka atua só em oportunidades com Tipo de venda Licitação (`sale_kind = licitacao`).
  - A regra é checada no servidor antes de qualquer gasto; oportunidade fora do escopo recebe 422 sem consumir tokens.
- **Provedores:** OpenAI e Anthropic chamados sem SDK. As chaves ficam nas integrações cifradas.
  - Modelos e preços são cadastrados e versionados; nenhum nome de modelo fica no código.
  - O roteamento tem padrão por classe (GPT econômico × Claude avançado), regra por atividade e fallback no outro provedor.
- **Governança:** cada execução fica em `ai_runs`.
  - Limites: mensal, por provedor, por oportunidade, por execução e de tokens, com reserva sob trava.
  - Cache por hash; modo teste separado.
  - Hierarquia de autoridade fixa e documentos delimitados como dado (proteção contra prompt injection).
- **Skills:** importação de SKILL.md ou ZIP sem GitHub, com validação por código e proteções (ZIP bomb, path traversal, links simbólicos, YAML seguro).
  - Versões imutáveis com hash; ciclo de vida, configuração operacional separada e rollback.
  - Scripts ficam guardados e bloqueados.
  - Oito Skills iniciais da BK no mesmo formato.
- **Mudança sobre o ADR-094:** em licitações, o RevOps passa a enviar conteúdo a provedores de IA (com limites e registro).
- Migration `0210_beka_fundacao` (não destrutiva). Detalhes em `docs/BEKA.md`.

## ADR-100 — Conta no Comercial × conta no Sucesso do Cliente, apresentação dos contratos, jornada desde a entrada e revisão de IPC e Classe a cada 180 dias (06/12/2026)
- **Contexto:** pedido do Paulo, seguindo o Playbook de Customer Success.
- **Decisão:**
  - A ficha da conta tem dois contextos.
    - **Comercial** (`/customers/:id`): Resumo, Oportunidades, Contratos, Medição, Evolução, Atendimento/OS, Stakeholders, Contas relacionadas e Comentários e apoio. As últimas interações ficam no fim do Resumo.
    - **Sucesso do Cliente** (`/sucesso/contas/:id`): Resumo (a antiga aba "Sucesso do Cliente"), Contratos, Medição, Evolução, Financeiro, Atendimento/OS, Stakeholders, Contas relacionadas, Brindes e Comentários.
    - O funil, o painel e os e-mails de alerta de CS abrem a conta no contexto de CS. O link antigo `?t=sucesso` redireciona para lá.
  - **Resumo de CS:**
    - Andamento e saúde dos contratos.
    - Tarefas da conta: as mesmas que o card do funil conta, com criação rápida ligada ao card.
    - Visão 360°.
  - **Apresentação** (`GET /cs/accounts/:contactId/presentation`, botão "Apresentar contratos"): tela cheia com a conta no geral e um slide por contrato (vigência, consumo, jornada por fase, atrasados e próximos passos).
    - Sinais por contrato só com dado real (`contractSignals` no domínio):
      - prazo: atenção com 90 dias ou menos; risco com 30 dias ou menos, ou se encerrado;
      - jornada: sem jornada = atenção; 1 marco atrasado = atenção; 2 ou mais = risco;
      - consumo: risco se o saldo acaba antes do fim; atenção se 15 pontos acima ou 30 abaixo do ritmo da vigência;
      - tarefas atrasadas.
    - O pior sinal manda. Sem dado, nenhum sinal.
  - **Jornada previsível:**
    - O gatilho padrão passa de Planejamento para Análise da Demanda (a etapa de entrada). Configurações gravadas com Planejamento são traduzidas em `csConfigOf`.
    - O contrato validado inicia a jornada na hora, inclusive em conta nova. A conta acionada por negociação também inicia.
    - Todos os marcos nascem datados.
  - **Revisão do IPC e da Classe Estratégica a cada 180 dias:**
    - Configurações em 90 ou 182 dias são convertidas para 180.
    - A tarefa "Revisão semestral do IPC e da Classe Estratégica" orienta reavaliar o IPC e conferir a classe (troca só pelo Comercial ou pela Diretoria).
    - Salvar o IPC conclui a tarefa. O aviso de classe vencida também passa a 180 dias.
- **Consequência:** sem migração. Testes em `csAccountView.test.ts`.

## ADR-101 — Data Import Engine: mapeamento simples, campo novo na hora e validação automática (06/12/2026)
- **Contexto:** pedido do Paulo. A importação do RD exigia muitos passos técnicos e não deixava escolher, para cada campo da origem, o destino no BKT RevOps.
- **Decisão:**
  - **Mapeamento simples, o novo padrão** (`SimpleMapping`). Mostra uma linha por campo da origem, com nome em português (`friendlySourceLabel`: "Modalidade (campo personalizado)", "Empresa", "Responsável › E-mail"), exemplos reais e percentual preenchido.
    - O seletor "Vai para no BKT RevOps" lista todos os campos da entidade, com os personalizados à parte, e avisa quando o campo já recebe outro dado.
    - Escolher o destino já aprova a ligação. A transformação sai do tipo do destino e do exemplo real (`quickFieldMapping`: dinheiro com vírgula ou ponto, data, documento, telefone, e-mail, sim/não).
    - Sugestões com confiança de 80% ou mais e sem empate entram aprovadas. As duvidosas ficam em amarelo, com "Está certo".
    - Campos obrigatórios sem ligação aparecem no topo, com valor fixo quando é lista.
    - Valores de lista diferentes dos do RevOps abrem "Traduzir valores" (tabela de equivalência com select por valor). Etapa, origem e filial criam a tabela de tradução sozinhas.
    - Dados da origem que ainda não entram (abas de planilha, entidades sem sugestão) podem ser incluídos escolhendo o que são, com palpite pelo nome.
  - **Campo novo na hora:** "+ Criar campo novo no BKT RevOps…" (`POST /admin/import/custom-field`).
    - Conta: campo da ficha do cliente. Oportunidade: campo em todas as jornadas ativas.
    - O mesmo nome reaproveita o campo existente. O destino já fica ligado.
  - O modo avançado (`MappingEditor`) continua disponível para composições, condições e transformações.
  - A validação roda sozinha ao chegar na etapa e de novo após qualquer mudança no mapeamento.

## ADR-102 — GLPI: chamado interno, de conta e de pagamento pelo orçamento (com modelo), e anexos (06/12/2026)
- **Contexto:** anotações do Paulo.
  - Abrir chamado de pagamento a partir do orçamento lançado, com modelo de chamado.
  - Atendimentos/chamados da conta precisam ser IXC e GLPI.
  - Chamado para a própria BK (interno): sem entidade definida, o chamado é interno.
  - Incluir anexos.
- **Decisão:**
  - **Migração 0213, chamados de qualquer origem:**
    - `glpi_tickets.opportunity_id` passa a aceitar vazio.
    - Novos campos `contact_id`, `origin` (oportunidade, conta, orcamento, interno), `budget_line_id`, `budget_payable_id`, `template_id` e `internal`.
    - Chamados antigos ganham a conta da oportunidade.
    - Novas tabelas `glpi_ticket_templates` e `glpi_ticket_attachments`.
  - **Interno:** abrir sem entidade (`entityId` nulo) usa a entidade da própria empresa, configurada na integração (`internalEntityId`, padrão 0, a raiz).
  - **Rotas:**
    - `POST /glpi-tickets` abre de qualquer origem, com a mesma visibilidade da origem (oportunidade, conta, centro de custo do orçamento). Interno: quem abriu ou a gestão.
    - `GET /glpi-tickets?contactId|budgetLineId|internal`.
    - `GET /glpi/context` devolve as variáveis do modelo, a entidade já usada e os documentos do lançamento.
    - Acompanhamento, aprovação e releitura valem para qualquer origem.
    - Busca de entidade, categoria e grupo liberada a todo usuário autenticado.
  - **Modelos de chamado:**
    - Configurações → Integrações → GLPI.
    - Campos: título e descrição com `{{variáveis}}` (`renderGlpiTemplate`), categoria, grupo, tipo, urgência e para quem (interno, cliente, escolher).
    - "Pagamento de orçamento" é criado sozinho. Variável sem dado vira "—" e a tela avisa quais faltaram.
  - **Orçamento → lançamento → Financeiro:**
    - "Abrir chamado de pagamento" escolhe o título (conta a pagar).
    - Preenche fornecedor, documento, valor, vencimento, NF, parcela, competência, centro de custo e conta.
    - Marca os documentos do lançamento (NF, pedido, comprovante) para anexar e registra `chamado_pagamento` no histórico do lançamento.
  - **Conta → Atendimento/OS:** atendimentos e OS do IXC, mais os chamados do GLPI da conta (os abertos na conta e os das oportunidades dela).
  - **Pedidos de apoio:** "Chamados internos" que a pessoa abriu.
  - **Anexos:**
    - A API v2 do GLPI 11 não tem envio de arquivo. Eles vão pela API REST v1 (`initSession` por login e senha, `changeActiveEntities`, `POST /Document` multipart com `itemtype=Ticket` e `items_id`, `killSession`). O App-Token é opcional na integração.
    - Até 10 arquivos de 10 MB.
    - O chamado é aberto mesmo se um anexo falhar; o erro fica registrado no anexo e aparece na tela.
  - A tarefa de SLA de 48h e o retorno da solução valem para todas as origens. Fora de oportunidade, quem abriu recebe "Conferir a solução" ou "Dar retorno ao cliente".
- **Pendência:** validar com o GLPI real. Os anexos exigem habilitar a API REST e o login com credenciais.

## ADR-103 — Anexos grandes no GLPI e leitura do catálogo de serviços (2026-12-06)

- **Contexto:** editais de licitação passam fácil de 10 MB. E chamado interno na BK não se abre pelo "incidente" comum: cada área tem formulários no GLPI de produção (o catálogo de serviços).
- **Anexos grandes:**
  - O navegador manda cada arquivo em partes de 8 MB (`POST /glpi/uploads` e depois `PUT /glpi/uploads/:id/chunks/:n` em `application/octet-stream`). Assim cabe no `client_max_body_size 10m` do nginx da VM e nada fica inteiro em memória.
  - As partes vão para um arquivo temporário (`UPLOAD_TMP_DIR`, padrão `tmp/revops-glpi-uploads`), apagado depois do envio ou em 24h pelo cron.
  - Limite por arquivo configurável na integração (`maxAttachmentMb`, padrão 500 MB), até 20 arquivos. O envio ao GLPI é feito em streaming do disco.
  - Acima de 20 MB no total, o chamado abre na hora e os anexos seguem em segundo plano: aparecem como "enviando…" e depois "enviado" ou com o erro.
  - O guarda de CSRF/415 aceita `octet-stream` só na rota das partes. Esse tipo não é "simples" para o navegador, então outra origem passa pelo preflight do CORS.
  - **Do lado do GLPI:** é preciso subir `upload_max_filesize` e `post_max_size` do PHP (e o limite do servidor web dele). Senão o GLPI devolve 413, e a tela explica isso.
- **Catálogo de serviços:**
  - A API v2 (HL) do GLPI 11 não expõe formulários. A leitura usa a API REST v1: `Glpi\Form\Category`, `Glpi\Form\Form`, `Glpi\Form\Section`, `Glpi\Form\Question` e `Glpi\Form\Destination\FormDestination`, paginados por `range`.
  - Cada tipo é lido separado, para uma falha não derrubar o resto. O resultado é guardado em `glpi_catalog_snapshots`; `normalizeGlpiCatalog` monta categoria → formulário → seções → perguntas, com tipo, obrigatoriedade e opções.
  - Fica em Integrações → GLPI → "Catálogo de serviços" ("Ler catálogo do GLPI").
- **Ainda não decidido:** como abrir o pedido interno a partir do formulário. O GLPI não tem envio de formulário pela API. As opções são:
  - (a) o RevOps desenha as perguntas e abre o chamado imitando o destino do formulário (categoria/grupo), sem as automações do formulário;
  - (b) um plugin no GLPI que receba o envio do formulário;
  - (c) um link direto para o formulário no portal do GLPI.

## ADR-104 — Execução do contrato: entregas para faturamento e conversão de itens De/Para (14/12/2026)

- **Abas:** "Consumo por valor" e "Saldo e consumo" saíram da ficha do contrato. Tudo fica em **Execução**, em partes: Entregas para faturamento, Saldo dos itens e conversões, Consumo e saldo (indicador + extrato) e SLA/ocorrências/atestados. Links antigos `?aba=consumo|extrato` abrem a Execução na parte de consumo.
- **Entregas para faturamento:** a planilha de demandas passou para o sistema. Entram os chamados do GLPI da conta marcados **Para faturamento** (`glpi_tickets.billable`). A marcação é feita no RevOps, na abertura do chamado (caixa "Para faturamento"), ou depois, na própria Execução. Cada linha mostra a proposta (PC), o cartão (OP), o chamado, a situação, o mês da entrega (solução no GLPI), o valor e se já foi medido/faturado.
- **Conferência com a proposta:** o valor dos itens do contrato na demanda (medição; sem medição, a reserva na negociação) tem de bater com a proposta **no centavo** (`billingCheck`). Abaixo = cobraria menos; acima = cobraria mais.
- **Conversão:** é feita pelo **mesmo valor em R$** (`conversionPlan`). Entra no destino a quantidade que falta; sai da origem exatamente esse valor, com a quantidade em 4 casas.
  - Aplicada, vira supressão/acréscimo nos itens do contrato e anulação (com o valor exato) e reforço na mesma NE. Se o destino não tem item nessa NE, o item é criado. Tudo leva a referência `CV-n`.
  - O total contratado e o empenhado não mudam.
- **Alçada:** a diretoria (perfil Diretoria/Administrador ou setor Diretoria) aplica na hora. A gestão (Gerência ou quem cuida dos empenhos do contrato) pede, e a diretoria recebe o aviso no sino e aprova (aplica) ou recusa com motivo. Ao aprovar, o saldo é conferido de novo.

## ADR-105 — Central de módulos e acessos sobre o motor existente (23/12/2026)
- **Contexto:** a administração de módulos, regras, ações e prévia ficava numa página só, sem matriz nem prévia de impacto.
- **Decisão:** a decisão de acesso virou uma função pura (`resolveAuth`), usada pela sessão e por toda a governança. Matriz e impacto leem as políticas em lote e decidem com ela. Gravações ganharam transação, trava por empresa e conferência de versão opcional.
- **Consequência:** a tela não tem regra própria e não diverge do servidor. Sem migração e sem cache. Detalhes, divergências e limitações em `GOVERNANCA_DE_ACESSOS.md`.

## ADR-107 — Perfil Relatórios para as TVs das salas (23/12/2026)
- **Contexto:** as salas vão mostrar relatórios e avisos em TVs, cada uma com informações diferentes, em vários usuários.
- **Decisão:** perfil `relatorios`. O perfil alcança todos os relatórios do catálogo (`packages/domain/src/roomScreens.ts`); cada usuário mostra só as telas marcadas no cadastro dele (`report_rooms`, migração 0261), na ordem, com o tempo, os avisos, o recorte por time e a exibição de valores. A decisão continua na `resolveAuth`.
- **Segurança:** só leitura. O servidor recusa toda rota que não seja de uma tela marcada, inclusive rota nova. Sem tela marcada, nada abre. Valores em R$ começam ocultos. A sessão dura 30 dias e cai ao desativar o usuário ou trocar a senha.
- **Consequência:** relatório novo precisa entrar no catálogo com as chamadas que faz; um teste confere se elas existem. Orçamento ficou de fora: o acesso dele é por centro de custo.

Atualização (23/12/2026): nada rola na TV. Cada relatório fica parado e inteiro: a tela ajusta o tamanho (de 1,4 a 0,65 da escala da TV) e, quando nem assim cabe de forma legível, vira partes paradas, cortadas só entre blocos, antes de passar ao próximo relatório. O tempo definido vale para cada parte. Regra em `apps/web/src/lib/roomFit.ts`.

## ADR-106 — Papéis próprios do orçamento, desligados até a ativação (23/12/2026)
- **Contexto:** o acesso ao orçamento vinha dos perfis do sistema, sem Diretoria única nem Liderança restrita a um centro; gravação, saldo e auditoria não eram uma operação só.
- **Decisão:** papéis em `budget_access`, lidos pela mesma `resolveAuth` da sessão. Regra ligada pela empresa, com prévia de impacto. Toda escrita do orçamento roda em transação (`atomicWrites`) e o saldo é travado antes da conferência.
- **Consequência:** sem ativação nada muda no acesso. Com ela, quem não tem papel não entra. Detalhes em `ORCAMENTO_GOVERNANCA.md`.

## ADR-108 — Evidências do orçamento imutáveis, com versão e dossiê (23/12/2026)
**Decisão:** os documentos do orçamento ficam em `budget_documents`, com hash, versão e situação. Trocar cria uma versão nova, e o banco recusa alterar ou apagar o conteúdo. Quem lança ou envia não valida. A exigência de documento é uma regra da política, desligada até alguém ligar. As conferências da compra viram registros (`purchase_checks`) presos ao valor conferido.
**Por quê:** o documento pede trilha que não se perca e segregação de funções, sem inventar histórico. Por isso os registros anteriores ficam sem autor.
**Consequência:** o arquivo das despesas antigas continua em `budget_expenses`. O dossiê lê de lá, e nada é copiado.

## ADR-109 — Reserva de saldo da compra e uma regra só de lançamento (23/12/2026)
**Decisão:** a compra aprovada reserva o saldo em `budget_reservations` (uma por compra). O disponível desconta a reserva menos o que já virou despesa da compra. Encerrar ou cancelar devolve só o resto. A reserva é uma regra da política, desligada até a Diretoria ligar. Despesa avulsa e despesa da compra passam pela mesma função, com chave do envio e nota única por fornecedor garantidas por índice no banco.
**Por quê:** a especificação pede comprometer o saldo antes de comprar e eliminar retrabalho e lançamento em dobro, sem travar quem já usa compras sem conta.
**Consequência:** compra ligada a item planejado com valor contratado não reserva de novo (o item já compromete). Compras aprovadas antes ficam sem reserva até mudarem de situação.

## ADR-110 — Painel de decisões só de leitura, com as regras de cada tela (23/12/2026)
**Decisão:** a central de aprovações junta as pendências lendo as mesmas funções de alçada e segregação das telas onde se decide (`decidableNow`, `canDecide`, `needsDirector`, `mayValidate`), e leva até lá para decidir. Os indicadores de conformidade guardam numerador e denominador separados, e sem operação não viram 100%.
**Por quê:** a especificação pede uma área única de decisões sem um segundo motor de autorização. Duplicar as regras de decisão abriria divergência.
**Consequência:** cada nova tela de decisão precisa entrar no painel (`services/budgetPanel.ts`).

## ADR-111 — Fechamento por checklist calculado e versionado; automações na rotina diária (23/12/2026)
**Decisão:** o checklist do fechamento é calculado no servidor a cada consulta e transição (`services/budgetChecklist.ts`), separando o que bloqueia do que é aviso. Cada fechamento grava uma versão imutável em `budget_closing_versions`, e a reabertura anota sem apagar. As automações rodam na rotina diária existente (`services/budgetAutomations.ts`) e avisam pelo sino com chave estável por pessoa e dia.
**Por quê:** a especificação proíbe marcação manual que contorne verificação real e exige histórico íntegro na reabertura. Pede também avisos sem ruído e reaproveitando a infraestrutura existente.
**Consequência:** com pendência real no mês, não dá para enviar para validação. A regra antiga (só documento, com a política ligada) virou um item do checklist.

## ADR-112 — Validação do orçamento por varredura automática, concorrência e medição com volume (24/12/2026)
**Decisão:** a segurança do orçamento é testada por varreduras que percorrem o registro de rotas (sem papel, acesso cruzado por identificador, listagens com texto marcado), e não por uma lista escrita à mão. A concorrência é testada disparando pedidos iguais em paralelo em cada operação crítica. O desempenho é medido por um script reproduzível (`apps/api/bench`) numa cópia do banco com volume gerado. Antes de publicar, rodam um relatório de inconsistências só de leitura e um backup com a restauração testada.
**Por quê:** a especificação pede segurança, concorrência e desempenho comprovados, sem declarar conformidade sem evidência. A varredura cobre rotas futuras sozinha.
**Consequência:** a migração 0267 trouxe quatro índices medidos e a unicidade da nota por compra. A central do ano para a Diretoria e o demonstrativo da governança ficam registrados como pontos acima do desejável.

## ADR-113 — Cancelar lançamento aprovado desfaz as movimentações numa ação só (24/12/2026)
**Decisão:** `POST /budget/lines/:id/cancel` cancela as despesas válidas do lançamento, estorna os pagamentos ainda não estornados (data de hoje), encerra os títulos abertos e tira o lançamento das telas e dos saldos (`deleted_at` mais `cancelled_at/by` e `cancel_reason`), numa transação. `GET` na mesma rota mostra a prévia e o que impede. Quem pode: a Diretoria ou a Gestão do centro, por decisão do Paulo.
**Por quê:** o Paulo pediu para "excluir provisionamento e reverter as movimentações". Escolheu cancelar guardando o histórico, revertendo tudo junto.
**Consequência:** compra em andamento, pedido ao Guardião pendente, revisão pendente e mês fechado impedem o cancelamento, com mensagem clara. A Gestão estorna pagamentos nesse fluxo, e só nele.

## ADR-114 — Chamados do GLPI que a integração atual não enxerga saem da lista e dos avisos (24/12/2026)
**Decisão:** na releitura completa ("Ler GLPI agora"), cada chamado da cópia local que a leitura não trouxe é consultado no GLPI atual, na entidade dele.
- Resposta 404 ou 403, ou o mesmo número com outro título (outra instalação), marca o chamado como removido (`removed_at` e `removed_reason`).
- O chamado removido sai do painel dos Dados Planejados, dos avisos, do escalonamento por WhatsApp, das jornadas e da busca.
- Erro de rede ou do servidor não remove nada.
- Se o chamado aparecer de novo numa leitura, volta.
- São no máximo 300 conferências por leitura.

**Por quê:** chamados lidos com a configuração anterior do GLPI continuavam na lista e nos alertas, porque a cópia local só era atualizada, nunca limpa. O Paulo pediu para remover.
**Consequência:** migração 0269 (duas colunas). Nada é apagado.

## ADR-115 — Sala de relatórios: chamados do GLPI por visão, e o motivo de cada relatório que não aparece (24/12/2026)
**Decisão:**
- Duas telas novas no catálogo da TV: "Chamados do GLPI · Atribuídos" e "Chamados do GLPI · Requisitados" (`/dados-planejados?v=...`). A tela de chamados passou a ler a visão no endereço.
- O cadastro do usuário de sala consulta `POST /admin/users/:id/room-status` e lista cada relatório marcado que não vai aparecer, com o motivo: módulo não liberado para o usuário, bloqueado, desligado na empresa, ou funcionalidade desligada.
- Quando o motivo é o módulo, um botão libera o módulo para aquela sala pela regra de liberação que já existe, com auditoria.

**Por quê:** o Paulo marcava relatórios e eles não apareciam. Com módulos privados, o servidor tirava a tela da TV sem avisar ninguém. A governança proíbe liberar o módulo automaticamente, por isso a liberação é um clique explícito.
**Consequência:** nada muda para quem já tem as telas liberadas. A tela antiga "Dados Planejados (chamados)" continua no catálogo.

## ADR-116 — Organograma da conta: cargos políticos no topo, estrutura administrativa em blocos (24/12/2026)
**Decisão:** a estrutura organizacional da conta (ABM 360) virou um organograma. A organização fica no topo, depois os cargos políticos (prefeito, vice) e abaixo os blocos que agrupam as unidades administrativas. A lista continua como segunda visão, para conferir a hierarquia e desativar.
- Tipos novos de unidade: cargo político, bloco, gabinete, secretaria especial e órgão.
- A ordem entre unidades do mesmo nível é a do cadastro (coluna `position`), e os cargos políticos e os blocos vêm primeiro.
- Inclusão em lote (uma por linha), ignorando nomes que já existem no mesmo nível.
- Modelo de prefeitura para começar uma conta pública vazia.
- Cada caixa mostra quem ocupa a unidade, a partir dos stakeholders ligados a ela.

**Por quê:** o Paulo precisa montar a estrutura das prefeituras como o organograma oficial, com os cargos políticos e depois os administrativos.
**Consequência:** migração 0270 (amplia os tipos permitidos e acrescenta a ordem; o que já existe mantém a ordem alfabética de hoje). Nada é apagado.

## ADR-117 — Organograma com as pessoas: ocupante, balão do que foi mapeado e marcação como stakeholder (24/12/2026)
**Decisão:**
- Cada unidade guarda quem a ocupa (`holder_name` e `holder_title`), antes mesmo de a pessoa virar stakeholder.
- Na caixa, um balão ao lado do nome abre o que o marketing mapeou. Aparece quando a unidade tem observações e quando o stakeholder tem algo além do nome: papéis, posição, interesse, observações, histórico institucional, pontos de resistência ou fontes.
- "Marcar como stakeholder" cria o stakeholder com nome, cargo e unidade preenchidos (e papéis, se escolhidos), tira o ocupante de texto da caixa e abre o perfil para completar o resto.
- O lápis da caixa edita a unidade, o ocupante e o que foi mapeado sobre ela.

**Por quê:** o Paulo quer ver no organograma, em cada nome, o que o marketing já sabe, e marcar ali mesmo quem é stakeholder. Isso alimenta as Plays.
**Consequência:** migração 0271 (duas colunas). Nenhum cadastro duplicado: o stakeholder é o mesmo da aba Stakeholders.


## ADR-118 — Playbook ABM BKT: treinamento interativo com modo apresentação (28/12/2026)
**Decisão:** o conteúdo do Workshop de Marketing 2027 vira um playbook oficial na Central de Playbooks, criado pelo sistema como versão 1.0 vigente (`sistema:playbook_abm`), igual ao Guia de Design.
- Novo bloco `abm_interactive` com oito simulações (funil, pirâmide, score IPC e classe, stakeholders, canais, plays, canvas com avaliação, investimento e ROI). Regras em `packages/domain/src/abmPlaybook.ts`.
- Todas as simulações usam dados fictícios e dizem isso na tela: não gravam, não enviam e não consultam dados reais.
- Botão **Apresentar** no leitor: tela cheia, um capítulo por vez, teclado (← → Esc), índice e retomada do capítulo salvo no progresso. Respeita "reduzir movimento".
- Faixas de Tier pelo score IPC, definidas pelo Paulo: Tier 1 acima de 90, Tier 2 de 80 a 90, Tier 3 abaixo de 80. O potencial de receita adicional continua valendo até 20 pontos (total de 20 a 100), igual ao padrão do Sucesso do Cliente.

**Por quê:** o Paulo escolheu começar pelo playbook interativo; é o que ensina a equipe antes das telas operacionais.
**Consequência:** sem migração. Novas versões seguem a aprovação normal dos playbooks.
## ADR-119 — ABM: plano trimestral e pirâmide das contas-alvo (28/12/2026)
**Decisão:** nova aba **Plano do trimestre** em Marketing › ABM. A gestão cria o plano do ano e trimestre, escolhe as contas-alvo na base do CRM e aprova. A pirâmide mostra só essas contas.
- **Fonte:** score IPC e classe estratégica vêm do CRM (Sucesso do Cliente e classificação da conta), só leitura. O ABM não recebe nota nem cria conta.
- **Tier pelo score**, com faixas definidas pelo Paulo: Tier 1 acima de 90, Tier 2 de 80 a 90, Tier 3 abaixo de 80. Ficam versionadas em `abm_settings` e são gravadas no plano na aprovação.
- Conta sem score completo ou sem classe fica nas **pendências da origem**, com link para corrigir no CRM.
- **Situações:** rascunho → aprovado → em execução → encerrado. Depois de aprovado, incluir ou retirar conta exige motivo e acesso total a Clientes. A conta com play em andamento no período não pode ser retirada.
- **Ajuste de Tier** no plano só com motivo, e não muda nada no CRM.
- **Encerrar congela** score, Tier e classe de cada conta; mudanças posteriores no CRM não alteram o resultado.
- O próximo trimestre começa vazio. Reaproveitar contas é escolha explícita, revalidada.
- Quem não tem a conta na carteira não a vê no plano nem nas contagens.
- O PUT de `/abm/settings` agora preserva as outras partes da configuração.

**Consequência:** migração 0272, só tabelas novas (`abm_quarter_plans`, `abm_quarter_accounts`, `abm_quarter_events`). Para reverter, basta apagar as três.

## ADR-120 — ABM: clusters, ficha ABM da conta e catálogo de canais (28/12/2026)
**Decisão:** fase 2 do Playbook ABM.
- **Clusters por desafio.** Os 4 clusters da especificação (Segurança pública, Educação, Governo digital, Enterprise e utilities) são criados uma vez. A gestão cria e desativa clusters, sem apagar. Uma conta pode ter mais de um, e a base do plano filtra por cluster.
- **Ficha ABM** (aberta pelo nome da conta no plano):
  - resumo do CRM só leitura (score, Tier, classe, responsável, CSM);
  - clusters, hipótese, receita potencial, portfólio e próxima ação;
  - evidências com origem, link http(s), data, observação e grau de validação (hipótese, em validação, validada); arquivar sem apagar;
  - cobertura de stakeholders e alertas de dados incompletos.
- **Cobertura de stakeholders** usa os papéis que já existem em Stakeholders (sem classificação nova):
  - demandante = usuário ou patrocinador;
  - gestor técnico = gestor ou avaliador técnico;
  - compras = responsável pela contratação ou fiscal do contrato;
  - decisor = decisor ou gestor político;
  - financeiro = aprovador financeiro (só em B2B).
  - Conta como coberta a função com e-mail ou telefone.
- **Canais:** nova aba com o catálogo por grupo (os 21 canais da especificação entram "em avaliação"). Canal ativo exige responsável. A matriz de prioridade por Tier é editável e versionada em `abm_settings`, e não obriga canal. Nenhuma plataforma externa é ligada.
- A trilha fica em `abm_change_log`.

**Consequência:** migração 0273, só tabelas novas. Para reverter, basta apagá-las.

## ADR-121 — Data de hoje nos modelos: cinco formatos iguais em todo lugar (28/12/2026)
**Decisão:** propostas, contratos, ofício de renovação e chamados do GLPI usam as mesmas variáveis de data (`packages/domain/src/dateVars.ts`):
- `data_hoje` = 28/12/2026
- `data_extenso` = 28 de Dezembro de 2026
- `data_mes_ano` = Dezembro 2026
- `data_mes_abrev` = Dez/2026
- `data_local` = Aracaju, Dezembro 2026

**Regras:**
- O dia é calculado no fuso da empresa. Antes, o contrato usava UTC e podia mostrar o dia seguinte à noite.
- A cidade vem da filial: da oportunidade na proposta, do contrato no contrato. Sem filial, vale a primeira filial ativa com cidade. No ofício, vale a cidade digitada. Sem cidade, `data_local` mostra só mês e ano.
- `data.hoje` das propostas continua valendo.
- `data_extenso` passou a escrever o mês com inicial maiúscula, a pedido do Paulo.

## ADR-122 — Modelo de proposta: editor com negrito, itálico, sublinhado e listas por trecho (28/12/2026)
**Decisão:** o campo de texto do modelo virou um editor com barra de botões: negrito, itálico, sublinhado, lista com marcadores, lista numerada e limpar formatação. Ctrl+B, Ctrl+I e Ctrl+U funcionam. A variável entra onde está o cursor, e o que se cola entra como texto simples.
- **Formato salvo:** o texto continua simples, com marcações leves: `**negrito**`, `*itálico*`, `__sublinhado__`, linhas com `- ` e `1. `. Os modelos existentes continuam iguais, e o formato funciona com `{{variáveis}}`.
- **Mesmo parser e mesma quebra de linha** na prévia da arte e no PDF. No PDF entram Helvetica Oblique e Bold Oblique, e o marcador da lista é desenhado.
- O valor de uma variável nunca ativa formatação: um nome com `*` ou `_` sai como está.
- A caixa "Negrito" do campo passou a se chamar "Tudo em negrito".

## ADR-123 — Corpo da proposta em blocos e o modelo pronto de Proposta Comercial (28/12/2026)
**Decisão:** as páginas geradas da proposta viram uma lista de blocos que a pessoa monta e reordena:
- serviços propostos;
- tabela de investimento, com colunas escolhidas, renomeadas e com largura e alinhamento próprios;
- título e parágrafo;
- duas colunas;
- local, data e assinatura;
- espaço e quebra de página.

**Aparência:** títulos numerados ou com barra; tabela em grade (cabeçalho escuro, bordas, faixa do total) ou listrada; tamanho do texto; texto justificado.

**Item da oportunidade:** ganhou `item_code` (o número do item no contrato ou na ata) e `unit_label` (a unidade original). Os dois vêm do consumo do contrato. As telas que salvam a lista sem esses campos não os apagam, porque o servidor mantém o valor do item com a mesma descrição.

**Filial:** ganhou `proposal_data` (razão social, IE, endereço, CEP, telefone, e-mail e banco), que alimenta as variáveis `empresa.*` e `banco.*`. A assinatura vem do assinante da filial.

**Modelo pronto "Proposta Comercial":** traz a capa com campos editáveis e o corpo em blocos, sem arte. A capa entra como página 1, e o timbrado como página 2, usado só de fundo.

**Compatibilidade:** modelos sem blocos continuam com o layout antigo, idêntico ao de antes.

**Por quê:** o Paulo quer a proposta do RevOps igual ao documento comercial da BKT (exemplo: SEPLAN, nº 261221).
**Consequência:** migração 0274, que só acrescenta colunas.

## ADR-124 — ABM: play do trimestre com plano de medição e ciclo de vida (28/12/2026)
**Decisão:** fase 3 do Playbook ABM. No plano do trimestre, a seção **Plays do trimestre** pega um modelo da biblioteca, com a versão congelada, e o executa nas contas-alvo do plano.

**Na criação:**
- Só entram contas-alvo do trimestre. Quem escolhe é a pessoa, e o sistema só filtra por mercado e Tier.
- Definem-se o dono do resultado, quem valida a evidência, a data inicial e o prazo.

**Plano de medição:**
- objetivo, KPI, unidade, fonte, regra de cálculo, linha de base datada, meta, comparador (≥, ≤ ou evento comprovado), prazo de avaliação, regra de sucesso parcial, evidência exigida e fontes autorizadas;
- meta incompatível com a unidade não passa;
- há sugestões de KPI por classe estratégica.

**Ciclo de vida:**
- rascunho → revisão → aprovada → agendada ou em execução → pausada ou concluída, e cancelada (com motivo) a partir de qualquer etapa;
- aprovar, iniciar, pausar, concluir e cancelar ficam com a gestão (acesso total a Clientes);
- depois de aprovada, a play só muda reabrindo para rascunho, com motivo.

**Ao iniciar:**
- cada conta recebe uma execução com as etapas como tarefas reais (`abm_play_runs.quarter_play_id`);
- conta fora do programa ABM entra como "selecionada", sem cadastro novo no CRM;
- nenhuma oportunidade é criada.

**Andamento e encerramento:**
- execução = ações concluídas ÷ ações não canceladas, e sem ações aparece "não iniciado". O andamento é lido das tarefas;
- concluir exige não ter ação em aberto;
- cancelar cancela as tarefas abertas, com o motivo no histórico de cada uma;
- a avaliação do resultado fica separada (fase 4).

**Consequência:** migração 0275. A limpeza de base passa a incluir as tabelas novas.

## ADR-125 — ABM: avaliação da play e resultados do trimestre (28/12/2026)
**Decisão:** fase 4 do Playbook ABM.

**Resultado por conta:**
- cada conta tem um valor (ou evento, nos KPIs de sim/não), o engajamento (resposta, reunião ou participação) e a evidência (fonte, referência ou link, data);
- o resultado entra como "informado" e só conta depois de validado pelo validador da play ou pela gestão. Validar exige evidência. Mudar um resultado validado faz ele voltar a "informado".

**Consolidação:** uma linha por conta, para nenhuma conta contar duas vezes. Sem resultado validado o realizado fica "sem dado": ausência de dado não é zero.

**Regra de resultado** (especificação 4.2):
- **bem-sucedida:** meta atingida pelo comparador, com evidência validada;
- **parcial:** evolução acima da linha de base, abaixo da meta, com a janela encerrada;
- **sem sucesso:** janela encerrada sem evolução;
- **em avaliação:** janela aberta, ou sem dado;
- **cancelada:** sai do denominador.

Com a meta comprovada antes do fim da janela, vale o resultado antecipado, que só a gestão valida.

**Avaliação:**
- o dono envia, depois da execução concluída (ou antes, só com a meta comprovada), com aprendizados, motivo, recomendação (repetir, aprimorar ou descontinuar) e ação para o próximo trimestre;
- quem valida aprova ou devolve, com motivo;
- reabrir cria uma nova versão, e a anterior e as evidências ficam guardadas;
- nada é criado automaticamente para o próximo trimestre.

**Resultados do trimestre:**
- taxa de sucesso = bem-sucedidas ÷ (bem-sucedidas + parciais + sem sucesso). As plays em avaliação e as canceladas aparecem à parte;
- contas com evolução comprovada são contadas como contas distintas, sobre as contas-alvo do período;
- pipeline, receita e custo aparecem como indisponíveis até a fase 5.

**Consequência:** migração 0276. A limpeza de base inclui as tabelas novas.

## ADR-126 — ABM: investimento e retorno da play (Playbook ABM, fase 5)

**Contexto:** a play precisa mostrar quanto custou e o que trouxe sem virar um segundo orçamento e sem contar dinheiro duas vezes.

**Decisão:**
- A play é uma dimensão analítica do orçamento de Marketing. O ABM estima (previsto), propõe alocação de um lançamento **já aprovado** (teto analítico, não reserva nem aumento de verba) e vincula reservas, despesas e pagamentos existentes por parcela, com critério. Aprovar verba, reservar, lançar e pagar continuam só na Gestão Orçamentária.
- Limites com trava de linha: a soma das alocações aprovadas não passa do vigente do lançamento; a soma das parcelas ativas de um fato não passa do valor dele; a soma das atribuições de uma oportunidade (todas as plays) não passa de 100%. Quem propõe a alocação ou informa o retorno não aprova nem valida.
- Os estados financeiros são espelhados ao vivo, sem cópia monetária: despesa cancelada, reserva fechada ou pagamento estornado deixam de contar sozinhos.
- Indicadores: vigente = alocações aprovadas; comprometido = reservas ativas; realizado e pago separados; disponível = vigente − realizado − comprometido; desvio negativo é economia aparente, não retorno. Pipeline originado e influenciado ficam em visões separadas e não são retorno. ROI = (margem atribuída − realizado) ÷ realizado, só com receita e custo variável validados; sem margem, "Em apuração"; custo zero só "Não aplicável" quando validado explicitamente.
- Oportunidade anterior à play só entra como influenciada, com evidência. No consolidado do trimestre, cada oportunidade entra uma vez.
- Só Diretoria e Gestão do orçamento veem a seção, e só os centros de custo que já enxergam. Para os demais, a API devolve `{ restricted: true }`, sem valores nem links.

**Ainda não feito:** abrir a requisição de compra já preenchida a partir da play (por enquanto é um link para Compras) e o filtro "Play ABM" dentro da Gestão Orçamentária.

**Consequência:** migração 0277 (quatro tabelas e o carimbo de custo zero na play). A limpeza de base inclui as tabelas novas.

## ADR-127 — ABM: requisição de compra a partir da play e filtro "Play ABM" no orçamento

**Decisão:**
- Na ficha da play, "Abrir requisição" abre o pedido de compra novo já preenchido: título, especificação inicial, centro, conta e lançamento da alocação aprovada (ou proposta) e o vínculo com a play (`purchase_requests.quarter_play_id`). Aprovação, reserva, despesa e liquidação seguem a política de compras; o ABM não aprova nada. A abertura entra na trilha da play (`inv:requisicao_aberta`) e as requisições aparecem na ficha, com o status espelhado.
- A Central do orçamento ganha o filtro "Play ABM": mostra só os lançamentos com alocação **aprovada** para a play. É um recorte do orçamento, nunca soma adicional. O link "Ver na Gestão Orçamentária" da ficha já abre com o filtro.

**Consequência:** migração 0278 (coluna nova e índice em `purchase_requests`).

## ADR-128 — Playbook ABM: manual denso e apresentação didática separada

**Contexto:** o Playbook ABM servia ao mesmo tempo de manual e de apresentação, e não funcionava para nenhum dos dois públicos: era técnico demais para ensinar quem nunca ouviu falar de ABM e raso demais para quem vai operar.

**Decisão:**
- O **manual** (Playbook ABM BKT) ganhou a Parte 2, "Passo a passo no RevOps": um capítulo por tela (P1 a P10), com o nome real de cada campo e botão, o que escrever, exemplos, quem age em cada situação, erros comuns, rotina da semana e perguntas frequentes. Ele é escrito para quem está no primeiro dia.
- O botão **Apresentar** desse playbook abre outra coisa: **ABM sem complicação** (`/playbooks/abm-sem-complicacao`), 11 slides em tela cheia feitos para leigos. A ideia é contada com analogias (rede × arpão, panfleto × convite escrito à mão, revezamento × time) e pequenas interações (escolher contas, quem decide, termômetro do cliente, quiz "foi sucesso?"). O vocabulário do RevOps só aparece no fim, traduzido. Tudo é fictício e nada grava.
- A apresentação também abre pela Central de Playbooks e pelo botão "O que é ABM?" na tela do ABM.
- **Atualização do conteúdo:** `ABM_PLAYBOOK_CONTENT_REV` marca a versão do texto do sistema. Uma empresa cuja versão vigente ainda é a do sistema, sem autor e sem versão aberta, recebe a nova versão publicada pelo caminho normal (`publishVersion`), e a anterior fica encerrada. Se alguém já editou o playbook, nada muda.

## ADR-129 — Painel ABM e aceite do Playbook ABM (fase 7)

**Decisão:**
- Aba **Painel** em Marketing › ABM, por trimestre, em três camadas. Ela não guarda nada: lê o plano, as plays, os resultados, a cobertura de stakeholders, as oportunidades do CRM e o investimento que já existem.
  - Estratégica: pipeline aberto, novos negócios do período por aquisição (conta sem contrato antes) e expansão, taxa de ganho = ganhos ÷ (ganhos + perdidos). Receita realizada e retenção aparecem como indisponíveis, porque não há fonte autorizada.
  - Tática: contas engajadas (resultado validado com engajamento ou reunião/visita concluída no período ÷ contas-alvo), cobertura (papéis-chave mapeados ÷ 4 por conta), reuniões e oportunidades do período.
  - Operacional: Tier, classe, pendências, plays por situação, progresso das ações, resultados, investimento (só Diretoria e Gestão do orçamento) e próximos passos.
- Cada número mostra a fonte e o denominador; sem base é "indisponível", nunca zero. Tudo respeita a carteira de quem consulta.
- O aceite está em `docs/ACEITE_PLAYBOOK_ABM.md`: cada critério ligado ao teste que o comprova, rollback das migrações 0272–0278 testado num banco descartável, pendências e roteiro de implantação.

## ADR-130 — Novo painel do Sucesso do Cliente e entidade do GLPI na conta e no contrato

**Decisão:**
- A aba **Minha carteira** segue o mockup aprovado em 28/12/2026: faixa de resumo (contas, ACV e cinco sinais, entre eles os chamados abertos do GLPI); aviso de dados só quando falta IPC, Tier ou cadência; "O que fazer agora" e "Cobertura do período" lado a lado com a mesma altura; "Situação da carteira" com quatro gráficos (classe, Tier, tempo desde o último contato, ACV que renova por trimestre); "Meu trabalho no período" (`GET /cs/work`: acompanhamentos feitos contra o período anterior, contas atendidas, alertas resolvidos, pesquisas, oportunidades, colunas por semana e tipo, últimas atividades); tabela das contas com busca, filtros e a coluna de chamados.
- Sem filtro de CSM, a gestão vê o trabalho do time e o CSM vê o próprio. Sem base, o número aparece como "indisponível", nunca como zero.
- **Entidade do GLPI**: a conta pode ter várias entidades; o contrato tem no máximo uma (vincular outra substitui). No contrato vale a entidade dele; sem ela, as da conta. Tabelas `glpi_entity_links`, `glpi_entity_tickets` e `glpi_entity_sync` (migração 0279, com carga inicial a partir da entidade já guardada no cliente; reverter: `DROP TABLE glpi_entity_sync, glpi_entity_tickets, glpi_entity_links;`).
- A coleta é separada da fila de SLA: lê `/Assistance/Ticket` da entidade com as subentidades, só o que mudou desde a última leitura (180 dias na primeira), a cada 30 minutos e também no cron do SLA. "Atualizar agora" lê na hora. Falha do GLPI fica registrada por entidade e aparece na tela; o vínculo não é desfeito.
- Na conta, o painel fica em Atendimento/OS acima dos chamados abertos pelo RevOps; no contrato, numa aba nova "Chamados (GLPI)". O vínculo da conta continua sendo a entidade sugerida ao abrir chamado.
- Prazo de solução = `resolution_date` (ou `internal_resolution_date`), resolução = `date_solve` (ou `date_close` quando solucionado), como na fila de SLA.

**Testes:** `apps/api/test/glpiEntity.test.ts`, `packages/domain/src/glpiEntity.test.ts`, `tests/e2e/csPainelGlpi.spec.ts` (conta, contrato, painel, altura igual das caixas do topo e sem rolagem lateral a 400 px).

## ADR-131 — Checklist completo, evidências, setores marcados e pontos por tarefa no prazo

**Decisão:**
- **Checklist** igual em todos os quadros (tarefas dos departamentos e cartões do Marketing): cada item tem responsável, prazo, custo previsto, custo realizado e situação (a fazer, em andamento, feito). Os totais mostram feitos, atrasados, previsto, realizado e a diferença, que só aparece quando há custo realizado. Quem edita o cartão monta a lista; quem acompanha e o responsável do item registram a execução (situação e realizado). O dono do item é avisado. Na tarefa continua o mesmo campo `checklist` (itens antigos seguem válidos); no Marketing, coluna nova `mkt_cards.checklist`.
- **Evidências**: arquivos (até 3 MB, `work_files`, agora também para cartões do Marketing) e vínculos (`card_links`): link externo (só http/https), negociação que a pessoa vê, tarefa ou cartão do Marketing. Cartão de outro setor pode ser vinculado por quem o abre **ou** por quem é de um setor marcado nele, mesmo sem acesso ao quadro de origem; aí aparece só o resumo (código, título, setor, responsável, prazo, situação), com cadeado.
- **Setores marcados** (`card_sector_marks`): quem edita o cartão marca outro setor com "do que depende". O cartão aparece na faixa "Marcados por outros setores" do quadro desse setor (Comercial, Sucesso do Cliente, Produto, Marketing) e a liderança do setor recebe aviso. O setor da pessoa é o das equipes configuradas no quadro; sem equipes, o setor cujo módulo está liberado para ela.
- **Observadores e responsáveis** só entre quem tem acesso ao módulo do setor (`BOARD_ACCESS`): Comercial → CRM/Atividades, Sucesso do Cliente → CRM/Clientes, Produto → Produto/Atividades, Marketing → Marketing/Campanhas. Vale para participantes da tarefa, menção que adiciona participante e responsável de item; quem já estava continua.
- **Editor da descrição** (tarefa e briefing do Marketing): barra de formatação, Ctrl+B/I/K, listas que continuam com Enter, colar link sobre texto selecionado, aba Visualizar. Grava texto com marcação leve (Markdown); a pré-visualização não interpreta HTML.
- **Pontos**: novo evento `tarefa_no_prazo` — tarefa de qualquer quadro ou cartão do Marketing concluído até o dia do prazo (fuso da empresa). Sem prazo ou atrasada não gera evento; reabrir, arquivar ou mudar o prazo invalida. Tarefas da Sprint continuam pontuando só pelo `sprint_tarefa_no_prazo` (sem dupla contagem). A proposta inicial sugere 3 pontos; vale o que estiver na regra de pontuação aprovada.
- Migração 0280. Reverter: `DROP TABLE card_sector_marks, card_links; ALTER TABLE work_files DROP COLUMN mkt_card_id; ALTER TABLE mkt_cards DROP COLUMN checklist;`

**Testes:** `apps/api/test/cardWork.test.ts`, `packages/domain/src/cardWork.test.ts`, `apps/api/test/performance.test.ts` (ajustado), `tests/e2e/cardWork.spec.ts`, `tests/e2e/tasks.spec.ts` (checklist novo).

## ADR-132 — Pacto de compromisso da Sprint por e-mail, com modelo editável

**Decisão:**
- Ao abrir a Sprint de um quadro de departamento, a liderança vê na hora a janela **"Enviar o pacto de compromisso da Sprint"**: destinatários já marcados (diretoria e liderança das equipes do quadro, responsáveis e participantes das entregas, quem abriu), opção de incluir outra pessoa, recado opcional e prévia do e-mail. Nada é enviado sem clicar em Enviar; depois também dá para enviar ou reenviar pelo botão "Enviar o pacto" do quadro. Cada envio fica no histórico da Sprint (`planejamento_enviado`) e na auditoria.
- O e-mail sai pelo SMTP do sistema, com a identidade visual interna, e leva o **plano comprometido** (a fotografia gravada ao abrir): abertura, objetivo, recado, "Nosso compromisso" em destaque, números da semana (entregas, horas, % da capacidade, valor das negociações abertas ligadas), compromissos individuais (frase de cada pessoa e as entregas dela com frente, prazo e esforço), distribuição 70/20/10 contra a diretriz, pontos de atenção (sobrecarga, desvio, justificativa, entregas sem prazo, compromissos protegidos), capacidade por pessoa, encerramento/assinatura e o botão para o RevOps.
- **Modelo do pacto** por quadro (`sprint_pact_templates`, migração 0281): a liderança escreve assunto, abertura, compromisso do time, compromisso de cada pessoa e encerramento com `{{variáveis}}` e escolhe as seções opcionais; a prévia é ao vivo (com a Sprint aberta ou dados de exemplo). Variável inexistente ou de pessoa fora do lugar barra o salvamento. Cada salvamento é uma versão nova; vale a mais recente; sem versão, vale o texto padrão.
- Reverter: `DROP TABLE sprint_pact_templates;`

**Testes:** `apps/api/test/workSprints.test.ts` (prévia, permissão, modelo, envio com SMTP simulado e histórico), `packages/domain/src/cardWork.test.ts` (variáveis do modelo), `tests/e2e/sprint-semanal.spec.ts` (abrir → pacto → editar o modelo → prévia).

## ADR-133 — Pacto de compromisso também na Sprint do Marketing

**Decisão:**
- Abrir a Sprint do Marketing leva direto à janela "Enviar o pacto de compromisso da Sprint" (a mesma dos departamentos), com prévia, destinatários marcados (responsáveis e observadores dos cartões da Sprint, liderança e diretoria das equipes do quadro do Marketing, quem abriu), recado e envio pelo SMTP de Marketing. No quadro: "Enviar o pacto" (Sprint aberta) e "Modelo do pacto".
- O pacto do Marketing fala a língua da Sprint quinzenal: entregas, prazos, prioridade alta, investimento previsto (orçamento + brindes dos cartões) e distribuição 70/20/10 por quantidade de entregas; sem horas nem capacidade. Pontos de atenção: entregas sem frente, desvio da diretriz, concentração numa pessoa e excesso de prioridade alta.
- Modelo próprio (`sprint_pact_templates` com `board_key = 'marketing'`), com texto padrão e variáveis do Marketing (`{{investimento}}`, `{{prioridade_alta}}`); `{{horas}}` e afins são barradas. Os envios ficam na auditoria (`mkt.sprint.pact_email`). A comunicação de encerramento continua como antes.

**Testes:** `apps/api/test/marketingBoard.test.ts`, `packages/domain/src/cardWork.test.ts`, `tests/e2e/mktPacto.spec.ts`.

## ADR-134 — Diretoria e gestão sempre recebem o pacto dos quadros

**Decisão:** todo pacto de compromisso (quadros de departamento e Marketing) marca automaticamente quem tem o perfil de acesso **Diretoria** ou **Gerência** na empresa, além da diretoria, gestão e liderança das equipes do quadro, dos responsáveis, participantes/observadores e de quem abriu. Não depende de equipe configurada no quadro. O perfil Administrador (técnico) não entra. A liderança ainda pode desmarcar alguém antes de enviar.

## ADR-135 — Editor visual nos campos de texto e configuração dos quatro quadros

**Decisão:**
- Os campos de texto ricos (descrição da tarefa, briefing do cartão, comentários longos) passam a usar um **editor visual** (TipTap): quem escreve vê negrito, títulos, listas, lista de verificação, citação e link já formatados, sem ver símbolos. Barra com Título, Subtítulo, Negrito, Itálico, Riscado, Código, listas, citação, linha, Link (Ctrl+K), Desfazer e Refazer; contador de caracteres.
- O texto continua **gravado em Markdown leve**, como antes: os e-mails, a leitura (`RichText`) e o histórico não mudam, e o que já estava gravado abre formatado. Sem HTML gravado; link só http/https.
- O editor só avisa o formulário quando o texto muda de fato (abrir o cartão ou trocar o modo de leitura não sobrescreve os outros campos).
- **Configuração dos quadros** mostra os quatro (Comercial, Sucesso do Cliente, Produto e Marketing) para a diretoria, gerência, administrador ou gestão do próprio quadro (`GET /quadros/configuracao`, `canConfigureBoard`), mesmo com o submenu desligado (fica pronto para quando ligar, com selo "Submenu desligado"). Liderança e colaborador continuam sem configurar.
- Sem migração. Reverter: voltar o `RichText.tsx` e a tela de configuração; os textos gravados seguem válidos.

**Testes:** `apps/api/test/workBoards.test.ts` (configuração dos quatro quadros e permissão), `tests/e2e/cardWork.spec.ts` (editor visual: negrito, lista, link e o Markdown gravado), `tests/e2e/quadro-tarefas.spec.ts`.

## ADR-136 — Sprint com duração configurável: 7, 15 ou 30 dias

**Decisão:**
- Cada quadro (Comercial, Sucesso do Cliente, Produto e Marketing) escolhe em Configurações → Quadros de Tarefas a **duração da Sprint**: semanal (7), quinzenal (15) ou mensal (30 dias). Padrão: 7 nos departamentos; o Marketing continua em 15, como já trabalhava.
- Os períodos seguem blocos de N dias a partir de uma âncora gravada quando a duração muda (a segunda-feira desta semana, ou a próxima se esta já teve Sprint). Cada Sprint grava a sua duração (`work_sprints.period_days`): mudar a configuração não altera Sprint já planejada ou encerrada, e a mudança é recusada com Sprint em planejamento ou em andamento.
- Capacidade, Planejar Sprint, abertura, fura-fila, indicadores, visão da gerência, projetos por departamento e o pacto de compromisso usam o período inteiro (dias úteis de segunda a sexta, menos feriados, férias e ausências). Textos "semana" viraram "Sprint".
- Migração 0282 (não destrutiva). Reverter: `ALTER TABLE task_boards DROP COLUMN sprint_days, DROP COLUMN sprint_anchor; ALTER TABLE work_sprints DROP COLUMN period_days;`

**Testes:** `packages/domain/src/workBoards.test.ts` (períodos e capacidade), `apps/api/test/workBoards.test.ts` (configuração e período), suítes de Sprint, fura-fila, indicadores e projetos; `tests/e2e/sprint-semanal.spec.ts`, `fura-fila.spec.ts`, `quadro-tarefas.spec.ts`.

## ADR-137 — Os 70% de cada quadro: frente principal agrupada, saldo liberado e pacto no visual aprovado

**Decisão (Paulo, 29/12/2026):** o que conta nos 70% depende do quadro:
- **Comercial:** tarefas das oportunidades do CRM e dos contratos, um cartão por oportunidade ou contrato;
- **Sucesso do Cliente:** tarefas das contas gerenciadas (`cs_accounts` com CSM), um cartão por conta;
- **Marketing e Produto:** tarefas lançadas direto no quadro (sem oportunidade, contrato, conta de CS ou projeto), um cartão por responsável.

Regras:
- Tarefa da frente principal nasce na categoria dos 70% (a liderança ainda pode reclassificar, com justificativa, como antes).
- Planejamento novo: as tarefas da frente com prazo dentro da Sprint entram sozinhas; a liderança tira o que não couber.
- O saldo dos 70% (meta − frente principal) fica liberado para outras ações planejadas ("Incluir ação no saldo"). Se a frente passar dos 70%, o saldo fica negativo e abrir a Sprint pede justificativa.
- Capacidade por pessoa separada por origem (frente, saldo, 20% e 10%).
- Durante a Sprint, o quadro mostra no topo os cartões agrupados com o andamento. Tarefa da frente criada depois da abertura aparece no cartão com "Pedir fura-fila".
- A fotografia da Sprint grava a frente de cada tarefa. O pacto por e-mail segue o visual do mockup aprovado: capacidade líquida, os três blocos, a barra de ocupação dos 70%, cartões por origem, saldo, blocos de 20% e 10% e capacidade por pessoa por origem.
- Sem migração.

**Testes:** `packages/domain/src/workBoards.test.ts` (`taskFront`, `frontClusters`), `apps/api/test/workBoards.test.ts` (frente por quadro, entrada pelo prazo, saldo, conta gerenciada), `apps/api/test/workSprints.test.ts` (pacto), `tests/e2e/sprint-semanal.spec.ts`.

## ADR-138: Marketing on the same engine as the department boards

**Decision (Paulo: "Mesmo motor"):**
- Every Marketing card (`mkt_cards`) now has a task in the common engine (`activities`, `board_key = 'marketing'`), via `mkt_cards.activity_id`. Database triggers keep both sides in sync. Changing title, briefing, owner, watchers, due date, priority, checklist, column/status, 70/20/10 allocation or archiving on one side shows up on the other. A task created on the Marketing board gets its MKT card, with a code.
- Migration 0283 creates the task for every existing card, keeping creation and completion dates. No card is deleted. The fortnightly Sprint history (`mkt_sprints`) stays as it was.
- The **Marketing task board** (`/quadro/marketing`) uses the department engine: Sprint planning (7/15/30 days, 15 by default), capacity, 70/20/10 with the main front "launched on the board", fura-fila, indicators, managers' view and pact. Cards are no longer mirrored read-only: the tasks are native.
- The card screen (`/marketing/quadro`, now "Cartões e orçamento") keeps budget, gifts, verticals, requester, studio and SEO. The task drawer links to the MKT card. A fortnightly Sprint that is already open can still be closed there. New Sprints are planned on the task board.
- Marketing leadership (Campaigns access at team level or higher) leads the board even without teams configured.
- The Marketing pact in the common engine uses the Marketing template (accepts department and Marketing variables, including `{{investimento}}` and `{{prioridade_alta}}`).
- Revert: see the header of migration 0283 (drops the triggers and the column; tasks that were created remain).

**Tests:** `apps/api/test/marketingMotor.test.ts` (sync both ways, task → card, native board, main front), `apps/api/test/marketingBoard.test.ts`, `tests/e2e/marketingMotor.spec.ts`, `tests/e2e/marketingBoard.spec.ts`, `tests/e2e/mktPacto.spec.ts`.

## ADR-139 — Quadro do Marketing: pessoas e acesso pelo módulo, não pelo cargo

**Decisão (Paulo, 30/12/2026):** "As pessoas do marketing devem ser definidas nos usuários liberados no módulo. Não importa se é gerente ou diretor, só acessa o quadro se tiver permissão de acesso ao módulo."
- As pessoas do quadro do Marketing (capacidade, responsáveis, Planejar Sprint) são os usuários liberados no módulo Marketing (`usersWithModule`: módulo ligado e liberado + nível em Campanhas). Não há equipes a escolher na configuração do Marketing; a tela lista quem está liberado.
- Papel no quadro pelo nível em Campanhas: total = gestão; equipe = liderança; próprio = colaborador.
- Diretoria, gerência e administrador sem o módulo não abrem, não configuram e não veem o quadro do Marketing na configuração. Com o módulo, configura quem tem gestão total ou perfil de diretoria/gerência.
- Responsável de tarefa do Marketing precisa estar liberado no módulo (como os observadores). Tarefa enviada de outro time ao Marketing vai para a liderança liberada no módulo.
- O pacto do Marketing (motor comum e quadro antigo) só vai para quem está liberado no módulo; diretor ou gerente com o módulo continua recebendo.

**Testes:** `apps/api/test/marketingMotor.test.ts` (pessoas = liberados; gerente bloqueado no módulo sem acesso, sem configuração e sem ser responsável).

## ADR-140 — Pessoas de cada quadro escolhidas entre os liberados no módulo

**Decisão (Paulo, 30/12/2026):** "não tem que ser fixo, eu preciso conseguir mudar e inserir as pessoas nos quadros, de acordo com a liberação do módulo".
- Configurações → Quadros de Tarefas → **Pessoas do quadro**: em cada quadro (Comercial, Sucesso do Cliente, Produto e Marketing), a gestão marca quem faz parte, entre os usuários liberados no módulo do quadro. Quem não está liberado não aparece e a API recusa.
- Sem escolha (automático): Marketing = todos os liberados no módulo; departamentos = as pessoas das equipes marcadas. "Voltar ao automático" desfaz a escolha.
- Com escolha, a lista vale para a capacidade, os responsáveis, o Planejar Sprint e para decidir de que quadro é a tarefa de cada pessoa. Quem perder a liberação no módulo sai do quadro sozinho.
- Migração 0284 (`task_boards.member_ids`, não destrutiva). Reverter: `ALTER TABLE task_boards DROP COLUMN member_ids;`

**Testes:** `apps/api/test/marketingMotor.test.ts` (escolher, recusar quem não é liberado, voltar ao automático), `tests/e2e/marketingMotor.spec.ts`.

## ADR-141 — Matriz de acesso permite dar ou retirar o acesso

**Decisão (Paulo, 30/12/2026):** "Essa matriz de acesso deve me permitir dar ou retirar permissão."
- Em Módulos e liberação → Matriz de acesso (por pessoa ou por equipe), clicar numa célula abre o detalhe com **Mudar acesso**: "Liberar <módulo>", "Retirar acesso (bloquear)" e "Desfazer a regra".
- Usa os mesmos diálogos e a mesma API da aba Liberações e bloqueios: impacto antes de gravar, motivo obrigatório (mínimo de 10 caracteres), validade opcional e auditoria. Nenhuma concessão automática.
- Integral ou parcial continua vindo do nível do perfil (Perfis e permissões) e das funcionalidades ligadas no módulo; a célula explica isso quando está parcial.

**Testes:** `tests/e2e/modules.spec.ts` (da célula ao diálogo, já com a pessoa e a regra).

## ADR-142 — Acesso por pessoa, item por item

**Decisão (Paulo, 30/12/2026):** "Quero liberar no detalhe, item por item."
- No detalhe da célula da Matriz de acesso (por pessoa), cada funcionalidade ganha **Liberar** (com nível: próprio, equipe ou total), **Fechar** e **Desfazer**, só para aquela pessoa. Motivo obrigatório, validade opcional e auditoria (`user.feature_access`, `user.feature_access_revoked`). Só quem administra (Configurações total).
- **Liberar um item não abre os vizinhos.** O nível do módulo técnico que abre o item sobe só para a pessoa; os outros itens que só abririam por causa dessa elevação ficam fechados para ela, a menos que também sejam liberados. Exemplo: liberar o Quadro de tarefas do Marketing para quem não tem Campanhas no perfil não abre Campanhas, Tráfego, Estúdio nem Inteligência Digital.
- **Fechar** tira o item só da pessoa, mesmo com nível no perfil. A API recusa com "fechada para você" (cada rota já confere a funcionalidade).
- Item **desligado na empresa** continua dependendo da chave da empresa; o módulo continua precisando estar liberado para a pessoa.
- Uma decisão só: sessão (`resolveAuth`), matriz e prévia (`authOf`) e quem pode entrar nos quadros (`usersWithModuleLevel`) aplicam o mesmo ajuste (`applyFeatureOverrides`).
- Migração 0285 (`user_feature_access`). Reverter: `DROP TABLE user_feature_access;`

**Testes:** `packages/domain/src/featureOverrides.test.ts`, `apps/api/test/modules.test.ts` (liberar só o Quadro, vizinho fechado, fechar com motivo certo, desfazer, sem permissão), `tests/e2e/modules.spec.ts`.

## ADR-143 — Exclusão definitiva de contrato

**Decisão (Paulo, 30/12/2026):** "Me dê a opção de excluir contrato." Respostas: exclusão **definitiva**, de **qualquer contrato**, por quem tem a ação sensível **"Arquivar e excluir registros"**.
- Botão "Excluir contrato" no detalhe do contrato. Confirmação: digitar o código (CT-n) e o motivo (mínimo de 10 caracteres). Não dá para desfazer.
- Apaga o contrato e tudo o que pertence a ele, seguindo as chaves estrangeiras (`isp_purge_where`, migração 0286): itens, medições, faturamento, documentos (os arquivos ficam no banco e saem junto), versões, eventos, livros, processos, SLAs, aditivos, ofícios, vínculos com ERP, GLPI e atas. Os livros imutáveis só podem ser apagados dentro desta operação (`isp.allow_purge`, o mesmo mecanismo do Limpar base); fora dela continuam bloqueados.
- Ficam, só sem o vínculo: cliente, oportunidades, projetos, conversas de e-mail, visitas do Sucesso do Cliente e registros de outras áreas com ligação opcional. E-mails enviados (`email_messages`, imutáveis) ficam intactos, com a referência ao contrato excluído (correção de 30/12: a primeira versão tentava alterá-los e a exclusão era recusada com "Referência ou valor não permitido"). As tarefas só do contrato vão para a lixeira de tarefas; as que também são de oportunidade, cliente ou projeto ficam.
- A auditoria (`contract.deleted`) guarda código, motivo, etapa, cliente, oportunidade, a última versão (número, objeto, valores, vigência) e quanto foi apagado.
- Reverter a função: `DROP FUNCTION isp_purge_where(regclass, text, int);` (contratos já excluídos não voltam).

**Testes:** `apps/api/test/contractDelete.test.ts`, `tests/e2e/contractDelete.spec.ts`; ensaio da exclusão em todos os contratos da base de teste, desfeito ao fim.

## ADR-144 — Validar contrato sem saldo e sem empenhos (importação inicial)

**Decisão (Paulo, 30/12/2026):** "Preciso conseguir lançar e validar o contrato mesmo sem os empenhos lançados; isso será útil para a primeira importação dos dados no sistema."
- O saldo de contrato por medição deixa de bloquear a validação. A janela de validação traz o campo opcional **"Saldo do contrato: crédito inicial"**, já preenchido com o valor global: confirmado, entra no extrato como um crédito comum (com evento no histórico); em branco, fica para lançar depois em Execução → Extrato.
- Notas de empenho nunca bloquearam o cadastro nem a validação; agora a validação devolve **"Para lançar depois"** com o que falta (saldo, notas de empenho), sem impedir.
- A mensagem de pendência da validação sai uma vez só, sem repetir cada item (antes: "saldo do contrato (medição). saldo do contrato (medição)").

**Testes:** `apps/api/test/contracts2.test.ts` (importação inicial: medição sem saldo valida com pendência; crédito na validação vai ao extrato).

## ADR-145 — Central de notificações em Configurações

**Decisão (Paulo, 30/12/2026):** "Quero uma central de notificação em Configurações. Quero ver nessa central todas as notificações do sistema, em todos os canais, e nela preciso fazer gestão dessas notificações: ligar e desligar, incluir e excluir, programar e desprogramar e ver estatística."
- **Catálogo** (`packages/domain/src/notificationCenter.ts`): cada aviso tem uma chave — sino `<módulo>.<evento>` (famílias com `*`, ex.: `contratos.alerta_*`), e-mail `email.<tipo>` e WhatsApp `whatsapp.<origem>` —, área, canal, tipo (quando acontece, rotina, transacional) e se é obrigatório. O que aparece nos registros e não está no catálogo também é listado ("encontrado nos registros").
- **Regras** (`notification_rules`): ligado/desligado, pausado até uma data e dias da semana em que pode sair. Sem regra = normal; voltar ao normal apaga a regra. Obrigatórios (redefinição de senha, envios de teste, comunicado urgente, moderação, feedback) não desligam.
- **Portão único** `isp_notification_gate(tenant, chave)`: regra exata vence a de família; barrado conta em `notification_suppressions` (estatística "barradas"). Pontos de controle: gatilho BEFORE INSERT em `user_notifications` (sino, e os canais que partem dele); `sendEmail` pelo tipo (grava "ignorado" com o motivo); cada ponto de envio de WhatsApp pela origem.
- **Personalizadas** (`notification_custom` e `notification_custom_runs`): título, mensagem, link, canais, público (todos, pessoas ou setores) e programação (uma vez, diária, semanal, mensal) no fuso da empresa. Criar, editar, programar/desprogramar, enviar agora e excluir (os avisos já enviados ficam no histórico). Agendador `GET /api/v1/cron/notifications` a cada 5 min (timer `revops-notificacoes` no `instalar-revops.sh`), com reserva da execução para não enviar duas vezes.
- **Estatística e histórico:** por dia e canal, leitura do sino, falhas, barradas, os que mais saíram e por área; histórico dos três canais com o resultado de cada envio.
- Acesso: Configurações (Total). Toda mudança vai para a auditoria (`notification.*`).

**Testes:** `apps/api/test/notificationCenter.test.ts`, `tests/e2e/notificationCenter.spec.ts`.

## ADR-146 — Pesquisa como página isolada, link universal por conta, exclusão de conta e carteira vitalícia

**Pedido (Paulo, 30/12/2026):** excluir contas; carteira do Sucesso do Cliente sem período (vitalícia) e sem as seções Cobertura e Gestão; pesquisa de satisfação como página no estilo do grupobkt.com.br, com versão de vídeo de convite e botão "Responder pesquisa", enviada por WhatsApp ou e-mail, isolada do resto do sistema; pesquisa rastreada na conta com link único; link universal com contas vinculadas, também rastreado.

**Exclusão de conta.** `POST /contacts/:id/excluir` (perfil com "arquivar"), digitando o nome da conta e o motivo. Antes, `GET /contacts/:id/exclusao` mostra o que sai junto. Usa `isp_purge_where` (ADR-143): oportunidades, pessoas, pesquisas, Sucesso do Cliente e ABM da conta saem; atividades só da conta vão para a lixeira; e-mails enviados ficam. Contratos impedem: excluir antes, pelo detalhe de cada um. Retrato na auditoria (`contact.deleted`). Ensaio em todas as 599 contas sem contrato da base de teste, desfeito.

**Sucesso do Cliente.** Abas Cobertura e Gestão retiradas; a carteira não tem mais filtro de período nem o quadro "Cobertura do período". "Meu trabalho" mostra o mês corrente.

**Página da pesquisa.** `surveys.landing` (migração 0288): versão "formulário" ou "vídeo de convite" (YouTube ou Vimeo, incorporados sem cookies), chamada, texto, botão e até 3 reforços. A página (`apps/web/src/survey-portal/SurveyLanding.tsx`) é um módulo próprio: não importa a camada de API, a sessão nem componentes internos; só chama as rotas públicas da pesquisa, sem cookie. No portal externo, o gateway libera só `/public/survey/:token` e `/public/survey-link/:slug(/:key)`; o CSP do portal ganha `frame-src` apenas para `www.youtube-nocookie.com` e `player.vimeo.com` (aplicado pelo `instalar-revops.sh atualizar`, com cópia de segurança e volta se o nginx recusar).

**Rastreio por conta.** Convite pessoal continua com link único por conta (e pessoa, se houver), agora também por WhatsApp (Z-API da empresa, item `whatsapp.pesquisa` na Central de notificações) ou pelo botão "Abrir no WhatsApp" com a mensagem pronta. **Link universal** (`survey_links`): um endereço para várias contas; cada conta vinculada (`survey_link_accounts`) tem a própria variação `/u/<link>/<conta>`, com aberturas e respostas contadas na conta; cada resposta vira um convite já respondido da conta (`survey_invites.link_id`), então NPS, satisfação e acompanhamento seguem o fluxo de sempre. O endereço geral `/u/<link>` (pode ser desligado) pede nome, empresa e CNPJ: casa pelo CNPJ ou pelo nome com as contas vinculadas; sem casamento, fica em `survey_link_unmatched` para vincular a uma conta (que entra no link) ou descartar com motivo. A resposta pública é a mesma com ou sem casamento, para não revelar quais empresas estão vinculadas. Taxa de resposta conta só os convites pessoais.

**Testes:** `apps/api/test/surveyLinks.test.ts`, `packages/domain/src/surveyLanding.test.ts`, `deploy/vm/portal-gateway.test.mjs`, `tests/e2e/surveyLanding.spec.ts`, ajustes em `tests/e2e/cs.spec.ts` e `csPainelGlpi.spec.ts`.

## ADR-147 — Marketing num quadro só, assinatura no pacto, aviso de pessoas e esforço restante no cartão

**Pedido (Paulo, 30/12/2026):** unificar "Quadro de tarefas" e "Cartões e orçamento" (o principal é o quadro de tarefas); o e-mail do pacto precisa ter a assinatura em imagem no rodapé; o aviso "Este quadro ainda não tem equipes" aparecia com as pessoas já no quadro; mostrar o esforço restante no cartão.

- **Unificação.** A tela "Cartões e orçamento" saiu do menu. O que só o cartão do Marketing tinha aparece na própria tarefa, na seção "Marketing" (MKT-n): verticais, etiquetas (com "gerenciar"), quem pediu, orçamento (centro de custo, item aprovado, valor), brindes, relacionados e histórico. O quadro do Marketing ganhou o botão "Etiquetas" e as abas Aprovações e Calendário do estúdio. `/marketing/quadro` virou redirecionamento: com `?tarefa=<cartão>`, abre a tarefa no quadro (`/quadro/marketing?tarefa=<tarefa>`), para os links antigos (e-mails, SEO, reputação, avisos) continuarem funcionando. Migração 0289 move evidências, vínculos e setores marcados do cartão para a tarefa (o checklist já era sincronizado pela 0283). As rotas do cartão continuam (a seção usa o mesmo PATCH).
- **Assinatura no pacto.** `sprint_pact_signatures` (0289): imagem PNG/JPG até 1 MB e largura (80 a 600 px) por quadro, enviada no editor do modelo do pacto ("Assinatura no rodapé"). Vai logo depois do encerramento: embutida (cid) no envio e em `data:` na prévia. Sem imagem do quadro, vale a imagem da assinatura de e-mail de quem envia.
- **Aviso de pessoas.** O quadro devolve `memberCount` (pessoas escolhidas ou, no Marketing, os liberados no módulo); o aviso só aparece sem equipe e sem pessoa, com o texto "ainda não tem pessoas".
- **Esforço restante.** O cartão mostra "Restam 1h30" (o estimado no título) ou "Sem esforço"; cada coluna, exceto Concluído, soma as horas restantes.

**Testes:** `apps/api/test/pactSignature.test.ts`, `tests/e2e/marketingBoard.spec.ts` (reescrito), ajustes em `cardWork.spec.ts` e `marketingMotor.spec.ts`; `mktPacto.spec.ts` saiu (era o pacto da Sprint quinzenal da tela antiga).

## ADR-148 — RevOps Gestão no celular (PWA na mesma aplicação)

**Pedido (Paulo, 31/12/2026, documento "RevOps Gestão Mobile"):** uma visão de bolso para Gestão, Direção e Administração, instalável no Android e no iPhone, com Hoje, Resultados, Setores, Chamados e Decisões, sem alterar produção nesta fase (PR revisável).

- **Forma.** PWA na mesma SPA e no mesmo domínio, rota `/gestao-mobile/` com casca própria (fora do menu lateral). Manifest, ícones, tela offline e service worker em `apps/web/public/gestao-mobile/`; escopo e `start_url` = `/gestao-mobile/`. O link do manifest só é injetado nessa rota, então o RevOps completo não vira app.
- **Quem entra.** Lista fechada `MOBILE_PROFILES` = gerencia, diretoria, administrador (`packages/domain/src/gestaoMobile.ts`), mais a funcionalidade `gestao_time.mobile` ligada. Fail-closed e conferido no servidor a cada requisição (`/gestao-mobile/bootstrap` e as rotas do chamado devolvem 403 genérico). O `/me` diz só `mobile.eligible`, para mostrar ou não "Instalar RevOps Gestão" (menu da conta) e "Acessar no celular" (Início).
- **Desligar.** Governança → Módulos → Gestão de times → desligar "RevOps Gestão no celular": vale na próxima requisição, sem mexer em perfis; o app instalado mostra "Acesso restrito".
- **Dados.** As abas leem as rotas que já existem (`/home`, `/performance/goals`, `/intelligence/business-health`, `/quadros/visao-geral`, `/dados-planejados`, `/approvals`, `/interventions`), cada uma com o seu RBAC. 403 vira "fora do seu acesso"; erro vira "indisponível"; fila do GLPI parada ou com erro vira "desatualizado"; integração desligada vira "indisponível" — nunca zero. Forecast aparece como "Não disponível" (não existe previsão consolidada aprovada).
- **Chamados.** Recebidos e Requisitados separados. Detalhe em `GET /gestao-mobile/chamados/:id`: mesma visibilidade da fila (404 igual para inexistente e não visível), linha do tempo lida agora no GLPI pela API, nota privada só para a equipe que executa (pessoa ou grupo do GLPI). Resposta em `POST …/acompanhamentos` com `idempotencyKey`: reserva em `mobile_glpi_actions` (0290, sem o texto), envia, relê a linha do tempo e só então diz "confirmado"; erro 4xx do GLPI = "falhou", timeout = "incerto" (o mesmo texto reenviado não duplica). Auditoria `glpi.queue_followup` com `via: gestao-mobile`, sem o texto. Assumir, encaminhar, mudar status e aprovar ficam no GLPI (link), porque a identidade da aprovação é conferida lá.
- **Decisões.** Aprovações comerciais abrem a análise econômica existente (onde a decisão registra alçada, mudanças desde o pedido e auditoria); intervenções em metas aparecem com prazo e escalada e abrem o acompanhamento.
- **Service worker.** Só arquivos públicos da casca (offline, ícone, manifest). Ignora `/api/`, outra origem e tudo que não for GET; navegação vai à rede, com a tela offline como reserva. Nada de fila de mutações, cache de API ou de HTML pessoal. Versão nova = aviso "Nova versão disponível" (não troca com texto em edição). Logout já limpa o cache do React Query.
- **Nginx.** `sw.js` e `manifest.webmanifest` com `no-cache` e tipo `application/manifest+json` (no `instalar-revops.sh`, aplicado na atualização).
- **Nível de serviço por coorte (proposta).** `cohortServiceLevel` no domínio, com o caso do documento em teste (1 no prazo, 1 fora, 1 aberto vencido, 1 aberto no prazo → 1/3). Não substitui o NS atual da tela: depende de validação da Gestão.
- **Fora deste lançamento:** push, offline pleno, IA.

**Testes:** `packages/domain/src/gestaoMobile.test.ts`, `apps/api/test/gestaoMobile.test.ts` (GLPI simulado), `tests/e2e/gestaoMobile.spec.ts` (320/375/390/430 px, manifest e SW, perfil barrado). **Não verificado:** iPhone e Android reais, VM, GLPI real. Detalhes em `docs/GESTAO_MOBILE.md`.

## ADR-149 — Quanto um chamado ou uma tarefa vale para a BK (vínculo com oportunidade)

**Pedido (Paulo, 31/12/2026):** vincular um chamado a uma oportunidade para ver, internamente, quanto um chamado ou uma atividade está valendo para a BK, na web e no celular.

- **Chamado do GLPI (fila dos Dados Planejados).** `glpi_ticket_opportunities` (0291), chave = número do chamado no GLPI (estável na sincronização), várias oportunidades por chamado (até 20). Rotas `GET/POST /chamados-fila/:id/oportunidades` e `DELETE …/:opportunityId`. Pode vincular e desvincular quem vê o chamado (mesma regra da fila) **e** a oportunidade (mesma regra da lista de oportunidades). Interno: nada vai ao GLPI. Auditoria `glpi.ticket_opportunity_link/unlink`.
- **Tarefa.** Já tinha `opportunity_id`; o detalhe ganhou `deal` e a seção "Quanto vale para a BK" com "Vincular/Trocar oportunidade". Vincular oportunidade que a pessoa não vê é recusado (422); manter o vínculo atual não pede nada.
- **Valor.** "Em jogo" = soma do valor das oportunidades vinculadas que não foram perdidas; etapa pelo nome do funil. Oportunidades fora do acesso viram só "+N fora do seu acesso" (sem título nem valor) e não somam. Sem "ver financeiro", o valor sai oculto pela redação global (nunca vira zero).
- **Onde aparece.** Dados Planejados: etiqueta "vale R$ …" na linha e botão "Vincular oportunidade". Tarefa: seção no detalhe. Oportunidade: "Chamados do GLPI vinculados". Celular: etiqueta na lista de chamados, card "Quanto vale para a BK" no chamado e o valor no impacto das exceções do Hoje.

**Testes:** `apps/api/test/ticketDeals.test.ts`, `tests/e2e/taskDeal.spec.ts`, caso novo em `tests/e2e/gestaoMobile.spec.ts`.

## ADR-150 — CRM, cartões, proposta, Dados Planejados e gamificação (pedidos do Paulo, 01/01/2027)

- **Tipos de venda:** além de Licitação, Adesão à Ata, Consumo de Contrato e Venda Consultiva, agora Cortesia, Permuta, Upgrade e Downgrade (`SALE_TYPE_KEYS`).
- **Etapas por tipo de venda:** `pipeline_stages.sale_kinds` (0292). Vazio = todos. A migração marca as etapas com "Licitação" no nome só para licitação e as com "Sucesso" para licitação, adesão e venda consultiva (fora consumo, upgrade, downgrade, permuta e cortesia). O servidor recusa mover para etapa fora do tipo; as telas só oferecem as etapas do tipo. Ajuste em Configurações → Jornadas → Etapas.
- **Consumo de contrato sem formulário próprio:** a seção "Informações de Consumo de Contrato" saiu (`fieldsForSaleKind`); o consumo vem dos itens do contrato.
- **Motivos de perda cadastráveis:** `loss_reasons` (lista inicial = os sete de antes, mesmas chaves). Configurações → Motivos de perda. Em uso, excluir só desativa (histórico e relatórios mantêm o rótulo). Motivo fora da lista ou desativado é recusado.
- **Canais de entrada:** incluir e excluir (exclusão lógica, `lead_sources.deleted_at`; cadastrar o mesmo nome de novo restaura). Atalho "Incluir ou excluir canais" no formulário para a administração.
- **Campanha:** saiu do formulário do CRM (o dado antigo continua no banco).
- **Cartões:** rodapé do cartão quebra em linhas (nada vaza do frame); matriz RACI saiu do cartão (vínculo existente fica salvo); checklist em leitura com botão Editar por item e Salvar/Cancelar.
- **Proposta:** número do item editável (grava `item_code`, sai na proposta e casa com o nº do item do contrato no consumo, para baixar do saldo empenhado) e medidas próprias (`item_units`, ex.: UST; Configurações → Medidas ou "+ Nova medida" na linha).
- **Dados Planejados:** a lista mostra só menção sem resposta e aprovação aguardando em chamado aberto; respondidas continuam na contagem do período.
- **Cursos e livros:** envio sempre disponível (mesmo sem pontos na regra), livro lido (autor, páginas, arquivo opcional) e campo obrigatório "como o conteúdo soma às suas funções ou habilidades para o negócio", mostrado a quem valida. Livro não soma pontos de certificado.
- **Gamificação:** por jornada, pontos do ganho por tipo de venda (`wonBySaleKind`; 0 = não pontua) e divisão fixa opcional (`winOwnerShareBp`): a parte do vendedor e o resto, por igual, entre quem concluiu tarefas da jornada na oportunidade (ex.: 30 pts, 70% → 21 + 9 divididos). Sem divisão fixa, segue a proporção dos pontos das tarefas.
- **Apresentação da gamificação:** `/playbooks/apresentacao-gamificacao`, 7 slides animados e interativos (simulador de tipo de venda, divisão da venda, curso, meta), lendo a regra aprovada. Botão "Apresentação" na Gamificação e nos blocos de gamificação dos playbooks.

**Testes:** `apps/api/test/crmLists.test.ts`, `certificates.test.ts`, `plannedData.test.ts`, `packages/domain/src/scoreJourneys.test.ts`, `DealProducts.test.tsx`, `tests/e2e/crmCartoesGamificacao.spec.ts`; `crm.spec.ts` ajustado (oito tipos; público/privado obrigatório na abertura).

## ADR-151 — Numeração sequencial da proposta e tela de aprovação repaginada (pedidos do Paulo, 01/01/2027)

**Contexto:** a numeração por data (PC AAMMDD) não segue a sequência que a BK já usa nas propostas, e a tela de aprovação misturava números indisponíveis (total pago, mensalidades pagas), a viabilidade em negociações de consumo de contrato e um impacto financeiro único, sem a proposta à vista.

**Decisão:**
- **Numeração por modelo:** em Configurações → Modelos de proposta, o modelo pode ligar a numeração sequencial informando a última proposta gerada (com prefixo e zeros à esquerda opcionais). A próxima proposta gerada pelo modelo recebe `última + 1`. Migração `0293_proposal_sequence` (`proposal_templates.seq_last/seq_prefix/seq_digits` e `proposal_number_reservations`).
- **Só vale aprovada:** o número nasce **reservado**. Aprovação do pedido (ou venda fechada) **confirma**; reprovação (ou negociação perdida) **libera**: sai da oportunidade e volta para a fila. A próxima proposta usa primeiro o menor número da fila. Pedir correção mantém a reserva. Tudo sob o mesmo advisory lock da numeração. Modelo sem numeração ligada segue PC AAMMDD. Rotas `GET/PUT /admin/proposal-templates/:id/numeracao` (Configurações, total).
- **Botão "Pedir aprovação"** logo após "Gerar proposta" na oportunidade.
- **Tela de aprovação:** cabeçalho com o pedido (tipo, valor, desconto, alçada), índice das seções, **Impacto financeiro em três partes** — incremento de venda (itens pontuais + ativação), consumo de contrato (debita o empenhado, não é venda nova) e recorrente (mensal e na vigência) — e **a proposta na tela** (última proposta anexada, páginas desenhadas com pdf.js a partir do anexo; Abrir e Baixar). A CSP do portal não permite iframe, por isso o PDF é desenhado em canvas.
- **Removidos:** "Total histórico pago", "Total efetivamente pago" e "Mensalidades pagas"; a pendência "Viabilidade econômica incompleta" saiu do parecer; em **consumo de contrato** a viabilidade econômica não aparece (`showViability: false`).

**Testes:** `apps/api/test/proposalSequence.test.ts` (reserva, fila, confirmação, perda, rota e campos da análise); `tests/e2e/approvals.spec.ts` (tela repaginada).

## ADR-152 — Tirar pessoas inscritas das trilhas da Academia (pedido do Paulo, 02/01/2027)

**Contexto:** não havia como desfazer uma inscrição ou atribuição de trilha.

**Decisão:** em Academia → Acompanhamento, na lista de pessoas da trilha, marca-se quem sai (ou todas) e "Tirar da trilha", com motivo obrigatório. Rota `POST /academia/trilhas/:id/desinscrever` com a mesma regra de quem atribui: quem edita a trilha, ou a liderança só para as pessoas dos times que lidera.
- **Quem já concluiu não sai:** a conclusão e o certificado são histórico.
- A inscrição é removida, mas as aulas assistidas e as tentativas da prova ficam guardadas; se a pessoa voltar, continua de onde parou.
- Fica no histórico da trilha ("Tirou pessoas da trilha" + motivo) e na auditoria.
- Trilha obrigatória: a inscrição automática só acontece ao publicar uma nova versão; nessa hora quem é do público volta a receber a trilha.

**Testes:** `apps/api/test/academy.test.ts`, `tests/e2e/academia.spec.ts`.

## ADR-153 — Modelos de proposta: excluir, alinhamento único, cidade Aracaju, dados bancários e assinatura no modelo (pedido do Paulo, 02/01/2027)

**Decisão:**
- **Excluir modelo** (Configurações → Modelos de proposta, lixeira no cartão, com confirmação). Páginas e numeração vão junto; propostas já geradas ficam nas oportunidades; filial que usava como padrão fica sem padrão. `DELETE /admin/proposal-templates/:id`.
- **Alinhamento único:** um só controle "Alinhamento de toda a proposta" (Justificado ou À esquerda) vale para serviços, textos, colunas e notas; o alinhamento por bloco saiu. Títulos, textos, colunas e tabela começam na mesma margem (o recuo sob o título numerado saiu). O bloco de local, data e assinatura continua centralizado.
- **Cidade sempre Aracaju** (`PROPOSAL_CITY`): `{{cidade}}`, `{{data_local}}` e local da assinatura, qualquer que seja a filial.
- **Dados da empresa e bancários no modelo** (`proposal_templates.company_data`): cada campo preenchido sobrepõe o da filial. **Assinatura no modelo** (`signature_data`, PNG sem fundo) vale antes da do assinante da filial. Modelo novo herda os dados e a assinatura do último configurado.
- Migração `0294_proposal_company_signature`: para a BKT (tenant BKT* ou filial com CNPJ 18.929.415/0001-00) preenche os modelos de proposta ainda sem dados com razão social, CNPJ, IE, endereço, CEP, telefone, e-mail, Banco Santander (033), agência 4505, conta corrente 13006722-5, e a assinatura do Diretor Executivo com o fundo removido. Nada configurado é sobrescrito.

**Testes:** `apps/api/test/proposalTemplateCompany.test.ts`, `tests/e2e/proposalBody.spec.ts`.

## ADR-154 — Coleta da newsletter, do formulário do WordPress e do conteúdo do site (pedido do Paulo, 02/01/2027)

**Problema:** a newsletter não coletava leitura, cliques, confirmações nem inscrições do site, o formulário do WordPress não virava lead e o conteúdo do site não aparecia.
**Causas encontradas:**
1. Na VM, só o portal externo (clientes.bktele.com.br) é alcançado pela internet, e o gateway dele liberava apenas pesquisa, kickoff, jornadas, avisos, apresentação e arquivos. Pixel, clique, confirmação, saída e inscrição da newsletter e o webhook do formulário do site não passavam. Os e-mails e o endereço mostrado para o WordPress usavam o endereço interno do RevOps (revops.bktele.com.br), que a internet não abre.
2. O webhook do formulário só aceitava JSON. Elementor e Contact Form 7 mandam urlencoded ou multipart, com nomes como `form_fields[email]`, `your-email` ou o rótulo do campo ("E-mail", "Seu nome").
3. A leitura do WordPress não seguia o redirecionamento (sem www → www), não mandava User-Agent (firewalls recusam), não tinha a alternativa `?rest_route=`, procurava os cases só em `bkt_case` e deixava os títulos com entidades HTML (`&#8211;`). O teste dizia só "não respondeu".

**Decisão:**
- Gateway e servidor liberam só as rotas da newsletter (`/public/news/...`, `/hooks/news/...`) e `/hooks/site/:token`. Nessas rotas o gateway aceita formulário de outro domínio (JSON, urlencoded, multipart; arquivos ignorados), repassa o User-Agent (robô de e-mail não conta como leitura), devolve o redirecionamento do clique só para https e mantém a política de segurança das páginas da newsletter. Essas rotas também respondem pela rede interna. As outras rotas de integração continuam fechadas para a internet.
- Links da newsletter, o endereço de inscrição pelo site e o webhook do formulário mostrado em Integrações passam a usar o endereço do portal, quando existe (`internetUrl`).
- `formFields.ts`: um leitor único dos formulários (Elementor simples e avançado, CF7, WPForms, formulário próprio), que acha nome, e-mail, telefone, mensagem, empresa etc. pelo nome ou pelo rótulo. Se nenhum campo tiver nome de e-mail, usa o único valor com cara de e-mail. Formulário sem contato é recusado e o motivo fica no registro, com os campos recebidos.
- Leitura do WordPress: segue redirecionamentos só entre os domínios da BKT, manda User-Agent, tenta `?rest_route=`, descobre o endereço REST dos cases, decodifica os títulos e mostra o erro exato no teste ("acesso negado (403)…", "sem conexão… (ENOTFOUND)").

**Para valer na VM:** atualizar o RevOps e rodar de novo `sudo bash /opt/revops/deploy/vm/ativar-portal.sh clientes.bktele.com.br` (instala o novo gateway e o `location /api/v1/hooks/` no nginx do portal). Depois disso, o WordPress usa o novo endereço do webhook mostrado em Integrações › Formulário do site e na newsletter.
