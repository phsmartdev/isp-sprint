# BKT RevOps — CRM comercial para provedores de internet

CRM B2B com a ergonomia de um CRM profissional (sidebar, dashboard, leads, pipeline Kanban, oportunidades, clientes, atividades) e uma exceção: **“+ Nova oportunidade” abre o workspace Sprint**, com meta de decisão em 7 minutos que orienta, nunca bloqueia.

> Estado atual: **Fase 0 (auditoria) e Fase 1 (fundação CRM) concluídas.** O copiloto de playbook, a comparação de ofertas e a integração IXC são fases seguintes — veja `docs/PROGRESS.md`. Nenhuma integração IXC real existe nesta versão.

## Requisitos

- Node 22+, pnpm 10 (`corepack enable`)
- PostgreSQL 16 — via Docker Compose (recomendado) ou instância local com as mesmas credenciais

## Como executar

```bash
cp .env.example .env
# Edite .env: POSTGRES_PASSWORD, DATABASE_URL, TEST_DATABASE_URL e DEMO_SEED_PASSWORD;
# use uma senha aleatória para o banco e outra para a demonstração. Defina também COOKIE_SECRET e APP_ENCRYPTION_KEY.
docker compose up -d db          # cria isp_sprint e isp_sprint_test
pnpm install
# Para testes locais, exporte TEST_DATABASE_URL da configuração local antes de rodar pnpm test/e2e.
pnpm db:reset                    # migrations + seed 100% fictícia
pnpm dev                         # API em :3333, web em :5173
```

Abra http://localhost:5173. Os usuários fictícios usam a senha escolhida em `DEMO_SEED_PASSWORD` ao criar a base:

Empresa fictícia **Yepnet (demonstração)**:

| Usuário | Perfil | O que enxerga (matriz padrão) |
|---|---|---|
| `carlos@yepnet.test` | Gerência | 100% da empresa + Configurações (usuários, planos, segurança, imagens) |
| `ana@yepnet.test` | Supervisão (lidera Residencial e Empresarial) | Os dois times que lidera, somados; nunca o time Governo |
| `lucas@yepnet.test` (Residencial), `rafael@yepnet.test` (Empresarial) | Vendedor | Só a própria carteira e os próprios números |
| `mariana@yepnet.test` | Vendedora do time Governo (sem supervisora) | Só a própria carteira |
| `vendedor@outro.test` | Vendedor de **outra empresa** | Teste de isolamento |

Os níveis por módulo (Sem acesso · Próprio · Equipe · Total) são editados em **Configurações → Segurança**. As imagens da marca (logos, mascotes, banner, card do menu) são enviadas em **Configurações → Personalização**; sem imagem, o espaço fica vazio sem quebrar o layout.

Atalhos: `/` busca global · `N` nova oportunidade (fora de campos de texto).

## Publicar na Vercel

O repositório já vem pronto (`vercel.json` + função `api/server.mjs`): o site e a API sobem juntos no mesmo endereço.

1. Crie um banco Postgres (ex.: Supabase → Connect → **Session pooler**) e copie a URL de conexão.
2. Na Vercel: **Add New → Project → Import** `phsmartdev/isp-sprint`. Framework: *Other*. Não mude Build/Output (vêm do `vercel.json`).
3. Em **Environment Variables** cadastre:
   - `DATABASE_URL` — a URL do Postgres (com a senha).
   - `COOKIE_SECRET` — 64 caracteres aleatórios.
   - `SEED_DEMO` = `true` e `DEMO_SEED_PASSWORD` (mín. 16 caracteres, retire após inicializar) — só se quiser a empresa fictícia Yepnet de demonstração (criada uma vez, em banco vazio).
   - `CRON_SECRET` (opcional) — senha longa qualquer. Liga o agendamento diário (07:00, Bahia) do `vercel.json`: resumo de atividades por e-mail e automações “parada há X dias”. A Vercel envia `Authorization: Bearer CRON_SECRET` sozinha.
   - `APP_ENCRYPTION_KEY` — chave aleatória independente (mín. 32 caracteres) para proteger credenciais de integrações no banco. Instalações existentes sem essa variável continuam usando seu `COOKIE_SECRET` atual para não perder acesso às credenciais. Não troque chaves sem preparar a rotação, recifragem ou recadastro.
4. **Deploy.** O build aplica as migrations no banco (só em produção) e, com `SEED_DEMO=true`, cria os dados de demonstração.
5. Em **Configurações → E-mail e alertas**, cadastre o SMTP e clique em **Testar**.

Domínios próprios: acrescente-os em `WEB_ORIGIN` (separados por vírgula). As URLs `*.vercel.app` do projeto já são aceitas automaticamente.

## Testes

```bash
pnpm typecheck
pnpm test        # domínio + web (unit) + API contra Postgres real (isp_sprint_test)
pnpm e2e         # Playwright: sobe API :3334 e web :5174 com banco de teste
```

Sem acesso ao download de navegadores do Playwright, aponte para um Chromium local: `PW_CHROMIUM_PATH=/caminho/chrome pnpm e2e`.

## Estrutura

```text
apps/api          Fastify + Drizzle: auth por sessão, RBAC, rotas /api/v1, OpenAPI em /api/v1/openapi.json
apps/web          React + Vite + Tailwind; tokens em src/styles/tokens.css
packages/domain   Regras puras: permissões, estados, temperatura, SLA, dinheiro, CSV seguro, viabilidade (CAC, margem, payback, LTV)
packages/shared   Schemas Zod compartilhados e o modelo de instrução (jornadas, roteiro, insights, e-mails)
tests/e2e         Jornadas Playwright
docs/             AUDIT_LEGACY_v1.5, DECISIONS (ADRs), PROGRESS (estado e backlog)
```

## Garantias desta versão

- Autenticação individual por sessão (cookie httpOnly, token só como hash no banco), bloqueio após 5 falhas, limite de tentativas por minuto, proteção CSRF por origem.
- Tenant vem só da sessão; registro de outra empresa responde 404. RBAC negado por padrão em toda rota.
- Estados separados: etapa, proposta, pedido de contrato e cobertura. **Ganha ≠ contrato confirmado**; nenhuma rota atual consegue confirmar contrato.
- Concorrência otimista (`rowVersion`, 409) e eventos append-only protegidos por trigger no banco.
- Dinheiro em centavos; datas em UTC no banco, exibidas no fuso da empresa.
- Seed fictícia: telefones com DDD 00, e-mails `.test`, clientes marcados `seed_ficticio`.

## Apresentação institucional

Em Central de Playbooks → Apresentação institucional (6 cenas, modo automático). A administração gera um link público
pelo botão **Link público** (`/a/:token`, sem login e só leitura); gerar um novo desativa o anterior.

## Não usar em produção ainda

Faltam MFA para administradores, backups testados, observabilidade completa, revisão de LGPD por categoria de dado e hardening de implantação (Fase 7). Veja a seção de limitações em `docs/PROGRESS.md`.
