#!/usr/bin/env bash
# Installs or updates HevyLoad on an Ubuntu 24.04 (or newer) server. Safe to run again: keys, accounts and Garmin
# connections are kept. Run it from the unpacked package:  sudo bash server/setup.sh
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
for needed in .env dist/index.html scripts/serve-web.js server/hevyload.service; do
    [ -e "$here/$needed" ] || { echo "The package is incomplete: $needed is missing." >&2; exit 1; }
done

echo "Installing what HevyLoad needs"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl nodejs openssl python3-venv ufw unattended-upgrades
node -e 'if (parseInt(process.versions.node) < 18) { console.error("Node 18 or newer is needed. Use Ubuntu 24.04 or newer."); process.exit(1); }'
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 12) else "Python 3.12 or newer is needed. Use Ubuntu 24.04 or newer.")'

echo "Turning on the firewall and automatic security updates"
# Only SSH is open. Cloudflare's connection goes out from here, so the app needs no open port.
ufw allow OpenSSH >/dev/null
ufw --force enable >/dev/null
cat > /etc/apt/apt.conf.d/52hevyload <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
APT

echo "Preparing keys"
id hevyload >/dev/null 2>&1 || useradd --system --home-dir /var/lib/hevyload --shell /usr/sbin/nologin hevyload
install -d -m 755 /etc/hevyload /opt/hevyload
for name in garmin-key sync-key; do
    [ -s "/etc/hevyload/$name" ] || (umask 077; openssl rand -base64 32 > "/etc/hevyload/$name")
done
[ -e /etc/hevyload/accounts.txt ] || cat > /etc/hevyload/accounts.txt <<'LIST'
# HevyLoad accounts that may connect Garmin: one account id on each line. Changes work straight away.
LIST
chmod 644 /etc/hevyload/accounts.txt

echo "Installing the Garmin tool"
[ -x /opt/hevyload/venv/bin/python ] || python3 -m venv /opt/hevyload/venv
/opt/hevyload/venv/bin/pip install -q --disable-pip-version-check -r "$here/server/requirements.txt"

echo "Installing the app"
rm -rf /opt/hevyload/app.new
install -d -m 755 /opt/hevyload/app.new
cp -r "$here/.env" "$here/dist" "$here/scripts" "$here/cloudflare" "$here/server" /opt/hevyload/app.new/
chown -R root:root /opt/hevyload/app.new
chmod -R u=rwX,go=rX /opt/hevyload/app.new
rm -rf /opt/hevyload/app.old
[ ! -e /opt/hevyload/app ] || mv /opt/hevyload/app /opt/hevyload/app.old
mv /opt/hevyload/app.new /opt/hevyload/app
install -m 644 "$here"/server/hevyload.service "$here"/server/hevyload-garmin.service "$here"/server/hevyload-garmin.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q hevyload.service hevyload-garmin.timer
systemctl restart hevyload.service hevyload-garmin.timer

for _ in $(seq 20); do
    if curl -fsS -o /dev/null http://127.0.0.1:8090/ 2>/dev/null; then up=1; break; fi
    sleep 1
done
[ "${up:-}" = 1 ] || { echo "The app didn't start. See: journalctl -u hevyload -n 50" >&2; exit 1; }

echo
echo "HevyLoad is running on this server."
echo "To let it save Garmin runs, run this once in the Supabase SQL editor:"
echo "  insert into private.server_keys (hash) values (decode('$(tr -d '\n' < /etc/hevyload/sync-key | sha256sum | cut -d' ' -f1)', 'hex')) on conflict do nothing;"
