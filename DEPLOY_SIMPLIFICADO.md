# Manual de Deploy — RevOps (ISP Sprint)

## 1. Objetivo

Atualizar a aplicação RevOps hospedada em uma máquina virtual (VM),
sincronizando o ambiente de produção com a versão disponível na branch
main do repositório GitHub.

O procedimento contempla:

- Acesso remoto à VM.
- Diagnóstico do ambiente.
- Comparação entre a versão instalada e o GitHub.
- Atualização do código-fonte.
- Instalação de dependências.
- Compilação do backend e frontend.
- Aplicação de migrations.
- Reinicialização dos serviços.
- Validação técnica e funcional.

Não é necessário reinstalar a aplicação a cada deploy.

---

## 2. Informações da infraestrutura

| Componente | Configuração |
|---|---|
| Aplicação | BKT RevOps |
| Repositório | phsmartdev/isp-sprint |
| Branch de produção | main |
| Sistema operacional | Ubuntu 22.04.5 LTS |
| Hostname | vmpaulo |
| IP público documentado | 177.223.134.50 |
| Porta SSH | 63853 |
| Usuário SSH | paulo_admin |
| Diretório da aplicação | /opt/revops |
| Backend | Fastify + Node.js |
| Frontend | React + Vite |
| Gerenciador de pacotes | pnpm |
| Banco de dados | PostgreSQL |
| Banco documentado | projeto_paulo |
| Serviço da API | revops-api |
| Porta interna da API | 3333 |
| Servidor web | Nginx |
| Gerenciador de serviços | systemd |
| Arquivo de configuração | /opt/revops/.env |
| Script de deploy | /opt/revops/deploy/vm/instalar-revops.sh |

As informações acima foram identificadas na documentação do
repositório e, quando possível, confirmadas durante o acesso à VM.

Não armazenar senhas, tokens ou chaves privadas neste documento.

---

## 3. Documentação de referência

Repositório:

https://github.com/phsmartdev/isp-sprint

Manual oficial de implantação:

https://github.com/phsmartdev/isp-sprint/blob/main/deploy/vm/LEIA-ME.md

Script de instalação e atualização:

https://github.com/phsmartdev/isp-sprint/blob/main/deploy/vm/instalar-revops.sh

Configuração e comandos do projeto:

https://github.com/phsmartdev/isp-sprint/blob/main/package.json

---

## 4. Conceitos importantes

| Conceito | Definição |
|---|---|
| VM | Máquina virtual onde a aplicação está hospedada |
| SSH | Protocolo utilizado para acessar remotamente a VM |
| Deploy | Publicação de uma versão da aplicação |
| Commit | Registro de uma alteração no código |
| Branch | Linha de desenvolvimento do código |
| HEAD | Referência à versão atual do código local |
| origin/main | Referência local à branch main remota |
| Build | Processo de compilação da aplicação |
| Migration | Alteração versionada na estrutura ou nos dados do banco |
| Serviço | Processo gerenciado pelo sistema operacional |
| Health check | Verificação de disponibilidade da aplicação |
| Rollback | Retorno a uma versão anterior |
| .env | Arquivo de configuração e variáveis de ambiente |

---

## 5. Fluxo geral do deploy

    GitHub (branch main)
            |
            v
    Acesso SSH à VM
            |
            v
    Diagnóstico do ambiente
            |
            v
    Comparação entre versões
            |
            v
    Script oficial de atualização
            |
            v
    Instalação de dependências
            |
            v
    Build do backend
            |
            v
    Migrations do banco
            |
            v
    Build do frontend
            |
            v
    Reinicialização da API
            |
            v
    Publicação via Nginx
            |
            v
    Validação técnica
            |
            v
    Validação funcional

---

# ETAPA 1 — ACESSO À VM

## 6. Acessar remotamente

Abrir o CMD ou PowerShell do Windows.

Executar:

```bash
ssh -p 63853 paulo_admin@177.223.134.50
```

### Explicação dos parâmetros

| Parâmetro | Finalidade |
|---|---|
| ssh | Iniciar conexão remota |
| -p 63853 | Utilizar a porta SSH configurada |
| paulo_admin | Usuário de acesso |
| 177.223.134.50 | Endereço da VM |

O terminal solicitará a senha do usuário.

Durante a digitação da senha, nenhum caractere será exibido.
Esse comportamento é normal.

