# RESTORE_VM — Restauração do banco de homologação

## 1. Objetivo

Substituir integralmente o banco de dados da VM RevOps
por um backup existente (.dump), preservando o código
atualizado e as configurações da aplicação.

Este procedimento é destinado à homologação interna,
onde os dados atuais podem ser descartados.

## 2. Informações do ambiente

| Componente | Configuração |
|---|---|
| VM | vmpaulo |
| IP | 177.223.134.50 |
| Porta SSH | 63853 |
| Usuário SSH | paulo_admin |
| Aplicação | /opt/revops |
| Banco | projeto_paulo |
| Proprietário do banco | paulo |
| PostgreSQL | 14 |
| Serviço da API | revops-api |
| Timer de alertas | revops-alertas.timer |

## 3. Acessar a VM

No CMD ou PowerShell do Windows:

```bash
ssh -p 63853 paulo_admin@177.223.134.50
```

Entrar no diretório da aplicação:

```bash
cd /opt/revops
```

Verificar espaço disponível:

```bash
df -h
```

## 4. Localizar o dump

Listar os arquivos .dump existentes, ordenados por
data de modificação:

```bash
sudo find / -type f -name "*.dump" -printf '%TY-%Tm-%Td %TH:%TM:%TS | %s bytes | %p\n' 2>/dev/null | sort -r
```

### 4.1. Selecionar o backup

Definir uma variável com o caminho do dump desejado.

Exemplo utilizado em 11/12/2026:

```bash
DUMP="/root/revops-pre-deploy-20261210/banco.dump"
```

Alterar esse caminho nas próximas restaurações.

### 4.2. Verificar tamanho e data do arquivo

```bash
sudo ls -lh --full-time "$DUMP"
```

### 4.3. Verificar informações originais do backup

```bash
sudo pg_restore -l "$DUMP" | head -20
```

Confirmar:

- Data de geração.
- Banco de origem: projeto_paulo.
- Formato: CUSTOM.
- Versão compatível do PostgreSQL.

### 4.4. Verificar se o dump contém dados

```bash
sudo pg_restore -l "$DUMP" | grep -c "TABLE DATA"
```

Um resultado superior a zero indica que existem
seções de dados no backup.

### 4.5. Comparar dumps duplicados (opcional)

```bash
sudo sha256sum "$DUMP"
```

Hashes iguais indicam arquivos idênticos.

## 5. Confirmar banco de destino

Verificar qual banco está configurado na aplicação,
sem expor a senha:

```bash
sudo python3 -c 'from urllib.parse import urlparse; u=urlparse(next(l.strip().split("=",1)[1] for l in open("/opt/revops/.env") if l.startswith("DATABASE_URL="))); print("Banco:",u.path.lstrip("/")); print("Usuario:",u.username); print("Host:",u.hostname); print("Porta:",u.port)'
```

Resultado esperado:

```text
Banco: projeto_paulo
Usuario: paulo
Host: 127.0.0.1
Porta: 5432
```

Não prosseguir se o banco de destino for diferente
do esperado.

## 6. Interromper os serviços

Parar a rotina de alertas:

```bash
sudo systemctl stop revops-alertas.timer revops-alertas.service
```

Parar a API:

```bash
sudo systemctl stop revops-api
```

Confirmar:

```bash
sudo systemctl is-active revops-api
```

Resultado esperado: inactive.

## 7. Excluir o banco atual

ATENÇÃO: operação destrutiva.

Todos os registros atuais do banco projeto_paulo
serão excluídos.

Este procedimento não gera um novo backup.
Utiliza o backup existente selecionado anteriormente.

```bash
sudo -u postgres psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE projeto_paulo WITH (FORCE);"
```

Resultado esperado:

```text
DROP DATABASE
```

## 8. Recriar o banco vazio

Manter o proprietário original utilizado pela aplicação.

```bash
sudo -u postgres psql -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE projeto_paulo OWNER paulo;"
```

