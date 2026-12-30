# Deploy to a cloud server

**Using Coolify?** Follow [Deploy with Coolify](./deploy-coolify.md) instead.

These steps put the portal on your own Ubuntu server, with HTTPS, a restart after every reboot, and daily backups. Type the commands on the server over SSH unless a step says otherwise.

## What you need

- **A virtual server (VPS)** with Ubuntu 24.04 or later and about 2 GB of memory. Any provider works.
- **A domain name**, such as `portal.example.com`. HTTPS needs one.
- **SSH access** with a user that can run `sudo`.

**Do not use serverless or free app hosting** such as Vercel or Netlify. The portal keeps all its data in one SQLite file, and those hosts do not keep files on disk. Run one copy of the portal only, never two on the same database.

Replace these wherever they appear:

| Example | Use |
|---|---|
| `portal.example.com` | Your domain |
| `you@example.com`, `"Your Name"` | The company owner's details |
| `user@portal.example.com` | Your SSH login |

## 1. Point the domain at the server

At your domain provider, add an **A record** for `portal.example.com` with the server's public IP address. Continue when this command, run on any computer, shows that address:

```bash
nslookup portal.example.com
```

## 2. Prepare the server

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl ufw
sudo timedatectl set-timezone Asia/Kolkata
sudo ufw allow OpenSSH
sudo ufw allow 80,443/tcp
sudo ufw enable
```

The time zone matters: check-in times, leave and payroll months use the server's clock.

If your provider has its own firewall page, open ports 22, 80 and 443 there too. Do not open port 4000.

## 3. Install Node.js and Caddy

Node.js 26, from [NodeSource](https://github.com/nodesource/distributions):

```bash
curl -fsSL https://deb.nodesource.com/setup_26.x -o nodesource_setup.sh
sudo -E bash nodesource_setup.sh
sudo apt install -y nodejs
node --version
```

The version must be 22.13 or newer.

Caddy handles HTTPS and renews the certificate by itself. These are its [official steps](https://caddyserver.com/docs/install#debian-ubuntu-raspbian):

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
```

## 4. Download and build the portal

The portal gets its own user. Its code goes in `/opt/officeregister` and its data in `/var/lib/officeregister`, so an update never touches the data.

```bash
sudo adduser --system --group --home /var/lib/officeregister officeregister
sudo chmod 700 /var/lib/officeregister
sudo install -d -o officeregister -g officeregister /opt/officeregister
cd /opt/officeregister
sudo -H -u officeregister git clone https://github.com/debashismca-87/officeregister.git .
sudo -H -u officeregister npm ci
sudo -H -u officeregister npm run build
```

Run every later command from `/opt/officeregister` too.

## 5. Create the settings file

This writes `.env` with a new random secret:

```bash
sudo -H -u officeregister sh -c 'umask 077; cat > .env <<EOF
JWT_SECRET=$(openssl rand -hex 48)
HOST=127.0.0.1
PORT=4000
TRUST_PROXY=1
DB_PATH=/var/lib/officeregister/officeregister.db
EOF'
```

- Never share this file or put it on GitHub.
- To send email too, add the settings in [Email](./email.md).
- Do not set `SEED_DEMO_DATA`. It would create demo accounts whose passwords are public.
- `TRUST_PROXY=1` is for Caddy alone. With Cloudflare, choose "DNS only"; otherwise Caddy reports Cloudflare's address for every visitor, and the sign-in limit is shared by all of them.

## 6. Create the owner, or move your data

**Starting fresh:**

```bash
sudo -H -u officeregister npm run create-admin -- --email you@example.com --name "Your Name"
```

It prints a password once. You choose a new one at first sign-in.

**Moving the portal from your own computer instead:**

1. On your computer, stop the portal. In the project folder, run `npm run backup`. It prints the name of the new file.
2. From the same folder, send that file to the server:

   ```bash
   scp server/data/backups/officeregister-<time>.db user@portal.example.com:upload.db
   ```

3. On the server, restore it and delete the uploaded copies:

   ```bash
   sudo install -o officeregister -m 600 ~/upload.db /var/lib/officeregister/upload.db
   sudo -H -u officeregister npm run restore -- /var/lib/officeregister/upload.db
   sudo rm ~/upload.db /var/lib/officeregister/upload.db
   ```

Your old password works. Stop using the copy on your computer, or the two will hold different data.

## 7. Start the portal

