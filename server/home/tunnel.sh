#!/usr/bin/env bash
# Connects this server to its Cloudflare tunnel. Asks for the tunnel's code without showing it on the screen.
#   sudo bash server/home/tunnel.sh
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
read -rsp "Paste the tunnel's code (it stays hidden), then press Enter: " given
echo
token="${given##* }" # Cloudflare shows a whole command; the code is its last word.
[[ "$token" =~ ^eyJ[A-Za-z0-9+/=_-]{80,}$ ]] || { echo "That doesn't look like a tunnel code. Nothing was changed." >&2; exit 1; }
(umask 077; printf '%s' "$token" > /etc/hevyload/tunnel-token)
systemctl enable -q hevyload-tunnel
systemctl restart hevyload-tunnel
for _ in $(seq 20); do
    if journalctl -u hevyload-tunnel --since "-30s" --no-pager -q | grep -q "Registered tunnel connection"; then
        echo "The tunnel is connected."; exit 0
    fi
    sleep 1
done
echo "The tunnel didn't connect. See: journalctl -u hevyload-tunnel -n 30" >&2; exit 1
