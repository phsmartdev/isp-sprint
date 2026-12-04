#!/usr/bin/env bash
# =====================================================================================================
#  RevOps — copia o banco atual (Supabase, usado pela Vercel) para o PostgreSQL da VM.
#
#  Rode ANTES do instalar-revops.sh, com o banco da VM vazio:
#     sudo bash copiar-dados.sh
#
#  Copia estrutura + dados dos esquemas "public" (sistema) e "drizzle" (controle das migrations).
#  Não altera nada na origem. Se o banco de destino já tiver tabelas, para e não apaga nada.
#  As senhas e endereços são digitados na hora (não ficam em arquivo).
# =====================================================================================================
set -euo pipefail
azul() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✔ %s\033[0m\n' "$*"; }
erro() { printf '\033[1;31m✘ %s\033[0m\n' "$*" >&2; exit 1; }
pergunta() { local v; read -r -p "$1${2:+ [$2]}: " v </dev/tty || true; echo "${v:-${2:-}}"; }
segredo() { local v; read -r -s -p "$1: " v </dev/tty || true; echo >&2; echo "$v"; }

[ "$(id -u)" -eq 0 ] || erro "Rode como root: sudo bash $0"

azul "Cliente PostgreSQL 17 (para ler o banco da origem, que é mais novo que o 14 da VM)"
if ! command -v /usr/lib/postgresql/17/bin/pg_dump >/dev/null; then
  apt-get install -y -qq curl ca-certificates gnupg lsb-release >/dev/null
  install -d /usr/share/postgresql-common/pgdg
  curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" > /etc/apt/sources.list.d/pgdg.list
  apt-get update -qq && apt-get install -y -qq postgresql-client-17 >/dev/null
fi
PGBIN=/usr/lib/postgresql/17/bin
ok "pg_dump $($PGBIN/pg_dump --version | awk '{print $3}')"

azul "Origem (banco atual)"
echo "No Supabase: Project Settings › Database › Connection string › 'Session pooler' (porta 5432)."
SRC=$(segredo "Cole a connection string da origem (postgresql://...)")
[ -n "$SRC" ] || erro "Origem não informada."

azul "Destino (PostgreSQL da VM)"
DH=$(pergunta "Servidor" "127.0.0.1"); DP=$(pergunta "Porta" "5432"); DN=$(pergunta "Banco" "projeto_paulo"); DU=$(pergunta "Usuário" "paulo")
export PGPASSWORD; PGPASSWORD=$(segredo "Senha do usuário $DU")
DST=(-h "$DH" -p "$DP" -U "$DU" -d "$DN")
n=$(psql "${DST[@]}" -tAc "select count(*) from information_schema.tables where table_schema in ('public','drizzle')") || erro "Não conectou no destino."
[ "$n" = 0 ] || erro "O banco de destino já tem $n tabela(s). Por segurança não sobrescrevo: use um banco vazio."

azul "Copiando (pode levar alguns minutos)"
DUMP=/root/revops-origem-$(date +%Y%m%d-%H%M).sql
$PGBIN/pg_dump "$SRC" --schema=public --schema=drizzle --no-owner --no-privileges --no-comments --quote-all-identifiers -f "$DUMP" \
  || erro "Falha ao ler a origem (confira a connection string)."
# compatibilidade com PostgreSQL 14: remove comandos que só existem em versões novas
sed -i -e '/^SET transaction_timeout/d' -e '/^CREATE SCHEMA "public";$/d' "$DUMP"
psql "${DST[@]}" -v ON_ERROR_STOP=1 -q -f "$DUMP" >/dev/null || erro "Falha ao gravar no destino. O arquivo da cópia está em $DUMP."
chmod 600 "$DUMP"
t=$(psql "${DST[@]}" -tAc "select count(*) from information_schema.tables where table_schema='public'")
u=$(psql "${DST[@]}" -tAc 'select count(*) from "public"."users"' 2>/dev/null || echo '?')
ok "Cópia concluída: $t tabelas, $u usuários. Cópia de segurança em $DUMP"
echo "Agora rode: sudo bash instalar-revops.sh  (escolha a opção 2 nos dados iniciais)"
