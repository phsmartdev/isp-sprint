#!/usr/bin/env bash
# =====================================================================================================
#  RevOps — instalação e atualização numa VM própria (Ubuntu/Debian) com PostgreSQL já existente.
#
#  Uso (na VM, como root ou com sudo):
#     sudo bash instalar-revops.sh            # primeira instalação (faz perguntas)
#     sudo bash instalar-revops.sh atualizar  # baixa a versão nova do GitHub, migra o banco e reinicia
#
#  O que faz: Node 22 + pnpm, código em /opt/revops, configuração em /opt/revops/.env (só root lê),
#  migrations no banco, serviço "revops-api" (systemd), Nginx com HTTPS servindo a tela e a API,
#  rotina diária de alertas e firewall (80/443). Pode rodar de novo quantas vezes quiser: não apaga dados.
#  Senhas são digitadas na hora (não ficam neste arquivo).
# =====================================================================================================
set -euo pipefail

APP_DIR=/opt/revops
ENV_FILE=$APP_DIR/.env
REPO=phsmartdev/isp-sprint
BRANCH=main
SVC=revops-api
NODE_MAJOR=22
PNPM_VERSION=10.28.0

azul() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✔ %s\033[0m\n' "$*"; }
aviso(){ printf '\033[1;33m! %s\033[0m\n' "$*"; }
erro() { printf '\033[1;31m✘ %s\033[0m\n' "$*" >&2; exit 1; }
pergunta() { # pergunta "texto" "padrão" -> valor (aceita variável de ambiente já definida)
  local txt=$1 def=${2:-} v; read -r -p "$txt${def:+ [$def]}: " v </dev/tty || true; echo "${v:-$def}"; }
segredo() { local txt=$1 v; read -r -s -p "$txt: " v </dev/tty || true; echo >&2; echo "$v"; }
gera() { openssl rand -hex 32; }
envget() { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }

[ "$(id -u)" -eq 0 ] || erro "Rode como root: sudo bash $0 ${1:-}"
command -v apt-get >/dev/null || erro "Este script é para Ubuntu/Debian (apt)."
MODO=${1:-instalar}

# ----------------------------------------------------------------------------------------------- pacotes
instalar_pacotes() {
  azul "Pacotes do sistema"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl git gnupg openssl nginx postgresql-client >/dev/null
  if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt "$NODE_MAJOR" ]; then
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
    apt-get install -y -qq nodejs >/dev/null
  fi
  corepack enable >/dev/null 2>&1 || npm i -g corepack >/dev/null
  corepack prepare "pnpm@$PNPM_VERSION" --activate >/dev/null
  id revops >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin revops
  ok "Node $(node -v), pnpm $(pnpm -v), Nginx e cliente PostgreSQL prontos"
}

