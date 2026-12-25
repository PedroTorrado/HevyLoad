# Running HevyLoad on a server

One small Ubuntu server runs the app, the Garmin sign-in and a daily fetch of everyone's runs. Cloudflare gives it an
HTTPS address. Workouts, plans and logins stay in Supabase.

## 1. Test Garmin first

Garmin may refuse sign-ins from rented servers, so find out before setting up the rest. Hetzner bills by the hour.

1. Rent an **Ubuntu 24.04** (or newer) server with 2 GB of memory or more. Add your SSH key when it asks, not a password.
2. On your PC, make the package and copy it over. Replace `SERVER` with the server's IP address.

   ```powershell
   npm run server:pack
   ```
   ```powershell
   scp hevyload-server.tar.gz root@SERVER:
   ```
3. On the server (`ssh root@SERVER`), unpack and install it. This takes a few minutes.

   ```bash
   mkdir -p hevyload && tar -xzf hevyload-server.tar.gz -C hevyload && bash hevyload/server/setup.sh
   ```
4. Add your account id (Supabase > Authentication > Users > your user > User UID) on its own line:

   ```bash
   nano /etc/hevyload/accounts.txt
   ```
5. From your PC, open a private connection to the server and leave it running:

   ```powershell
   ssh -N -L 8091:127.0.0.1:8090 root@SERVER
   ```

   Open `http://localhost:8091`, sign in, and connect Garmin under Profile > Garmin.

If Garmin refuses even though the same login works on your PC, it is probably blocking the server. Delete the server and
use Cloudflare's free hosting with run files instead.

## 2. Let the server save runs

1. Apply `supabase/migrations/20261225120000_garmin_import_runs.sql` to the database.
2. Run the `insert into private.server_keys` line that `setup.sh` printed in the Supabase SQL editor.
3. Fetch the runs now instead of waiting for the evening, and read the result:

   ```bash
   systemctl start hevyload-garmin; journalctl -u hevyload-garmin -n 20
   ```

The server's key can only add Garmin runs. It can't read or change anything else in the database.

## 3. Give it an address

1. **Close sign-ups before the app is public:** in Supabase under Authentication, turn off new user sign-ups.
2. Add your domain to Cloudflare.
3. Install Cloudflare's connector on the server:

   ```bash
   curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
   echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' > /etc/apt/sources.list.d/cloudflared.list
   apt-get update && apt-get install -y cloudflared
   ```
4. In Cloudflare, create a tunnel under Networking > Tunnels. It shows a `cloudflared service install` command with a
   secret token: run that on the server yourself, and don't share it.
5. In the tunnel, add a published application: your chosen name, with the service `http://localhost:8090`.
6. In Supabase under Authentication > URL Configuration, add `https://YOUR-ADDRESS/auth/reset-password`, so password
   reset links work.
7. In `.env` on your PC, set `EXPO_PUBLIC_APP_ADDRESS=https://YOUR-ADDRESS`, then make and upload the package again.

## Changing things later

- **New version of the app:** repeat steps 2 and 3 of part 1. Keys, accounts and Garmin connections are kept.
- **Add someone:** create their user in Supabase (Authentication > Users), then add their id to
  `/etc/hevyload/accounts.txt`. They connect their own Garmin from their Profile.
- **Remove someone:** ask them to disconnect Garmin first, then delete their line. If they can't, also delete
  `/var/lib/hevyload/users/THEIR-ID.json`.
- **Updates and restarts:** security updates install themselves, and the server restarts at 04:30 server time when one
  needs it. The app starts again by itself.
- **Something is wrong:** `systemctl status hevyload` and `journalctl -u hevyload-garmin -n 50`.
- **The server is lost:** nothing important goes with it. Set up a new one; everyone connects Garmin again.