No primeiro acesso, verificar a impressão digital da chave SSH
com o administrador da infraestrutura antes de aceitá-la.

### Resultado esperado

```text
Welcome to Ubuntu 22.04.5 LTS

paulo_admin@vmpaulo:~$
```

A partir deste momento, os comandos são executados na VM,
e não no computador Windows.

---

# ETAPA 2 — DIAGNÓSTICO DO AMBIENTE

## 7. Confirmar o ambiente

### 7.1. Verificar o usuário conectado

```bash
whoami
```

Resultado esperado:

```text
paulo_admin
```

### 7.2. Verificar a identificação da VM

```bash
hostname
```

Resultado esperado:

```text
vmpaulo
```

### 7.3. Verificar o sistema operacional

```bash
cat /etc/os-release
```

### 7.4. Verificar o diretório atual

```bash
pwd
```

Resultado esperado após o login:

```text
/home/paulo_admin
```

### 7.5. Verificar espaço disponível

```bash
df -h
```

Observar principalmente a partição montada em `/`.

| Coluna | Significado |
|---|---|
| Size | Capacidade total |
| Used | Espaço utilizado |
| Avail | Espaço disponível |
| Use% | Percentual utilizado |
| Mounted on | Ponto de montagem |

Referência histórica em 11/12/2026:

- Capacidade: aproximadamente 14 GB.
- Utilizado: 8,9 GB.
- Disponível: 4,2 GB.
- Ocupação: 69%.

Esses valores são históricos e devem ser verificados novamente.

A atualização pode consumir espaço adicional durante a instalação
de dependências, compilação e migrations.

Não existe garantia de que 4,2 GB serão suficientes para todos
os deploys futuros.

### 7.6. Verificar tamanho da aplicação (opcional)

```bash
sudo du -sh /opt/revops
```

Referência histórica: 722 MB em 11/12/2026.

---

# ETAPA 3 — ACESSAR O REPOSITÓRIO

## 8. Entrar no diretório da aplicação

```bash
cd /opt/revops
```

Confirmar:

```bash
pwd
```

Resultado esperado:

```text
/opt/revops
```

O diretório contém o código-fonte, dependências, configurações
e scripts de implantação.

### Estrutura simplificada

```text
/opt/revops/
├── .git/
├── .env
├── apps/
│   ├── api/
│   └── web/
├── deploy/
│   └── vm/
│       ├── LEIA-ME.md
│       ├── copiar-dados.sh
│       └── instalar-revops.sh
├── docs/
├── packages/
├── node_modules/
├── package.json
└── pnpm-lock.yaml
```

Não editar diretamente o código de produção sem autorização.

Não exibir ou compartilhar o conteúdo do arquivo .env.

---

# ETAPA 4 — VERIFICAR O ESTADO ATUAL

## 9. Identificar a versão instalada

### 9.1. Verificar a branch

```bash
sudo git branch --show-current
```

Resultado esperado:

```text
main
```

Se estiver em outra branch, investigar antes de continuar.

### 9.2. Verificar modificações locais

```bash
sudo git status --short
```

Resultado esperado: nenhuma saída.

Isso significa que não foram identificadas alterações locais
nos arquivos reportados pelo Git.

ATENÇÃO:

O script oficial utiliza git reset --hard para sincronizar
a aplicação com origin/main.

Esse comando pode descartar modificações locais em arquivos
versionados.

Caso existam alterações locais, não executar o deploy até
identificar sua finalidade.

Arquivos ignorados pelo Git, como o .env, não aparecem
normalmente nessa verificação.

### 9.3. Identificar o commit atual

```bash
sudo git log -1 --format="%h %ci %s"
```

Exemplo:

```text
76592a5 2026-12-10 22:17:58 -0300 Correção de contratos
```

Registrar esse commit antes da atualização.

Ele será a referência da versão anterior caso seja necessário
investigar uma regressão ou planejar um rollback.

### 9.4. Verificar o serviço atual

```bash
sudo systemctl status revops-api --no-pager
```

Resultado esperado:

```text
Active: active (running)
```

Alternativamente, para uma resposta simplificada:

```bash
sudo systemctl is-active revops-api
```

Resultado esperado:

```text
active
```

### 9.5. Verificar a API antes do deploy

