# Deploy with Coolify

For a server that already runs self-hosted [Coolify](https://coolify.io). Coolify builds the portal from the `Dockerfile` in this repository and takes care of HTTPS and restarts. For a plain server without Coolify, use [Deploy to a cloud server](./deploy.md).

The names in **bold** are Coolify's own, checked against its documentation on 30 December 2026. They can differ a little in your version.

## Two settings you must not skip

| Setting | If you skip it |
|---|---|
| Persistent storage at `/data` (step 3) | **Every redeploy erases all staff and payroll data** |
| Consistent container name (step 4) | During an update, two copies of the portal use one database at the same time |

## 1. Point your domain at the server

At your domain provider, add an **A record** for `portal.example.com` (use your own name) with the Coolify server's IP address. With Cloudflare, choose **DNS only**, so that the portal sees each visitor's real address.

## 2. Add the application

1. Open a project in Coolify and select **+ New**, then **Public Repository**.
2. Paste `https://github.com/debashismca-87/officeregister.git` and select **Check repository**. Keep the branch `main`.
3. Set the **Build pack** to **Dockerfile**. Keep the base directory `/`.
4. Check that **Ports Exposes** is `4000`. Do not publish a port on the host.

Do not deploy yet.

## 3. Add the storage

1. Open **Persistent Storage**, then **Add** > **Volume Mount**.
2. Set the **Destination Path** to `/data`. Leave the **Source Path** empty, so the portal is allowed to write there.
3. Select **Add**.

The database and its daily backups are both in this folder.

## 4. Allow only one copy at a time

Open **Advanced** > **Container** and set **Container naming** to **Consistent name (no rolling updates)**. Coolify then stops the old copy before it starts the new one, so an update means a short pause.

Also leave replicas at one, use one server, and keep preview deployments off.

## 5. Add the secret

1. Open the server's **Terminal** in Coolify and make a random value:

   ```bash
   openssl rand -hex 48
   ```

2. Open the application's **Environment Variables** and add `JWT_SECRET` with that value. Make it available at runtime only, not during the build.

Never share this value. Nothing else is needed: the image already sets the time zone (India), port, proxy setting and database location. To send email too, add the settings in [Email](./email.md). Do not add `HOST` or `SEED_DEMO_DATA`. The second would create demo accounts whose passwords are public.

## 6. Add the domain and deploy

1. Open **Domains**, add `portal.example.com` and choose **https**.
2. Leave Coolify's own **Healthcheck** page disabled. The image has its own check.
3. Select **Deploy** and wait until the application is healthy.

## 7. Create the owner account

Open the application's **Terminal**, choose the running container, and run this with your own details:

```bash
npm run create-admin -- --email you@example.com --name "Your Name"
```

It prints a password once. Sign in at your domain and choose a new one. The line `.env not found. Continuing without it.` is normal here.

## 8. Test the storage before entering real data

1. Select **Redeploy**.
2. Sign in again with the same account.

If the account is gone, the storage in step 3 is wrong. Fix it before you go on.

Then check the rest:

- [ ] The browser shows a secure connection.
- [ ] The deployment log says that rolling updates are not used.
- [ ] Backups leave the server (next section).
- [ ] Departments and this year's holidays are entered.
- [ ] [Accounting rules](./accounting-rules.md) has been read, and an accountant will check the first payroll.

## Backups

The portal makes a checked backup every day in `/data/backups` and keeps the newest 30. They are on the same server, so send copies elsewhere too:

1. In Coolify, add an S3-compatible, SFTP, FTPS or WebDAV storage.
2. Open the application's **Backups**. Under **Storage backups**, select **Add**.
3. Choose the `/data` volume and the frequency `daily`.
4. In the new schedule, turn on that storage as a destination.
5. Select **Back up now**, and check that the run says **Success**.

Each archive also holds the portal's own checked backups. If the live database file in it was copied halfway through a change, use the newest file in `backups`.

An archive holds everyone's salary and personal details. Keep it where only trusted people can open it.

## Restore a backup, or move your data here

1. Open the **server's** terminal, not the container's. While the portal is running, note its image and its volume:

   ```bash
   docker ps --format '{{.Names}}  {{.Image}}'
   docker volume ls
   ```

2. **Stop the application in Coolify.** The next command cannot tell whether it is still running.
3. Restore, with your own volume, image and file names:

   ```bash
   docker run --rm -v VOLUME:/data IMAGE npm run restore -- /data/backups/FILE.db
   ```

   To bring a backup from another computer, copy it to the server first (for example with `scp`), then run:

   ```bash
   chmod 644 upload.db
   docker run --rm -v VOLUME:/data -v "$PWD/upload.db:/upload.db:ro" IMAGE npm run restore -- /upload.db
   rm upload.db
   ```

4. Start the application in Coolify.

The database that was there before is saved in `/data/backups` as `officeregister-before-restore-<time>.db`.

## Install an update

1. In the container's terminal, run `npm run backup`.
2. Select **Redeploy** in Coolify. It downloads the newest version from GitHub.

An application added from a public repository does not update by itself, and that is the safer choice for payroll.

**To go back,** open **Rollback**, choose the earlier image, then restore the backup you just made. Anything entered after it is lost.

**Before you delete or move the application in Coolify,** download a backup. Deleting it can also delete the `/data` volume.

## Problems

| What you see | What to do |
|---|---|
| Container stops at once and the log mentions `JWT_SECRET` | Do step 5, then redeploy |
| `unable to open database file` or permission error | Use a **Volume Mount** without a source path (step 3) |
| "No available server" or 502 | Check that the application is healthy and **Ports Exposes** is `4000` |
| No secure connection | Check the A record, and that ports 80 and 443 are open |
| Data gone after a redeploy | The storage was missing or its name changed. Do not enter anything new. Look for the old volume with `docker volume ls` |

More in [Troubleshooting](./troubleshooting.md).
