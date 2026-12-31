# RevOps Gestão no celular

Visão de bolso do RevOps para **Gestão, Direção e Administração**. É uma PWA dentro do próprio RevOps (mesmo endereço, mesmo login, mesmas permissões), em `/gestao-mobile/`. Decisão técnica: ADR-148.

## 1. Diagnóstico da arquitetura

| Ponto | Como estava | O que mudou |
|---|---|---|
| Manifest e service worker | Não existiam | `apps/web/public/gestao-mobile/` (manifest, `sw.js`, `offline.html`, ícones 192/512/maskable, apple-touch-icon) |
| Perfis | `access.ts`: administrador, diretoria, gerencia, supervisor, operacao, relatorios | Lista fechada `MOBILE_PROFILES` com os três primeiros, mais a funcionalidade `gestao_time.mobile` |
| Cache HTTP da API | `cache-control: no-store` global | Mantido; as rotas novas reforçam `private, no-store` |
| Nginx | `/assets/` imutável, resto `no-cache` | `sw.js` e manifest com `no-cache`; manifest com tipo `application/manifest+json` |
| GLPI | Fila local `glpi_queue_tickets` (Dados Planejados); resposta só para chamados abertos pelo RevOps | Detalhe e resposta para chamados da fila, pela API, com trava de duplo envio (`mobile_glpi_actions`, migração 0290) |
| Logout | `qc.clear()` no AuthProvider | Mantido; o SW não guarda dados pessoais |

**Rotas novas da API** (todas 403 fora dos três perfis ou com a funcionalidade desligada):

- `GET /api/v1/gestao-mobile/bootstrap`: confere o acesso e diz quais blocos a pessoa pode ver.
- `GET /api/v1/gestao-mobile/chamados/:id`: detalhe do chamado da fila e linha do tempo lida no GLPI na hora.
- `POST /api/v1/gestao-mobile/chamados/:id/acompanhamentos`: `{ text, isPrivate, idempotencyKey }`.

As abas usam as rotas existentes: `/home`, `/performance/goals`, `/intelligence/business-health`, `/quadros/visao-geral`, `/dados-planejados`, `/approvals` e `/interventions`.

## 2. Como instalar

**Do computador:** menu da conta → **Instalar RevOps Gestão**, ou no Início → **Acessar no celular**. Aparece um QR Code com o endereço `https://revops.bktele.com.br/gestao-mobile/`. O QR leva só o endereço: o login é feito no celular.

**Android (Chrome):**
1. Abra o endereço no Chrome (não no navegador do WhatsApp ou do Instagram).
2. Entre com o seu login.
3. Toque em **Instalar** na faixa do topo; ou no menu **⋮** → **Instalar aplicativo** (ou **Adicionar à tela inicial**).
4. O ícone "RevOps Gestão" aparece na tela inicial e abre em tela cheia.

**iPhone e iPad (Safari):**
1. Abra o endereço no **Safari** (no iOS, só o Safari instala na tela de início).
2. Entre com o seu login.
3. Toque em **Compartilhar** (quadrado com a seta para cima).
4. Escolha **Adicionar à Tela de Início** e toque em **Adicionar**.

A faixa de instalação pode ser dispensada (fica guardada só a preferência, no próprio aparelho).

## 3. Checklist de segurança, service worker e desempenho

- [x] Perfis em lista fechada, conferidos no servidor a cada requisição (fail-closed).
- [x] Flag `gestao_time.mobile` reversível, com auditoria da Governança.
- [x] Nenhum token em localStorage, IndexedDB, URL, QR, logs ou manifest. O `localStorage` guarda só "dispensei a faixa de instalação".
- [x] Nenhum token do GLPI no navegador; nenhum POST do navegador ao GLPI.
- [x] Chamado de outro tenant ou fora do acesso: 404 igual ao de inexistente.
- [x] Nota privada só para a equipe que executa; quem não é da equipe não recebe o texto privado no JSON.
- [x] Resposta ao GLPI: chave de idempotência; "confirmado" só depois de reler o histórico; erro do GLPI = "falhou"; tempo esgotado = "incerto".
- [x] Auditoria sem o texto da resposta.
- [x] SW: só a casca pública; ignora `/api/`, outra origem e métodos que não sejam GET; sem fila de mutações; sem cache de HTML pessoal.
- [x] Aviso de nova versão; não recarrega com texto sendo escrito.
- [x] Estados explícitos por bloco: carregando, indisponível, desatualizado, fora do acesso. N/D nunca vira zero.
- [x] Sem rolagem lateral em 320, 375, 390 e 430 px; alvos de toque de 44 px; áreas seguras (notch).
- [x] Telas carregadas sob demanda (lazy); o RevOps completo não carrega o código do mobile.
- [ ] iPhone e Android reais (a testar na homologação).
- [ ] GLPI real (a testar na homologação, com um chamado de teste).

## 4. Publicação e rollback na VM

**Publicar (depois de aprovado o PR):**
1. Fazer merge na `main`.
2. Na VM: `sudo bash /opt/revops/deploy/vm/instalar-revops.sh atualizar` (o script baixa, aplica a migração 0290, constrói e recarrega o nginx com as regras do manifest e do SW).
3. Conferir:
   - `curl -sI https://revops.bktele.com.br/gestao-mobile/manifest.webmanifest` → `content-type: application/manifest+json` e `cache-control: no-cache`;
   - `curl -sI https://revops.bktele.com.br/gestao-mobile/sw.js` → `cache-control: no-cache`.
4. Homologar no celular: login de um gestor, as cinco abas, um chamado de teste no GLPI (resposta pública e nota privada), instalação no Android e no iPhone.

**Desligar sem nova versão:** Governança → módulo Gestão de times → desligar **RevOps Gestão no celular**. Vale na próxima requisição; o app instalado passa a mostrar "Acesso restrito"; o RevOps completo continua igual.

**Voltar a versão do código:** reverter o merge na `main` (`git revert -m 1 <commit do merge>`) e rodar o `atualizar` de novo. Não apagar `/opt/revops-releases`. A migração 0290 só cria uma tabela nova e pode ficar no banco. Para a maioria dos casos, desligar a flag basta.

**Se um SW antigo ficar preso em algum aparelho:** publicar `sw.js` com `VERSION` nova (o `activate` apaga os caches `gestao-mobile-*`).

## 5. O que ficou indisponível neste lançamento

- **Forecast:** não existe previsão consolidada aprovada no RevOps; a aba mostra "Não disponível".
- **Quadros do Marketing:** `/quadros/visao-geral` não inclui o Marketing. Quem não gere departamento nem tem visão ampla vê "fora do seu acesso".
- **Ações no GLPI além de responder:** assumir, encaminhar, mudar status e aprovar ficam no GLPI (link "Abrir no GLPI").
- **Decisão de aprovação comercial no celular:** abre a análise econômica existente, que registra alçada, mudanças e auditoria.
- **Nível de serviço por coorte:** regra proposta (`cohortServiceLevel`, com teste), ainda não usada na tela. A tela mostra o NS atual (resolvidos no prazo ÷ resolvidos) até a Gestão validar a regra nova.
- **Push e offline pleno:** fora do primeiro lançamento.

## 6. O que não foi verificado

- iPhone e Android reais (os testes rodaram no Chrome em tamanho de telefone).
- A VM (nada foi publicado).
- O GLPI real (os testes usam o GLPI simulado do repositório).
