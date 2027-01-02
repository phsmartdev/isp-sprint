#!/usr/bin/env bash
# Executar somente na VM, após integrar o código: sudo bash /opt/revops/deploy/vm/ativar-portal.sh clientes.bktele.com.br
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Execute com sudo." >&2; exit 1; }
APP=/opt/revops
ENV=$APP/.env
DOMAIN=$1
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])$ ]] && [[ "$DOMAIN" == *.* ]] && [[ "$DOMAIN" != *..* ]] || { echo "Domínio inválido." >&2; exit 1; }
INTERNAL=$(sed -n 's/^REVOPS_DOMAIN=//p' "$ENV" | tail -1)
[ "$DOMAIN" != "$INTERNAL" ] || { echo "O domínio precisa ser distinto do RevOps." >&2; exit 1; }
ORIGIN="https://$DOMAIN"
[ -f "$APP/deploy/vm/portal-gateway.mjs" ] || exit 1
[ -d "$APP/apps/web/dist-portal" ] || (cd "$APP/apps/web" && pnpm exec vite build --config vite.portal.config.ts)
id revops-portal >/dev/null 2>&1 || useradd --system --home /nonexistent --shell /usr/sbin/nologin revops-portal
install -d -m 755 /opt/revops-portal /var/www/revops-portal /etc/nginx/snippets
install -m 644 "$APP/deploy/vm/portal-gateway.mjs" /opt/revops-portal/gateway.mjs
# A raiz pública é exclusivamente o build externo; não há symlink para a distribuição interna.
cp -a "$APP/apps/web/dist-portal/." /var/www/revops-portal/
chown -R root:root /var/www/revops-portal
find /var/www/revops-portal -type d -exec chmod 755 {} +
find /var/www/revops-portal -type f -exec chmod 644 {} +
# Certificado antes de habilitar a origem ou modificar links.
if [ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  command -v certbot >/dev/null || apt-get install -y certbot
  cat > /etc/nginx/sites-available/revops-portal-http <<EOF
server {
 listen 80;
 server_name $DOMAIN;
 location /.well-known/acme-challenge/ { root /var/www/html; }
 location / { return 404; }
}
EOF
  ln -sfn /etc/nginx/sites-available/revops-portal-http /etc/nginx/sites-enabled/revops-portal-http
  nginx -t && systemctl reload nginx
  certbot certonly --webroot -w /var/www/html -d "$DOMAIN" --agree-tos --register-unsafely-without-email -n
  rm -f /etc/nginx/sites-enabled/revops-portal-http
fi
SECRET=$(sed -n 's/^EXTERNAL_GATEWAY_SECRET=//p' "$ENV" | tail -1)
[[ "$SECRET" =~ ^[a-f0-9]{64}$ ]] || SECRET=$(openssl rand -hex 32)
umask 077
printf 'EXTERNAL_PUBLIC_URL=%s\nEXTERNAL_GATEWAY_SECRET=%s\n' "$ORIGIN" "$SECRET" > /etc/revops-portal.env
chmod 600 /etc/revops-portal.env
cat > /etc/systemd/system/revops-portal.service <<EOF
[Unit]
Description=BKT - gateway público sem acesso a segredos internos
After=network.target revops-api.service
[Service]
User=revops-portal
WorkingDirectory=/opt/revops-portal
EnvironmentFile=/etc/revops-portal.env
ExecStart=/usr/bin/node /opt/revops-portal/gateway.mjs
Restart=on-failure
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
InaccessiblePaths=/opt/revops
CapabilityBoundingSet=
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
IPAddressDeny=any
IPAddressAllow=localhost
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/nginx/sites-available/revops-portal <<EOF
server {
 listen 80;
 server_name $DOMAIN;
 location /.well-known/acme-challenge/ { root /var/www/html; }
 location / { return 301 https://$DOMAIN\$request_uri; }
}
server {
 listen 443 ssl http2;
 server_name $DOMAIN;
 ssl_certificate /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
 ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
 root /var/www/revops-portal;
 access_log off;
 error_log /var/log/nginx/revops-portal-error.log crit;
 client_max_body_size 64k;
 add_header Cache-Control "no-store, private" always;
 add_header Referrer-Policy no-referrer always;
 add_header X-Content-Type-Options nosniff always;
 add_header X-Frame-Options DENY always;
 add_header X-Robots-Tag "noindex, nofollow, noarchive" always;
 add_header Strict-Transport-Security "max-age=31536000" always;
 add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
 add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; frame-src https://www.youtube-nocookie.com https://player.vimeo.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'" always;
 location ^~ /api/v1/public/ {
   proxy_pass http://127.0.0.1:3334;
   proxy_http_version 1.1;
   proxy_pass_request_headers off;
   proxy_set_header Host $DOMAIN;
   proxy_set_header Origin \$http_origin;
   proxy_set_header Sec-Fetch-Site \$http_sec_fetch_site;
   proxy_set_header Content-Type \$content_type;
   proxy_set_header User-Agent \$http_user_agent;
   proxy_set_header X-Real-IP \$remote_addr;
   proxy_read_timeout 25s;
 }
 # newsletter (inscrição, confirmação, saída) e formulário do site (WordPress): o gateway libera só esses endereços
 location ^~ /api/v1/hooks/ {
   proxy_pass http://127.0.0.1:3334;
   proxy_http_version 1.1;
   proxy_pass_request_headers off;
   proxy_set_header Host $DOMAIN;
   proxy_set_header Origin \$http_origin;
   proxy_set_header Sec-Fetch-Site \$http_sec_fetch_site;
   proxy_set_header Content-Type \$content_type;
   proxy_set_header User-Agent \$http_user_agent;
   proxy_set_header X-Real-IP \$remote_addr;
   proxy_read_timeout 25s;
 }
 location ^~ /assets/ { try_files \$uri =404; }
 location ^~ /brand/ { try_files \$uri =404; }
 location ^~ /ods/ { try_files \$uri =404; }
 location ~ "^/(p|k|j|r|a)/[A-Za-z0-9_-]{20,100}\$" { try_files /portal.html =404; }
 location / { return 404; }
}
EOF
ln -sfn /etc/nginx/sites-available/revops-portal /etc/nginx/sites-enabled/revops-portal
# A página antiga redireciona somente links conhecidos; também protege URLs antigas nos e-mails.
cat > /etc/nginx/snippets/revops-public-legacy.conf <<EOF
location ~ "^/(p|k|j|r|a)/[A-Za-z0-9_-]{20,100}\$" {
 access_log off;
 return 302 https://$DOMAIN\$uri;
}
location ~ "^/api/v1/public/(open|mail-open|files)/[A-Za-z0-9_.-]{20,300}\$" {
 access_log off;
 return 302 https://$DOMAIN\$uri;
}
location ~ ^/api/v1/public/(survey|kickoff|journey|notices|apresentacao)/ {
 access_log off;
 return 404;
}
EOF
# O include deve preceder o location regex genérico /api do vhost interno.
PRIVATE=/etc/nginx/sites-available/revops
if ! grep -q 'include /etc/nginx/snippets/revops-public-legacy.conf;' "$PRIVATE"; then
  sed -i '\|root /opt/revops/apps/web/dist;|a\  include /etc/nginx/snippets/revops-public-legacy.conf;' "$PRIVATE"
fi
nginx -t
systemctl daemon-reload
systemctl enable --now revops-portal
# Só habilitar a proteção do servidor após gateway estar disponível.
cp -p "$ENV" "$ENV.pre-portal"
sed -i '/^EXTERNAL_PUBLIC_URL=/d; /^EXTERNAL_GATEWAY_SECRET=/d' "$ENV"
printf '\nEXTERNAL_PUBLIC_URL=%s\nEXTERNAL_GATEWAY_SECRET=%s\n' "$ORIGIN" "$SECRET" >> "$ENV"
if ! systemctl restart revops-api; then cp -p "$ENV.pre-portal" "$ENV"; systemctl restart revops-api; exit 1; fi
ok=false
for i in $(seq 1 30); do
 if curl -fsS http://127.0.0.1:3333/health/live >/dev/null; then ok=true; break; fi
 sleep 1
done
if [ "$ok" != true ]; then cp -p "$ENV.pre-portal" "$ENV"; systemctl restart revops-api; exit 1; fi
systemctl reload nginx
# A verificação sem token deve falhar, em ambas as superfícies.
[ "$(curl -s -o /dev/null -w '%{http_code}' "$ORIGIN/api/v1/auth/login")" = 404 ] || { echo 'Falha: portal deve recusar o login interno'; exit 1; }
echo "Portal habilitado: $ORIGIN. Faça o teste com um link real e confira a VM."