```bash
curl -fsS http://127.0.0.1:3333/health/live
```

Resultado esperado:

```json
{"status":"ok"}
```

Essa verificação estabelece que a aplicação estava respondendo
antes da atualização.

---

# ETAPA 5 — COMPARAR A VM COM O GITHUB

## 10. Buscar a versão remota

```bash
sudo git fetch origin main
```

O comando git fetch atualiza as referências e os objetos do GitHub.

Ele não modifica os arquivos de trabalho da aplicação nem
reinicia os serviços.

Exemplo:

```text
76592a5..04ae46e  main -> origin/main
```

Isso indica que existem alterações remotas entre os commits
76592a5 e 04ae46e.

## 11. Identificar a última versão remota

```bash
sudo git log origin/main -1 --format="%h %ci %s"
```

Exemplo:

```text
04ae46e 2026-12-11 14:50:17 -0300 fix página contratos
```

## 12. Identificar commits pendentes

```bash
sudo git log HEAD..origin/main --oneline
```

Exemplo:

```text
04ae46e fix página contratos
```

Cada linha corresponde a um commit remoto que ainda não está
presente no HEAD local.

Se não houver nenhuma saída, verificar se as versões são iguais:

```bash
sudo git rev-parse HEAD
sudo git rev-parse origin/main
```

Se os hashes forem iguais, a VM já possui o código da versão
remota.

Caso os hashes sejam diferentes, investigar a divergência.

## 13. Verificar divergências

```bash
sudo git rev-list --left-right --count HEAD...origin/main
```

Exemplo:

```text
0  1
```

Interpretação:

| Valor | Significado |
|---|---|
| Primeiro número | Commits exclusivos da versão local |
| Segundo número | Commits exclusivos da versão remota |

Cenários:

| Resultado | Interpretação |
|---|---|
| 0 0 | Versões iguais |
| 0 1 | Um commit pendente de atualização |
| 0 5 | Cinco commits pendentes de atualização |
| 1 0 | Existe commit local não presente na versão remota |
| 1 5 | Histórico divergente |

Se o primeiro número for maior que zero, investigar antes
de executar o script de deploy.

O script utiliza reset --hard e pode remover commits locais
da branch de produção.

## 14. Identificar arquivos modificados

```bash
sudo git diff --stat HEAD origin/main
```

Esse comando mostra:

- Arquivos modificados.
- Quantidade de linhas adicionadas.
- Quantidade de linhas removidas.
- Dimensão das alterações.

Para visualizar apenas os nomes dos arquivos:

```bash
sudo git diff --name-only HEAD origin/main
```

### Classificação das alterações

| Diretório ou arquivo | Impacto provável |
|---|---|
| apps/web/ | Frontend |
| apps/api/ | Backend |
| packages/domain/ | Regras de negócio |
| packages/shared/ | Contratos e estruturas compartilhadas |
| package.json | Dependências ou comandos |
| pnpm-lock.yaml | Versões das dependências |
| deploy/ | Infraestrutura e implantação |
| docs/ | Documentação |
| migrations/ | Alterações no banco |
| drizzle/ | Estrutura ou migrations do banco |

## 15. Identificar alterações relacionadas ao banco

```bash
sudo git diff --name-only HEAD origin/main | grep -Ei 'migration|drizzle|schema'
```

Se houver saída, analisar os arquivos identificados.

Se não houver saída, nenhum arquivo correspondente aos termos
pesquisados foi encontrado.

A ausência desses termos não garante que o deploy não alterará
dados ou estruturas do banco.

Alterações de backend, scripts de inicialização e migrations
anteriormente pendentes também podem produzir efeitos.

---

# ETAPA 6 — DECISÃO DE DEPLOY

## 16. Critérios para prosseguir

Antes da atualização, verificar:

- Acesso SSH confirmado.
- Permissão sudo disponível.
- Diretório /opt/revops identificado.
- Branch main confirmada.
- Ausência de alterações locais não autorizadas.
- Ausência de commits locais divergentes.
- Versão remota identificada.
- Arquivos modificados identificados.
- Impacto das alterações compreendido.
- Espaço disponível suficiente.
- Estratégia de recuperação definida.
- Janela de atualização compatível com o uso da aplicação.

## 17. Política de backup

A geração de um novo backup não é obrigatória em todo deploy.

A decisão deve considerar:

- Existência de backup anterior utilizável.
- Criticidade das alterações.
- Alterações relacionadas ao banco.
- Dados inseridos após o último backup.
- Espaço disponível.
- Impacto de uma eventual recuperação.
- Autorização do responsável pelo ambiente.

Para atualizações simples de frontend, pode-se utilizar um
backup existente, desde que o risco seja aceito.

ATENÇÃO:

O script oficial executa migrations e rotinas de preparação
do banco mesmo quando as alterações identificadas são
exclusivamente de frontend.

Um backup anterior não protege os registros inseridos ou
modificados depois de sua geração.

O script não gera automaticamente um backup completo do banco.

Ele preserva uma cópia do arquivo .env, o que não equivale
a um backup dos dados.

## 18. Atualizações do sistema operacional

Durante o acesso SSH, o Ubuntu pode informar:

- Atualizações de pacotes pendentes.
- Atualizações de segurança.
- Nova versão do sistema operacional.
- Necessidade de reinicialização.

Não confundir a atualização da aplicação com a atualização
do sistema operacional.

Não executar automaticamente:

```bash
sudo apt upgrade
```

```bash
sudo do-release-upgrade
```

```bash
sudo reboot
```

Essas operações devem ser tratadas em uma manutenção separada,
salvo quando forem necessárias para resolver um impedimento
específico do deploy.

---

# ETAPA 7 — EXECUTAR O DEPLOY

## 19. Executar o script oficial

Com as verificações anteriores concluídas:

```bash
sudo bash /opt/revops/deploy/vm/instalar-revops.sh atualizar
```

Esse é o comando oficial de atualização do projeto.

O argumento atualizar diferencia uma atualização de uma
instalação inicial.

Não executar o script sem esse argumento em uma aplicação
já instalada.

## 20. O que o script realiza

### 20.1. Preservação da configuração

O script cria uma cópia do arquivo:

```text
/opt/revops/.env
```

Em:

```text
/root/revops.env.bak
```

Essa cópia é utilizada para preservar a configuração durante
a atualização.

Ela não constitui um histórico de versões nem um backup
completo da aplicação.

### 20.2. Atualização do código

O script sincroniza o código com a branch main do GitHub.

Internamente, utiliza operações equivalentes a:

```bash
git fetch origin main
git reset --hard origin/main
```

Por isso, não é necessário executar git pull manualmente.

O script busca novamente a branch main durante o deploy.

Se outro commit for publicado depois da verificação inicial,
ele poderá também ser incluído na atualização.

### 20.3. Instalação de dependências

O script utiliza:

```bash
pnpm install --frozen-lockfile --reporter=silent
```

O pnpm instala as dependências necessárias para a aplicação.

O parâmetro --frozen-lockfile impede a atualização automática
do arquivo de versões das dependências.

### 20.4. Compilação do backend

O script utiliza:

```bash
pnpm --filter @isp/api build
```

O backend é compilado para execução em produção.

### 20.5. Atualização do banco

O script executa a rotina:

```text
apps/api/dist/vercel-setup.js
```

Essa rotina aplica as migrations e outras operações de
preparação do banco.

O procedimento é projetado para preservar os dados existentes.

Entretanto, o efeito real depende das migrations e rotinas
presentes na versão instalada.

O script também possui verificações relacionadas à criação
de dados de demonstração e à preparação de dados existentes.

### 20.6. Compilação do frontend

O script utiliza:

```bash
pnpm --filter @isp/web build
```

O frontend é compilado para distribuição em produção.

### 20.7. Reinicialização dos serviços

O script configura e reinicia o serviço:

```text
revops-api
```

Também configura a rotina diária de alertas gerenciada
pelo systemd.

Pode ocorrer uma breve indisponibilidade durante a atualização.

### 20.8. Publicação do frontend

O script configura o Nginx para servir os arquivos compilados
e encaminhar as requisições da API.

O Nginx é recarregado após a configuração.

### 20.9. Health check

O script verifica a disponibilidade da API na porta interna 3333.

---

## 21. Resultado esperado do deploy

Exemplo baseado no deploy realizado em 11/12/2026:

