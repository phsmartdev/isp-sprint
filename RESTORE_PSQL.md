# Restauração de banco PostgreSQL via Dump

## 1. Objetivo

Restaurar um backup `.dump` em um banco PostgreSQL local,
replicando sua estrutura e seus dados para consulta no DBeaver.

O procedimento substitui o banco local existente, evitando
duplicação e consumo desnecessário de armazenamento.

## 2. Pré-requisitos

- PostgreSQL instalado.
- DBeaver instalado.
- Arquivo `.dump` disponível localmente.
- Credenciais do PostgreSQL local.
- PowerShell (Windows).

## 3. Configuração do ambiente (PowerShell)

### 3.1. Localizar o pg_restore

```powershell
Get-ChildItem "C:\Program Files\PostgreSQL" -Recurse -Filter pg_restore.exe
```

### 3.2. Adicionar PostgreSQL ao PATH

Ajustar conforme a versão instalada. Neste ambiente, versão 19.

```powershell
$env:Path += ";C:\Program Files\PostgreSQL\19\bin"
```

A configuração é temporária e deve ser repetida ao abrir
uma nova sessão do PowerShell.

### 3.3. Validar os executáveis

```powershell
pg_restore --version
psql --version
```

## 4. Configurar variáveis

Alterar conforme o banco e o arquivo desejado.

```powershell
$DB_HOST = "localhost"
$DB_PORT = "5432"
$DB_USER = "postgres"
$DB_NAME = "isp_sprint"
$DUMP = "C:\Users\gustavo.santana\Downloads\revops-pre-deploy-20261210\banco.dump"
```

## 5. Validar o backup

### 5.1. Verificar se o arquivo existe

```powershell
Test-Path $DUMP
```

Resultado esperado: `True`.

### 5.2. Verificar estrutura do dump

```powershell
pg_restore -l $DUMP | Select-Object -First 30
```

### 5.3. Verificar presença de seções de dados

```powershell
pg_restore -l $DUMP | Select-String "TABLE DATA"
```

### 5.4. Contabilizar seções de dados

```powershell
(pg_restore -l $DUMP | Select-String "TABLE DATA").Count
```

Interpretação:

| Identificador | Significado |
|---|---|
| TABLE | Estrutura das tabelas |
| TABLE DATA | Seções de dados |
| FK CONSTRAINT | Relacionamentos |
| INDEX | Índices |
| SEQUENCE SET | Valores dos contadores |
| SCHEMA | Esquemas do banco |

A presença de TABLE DATA confirma que o backup possui
seções de dados, mas não garante que todas as tabelas
tenham registros.

## 6. Identificar bancos locais

```powershell
psql -h $DB_HOST -p $DB_PORT -U $DB_USER -l
```

## 7. Substituir o banco existente

ATENÇÃO: procedimento destrutivo.

Todos os dados do banco de destino serão excluídos.
Certifique-se de que o dump corresponde ao backup desejado
e que os dados locais antigos não precisam ser preservados.

Desconectar o DBeaver e interromper aplicações que utilizem
o banco antes de continuar.

### 7.1. Excluir banco existente

```powershell
psql -h $DB_HOST -p $DB_PORT -U $DB_USER -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE $DB_NAME WITH (FORCE);"
```

Resultado esperado:

DROP DATABASE

### 7.2. Recriar banco vazio

```powershell
psql -h $DB_HOST -p $DB_PORT -U $DB_USER -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DB_NAME;"
```

Resultado esperado:

CREATE DATABASE

### 7.3. Restaurar backup

```powershell
pg_restore -h $DB_HOST -p $DB_PORT -U $DB_USER -d $DB_NAME --no-owner --no-privileges --exit-on-error --single-transaction -v $DUMP
```

| Parâmetro | Finalidade |
|---|---|
| --no-owner | Ignorar proprietários originais |
| --no-privileges | Ignorar permissões originais |
| --exit-on-error | Interromper em caso de erro |
| --single-transaction | Evitar restauração parcial |
| -v | Exibir progresso |
| -d | Definir banco de destino |

### 7.4. Verificar código de saída

Imediatamente após a restauração:

```powershell
$LASTEXITCODE
```

Resultado esperado: `0`.

Caso contrário, verificar o erro antes de prosseguir.
A transação protege contra restauração parcial, mas não
recupera o banco antigo excluído na etapa 7.1.

## 8. Conectar ao DBeaver

| Campo | Valor |
|---|---|
| Host | localhost |
| Porta | 5432 |
| Database | isp_sprint |
| Username | postgres |
| Password | Senha local |

Reconectar ao banco e pressionar F5 para atualizar.

## 9. Validar restauração

### 9.1. Confirmar banco conectado

```sql
SELECT current_database();
```

### 9.2. Contabilizar tabelas

```sql
SELECT table_schema, COUNT(*) AS total_tabelas
FROM information_schema.tables
WHERE table_schema NOT IN (
    'pg_catalog',
    'information_schema'
)
AND table_type = 'BASE TABLE'
GROUP BY table_schema;
```

### 9.3. Validar registros das principais tabelas

```sql
SELECT 'Clientes' AS tabela, COUNT(*) AS registros
FROM public.customers
UNION ALL
SELECT 'Contratos', COUNT(*) FROM public.contracts
UNION ALL
SELECT 'Leads', COUNT(*) FROM public.leads
UNION ALL
SELECT 'Oportunidades', COUNT(*) FROM public.opportunities
UNION ALL
SELECT 'Indicadores', COUNT(*) FROM public.indicators
UNION ALL
SELECT 'Metas', COUNT(*) FROM public.goals;
```

### 9.4. Verificar tamanho do banco restaurado

```sql
SELECT pg_size_pretty(
    pg_database_size(current_database())
) AS tamanho_banco;
```

## 10. Troubleshooting

| Erro | Causa provável | Solução |
|---|---|---|
| pg_restore não reconhecido | PATH não configurado | Executar etapa 3 |
| Schema já existe | Banco de destino não está vazio | Recriar banco |
| Relation already exists | Tabela já existente | Recriar banco |
| Unsupported version | Cliente incompatível | Atualizar pg_restore |
| Password authentication failed | Credenciais incorretas | Validar senha |
| No space left on device | Espaço insuficiente | Liberar armazenamento |
| Connection refused | Serviço PostgreSQL indisponível | Verificar serviço |
| Input file appears to be a text format dump | Backup SQL puro | Restaurar via psql -f |

## 11. Checklist operacional

- [ ] Configurar PATH.
- [ ] Configurar variáveis.
- [ ] Validar existência do dump.
- [ ] Validar estrutura do dump.
- [ ] Validar presença de seções de dados.
- [ ] Confirmar banco de destino.
- [ ] Desconectar aplicações.
- [ ] Excluir banco anterior.
- [ ] Recriar banco vazio.
- [ ] Restaurar dump.
- [ ] Confirmar código de saída 0.
- [ ] Reconectar DBeaver.
- [ ] Validar tabelas.
- [ ] Validar registros.

## 12. Observações

- A réplica é estática, não sincronizada com produção.
- Os dados correspondem ao momento de geração do backup.
- Não é necessário reinstalar o PostgreSQL a cada restauração.
- Não é necessário recriar a conexão do DBeaver se o nome
  do banco permanecer o mesmo.
- A restauração pode exigir espaço temporário adicional.
- Proteger os dados sensíveis, tokens e credenciais do backup.
- Não executar integrações de produção sobre a réplica.
- Executar cada comando individualmente e validar seu resultado.