# Anexos do Marketing só entram depois do antivírus: sem o ClamAV, todo envio de arquivo é recusado.
antivirus() {
  command -v clamscan >/dev/null && ls /var/lib/clamav/*.c[vl]d >/dev/null 2>&1 && return 0
  azul "Antivírus dos anexos (ClamAV)"
  export DEBIAN_FRONTEND=noninteractive
  if apt-get update -qq && apt-get install -y -qq clamav clamav-freshclam >/dev/null; then
    systemctl stop clamav-freshclam 2>/dev/null || true
    freshclam --quiet || true
    systemctl enable --now clamav-freshclam >/dev/null 2>&1 || true
  fi
  if ls /var/lib/clamav/*.c[vl]d >/dev/null 2>&1; then ok "ClamAV pronto"; else aviso "ClamAV sem base de vírus: anexos do Marketing serão recusados até rodar 'freshclam'."; fi
}

# ----------------------------------------------------------------------------------------------- código
baixar_codigo() {
  azul "Código do RevOps ($REPO, branch $BRANCH)"
  git config --global --add safe.directory "$APP_DIR" 2>/dev/null || true
  if [ -d "$APP_DIR/.git" ]; then
    git -C "$APP_DIR" fetch -q origin "$BRANCH"
    git -C "$APP_DIR" reset -q --hard "origin/$BRANCH"
  else
    echo "O repositório é privado. Crie um token no GitHub (Settings › Developer settings › Fine-grained tokens),"
    echo "só com acesso de LEITURA a $REPO (Contents: Read-only), e cole abaixo. Ele não fica salvo."
    local tk; tk=$(segredo "Token do GitHub")
    [ -n "$tk" ] || erro "Token não informado."
    mkdir -p "$APP_DIR"
    git clone -q --branch "$BRANCH" "https://x-access-token:${tk}@github.com/${REPO}.git" "$APP_DIR.tmp"
    git -C "$APP_DIR.tmp" remote set-url origin "https://github.com/${REPO}.git"
    # guarda o token só para as atualizações (arquivo de credencial do git, legível só pelo root)
    git -C "$APP_DIR.tmp" config credential.helper "store --file=/root/.revops-git-cred"
    printf 'https://x-access-token:%s@github.com\n' "$tk" > /root/.revops-git-cred; chmod 600 /root/.revops-git-cred
    [ -f "$ENV_FILE" ] && cp "$ENV_FILE" "$APP_DIR.tmp/.env"
    rm -rf "$APP_DIR"; mv "$APP_DIR.tmp" "$APP_DIR"
  fi
  ok "Versão $(git -C "$APP_DIR" log -1 --format='%h · %s' | cut -c1-90)"
}

# ----------------------------------------------------------------------------------------------- configuração
configurar() {
  azul "Configuração"
  local dominio dbhost dbport dbname dbuser dbpass url origem seed owners adm
  dominio=$(pergunta "Domínio do sistema (ex.: revops.suaempresa.com.br). Deixe vazio para usar o IP" "$(envget REVOPS_DOMAIN)")
  dbhost=$(pergunta "Servidor do PostgreSQL" "127.0.0.1")
  dbport=$(pergunta "Porta do PostgreSQL" "5432")
  dbname=$(pergunta "Banco" "projeto_paulo")
  dbuser=$(pergunta "Usuário do banco" "paulo")
  dbpass=$(segredo "Senha do usuário do banco (não aparece ao digitar)")
  [ -n "$dbpass" ] || erro "Senha do banco não informada."
  url="postgres://${dbuser}:$(node -p 'encodeURIComponent(process.argv[1])' "$dbpass")@${dbhost}:${dbport}/${dbname}"
  PGPASSWORD=$dbpass psql -h "$dbhost" -p "$dbport" -U "$dbuser" -d "$dbname" -tAc 'select version()' >/tmp/revops-pg.txt 2>&1 \
    || { cat /tmp/revops-pg.txt; erro "Não conectou no banco. Confira host, porta, usuário e senha (e o pg_hba.conf)."; }
  ok "Banco conectado: $(cut -c1-40 /tmp/revops-pg.txt)"
  PGPASSWORD=$dbpass psql -h "$dbhost" -p "$dbport" -U "$dbuser" -d "$dbname" -tAc "select has_database_privilege(current_user, current_database(), 'CREATE')" | grep -q t \
    || aviso "O usuário $dbuser não tem permissão CREATE no banco: as migrations vão falhar. Rode como superusuário: GRANT ALL ON DATABASE $dbname TO $dbuser; GRANT ALL ON SCHEMA public TO $dbuser;"
  local ip; ip=$(curl -fsS4 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
  origem="https://${dominio:-$ip}"
  owners=$(pergunta "E-mails liberados no MyMind (separe por vírgula)" "$(envget MYMIND_OWNERS)")
  echo
  echo "Dados iniciais (só se o banco estiver vazio):"
  echo "  1) Empresa de demonstração (dados fictícios para testar)"
  echo "  2) Banco vazio — vou copiar os dados atuais depois (veja o guia, seção 'Trazer os dados')"
  seed=$(pergunta "Escolha 1 ou 2" "2")
  adm=$(pergunta "E-mail do administrador para o primeiro acesso" "")

  local cookie cron enc; cookie=$(envget COOKIE_SECRET); cron=$(envget CRON_SECRET); enc=$(envget APP_ENCRYPTION_KEY)
  # Instalações antigas mantêm a chave que já cifra os segredos do banco.
  if [ -z "$enc" ]; then enc=${cookie:-$(gera)}; fi
  cookie=${cookie:-$(gera)}
  umask 077
  cat > "$ENV_FILE" <<EOF
# RevOps — gerado por instalar-revops.sh em $(date -Is). Só root lê. Não versionar.
NODE_ENV=production
REVOPS_DOMAIN=${dominio}
PUBLIC_URL=${origem}
WEB_ORIGIN=${origem}
API_HOST=127.0.0.1
API_PORT=3333
TRUST_PROXY=true
COOKIE_SECURE=true
COOKIE_SECRET=${cookie}
APP_ENCRYPTION_KEY=${enc}
CRON_SECRET=${cron:-$(gera)}
DATABASE_URL=${url}
DB_POOL_MAX=10
$( [ "$dbhost" = 127.0.0.1 ] || [ "$dbhost" = localhost ] || echo "DB_SSL=disable" )
SEED_DEMO=$( [ "$seed" = 1 ] && echo true || echo false )
MYMIND_OWNERS=${owners}
EOF
  chmod 600 "$ENV_FILE"
  if [ "$seed" = 1 ]; then
    local demo_pass; demo_pass=$(segredo "Senha para os usuários fictícios (mín. 16 caracteres)")
    [ ${#demo_pass} -ge 16 ] || erro "Senha de demo curta."
    printf 'DEMO_SEED_PASSWORD=%q\n' "$demo_pass" >> "$ENV_FILE"
  fi
  if [ -n "$adm" ]; then
    local p1 p2
    p1=$(segredo "Senha para $adm (mín. 10 caracteres)"); p2=$(segredo "Repita a senha")
    [ "$p1" = "$p2" ] && [ ${#p1} -ge 10 ] || erro "Senhas diferentes ou curtas."
    printf 'ADMIN_RESET_EMAIL=%s\nADMIN_RESET_PASSWORD=%s\n' "$adm" "$p1" >> "$ENV_FILE"
  fi
  ok "Configuração salva em $ENV_FILE"
}

# ----------------------------------------------------------------------------------------------- build + banco
construir() {
  azul "Instalando dependências e gerando a versão de produção (alguns minutos)"
  cd "$APP_DIR"
  pnpm install --frozen-lockfile --reporter=silent
  pnpm --filter @isp/api build >/dev/null
  azul "Banco: migrations (nunca apaga dados)"
  ( set -a; . "$ENV_FILE"; set +a; cd apps/api && node dist/vercel-setup.js ) || erro "Falha ao preparar o banco (veja a mensagem acima)."
  # a senha inicial do admin só precisa ser aplicada uma vez
  sed -i -e '/^ADMIN_RESET_\(EMAIL\|PASSWORD\)=/d' -e '/^DEMO_SEED_PASSWORD=/d' "$ENV_FILE"
  # a tela é montada à parte e só entra no ar depois da API (publicar_tela)
  pnpm --filter @isp/web exec vite build --outDir dist.novo --emptyOutDir >/dev/null
  pnpm --filter @isp/web exec vite build --config vite.portal.config.ts >/dev/null
  chown -R revops:revops "$APP_DIR"; chown root:revops "$ENV_FILE"; chmod 640 "$ENV_FILE"
  if [ -n "$(envget EXTERNAL_PUBLIC_URL)" ] && [ -d /var/www/revops-portal ]; then
    cp -a apps/web/dist-portal/. /var/www/revops-portal/
    chown -R root:root /var/www/revops-portal
    install -m 644 deploy/vm/portal-gateway.mjs /opt/revops-portal/gateway.mjs
    systemctl restart revops-portal
    # página da pesquisa com vídeo de convite (ADR-146): o portal libera só os players do YouTube (sem cookies) e do Vimeo
    PORTAL_NGINX=/etc/nginx/sites-available/revops-portal
    if [ -f "$PORTAL_NGINX" ] && ! grep -q "frame-src" "$PORTAL_NGINX"; then
      cp -a "$PORTAL_NGINX" "/root/revops-portal.nginx.$(date +%Y%m%d%H%M%S).bak"
      sed -i "s#frame-ancestors 'none';#frame-src https://www.youtube-nocookie.com https://player.vimeo.com; frame-ancestors 'none';#" "$PORTAL_NGINX"
      if nginx -t >/dev/null 2>&1; then systemctl reload nginx; else echo "Aviso: nginx recusou o vídeo no portal; configuração anterior mantida."; cp -a "$(ls -t /root/revops-portal.nginx.*.bak | head -1)" "$PORTAL_NGINX"; fi
    fi
  fi
  ok "Versão construída e banco atualizado"
}

# ----------------------------------------------------------------------------------------------- serviço
servico() {
  azul "Serviço da API (systemd: $SVC)"
  cat > /etc/systemd/system/$SVC.service <<EOF
[Unit]
Description=RevOps API
After=network-online.target
Wants=network-online.target

[Service]
User=revops
WorkingDirectory=$APP_DIR/apps/api
EnvironmentFile=$ENV_FILE
Environment=REVOPS_COMMIT=$(git -C "$APP_DIR" rev-parse --short=7 HEAD)
ExecStart=/usr/bin/node dist/server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
  # rotina diária de alertas (equivale ao cron da Vercel: 10:00 UTC = 07:00 Brasília)
  cat > /etc/systemd/system/revops-alertas.service <<EOF
[Unit]
Description=RevOps — rotina diária de alertas
[Service]
Type=oneshot
EnvironmentFile=$ENV_FILE
ExecStart=/bin/sh -c 'curl -fsS -H "Authorization: Bearer \$CRON_SECRET" http://127.0.0.1:3333/api/v1/cron/alerts'
EOF
  cat > /etc/systemd/system/revops-alertas.timer <<EOF
[Unit]
Description=RevOps — alertas diários
[Timer]
OnCalendar=*-*-* 10:00:00 UTC
Persistent=true
[Install]
WantedBy=timers.target
EOF
  # Central de notificações: as notificações personalizadas programadas (confere a cada 5 minutos)
  cat > /etc/systemd/system/revops-notificacoes.service <<EOF
[Unit]
Description=RevOps — notificações programadas da Central
[Service]
Type=oneshot
EnvironmentFile=$ENV_FILE
ExecStart=/bin/sh -c 'curl -fsS -H "Authorization: Bearer \$CRON_SECRET" http://127.0.0.1:3333/api/v1/cron/notifications'
EOF
  cat > /etc/systemd/system/revops-notificacoes.timer <<EOF
[Unit]
Description=RevOps — notificações programadas (a cada 5 min)
[Timer]
OnCalendar=*:0/5
Persistent=false
[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  # complementos do serviço criados fora deste script (ex.: um 20-release.conf apontando para outra pasta) fariam a API antiga continuar no ar
  local extra; extra=$(systemctl show -p DropInPaths --value $SVC 2>/dev/null | tr ' ' '\n' | grep -v '^$' || true)
  if [ -n "$extra" ]; then
    aviso "O serviço $SVC tem complementos de configuração que não são deste script:"
    for f in $extra; do echo "  $f"; sed 's/^/    /' "$f"; done
    local wd; wd=$(systemctl show -p WorkingDirectory --value $SVC)
    [ "$wd" = "$APP_DIR/apps/api" ] || erro "Com esses complementos a API roda em '$wd', e não na versão nova em $APP_DIR/apps/api. Nada foi apagado: tire o complemento do caminho (ex.: mv <arquivo> /root/) e rode a atualização de novo."
  fi
  systemctl enable -q --now revops-alertas.timer
  systemctl enable -q --now revops-notificacoes.timer
  systemctl enable -q $SVC
  systemctl restart $SVC
  for _ in $(seq 1 30); do curl -fsS http://127.0.0.1:3333/health/live >/dev/null 2>&1 && break; sleep 1; done
  curl -fsS http://127.0.0.1:3333/health/live >/dev/null || { journalctl -u $SVC -n 40 --no-pager; erro "A API não subiu (log acima)."; }
  # confere se quem responde na porta é mesmo a versão recém-instalada
  local quer no_ar; quer=$(git -C "$APP_DIR" rev-parse --short=7 HEAD)
  no_ar=$(curl -fsS http://127.0.0.1:3333/health/version | sed -n 's/.*"commit":"\([^"]*\)".*/\1/p')
  [ "$no_ar" = "$quer" ] || erro "A porta 3333 responde a versão '${no_ar:-antiga}', e não a $quer. O serviço está rodando de outra pasta ou há outro processo na porta: veja com 'systemctl cat $SVC' e 'ss -ltnp | grep 3333'. A tela não foi trocada."
  ok "API no ar na versão $no_ar (porta 3333, só local)"
}