```text
==> Código do RevOps (phsmartdev/isp-sprint, branch main)
✔ Versão 04ae46e · fix página contratos

==> Instalando dependências e gerando a versão de produção

==> Banco: migrations
[setup] aplicando migrations…
[setup] migrations aplicadas.
[setup] banco já tem empresas; dados de demonstração não foram recriados.

✔ Versão construída e banco atualizado

==> Serviço da API (systemd: revops-api)
✔ API no ar (porta 3333, só local)

==> Nginx + HTTPS
✔ Site publicado

==> Pronto
```

Imediatamente após a conclusão do script, verificar:

```bash
echo $?
```

Resultado esperado:

```text
0
```

O código 0 indica que o script terminou sem reportar erro
ao sistema operacional.

Isso não substitui as validações técnicas e funcionais.

Não interromper o deploy com Ctrl+C durante a execução,
exceto quando houver uma necessidade operacional justificada.

---

## 22. Interpretação dos avisos de compilação

Durante o deploy, o Vite pode apresentar avisos.

### 22.1. Importação estática e dinâmica

Exemplo:

```text
dynamic import will not move module into another chunk
```

Significa que um componente está sendo importado de formas
que impedem determinada otimização de divisão do código.

Impacto provável: desempenho e carregamento.

Não representa necessariamente uma falha de compilação.

### 22.2. Chunks superiores a 500 kB

Exemplo:

```text
Some chunks are larger than 500 kB after minification.
```

Significa que determinados arquivos JavaScript compilados
possuem tamanho superior ao limite configurado de aviso.

Impacto provável: aumento do tempo de carregamento.

Não impede necessariamente a publicação.

Esses avisos devem ser registrados como oportunidades
de melhoria técnica.

Não alterar configurações de build apenas para ocultá-los.

---

# ETAPA 8 — VALIDAÇÃO TÉCNICA

## 23. Confirmar a versão instalada

```bash
sudo git log -1 --oneline
```

Exemplo:

```text
04ae46e (HEAD -> main, origin/main, origin/HEAD) fix página contratos
```

Confirmar que o commit corresponde à versão esperada.

Para comparar os hashes:

```bash
sudo git rev-parse HEAD
sudo git rev-parse origin/main
```

Os hashes devem ser iguais para confirmar que o código local
está sincronizado com a referência remota disponível na VM.

## 24. Verificar a API

```bash
curl -fsS http://127.0.0.1:3333/health/live
```

Resultado esperado:

```json
{"status":"ok"}
```

## 25. Verificar o serviço

```bash
sudo systemctl is-active revops-api
```

Resultado esperado:

```text
active
```

Para informações detalhadas:

```bash
sudo systemctl status revops-api --no-pager
```

## 26. Verificar o Nginx

```bash
sudo nginx -t
```

Resultado esperado:

```text
syntax is ok
test is successful
```

Verificar se o serviço está ativo:

```bash
sudo systemctl is-active nginx
```

Resultado esperado:

```text
active
```

## 27. Verificar os logs recentes

```bash
sudo journalctl -u revops-api -n 50 --no-pager
```

Esse comando apresenta as últimas 50 linhas de log da API.

Para acompanhar os logs em tempo real:

```bash
sudo journalctl -u revops-api -f
```

Para sair do acompanhamento:

```text
Ctrl+C
```

Nesse caso, Ctrl+C encerra apenas a visualização dos logs.
Não encerra o serviço da API.

## 28. Verificar a rotina de alertas (opcional)

```bash
systemctl list-timers revops-alertas.timer
```

Esse comando permite verificar o agendamento da rotina diária.

## 29. Verificar espaço após o deploy

```bash
df -h
```

Comparar com o espaço disponível antes da atualização.

---

# ETAPA 9 — VALIDAÇÃO FUNCIONAL

## 30. Acessar a aplicação

Endereço documentado:

https://177.223.134.50

Preferir o domínio oficial da aplicação, quando disponível
e devidamente configurado.

Atualizar a página no navegador utilizando:

```text
Ctrl+F5
```

Isso força uma nova solicitação dos recursos da aplicação,
reduzindo a possibilidade de visualizar arquivos antigos
armazenados em cache.

## 31. Validar as funcionalidades

Realizar testes direcionados às alterações identificadas
na etapa de comparação entre versões.

### Smoke test básico

- A aplicação abre.
- A tela de login é apresentada.
- O login funciona.
- O dashboard carrega.
- A navegação entre módulos funciona.
- A funcionalidade modificada apresenta o comportamento esperado.
- Os dados existentes continuam acessíveis.
- Não são apresentados erros inesperados.
- As permissões de acesso continuam funcionando.

