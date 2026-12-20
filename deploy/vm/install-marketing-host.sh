#!/usr/bin/env bash
# Run ONLY on the dedicated external Ubuntu VM after installing nginx, openssl 3, clamav, openssh-server.
# Arguments: signature public PEM, SSH public key, existing independent htpasswd file.
set -euo pipefail
[[ $EUID -eq 0 && $# -eq 3 ]] || { echo 'Usage (dedicated VM only): sudo bash install-marketing-host.sh SIGNING_PUBLIC.pem SSH_PUBLIC.pub STAFF.htpasswd'; exit 2; }
[[ "${BKT_CONFIRM_ISOLATED_HOST:-}" == YES ]] || { echo 'Set BKT_CONFIRM_ISOLATED_HOST=YES only on the external VM.'; exit 2; }
scriptdir="$(cd "$(dirname "$0")" && pwd)"
for cmd in nginx openssl clamscan python3 sshd systemctl ssh-keygen; do command -v "$cmd" >/dev/null || { echo "Missing dependency: $cmd"; exit 2; }; done
openssl version | grep -q '^OpenSSL 3\.' || { echo 'OpenSSL 3 required'; exit 2; }
nginx -V 2>&1 | grep -q -- '--with-http_auth_request_module' || { echo 'Nginx auth_request required'; exit 2; }
[[ -f "$1" && -f "$2" && -s "$3" ]] || exit 2
# Public key only: reject private keys and malformed PEM.
grep -q '^-----BEGIN PUBLIC KEY-----$' "$1" || exit 2
openssl pkey -pubin -in "$1" -text -noout | grep -q ED25519 || exit 2
ssh-keygen -lf "$2" >/dev/null
key="$(awk 'NR==1 {print $1" "$2} END {if(NR!=1)exit 1}' "$2")"
[[ "$key" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+$ ]] || exit 2
if ! id bkt-publish >/dev/null 2>&1; then
 useradd --system --create-home --home-dir /var/lib/bkt-publish --shell /bin/sh bkt-publish
fi
install -d -o root -g root -m 755 /usr/local/lib/bkt-marketing /etc/bkt-marketing
install -d -o bkt-publish -g bkt-publish -m 755 /srv/bkt-marketing
install -m 644 -o root -g root "$1" /etc/bkt-marketing/public.pem
install -m 640 -o root -g www-data "$3" /etc/nginx/bkt-staff.htpasswd
for file in publish-marketing.py receive-marketing.py marketing-lease.py expire-marketing.py revoke-marketing.py; do install -o root -g root -m 755 "$scriptdir/$file" /usr/local/lib/bkt-marketing/; done
chown root:root /var/lib/bkt-publish; chmod 755 /var/lib/bkt-publish
install -d -o root -g root -m 755 /var/lib/bkt-publish/.ssh
printf 'restrict,command="/usr/local/lib/bkt-marketing/receive-marketing.py" %s\n' "$key" > /var/lib/bkt-publish/.ssh/authorized_keys
chown root:root /var/lib/bkt-publish/.ssh/authorized_keys; chmod 644 /var/lib/bkt-publish/.ssh/authorized_keys
# Dedicated identity cannot open a shell or forward traffic. ForceCommand is independent of key restrictions.
cat >/etc/ssh/sshd_config.d/90-bkt-marketing.conf <<'EOF'
Match User bkt-publish
    AuthenticationMethods publickey
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    PermitTTY no
    X11Forwarding no
    AllowAgentForwarding no
    AllowTcpForwarding no
    PermitTunnel no
    ForceCommand /usr/local/lib/bkt-marketing/receive-marketing.py
Match all
EOF
sshd -t
systemctl reload ssh
for f in marketing-lease.service marketing-expire.service marketing-expire.timer; do install -m 644 "$scriptdir/$f" /etc/systemd/system/; done
install -m 644 "$scriptdir/nginx-marketing.example.conf" /etc/nginx/snippets/bkt-brand-public.conf
install -m 644 "$scriptdir/nginx-marketing-staff.example.conf" /etc/nginx/snippets/bkt-brand-staff.conf
install -m 644 "$scriptdir/nginx-marketing-bio.example.conf" /etc/nginx/snippets/bkt-bio-public.conf
systemctl daemon-reload
systemctl enable --now marketing-lease.service marketing-expire.timer
# No DNS, TLS or public server enabled automatically. Configure each HTTPS vhost explicitly and run nginx -t.
echo 'External host receiver and lease gate ready. Configure TLS/DNS vhosts and firewall, then validate staging.'