# A tela só troca depois de a API nova responder: tela nova com API antiga dá "Rota inexistente".
publicar_tela() {
  cd "$APP_DIR/apps/web"
  [ -f dist.novo/index.html ] || erro "A tela nova não foi gerada."
  rm -rf dist.velho
  if [ -d dist ]; then mv dist dist.velho; fi
  mv dist.novo dist; rm -rf dist.velho
  ok "Tela publicada"
}

# ----------------------------------------------------------------------------------------------- nginx + https
web() {
  azul "Nginx + HTTPS"
  local dominio; dominio=$(envget REVOPS_DOMAIN)
  local cert=/etc/ssl/revops/fullchain.pem key=/etc/ssl/revops/privkey.pem
  if [ -n "$dominio" ]; then cert=/etc/letsencrypt/live/$dominio/fullchain.pem; key=/etc/letsencrypt/live/$dominio/privkey.pem; fi
  if [ -z "$dominio" ] && [ ! -f "$cert" ]; then
    mkdir -p /etc/ssl/revops
    openssl req -x509 -nodes -newkey rsa:2048 -days 825 -subj "/CN=revops" -keyout "$key" -out "$cert" >/dev/null 2>&1
    aviso "Sem domínio: certificado próprio (o navegador vai avisar 'não seguro' — use um domínio para certificado válido)."
  fi
  mkdir -p /etc/nginx/snippets
  touch /etc/nginx/snippets/revops-public-legacy.conf
  cat > /etc/nginx/sites-available/revops <<EOF
server {
  listen 80;
  server_name ${dominio:-_};
  location /.well-known/acme-challenge/ { root /var/www/html; }
  location / { return 301 https://\$host\$request_uri; }
}
server {
  listen 443 ssl http2;
  server_name ${dominio:-_};
  ssl_certificate     $cert;
  ssl_certificate_key $key;
  client_max_body_size 12m;
  root $APP_DIR/apps/web/dist;
  include /etc/nginx/snippets/revops-public-legacy.conf;
  add_header X-Content-Type-Options nosniff always;

  location ~ ^/(api|health|\.well-known)/ {
    proxy_pass http://127.0.0.1:3333;
    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_read_timeout 120s;
  }
  # Endereços públicos do Marketing (Link na Bio e Brand Hub): a API responde, com limites e controle de acesso.
  location ~ ^/(bio|brandhub)(/|\$) {
    proxy_pass http://127.0.0.1:3333;
    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_read_timeout 60s;
  }
  location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; try_files \$uri =404; }
  # RevOps Gestão no celular (ADR-148): o service worker e o manifest nunca ficam presos em cache
  location = /gestao-mobile/sw.js { add_header Cache-Control "no-cache"; add_header Service-Worker-Allowed "/gestao-mobile/"; try_files \$uri =404; }
  location = /gestao-mobile/manifest.webmanifest { default_type application/manifest+json; add_header Cache-Control "no-cache"; try_files \$uri =404; }
  location / { add_header Cache-Control "no-cache"; try_files \$uri /index.html; }
}
EOF
  ln -sf /etc/nginx/sites-available/revops /etc/nginx/sites-enabled/revops
  rm -f /etc/nginx/sites-enabled/default
  if [ -n "$dominio" ] && [ ! -f "/etc/letsencrypt/live/$dominio/fullchain.pem" ]; then
    apt-get install -y -qq certbot >/dev/null
    # primeiro só HTTP para o desafio do Let's Encrypt
    rm -f /etc/nginx/sites-enabled/revops
    sed -n '1,6p' /etc/nginx/sites-available/revops > /etc/nginx/sites-enabled/revops-http
    systemctl reload nginx || systemctl restart nginx
    certbot certonly --webroot -w /var/www/html -d "$dominio" --agree-tos --register-unsafely-without-email -n \
      || erro "Certificado não emitido. O DNS de $dominio aponta para este IP e as portas 80/443 estão abertas?"
    rm -f /etc/nginx/sites-enabled/revops-http
    ln -sf /etc/nginx/sites-available/revops /etc/nginx/sites-enabled/revops
    grep -q '^post_hook' /etc/letsencrypt/cli.ini 2>/dev/null || echo 'post_hook = systemctl reload nginx' >> /etc/letsencrypt/cli.ini
  fi
  nginx -t -q && systemctl reload nginx
  if command -v ufw >/dev/null && ufw status | grep -q active; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi
  ok "Site publicado"
}

# ----------------------------------------------------------------------------------------------- execução
case "$MODO" in
  instalar)
    instalar_pacotes; baixar_codigo; configurar; construir; servico; publicar_tela; web; antivirus ;;
  atualizar)
    [ -f "$ENV_FILE" ] || erro "Ainda não instalado. Rode sem argumentos."
    cp "$ENV_FILE" /root/revops.env.bak
    # O próprio script pode ter mudado: baixa e recomeça já na versão nova.
    if [ -z "${REVOPS_NOVO:-}" ]; then baixar_codigo; cp /root/revops.env.bak "$ENV_FILE"; REVOPS_NOVO=1 exec bash "$APP_DIR/deploy/vm/instalar-revops.sh" atualizar; fi
    baixar_codigo; cp /root/revops.env.bak "$ENV_FILE"; construir; servico; publicar_tela; web; antivirus ;;
  *) erro "Uso: sudo bash $0 [atualizar]" ;;
esac

azul "Pronto"
echo "Endereço: $(envget PUBLIC_URL)"
echo "Logs da API:     journalctl -u $SVC -f"
echo "Reiniciar:       systemctl restart $SVC"
echo "Atualizar:       sudo bash $APP_DIR/deploy/vm/instalar-revops.sh atualizar"