Utilizar registros de teste autorizados quando for necessário
validar operações que modificam dados.

Não criar registros de produção desnecessários.

## 32. Critérios de aceite

O deploy será considerado concluído quando:

| Critério | Resultado esperado |
|---|---|
| Script de atualização | Executado sem erros impeditivos |
| Commit instalado | Corresponde à versão esperada |
| Build do backend | Concluído |
| Build do frontend | Concluído |
| Migrations | Concluídas sem erros |
| Serviço revops-api | active |
| Health check | status: ok |
| Nginx | Ativo e configuração válida |
| Aplicação | Acessível pelo navegador |
| Funcionalidade alterada | Validada |
| Dados existentes | Acessíveis |
| Regressões críticas | Não identificadas nos testes realizados |

Um health check positivo confirma que a API responde.

Ele não garante, isoladamente, que todas as funcionalidades
da aplicação estejam operando corretamente.

---

# ETAPA 10 — TRATAMENTO DE ERROS

## 33. Problemas comuns

| Erro | Possível causa | Ação |
|---|---|---|
| Permission denied | Credenciais SSH incorretas | Verificar credenciais e acesso |
| Connection timed out | Rede, firewall ou VM indisponível | Verificar conectividade |
| Not a git repository | Diretório incorreto | Executar cd /opt/revops |
| Git authentication failed | Credencial GitHub inválida | Verificar acesso ao repositório |
| No space left on device | Armazenamento insuficiente | Investigar consumo de espaço |
| Build failed | Erro de compilação | Analisar a mensagem apresentada |
| Migration failed | Problema na atualização do banco | Analisar erro e logs |
| API inactive | Serviço não iniciou | Consultar journalctl |
| 502 Bad Gateway | Nginx não alcança a API | Verificar serviço e health check |
| 404 Not Found | Rota ou configuração incorreta | Verificar aplicação e Nginx |
| Tela desatualizada | Cache ou build incorreto | Ctrl+F5 e validar o commit |
| Avisos do Vite | Otimizações de build | Registrar para avaliação técnica |

## 34. Erro no acesso ao Git

Confirmar que está no diretório correto:

```bash
pwd
```

Caso necessário:

```bash
cd /opt/revops
```

Verificar novamente:

```bash
sudo git status --short
```

## 35. API indisponível

Verificar serviço:

```bash
sudo systemctl status revops-api --no-pager
```

Consultar logs:

```bash
sudo journalctl -u revops-api -n 100 --no-pager
```

Se a causa tiver sido identificada e resolvida, reiniciar:

```bash
sudo systemctl restart revops-api
```

Validar novamente:

```bash
curl -fsS http://127.0.0.1:3333/health/live
```

Não reiniciar repetidamente o serviço sem investigar
a causa do erro.

## 36. Problemas no Nginx

Verificar configuração:

```bash
sudo nginx -t
```

Verificar serviço:

```bash
sudo systemctl status nginx --no-pager
```

Consultar logs:

```bash
sudo journalctl -u nginx -n 50 --no-pager
```

Consultar erros do Nginx:

```bash
sudo tail -n 50 /var/log/nginx/error.log
```

Após resolver eventuais erros de configuração:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

## 37. Problemas de armazenamento

Verificar:

```bash
df -h
```

Identificar os maiores diretórios da aplicação:

```bash
sudo du -h --max-depth=1 /opt/revops | sort -h
```

Não excluir arquivos, dependências, logs ou backups
automaticamente sem compreender sua finalidade.

## 38. Falha durante o deploy

Caso o script apresente erro:

1. Registrar a mensagem completa.
2. Identificar em qual etapa ocorreu a falha.
3. Verificar o commit atual.
4. Verificar o estado da API.
5. Consultar os logs.
6. Avaliar se houve alteração no banco.
7. Corrigir a causa antes de tentar novamente.

Uma falha no build não significa necessariamente que
nenhuma alteração foi aplicada.

O código pode já ter sido atualizado e as migrations
podem já ter sido executadas.

Não presumir que a versão anterior permanece integralmente
disponível após uma falha.

---

# ETAPA 11 — ROLLBACK

## 39. Conceito

