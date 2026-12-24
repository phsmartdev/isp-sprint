#!/usr/bin/env bash
# Cópia do banco do RevOps antes de atualizar, com a restauração TESTADA numa base temporária.
# Uso na VM:  sudo bash /opt/revops/deploy/vm/backup-banco.sh
# Lê o DATABASE_URL de /opt/revops/.env. Não altera o banco em uso: só lê dele e cria/apaga a base temporária.
# Guarda em /opt/revops-backups/revops-AAAAMMDD-HHMM.dump e mantém os 10 mais recentes.
set -euo pipefail

ENV_FILE=${ENV_FILE:-/opt/revops/.env}
DEST=${DEST:-/opt/revops-backups}
KEEP=${KEEP:-10}

url=$(grep -E '^DATABASE_URL=' "$ENV_FILE" | head -1 | cut -d= -f2-)
[ -n "$url" ] || { echo "DATABASE_URL não encontrado em $ENV_FILE"; exit 1; }
# a base temporária fica no mesmo servidor, com outro nome
tmpdb="revops_restore_teste_$(date +%s)"
tmpurl=$(node -e 'const u=new URL(process.argv[1]); u.pathname="/"+process.argv[2]; console.log(u.toString())' "$url" "$tmpdb")
adminurl=$(node -e 'const u=new URL(process.argv[1]); u.pathname="/postgres"; console.log(u.toString())' "$url")

mkdir -p "$DEST"; chmod 700 "$DEST"
file="$DEST/revops-$(date +%Y%m%d-%H%M).dump"
echo "1/4 Gerando a cópia: $file"
pg_dump --format=custom --no-owner --file="$file" "$url"
chmod 600 "$file"
echo "    $(du -h "$file" | cut -f1)"

echo "2/4 Testando a restauração em $tmpdb (base temporária)"
if psql "$adminurl" -qc "create database \"$tmpdb\"" 2>/dev/null; then
  trap 'psql "$adminurl" -qc "drop database if exists \"$tmpdb\"" >/dev/null 2>&1 || true' EXIT
  pg_restore --no-owner --exit-on-error --dbname="$tmpurl" "$file"
  echo "3/4 Conferindo contagens (original x restaurado)"
  q="select (select count(*) from users)||' usuários, '||(select count(*) from budget_expenses)||' despesas, '||(select count(*) from budget_events)||' eventos do orçamento, '||(select count(*) from drizzle.__drizzle_migrations)||' migrations'"
  a=$(psql "$url" -tAc "$q" 2>/dev/null || psql "$url" -tAc "select count(*)||' usuários' from users")
  b=$(psql "$tmpurl" -tAc "$q" 2>/dev/null || psql "$tmpurl" -tAc "select count(*)||' usuários' from users")
  echo "    original:    $a"; echo "    restaurado:  $b"
  [ "$a" = "$b" ] || { echo "ATENÇÃO: as contagens não batem (o sistema pode ter gravado algo durante a cópia). Rode de novo fora do horário de uso."; exit 2; }
else
  echo "    O usuário do banco não pode criar bases: restauração não testada aqui."
  echo "    Teste com um superusuário:  sudo -u postgres createdb teste && sudo -u postgres pg_restore -d teste $file"
fi

echo "4/4 Mantendo as $KEEP cópias mais recentes"
ls -1t "$DEST"/revops-*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f --
echo "Pronto. Para voltar a esta cópia (só se for preciso):"
echo "  sudo systemctl stop revops-api && pg_restore --clean --if-exists --no-owner --dbname=\"\$DATABASE_URL\" $file && sudo systemctl start revops-api"
