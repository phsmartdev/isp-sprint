#!/usr/bin/env bash
# Run as the API service identity on the INTERNAL RevOps VM. No secret material is printed.
set -euo pipefail
[[ $# -eq 1 && "$1" == /* ]] || { echo 'Usage: bash prepare-marketing-keys.sh /absolute/private/directory'; exit 2; }
dir="$1"
umask 077
mkdir -p "$dir"; chmod 700 "$dir"
[[ ! -e "$dir/signing.pem" && ! -e "$dir/transport" ]] || { echo 'Existing keys found; refusing to overwrite. Use a controlled rotation procedure.'; exit 2; }
openssl genpkey -algorithm ED25519 -out "$dir/signing.pem"
openssl pkey -in "$dir/signing.pem" -pubout -out "$dir/signing.pub.pem"
ssh-keygen -q -t ed25519 -N '' -C bkt-marketing-publication -f "$dir/transport"
chmod 600 "$dir/signing.pem" "$dir/transport"
echo "Transfer ONLY signing.pub.pem and transport.pub to the external host."
echo "Verify its SSH host key fingerprint independently before creating known_hosts."
