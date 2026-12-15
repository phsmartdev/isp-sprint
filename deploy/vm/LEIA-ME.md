# RevOps na VM própria — passo a passo

Este roteiro instala o RevOps numa VM Ubuntu ou Debian, usando o PostgreSQL 14 que já existe nela. São dois scripts:

| Script | Para quê |
|---|---|
| `copiar-dados.sh` | Copia o banco atual (Supabase, usado pela Vercel) para o banco da VM. Rode **uma vez, antes** da instalação. |
| `instalar-revops.sh` | Instala ou atualiza o sistema: Node, código, migrations, serviço, Nginx com HTTPS e a rotina diária. |

Nenhum dos dois guarda senha em arquivo de texto aberto: você digita as senhas na hora.

## 0. Antes de começar

- **Troque as senhas da VM e do banco.** As atuais foram enviadas por chat.
- **Domínio (recomendado):** crie um registro DNS do tipo A, por exemplo `revops.bktele.com.br → 177.223.134.50`. Com domínio, o certificado HTTPS é válido e gratuito (Let's Encrypt). Sem domínio, o sistema funciona pelo IP, mas o navegador mostra o aviso "não seguro".
- **Portas 80 e 443** abertas para a internet, no firewall da VM e no da rede.
- **Token do GitHub (só leitura):** crie em GitHub › Settings › Developer settings › Fine-grained tokens. Em Repository access, escolha só `phsmartdev/isp-sprint`; em Permissions › Contents, marque Read-only. O script pede o token uma vez e o guarda só para o root, para as atualizações.
- **Connection string do Supabase:** necessária se você for trazer os dados atuais. Fica em Project Settings › Database › Connection string › **Session pooler**.

## 1. Entrar na VM e baixar os scripts

```bash
ssh -p 63853 paulo_admin@177.223.134.50
mkdir -p ~/revops && cd ~/revops
```

Copie os arquivos `copiar-dados.sh` e `instalar-revops.sh` para essa pasta. Do seu computador, por exemplo:

```bash
scp -P 63853 copiar-dados.sh instalar-revops.sh paulo_admin@177.223.134.50:~/revops/
```

## 2. Trazer os dados atuais (opcional, mas é o que mantém tudo que já foi cadastrado)

```bash
sudo bash copiar-dados.sh
```

- O script pede a connection string do Supabase e os dados do banco da VM (`projeto_paulo` / `paulo`).
- Ele **só funciona com o banco da VM vazio**. Se o banco já tiver tabelas, ele para sem apagar nada.
- A origem não é alterada. Uma cópia de segurança do conteúdo fica em `/root/revops-origem-AAAAMMDD-HHMM.sql`.

**Atenção:** a partir do momento da cópia, quem cadastrar algo na versão da Vercel vai cadastrar num banco que a VM não vê mais. Faça a cópia perto da virada e avise a equipe para usar só o novo endereço.

## 3. Instalar

```bash
sudo bash instalar-revops.sh
```

O script pergunta:

1. **Domínio.** Deixe vazio para usar o IP.
2. **Banco.** Os padrões já vêm preenchidos (`127.0.0.1`, `5432`, `projeto_paulo`, `paulo`); a senha você digita.
3. **E-mails do MyMind:** `carlos@yepnet.test,paulo.souza@bktele.com.br`.
4. **Dados iniciais.** Escolha **2** se rodou o passo 2. Escolha **1** só para uma empresa de demonstração.
5. **E-mail e senha do administrador,** para o primeiro acesso. A senha precisa ter no mínimo 10 caracteres. Ela é aplicada uma vez e depois apagada do arquivo de configuração.

No fim, ele mostra o endereço do sistema. Teste o login.

Se o usuário `paulo` não puder criar tabelas, o script avisa. Rode então, como superusuário do PostgreSQL:

```sql
GRANT ALL ON DATABASE projeto_paulo TO paulo;
\c projeto_paulo
GRANT ALL ON SCHEMA public TO paulo;
```

## 4. Atualizar para uma versão nova

```bash
sudo bash /opt/revops/deploy/vm/instalar-revops.sh atualizar
```

O comando baixa a versão nova do GitHub, aplica as migrations (nunca apagam dados), reconstrói o sistema e reinicia. A configuração é preservada.

### Conectar o RD Station CRM v2

Depois de instalar a versão com OAuth, abra `/opt/revops/.env` com `sudoedit` e inclua as credenciais do app. Para a VM da Jedx, use a URL cadastrada abaixo.

```dotenv
RD_STATION_CLIENT_ID=<client_id do app>
RD_STATION_CLIENT_SECRET=<client_secret do app>
RD_STATION_REDIRECT_URI=https://revops.jedx.com.br/api/v1/admin/import/rdstation/oauth/callback
```

Reinicie a API com `sudo systemctl restart revops-api`. Em **Configurações → Integrações e dados → Conectores**, crie um conector **RD Station CRM (API v2)**, selecione **Autorizar RD Station** e depois **Testar conexão**. Habilite no app do RD as permissões de leitura dos dados que serão importados. Após 14 dias sem renovação, autorize a conta novamente pelo conector.

O Nginx gerado pelo instalador omite o callback do log de acesso para proteger o código OAuth. Se a VM usa um arquivo Nginx mantido à parte, aplique nele a regra de log do instalador.

## 5. Dia a dia

| Para | Comando |
|---|---|
| Ver os logs da API | `journalctl -u revops-api -f` |
| Reiniciar | `sudo systemctl restart revops-api` |
| Ver se está no ar | `curl -s localhost:3333/health/live` |
| Próxima rotina de alertas | `systemctl list-timers revops-alertas.timer` |
| Configuração (só root) | `/opt/revops/.env` |
| Backup do banco | `pg_dump -h 127.0.0.1 -U paulo projeto_paulo > backup.sql` |

## O que fica onde

```
/opt/revops                      código (usuário de sistema "revops")
/opt/revops/.env                 configuração e segredos (permissão 640, dono root)
/etc/systemd/system/revops-api.service        API em 127.0.0.1:3333
/etc/systemd/system/revops-alertas.{service,timer}   alertas diários às 07:00 (Brasília)
/etc/nginx/sites-available/revops             HTTPS, tela e repasse de /api
```

A API só escuta na própria máquina. Quem fala com a internet é o Nginx, nas portas 80 e 443. O banco não precisa ficar aberto para fora: se a porta 5432 estiver exposta à internet, feche-a.

## Diferenças em relação à Vercel

- O limite de 30 segundos por requisição deixa de existir. O Nginx espera até 120 segundos.
- Os uploads aceitam até 10 MB por requisição.
- A rotina diária de alertas roda pelo timer do systemd, no lugar do cron da Vercel.
- O login com Google só funciona se você incluir `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` no `.env` e cadastrar o novo endereço no Google Cloud. Sem isso, o login por e-mail e senha funciona normalmente.
