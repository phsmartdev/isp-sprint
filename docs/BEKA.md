# Béka — agente de licitações (ADR-099)

A Béka é a agente de IA da BK no RevOps. Ela atua **somente** em oportunidades cujo *Tipo de venda* é **Licitação**.

## 1. Diagnóstico do que existia e foi reaproveitado

| Necessidade | O que já existia | Uso na Béka |
|---|---|---|
| Saber se é licitação | `opportunities.sale_kind` = `licitacao` (Licitação, Adesão à Ata, Consumo de Contrato, Venda Consultiva) | Regra única `bekaEligible`, checada no servidor antes de qualquer gasto. B2G sem licitação fica de fora. |
| Configuração de IA | Módulo **API e IA** (MCP: a IA do usuário acessa o RevOps) | Nova aba **Béka** no mesmo módulo, sem menu novo. |
| Segredos | Integrações com segredo cifrado (`integrations`) | Tipos `openai` e `anthropic`: a chave nunca volta para a tela. |
| Histórico da oportunidade | `opportunity_events` | Fase 6: resumo "Béka — Análise inicial da oportunidade". |
| Tarefas e checklist | `activities` (com `checklist`) e Quadro de Tarefas | Fase 6, com idempotência. |
| Fila | `automation_queue` (com dedupe) e rotina diária | Fases 4 a 6: eventos agrupados. |
| Permissões | Perfis por módulo e nível | Administração da Béka = Configurações · Total. |
| Integração com OpenAI ou Anthropic no servidor | **Não existia** | Criada sem SDK (`services/ai/llm.ts`). |
| Google Drive | **Não existia** | Fase 5. |
| OCR | **Não existia** (só pdf.js no navegador) | Fase 4. |

Mudança de decisão: o ADR-094 dizia que o RevOps não envia documentos a provedores de IA. Para licitações, a Béka passa a enviar, sempre com limite de gasto, cache e registro de cada chamada.

## 2. Arquitetura

A Béka é **uma única agente**. As Skills são as competências dela. GPT e Claude são os motores. O RevOps cuida da execução, da memória e da governança.

| Papel | Onde está | Situação |
|---|---|---|
| Identidade e limites | `services/beka/engine.ts` (`BEKA_IDENTITY`) | ✅ |
| Escopo (só licitação) | `bekaEligible` e `assertBekaOpportunity`, chamados antes de qualquer chamada de IA | ✅ |
| Roteador de modelos e governança de custo | `services/ai/router.ts` | ✅ |
| Cliente dos provedores | `services/ai/llm.ts` (OpenAI `/v1/chat/completions` com JSON; Anthropic `/v1/messages`) | ✅ |
| Biblioteca de Skills | `services/beka/skills.ts` | ✅ |
| Carregamento progressivo | Só o SKILL.md da Skill escolhida e só as referências pedidas | ✅ (no teste) |
| Ferramentas (Tool Registry) | `BEKA_TOOLS` (catálogo e autorização por Skill) | ✅ catálogo; a execução entra nas Fases 3 a 6 |
| Documentos, memória, eventos e regras do playbook | — | Fases 3 a 6 |

O roteador trata cada chamada nesta ordem:
1. Consulta o cache; se achar, não gasta nada.
2. Escolhe o modelo: preferência da Skill, depois regra da atividade, depois o padrão da classe.
3. Reserva o orçamento sob trava (`pg_advisory_xact_lock`).
4. Chama o provedor, com retentativas limitadas e backoff.
5. Se falhar, tenta o fallback no outro provedor.
6. Valida o JSON da resposta.
7. Registra o consumo e guarda no cache.

Detalhes do roteamento e dos limites:
- **Padrão por classe:** GPT econômico para extração, classificação e resumos; Claude avançado para cláusulas, comparações e avaliações técnicas. Tudo pode ser trocado por regra.
- **Nomes e preços:** nenhum nome de modelo fica no código. Os preços são versionados, em US$ por 1 milhão de tokens, e o custo é convertido para R$ pelo câmbio configurado.
- **Limites:** orçamento mensal, por provedor, por oportunidade, por execução, tokens por execução e alerta.
- **Ao atingir um limite:** só a chamada de IA para (status `bloqueado`); o resto da Béka continua.

Proteção contra prompt injection:
- A hierarquia de autoridade fica fixa no início do prompt.
- O conteúdo de documento vai entre `<documento>` e `</documento>`, e qualquer tentativa de fechar essa marcação dentro do próprio documento é neutralizada.
- A resposta só é aceita em JSON válido, e nenhum comando retornado pelo modelo é executado.

## 3. Modelo de dados (migration `0210_beka_fundacao`, só criações)

| Tabela | Conteúdo |
|---|---|
| `ai_models` | Provedor, nome do modelo na API, nome de exibição, classe (econômico ou avançado), ativo |
| `ai_model_prices` | Preço por 1 milhão de tokens (entrada, saída e cache); append-only |
| `ai_settings` | Roteamento, limites, câmbio e liga/desliga |
| `ai_skills` | Skill: nome, status, origem, versão em uso e **configuração operacional** (separada dos arquivos) |
| `ai_skill_versions` | Versão **imutável**: arquivos (base64), hash, frontmatter, instruções, validação e compatibilidade |
| `ai_skill_events` | Histórico da Skill: importação, status, configuração e troca de versão |
| `ai_runs` | Cada execução: Skill e versão, oportunidade, provedor e modelo, tokens (entrada, saída, cache), custo em US$ e R$, tempo, status, erro, retentativas, fallback, cache e modo (produção ou teste) |
| `ai_cache` | Resultado por chave (hash de Skill, versão, documentos, schema, regras, contexto e modelo) |