Rollback é o retorno controlado a uma versão anterior
da aplicação após uma atualização malsucedida.

Antes do deploy, registrar o commit instalado:

```bash
sudo git rev-parse HEAD
```

## 40. Limitações

O script oficial de atualização sempre busca a branch main.

Portanto, executar novamente o script atualizar não constitui
um rollback.

Também não é suficiente alterar o commit local, pois os
artefatos compilados e a estrutura do banco podem continuar
correspondendo à versão mais recente.

O rollback precisa considerar:

- Versão anterior do código.
- Dependências.
- Build do backend.
- Build do frontend.
- Compatibilidade com o banco atualizado.
- Migrations executadas.
- Dados registrados após o deploy.
- Configuração dos serviços.

Não executar comandos de reversão destrutivos sem validar
essas dependências.

Não utilizar DROP DATABASE, db:reset ou db:seed como tentativa
de corrigir um deploy em produção.

O procedimento de rollback deve ser tratado separadamente,
com o responsável técnico, quando necessário.

---

# ETAPA 12 — REGISTRO DO DEPLOY

## 41. Modelo de registro

| Campo | Informação |
|---|---|
| Data | |
| Horário de início | |
| Horário de conclusão | |
| Responsável | |
| Ambiente | Produção |
| Commit anterior | |
| Commit publicado | |
| Quantidade de commits | |
| Funcionalidades alteradas | |
| Alterações no banco identificadas | |
| Backup utilizado | |
| Espaço disponível antes | |
| Espaço disponível depois | |
| Resultado do build | |
| Resultado das migrations | |
| Resultado do health check | |
| Resultado do teste funcional | |
| Avisos encontrados | |
| Ocorrências | |
| Status final | |

## 42. Registro histórico de referência

Deploy realizado em 11/12/2026.

| Campo | Informação |
|---|---|
| Commit anterior | 76592a5 |
| Commit publicado | 04ae46e |
| Quantidade de commits | 1 |
| Objetivo | Correção da página de contratos |
| Arquivos modificados | 6 |
| Novas migrations identificadas no diff | Não |
| Novo backup | Não realizado |
| Build | Sucesso |
| Migrations | Sucesso |
| API | active |
| Health check | status: ok |
| Publicação Nginx | Sucesso reportado pelo script |
| Avisos | Otimizações de importação e chunks do Vite |
| Validação funcional | Não registrada |
| Status técnico | Sucesso |

---

# 43. CHECKLIST OPERACIONAL COMPLETO

## Pré-deploy

- [ ] Acessar a VM via SSH.
- [ ] Confirmar hostname.
- [ ] Verificar espaço disponível.
- [ ] Entrar em /opt/revops.
- [ ] Confirmar branch main.
- [ ] Verificar alterações locais.
- [ ] Registrar commit anterior.
- [ ] Verificar disponibilidade atual da API.
- [ ] Executar git fetch.
- [ ] Identificar versão remota.
- [ ] Identificar commits pendentes.
- [ ] Verificar divergências.
- [ ] Identificar arquivos modificados.
- [ ] Avaliar alterações relacionadas ao banco.
- [ ] Definir estratégia de backup e recuperação.

## Deploy

- [ ] Executar script oficial com argumento atualizar.
- [ ] Verificar instalação de dependências.
- [ ] Verificar build do backend.
- [ ] Verificar migrations.
- [ ] Verificar build do frontend.
- [ ] Verificar reinicialização da API.
- [ ] Verificar publicação do site.
- [ ] Confirmar código de saída 0.

## Pós-deploy

- [ ] Confirmar commit publicado.
- [ ] Confirmar serviço revops-api ativo.
- [ ] Confirmar health check.
- [ ] Confirmar Nginx.
- [ ] Verificar logs recentes.
- [ ] Verificar espaço disponível.
- [ ] Acessar aplicação.
- [ ] Atualizar navegador com Ctrl+F5.
- [ ] Validar funcionalidade modificada.
- [ ] Registrar avisos e ocorrências.
- [ ] Registrar resultado final.

---

# 44. QUICK DEPLOY — PROCEDIMENTO RÁPIDO

Utilizar este procedimento para atualizações recorrentes
quando a infraestrutura já for conhecida e não houver
impedimentos identificados.

Executar cada comando individualmente, verificando
seu resultado antes de prosseguir.

