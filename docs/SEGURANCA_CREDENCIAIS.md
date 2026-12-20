# Governança de credenciais do RevOps

| Dado | Local |
| --- | --- |
| Senhas de usuários | Banco de dados, hash scrypt com sal; nunca texto claro |
| SMTP Comercial, Marketing, Sucesso e Sistema, IXC, GLPI, GA4 e outras integrações | Banco de dados, segredo cifrado no backend |
| Chaves de cifra, sessão, cron, gateway externo e conexão ao banco | Ambiente da VM ou gerenciador de segredos, separados do banco; nunca no Git |
| Senha de demonstração | DEMO_SEED_PASSWORD temporária, inserida pelo operador; só o hash fica no banco; retirar a variável após inicialização |
| Credenciais de CI | Fixtures exclusivamente de teste, descartáveis; não reutilizar em produção |

## Atualização de instalações existentes

Não altere COOKIE_SECRET nem APP_ENCRYPTION_KEY durante esta atualização. Se a instalação já usa APP_ENCRYPTION_KEY, preserve o valor. Quando não existe essa variável, a instalação continua cifrando com o COOKIE_SECRET existente. A instalação nova gera chaves separadas. Para trocar a chave de uma instalação em uso, planeje recifragem ou recadastro de **todas** as credenciais, inclusive tokens OAuth e integrações. A chave deve ter no mínimo 32 caracteres e ser gerada aleatoriamente.

Não carregue dados de demonstração em produção; mantenha SEED_DEMO=false. Se dados fictícios já foram criados anteriormente, revise usuários de demonstração e desative-os ou redefina suas senhas pelo fluxo administrativo. Não há alteração automática de usuários existentes nesta release.

A senha de banco e chave de cifra não devem ser armazenadas no mesmo banco que protegem. Proteja os backups e o arquivo de ambiente com permissões restritas.

## Verificação automática

O workflow Segurança - credenciais executa Gitleaks com saída redigida em commits novos e verifica arquivos sensíveis versionados. Acione manualmente para verificar o histórico completo (pode identificar achados históricos; trate-os e revogue/rotacione credenciais reais antes de limpar o histórico). Configure também Secret Scanning, Push Protection e o check secret-scan como exigido nas regras da branch no GitHub, conforme a disponibilidade do plano. Uma CI por si só não impede pushes diretos.

Nenhuma senha real deve ser incluída em tickets, logs, exemplos ou mensagens.