## 4. Biblioteca de Skills

O caminho é **API e IA → Béka → Biblioteca de Skills**, só para o administrador.

**Importação:** aceita um `SKILL.md` avulso ou um `.zip` com uma ou várias Skills, até 5 MB.
1. O RevOps encontra cada pasta que tem um SKILL.md.
2. Mostra a prévia, com validação e compatibilidade, e o administrador escolhe quais importar.
3. Grava como versão imutável, com hash, e marca como **duplicada** se o hash já existir.

**Proteções na importação:**
- limite de tamanho e de quantidade de arquivos;
- ZIP bomb (tamanho real e razão de compressão);
- path traversal e links simbólicos;
- YAML em subconjunto seguro (sem âncoras, aliases nem tags);
- scripts guardados e **bloqueados**;
- avisos para Skills que pedem acesso à internet ou credenciais.

**Compatibilidade:**

| Classificação | Quando |
|---|---|
| Compatível | Pacote válido, sem restrições |
| Compatível com restrições | Tem scripts ou pede internet |
| Requer configuração | Pede ferramentas que o RevOps não oferece |
| Requer revisão | Menciona credenciais ou variáveis de ambiente |
| Incompatível | Pacote inválido; não ativa nem executa |

**Ciclo de vida:** importada → aguardando revisão → em configuração → em teste → aprovada → ativa ↔ inativa, mais incompatível e arquivada.
- Nada é ativado na importação.
- Uma versão nova não substitui a versão em uso: o administrador escolhe, e a Skill volta para revisão.
- O mesmo mecanismo serve para o rollback (voltar a uma versão anterior).

**Configuração operacional** (por Skill, separada dos arquivos):
- atividade, que define o modelo, e prioridade;
- gatilhos e etapas aplicáveis;
- execução automática ou manual;
- modelo preferencial e fallback;
- limites de tokens e de custo, tempo máximo e tentativas;
- ferramentas e fontes autorizadas, validação humana, cache e dependências.

A Skill só **pede** ferramentas no frontmatter (`allowed-tools`); quem autoriza é o administrador.

**Teste:** roda em modo simulação, sem gravar nada além do consumo. É possível escolher a versão, o modelo, as referências e uma oportunidade de licitação. O resultado mostra o retorno, os tokens, o custo e o tempo.

**Skills iniciais da BK** (`services/beka/builtinSkills.ts`): `beka-analise-edital`, `beka-resumo-oportunidade`, `beka-habilitacao`, `beka-capacidade-tecnica`, `beka-retificacao`, `beka-playbook`, `beka-historico` e `beka-assistente-contextual`.
- Entram pelo mesmo caminho da importação, como **Aprovadas**: só falta o administrador ativar.
- Podem ser baixadas como `.zip` e servem de modelo.

### Como criar uma Skill própria da BK
1. Crie uma pasta com o nome da Skill: letras minúsculas, números e hífens, até 64 caracteres.
2. Dentro dela, crie o `SKILL.md`:
   ```
   ---
   name: minha-skill
   description: O que faz e quando usar (até 1024 caracteres).
   metadata:
     categoria: licitacoes
     atividade: extracao
   allowed-tools: get_opportunity get_document_content
   ---
   # Instruções
   Passos curtos e a saída em JSON.
   ```
3. Opcional: crie `references/` (lido só quando a configuração pedir) e `assets/` (modelos e schemas).
4. Compacte a pasta em `.zip`, importe, revise, teste, aprove e ative.

## 5. Próximas fases e o que falta da BK

| Fase | Conteúdo | Depende de |
|---|---|---|
| 3 | Execução das Skills na oportunidade: ferramentas, contratos de entrada e saída, memória compartilhada, composição com limites | — |
| 4 | Documentos da licitação: texto local por página, OCR só onde falta texto, hash, retificação por diff, extração do edital | Definir o OCR: Tesseract na VM, sem custo por página |
| 5 | Documentos de Habilitação: pastas do Google Drive (somente leitura), catálogo central, sincronização incremental pela Changes API, matriz de habilitação | **Conta de serviço do Google**: arquivo de credencial e compartilhamento das pastas com o e-mail dela |
| 6 | Painel da Béka na oportunidade, resumo no histórico, checklist e tarefas, assistente | **Playbook oficial de licitações**: atividades, responsáveis, prazos e critérios. A Béka não inventa regras |
| 7 | Comparação controlada entre GPT e Claude, indicadores de qualidade, permissões finas | — |

Para ligar em produção, o administrador:
1. informa as chaves da OpenAI e da Anthropic;
2. cadastra os modelos com os preços das páginas oficiais;
3. define câmbio e limites;
4. ativa as Skills.

Antes de enviar documentos sensíveis, vale confirmar a política de retenção de dados da API de cada provedor com a política de dados da BK.