## Passo 1 — Conectar à VM

No CMD ou PowerShell do Windows:

```bash
ssh -p 63853 paulo_admin@177.223.134.50
```

## Passo 2 — Acessar a aplicação

```bash
cd /opt/revops
```

## Passo 3 — Verificar espaço

```bash
df -h
```

## Passo 4 — Verificar alterações locais

```bash
sudo git status --short
```

Resultado esperado: nenhuma saída.

## Passo 5 — Registrar versão atual

```bash
sudo git log -1 --oneline
```

## Passo 6 — Buscar versão remota

```bash
sudo git fetch origin main
```

## Passo 7 — Verificar divergências

```bash
sudo git rev-list --left-right --count HEAD...origin/main
```

O primeiro número deve ser zero.

## Passo 8 — Verificar commits pendentes

```bash
sudo git log HEAD..origin/main --oneline
```

## Passo 9 — Verificar alterações

```bash
sudo git diff --stat HEAD origin/main
```

## Passo 10 — Verificar alterações no banco

```bash
sudo git diff --name-only HEAD origin/main | grep -Ei 'migration|drizzle|schema'
```

## Passo 11 — Executar deploy

```bash
sudo bash /opt/revops/deploy/vm/instalar-revops.sh atualizar
```

## Passo 12 — Verificar código de saída

```bash
echo $?
```

Resultado esperado: 0.

## Passo 13 — Confirmar versão

```bash
sudo git log -1 --oneline
```

## Passo 14 — Validar API

```bash
curl -fsS http://127.0.0.1:3333/health/live
```

Resultado esperado:

```json
{"status":"ok"}
```

## Passo 15 — Validar serviços

```bash
sudo systemctl is-active revops-api
```

```bash
sudo systemctl is-active nginx
```

Resultado esperado:

```text
active
```

## Passo 16 — Validar interface

Acessar a aplicação no navegador.

Pressionar Ctrl+F5.

Testar as funcionalidades modificadas.

## Passo 17 — Encerrar conexão SSH

```bash
exit
```

Encerrar a conexão SSH não interrompe a aplicação.
Os serviços permanecem executando na VM.

---

# 45. COMANDOS DE REFERÊNCIA RÁPIDA

| Finalidade | Comando |
|---|---|
| Acessar VM | ssh -p 63853 paulo_admin@177.223.134.50 |
| Acessar aplicação | cd /opt/revops |
| Verificar disco | df -h |
| Verificar branch | sudo git branch --show-current |
| Verificar alterações locais | sudo git status --short |
| Verificar versão instalada | sudo git log -1 --oneline |
| Buscar versão remota | sudo git fetch origin main |
| Verificar divergências | sudo git rev-list --left-right --count HEAD...origin/main |
| Verificar commits pendentes | sudo git log HEAD..origin/main --oneline |
| Verificar arquivos alterados | sudo git diff --stat HEAD origin/main |
| Executar deploy | sudo bash /opt/revops/deploy/vm/instalar-revops.sh atualizar |
| Verificar código de saída | echo $? |
| Verificar API | curl -fsS http://127.0.0.1:3333/health/live |
| Verificar serviço | sudo systemctl is-active revops-api |
| Reiniciar API | sudo systemctl restart revops-api |
| Consultar logs | sudo journalctl -u revops-api -n 50 --no-pager |
| Acompanhar logs | sudo journalctl -u revops-api -f |
| Validar Nginx | sudo nginx -t |
| Encerrar SSH | exit |

---

# 46. REGRAS OPERACIONAIS

1. Utilizar o script oficial de atualização.
2. Não executar git pull desnecessariamente.
3. Não descartar alterações locais sem autorização.
4. Não executar db:reset em produção.
5. Não excluir o banco de produção.
6. Não modificar o arquivo .env sem necessidade.
7. Não expor credenciais, tokens ou chaves privadas.
8. Não confundir atualização da aplicação com manutenção do Ubuntu.
9. Não considerar o deploy concluído apenas pelo build.
10. Validar a API e a funcionalidade modificada.
11. Registrar os commits anterior e posterior.
12. Investigar erros antes de repetir comandos.
13. Considerar a indisponibilidade durante a atualização.
14. Revisar este manual caso o script oficial seja modificado.
15. Executar o deploy somente em ambiente autorizado.