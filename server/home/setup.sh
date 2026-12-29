#!/usr/bin/env bash
# Installs or updates only HevyLoad's Garmin connection on a Debian 13 home server that also runs other things.
# It leaves the firewall, restarts, Docker and system updates alone. Safe to run again.
#   sudo bash server/home/setup.sh                    installs or updates
#   sudo bash server/home/setup.sh --connections DIR  also replaces the saved Garmin sign-ins with the ones in DIR
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
from=""
if [ "${1:-}" = "--connections" ]; then
    from="${2:?Name the folder with the connections}"
    for needed in key owner.txt users; do
        [ -e "$from/$needed" ] || { echo "$from/$needed is missing." >&2; exit 1; }
    done
elif [ $# -gt 0 ]; then
    echo "Unknown option: $1" >&2; exit 1
fi
for needed in .env scripts/serve-web.js scripts/garmin/api.js cloudflare/run-steps.mjs server/requirements.txt; do
    [ -e "$here/$needed" ] || { echo "The package is incomplete: $needed is missing." >&2; exit 1; }
done
if ! systemctl is-active -q hevyload-garmin-home && [ -n "$(ss -Hltn 'sport = :8090')" ]; then
    echo "Something else already uses port 8090, so nothing was changed." >&2; exit 1
fi

echo "Installing Node, Python's venv and cloudflared"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q --no-install-recommends ca-certificates curl nodejs openssl python3-venv
if ! command -v cloudflared >/dev/null; then
    curl -fsSL https://pkg.cloudflare.com/cloudflare-public-v2.gpg -o /usr/share/keyrings/cloudflare-public-v2.gpg
    echo 'deb [signed-by=/usr/share/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main' > /etc/apt/sources.list.d/cloudflared.list
    apt-get update -q
    apt-get install -y -q cloudflared
fi

echo "Installing the Garmin connection"
id hevyload >/dev/null 2>&1 || useradd --system --home-dir /var/lib/hevyload --shell /usr/sbin/nologin hevyload
install -d -m 755 /etc/hevyload /opt/hevyload
[ -x /opt/hevyload/venv/bin/pip ] || python3 -m venv --clear /opt/hevyload/venv
/opt/hevyload/venv/bin/pip install -q --disable-pip-version-check --only-binary :all: -r "$here/server/requirements.txt"
rm -rf /opt/hevyload/app.new
install -d -m 755 /opt/hevyload/app.new
cp -r "$here/.env" "$here/scripts" "$here/cloudflare" /opt/hevyload/app.new/
chown -R root:root /opt/hevyload/app.new
chmod -R u=rwX,go=rX /opt/hevyload/app.new

! systemctl is-active -q hevyload-garmin-home || systemctl stop hevyload-garmin-home
if [ -n "$from" ]; then
    install -m 600 "$from/key" /etc/hevyload/garmin-key
    install -m 644 "$from/owner.txt" /etc/hevyload/accounts.txt
    install -d -m 700 -o hevyload -g hevyload /var/lib/hevyload /var/lib/hevyload/users
    install -m 600 -o hevyload -g hevyload "$from"/users/*.json /var/lib/hevyload/users/
fi
[ -s /etc/hevyload/garmin-key ] || (umask 077; openssl rand -base64 32 > /etc/hevyload/garmin-key)
[ -e /etc/hevyload/accounts.txt ] || install -m 644 /dev/null /etc/hevyload/accounts.txt
rm -rf /opt/hevyload/app.old
[ ! -e /opt/hevyload/app ] || mv /opt/hevyload/app /opt/hevyload/app.old
mv /opt/hevyload/app.new /opt/hevyload/app
install -m 644 "$here"/server/home/*.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q hevyload-garmin-home
systemctl restart hevyload-garmin-home

# Without a sign-in the service answers 403, which shows that it is up and closed to strangers.
for _ in $(seq 20); do
    code="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8090/api/garmin || true)"
    [ "$code" != 403 ] || break
    sleep 1
done
[ "$code" = 403 ] || { echo "The Garmin connection didn't start. See: journalctl -u hevyload-garmin-home -n 50" >&2; exit 1; }
echo "The Garmin connection is running on this server."