```bash
sudo cp deploy/officeregister.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now officeregister
curl http://127.0.0.1:4000/api/health
```

The last command must answer `{"ok":true,...}`. If not, see [Problems](#problems).

## 8. Turn on HTTPS

This replaces Caddy's whole configuration. If the server already hosts another site, edit the file by hand and add these lines instead.

```bash
sudo tee /etc/caddy/Caddyfile <<'EOF'
portal.example.com {
	encode
	reverse_proxy 127.0.0.1:4000
}
EOF
sudo systemctl reload caddy
```

Open `https://portal.example.com`. The first visit can take a minute while Caddy gets the certificate.

## 9. Check before staff use it

- [ ] The browser shows a secure connection, and `http://` moves to `https://`.
- [ ] `http://portal.example.com:4000` does not open.
- [ ] You can sign in, and you have changed the first password.
- [ ] After `sudo reboot`, the portal opens again by itself.
- [ ] `sudo ls /var/lib/officeregister/backups` shows an `-auto-` file.
- [ ] A backup has been copied off the server (next section).
- [ ] Departments and this year's holidays are entered.
- [ ] [Accounting rules](./accounting-rules.md) has been read, and an accountant will check the first payroll.

## Backups

The portal makes a checked backup every day in `/var/lib/officeregister/backups` and keeps the newest 30. If the server is lost, those are lost too, so do at least one of these:

- **Turn on snapshots** at your cloud provider.
- **Attach a second disk.** Suppose it is mounted at `/mnt/backup`:

  ```bash
  sudo install -d -o officeregister -g officeregister -m 700 /mnt/backup/officeregister
  echo 'BACKUP_COPY_DIR=/mnt/backup/officeregister' | sudo tee -a .env
  sudo systemctl edit officeregister
  ```

  In the editor, add these two lines and save. Then run `sudo systemctl restart officeregister`.

  ```ini
  [Service]
  ReadWritePaths=/mnt/backup/officeregister
  ```

- **Download a copy** to your computer now and then. On the server, make one:

  ```bash
  sudo -H -u officeregister npm run backup
  sudo install -o "$USER" -m 600 /var/lib/officeregister/backups/officeregister-<time>.db ~/portal-backup.db
  ```

  Then on your computer:

  ```bash
  scp user@portal.example.com:portal-backup.db .
  ```

  Delete `~/portal-backup.db` from the server afterwards.

A backup holds everyone's salary and personal details. Keep it where only trusted people can open it.

**To restore one:**

```bash
sudo systemctl stop officeregister
sudo -H -u officeregister npm run restore -- /var/lib/officeregister/backups/<file>
sudo systemctl start officeregister
```

## Install an update

The portal is offline for a minute or two. Note the version that `git rev-parse` prints, in case you need to go back.

```bash
cd /opt/officeregister
git -c safe.directory=/opt/officeregister rev-parse --short HEAD
sudo -H -u officeregister npm run backup
sudo systemctl stop officeregister
sudo -H -u officeregister git pull --ff-only
sudo -H -u officeregister npm ci
sudo -H -u officeregister npm run build
sudo systemctl start officeregister
curl http://127.0.0.1:4000/api/health
```

**To go back,** stop the portal, run `sudo -H -u officeregister git checkout <old version>`, repeat `npm ci` and `npm run build`, restore the backup you just made, and start the portal. Anything entered after that backup is lost. Before the next update, run `sudo -H -u officeregister git checkout main`.

Update Ubuntu, Node.js and Caddy about once a month with `sudo apt update && sudo apt upgrade -y`.

## Problems

| What you see | What to do |
|---|---|
| The health check does not answer | Run `sudo journalctl -u officeregister -n 50`. The reason is usually in the last lines |
| `JWT_SECRET` error in that log | `.env` is missing or empty. Repeat step 5 |
| `EROFS` or "read-only" in that log | The portal is writing outside its data folder. Check `DB_PATH`, or add `ReadWritePaths` for the backup folder |
| Page shows 502 | Caddy is running but the portal is not. Run `sudo systemctl status officeregister` |
| No secure connection | Check the A record and that ports 80 and 443 are open, then run `sudo journalctl -u caddy -n 50` |
| Times are wrong by 5½ hours | Repeat the time zone command in step 2, then restart the portal |
| `npm run build` is "Killed" | The server ran out of memory. Use 2 GB, or add swap space |

More in [Troubleshooting](./troubleshooting.md).