Resultado esperado:

```text
CREATE DATABASE
```

## 9. Restaurar o dump

```bash
sudo cat "$DUMP" | sudo -u postgres pg_restore -d projeto_paulo --exit-on-error --single-transaction -v
```

Explicação:

| Parâmetro | Finalidade |
|---|---|
| sudo cat | Permitir leitura do dump protegido |
| sudo -u postgres | Executar como administrador do PostgreSQL |
| -d projeto_paulo | Banco de destino |
| --exit-on-error | Interromper em caso de erro |
| --single-transaction | Evitar restauração parcial |
| -v | Exibir progresso |

Neste ambiente, são preservados os proprietários
e as permissões originais do backup.

Verificar imediatamente o resultado:

```bash
echo "${PIPESTATUS[@]}"
```

Resultado esperado:

```text
0 0
```

Se algum código for diferente de zero, investigar
o erro antes de prosseguir.

A transação evita uma restauração parcial, mas não
recupera o banco anteriormente excluído.

## 10. Validar os dados restaurados

```bash
sudo -u postgres psql -d projeto_paulo -c "SELECT COUNT(*) FROM public.contracts;"
```

Validar também outras tabelas relevantes:

```bash
sudo -u postgres psql -d projeto_paulo -c "SELECT 'Clientes' AS tabela, COUNT(*) AS registros FROM public.customers UNION ALL SELECT 'Contratos', COUNT(*) FROM public.contracts UNION ALL SELECT 'Oportunidades', COUNT(*) FROM public.opportunities;"
```

## 11. Aplicar migrations e atualizar a aplicação

Executar o script oficial:

```bash
sudo bash /opt/revops/deploy/vm/instalar-revops.sh atualizar
```

O script realiza automaticamente:

- Sincronização com a branch main.
- Preservação do .env.
- Instalação de dependências.
- Build do backend.
- Aplicação das migrations pendentes.
- Rotinas de preparação do banco.
- Build do frontend.
- Reinicialização da API.
- Reativação do timer de alertas.
- Atualização do Nginx.

IMPORTANTE:

O script sempre busca a versão mais recente da main.
Portanto, também pode atualizar o código se houver
novos commits disponíveis.

As migrations e rotinas de preparação podem modificar
o estado dos dados restaurados.

## 12. Validar os serviços

### 12.1. API

```bash
sudo systemctl is-active revops-api
```

Resultado esperado: active.

### 12.2. Health check

```bash
curl -fsS http://127.0.0.1:3333/health/live
```

Resultado esperado:

```json
{"status":"ok"}
```

### 12.3. Nginx

```bash
sudo systemctl is-active nginx
```

Resultado esperado: active.

### 12.4. Timer de alertas

```bash
sudo systemctl is-active revops-alertas.timer
```

Caso esteja inativo e os alertas estejam autorizados
no ambiente de homologação:

```bash
sudo systemctl enable --now revops-alertas.timer
```

Verificar próximo disparo:

```bash
systemctl list-timers revops-alertas.timer
```

Não iniciar manualmente revops-alertas.service,
pois isso executaria a rotina imediatamente.

Verificar se destinatários e integrações restaurados
estão autorizados antes de reativar os alertas.

## 13. Validar a aplicação

Acessar a aplicação:

https://177.223.134.50

Pressionar Ctrl+F5 para atualizar o navegador.

Comparar os resultados com o ambiente local.

Para contratos, validar separadamente:

- Vigência inicial.
- Vigência final.
- Saldo contratado no cabeçalho.
- KPI Contratado.
- KPI Empenhado.
- KPI Executado.
- Saldo e consumo.

### Atenção: divergências nos contratos

O Saldo Contratado do cabeçalho e o KPI Contratado
do Controle de Empenhos utilizam fontes distintas.

O cabeçalho utiliza o valor total da versão atual
do contrato (c.current.totalCents).

O Controle de Empenhos utiliza o total contratado
retornado pelo endpoint commitment-control.

Uma divergência na vigência ou na versão do contrato
pode produzir valores diferentes no cabeçalho,
mesmo quando o KPI Contratado está correto.

Antes de restaurar novamente o banco, verificar
se a vigência corresponde à do ambiente local.

Em 11/12/2026, a correção da vigência pela interface
resolveu a divergência observada entre os ambientes.

Não alterar a vigência apenas para forçar a igualdade
dos valores: confirmar a vigência esperada.

## 14. Encerrar conexão

```bash
exit
```

Encerrar a conexão SSH não interrompe a aplicação.

---

# QUICK RESTORE — Procedimento rápido

Executar os comandos individualmente, validando
o resultado de cada etapa.

## 1. Conectar

```bash
ssh -p 63853 paulo_admin@177.223.134.50
```

## 2. Acessar aplicação

```bash
cd /opt/revops
```

## 3. Verificar espaço

```bash
df -h
```

## 4. Localizar backup

```bash
sudo find / -type f -name "*.dump" 2>/dev/null
```

## 5. Selecionar backup

```bash
DUMP="/root/revops-pre-deploy-20261210/banco.dump"
```

## 6. Validar backup

```bash
sudo pg_restore -l "$DUMP" | head -20
```

```bash
sudo pg_restore -l "$DUMP" | grep -c "TABLE DATA"
```

## 7. Parar serviços

```bash
sudo systemctl stop revops-alertas.timer revops-alertas.service
```

```bash
sudo systemctl stop revops-api
```

## 8. Excluir banco

Confirmar o destino e aceitar a perda dos dados atuais.

```bash
sudo -u postgres psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE projeto_paulo WITH (FORCE);"
```

## 9. Recriar banco

```bash
sudo -u postgres psql -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE projeto_paulo OWNER paulo;"
```

## 10. Restaurar

```bash
sudo cat "$DUMP" | sudo -u postgres pg_restore -d projeto_paulo --exit-on-error --single-transaction -v
```

## 11. Confirmar sucesso

```bash
echo "${PIPESTATUS[@]}"
```

Resultado esperado: 0 0.

## 12. Executar deploy e migrations

```bash
sudo bash /opt/revops/deploy/vm/instalar-revops.sh atualizar
```

## 13. Validar serviços

```bash
sudo systemctl is-active revops-api
```

```bash
curl -fsS http://127.0.0.1:3333/health/live
```

```bash
sudo systemctl is-active revops-alertas.timer
```

## 14. Validar interface

- Acessar aplicação.
- Pressionar Ctrl+F5.
- Comparar dados com o ambiente local.
- Conferir vigência e indicadores dos contratos.

---

# Checklist operacional

- [ ] Acessar VM.
- [ ] Verificar espaço.
- [ ] Localizar dump.
- [ ] Validar origem e seções de dados.
- [ ] Confirmar banco de destino.
- [ ] Aceitar descarte dos dados atuais.
- [ ] Interromper alertas.
- [ ] Interromper API.
- [ ] Excluir banco.
- [ ] Recriar banco.
- [ ] Restaurar dump.
- [ ] Confirmar sucesso da restauração.
- [ ] Executar deploy e migrations.
- [ ] Validar API.
- [ ] Validar timer de alertas.
- [ ] Comparar resultados com ambiente local.

# Regras operacionais

1. Não gerar novo backup quando o existente for
   suficiente e a perda dos dados atuais for aceita.
2. Não transferir o dump se ele já existir na VM.
3. Não modificar o .env desnecessariamente.
4. Não duplicar o banco.
5. Não executar db:reset ou db:seed.
6. Não atualizar o Ubuntu durante este procedimento.
7. Não prosseguir após erros impeditivos.
8. Não utilizar este procedimento destrutivo em
   produção real sem uma estratégia de recuperação.
9. Não expor credenciais ou conteúdo sensível do dump.
10. Validar os dados, e não apenas a disponibilidade
    da aplicação.