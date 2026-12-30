# Getting Started

## Prerequisites

- **Node.js 22.13 or newer** (developed and tested on Node 26). The API uses Node's built-in `node:sqlite` module, which works without a flag from Node 22.13. Check with `node --version`.
- **npm** (bundled with Node).
- A modern browser (Chrome, Edge, Firefox, Safari) — the UI uses native `<dialog>`, CSS custom properties and `color-mix`-free tokens.
- No external database server, no native build tools (no `better-sqlite3` / `bcrypt` compilation), no Python.

## Install and run (development)

```bash
npm install
npm run dev
```

`npm run dev` runs `scripts/dev.mjs`, which starts two processes side by side:

1. **API server** — `node server/index.mjs` on **http://localhost:4000**. The dev script supplies a development-only `JWT_SECRET` and sets `SEED_DEMO_DATA=1` (demo seeding) for this process.
2. **Vite dev server** — `client/vite.config.js` on **http://localhost:5173**, proxying `/api` to port 4000

Open **http://localhost:5173** in the browser. In development builds the login screen shows demo accounts with **Use** buttons (this panel is excluded from production builds). You can also sign in manually with a demo-seeded database:

| Role | Email | Password |
|---|---|---|
| Admin | `admin@chakraborty.in` | `Admin@123` |
| HR | `hr@chakraborty.in` | `Hr@1234` |
| Employee | `priya.sen@chakraborty.in` | `Welcome@123` |
| Employee | `rahul.banerjee@chakraborty.in` | `Welcome@123` |
| Employee | `ritu.agarwal@chakraborty.in` | `Welcome@123` |

Press `Ctrl + C` in the terminal to stop both processes.

### What happens on first start

- The API checks `JWT_SECRET` **before anything else**. If it is missing or blank the process exits with code 1 and prints an explanation; it does not start. (`npm run dev` and `npm test` pass their own development/test secrets.)
- The server opens (or creates) `server/data/officeregister.db`.
- The full schema is created if missing and startup migrations run (adds newer columns/tables to older databases).
- If the `users` table is empty:
  - when `SEED_DEMO_DATA` is enabled (`1`, `true` or `yes` — `npm run dev` and the test runners set this), `server/seed.mjs` seeds demo data relative to **today's date**;
  - otherwise **nothing is seeded**. A production start on an empty database creates no accounts (and no known-password demo accounts). Bootstrap the first admin with `npm run create-admin` (see below).
- The API logs `Chakraborty Enterprise API listening on http://localhost:4000`.

## Production-style run

```bash
npm run build   # builds client/dist with Vite
# JWT_SECRET is required — the server refuses to start without it
$env:JWT_SECRET = "<long random string>"      # PowerShell; bash: export JWT_SECRET="<long random string>"
npm start       # Express serves API + client/dist on port 4000
```

Open **http://localhost:4000**. A single Node process serves both the SPA and `/api`; no proxy is needed. Any non-API `GET` falls back to `client/dist/index.html`, so client-side routes deep-link correctly.

On an empty production database, create the first administrator once:

```bash
npm run create-admin -- --email you@example.com --name "Your Name"
# prints a generated strong password once (you will be asked to change it at first sign-in)
npm run create-admin -- --email you@example.com --name "Your Name" --password "<strong password>"
# or supply ADMIN_EMAIL / ADMIN_NAME / ADMIN_PASSWORD as environment variables
```

The script works without `JWT_SECRET`, refuses an existing email, and refuses to create another admin while an active admin already exists unless `--force` is passed. The created account is also marked as the **company owner** (`is_owner = 1`; owners approve HR/administrator leave and pay changes and can designate other admins as owners). Passwords must be at least 10 characters; the script sets `must_change_password` for generated passwords, and when you supply the password yourself no forced change is applied.

To run behind a reverse proxy (nginx, IIS, Caddy), forward everything to port 4000. Terminate HTTPS at the proxy. Set `TRUST_PROXY` to the number of proxy hops (e.g. `1`) or the proxy's IP/CIDR list so rate limiting uses the real client IP; leave it unset otherwise so `X-Forwarded-For` cannot be spoofed.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Runs API (:4000) and Vite (:5173) together; supplies a dev-only `JWT_SECRET` and sets `SEED_DEMO_DATA=1` |
| `npm run dev:server` | API only (requires `JWT_SECRET` in the environment) |
| `npm run dev:client` | Vite client only |
| `npm run build` | Production build into `client/dist` |
| `npm start` | Serves the built client and API from :4000 (requires `JWT_SECRET`) |
| `npm run seed` | Seeds demo data into an empty database; needs `-- --force` when data exists, and then backs up before **replacing everything** |
| `npm run create-admin` | Creates the first admin on an empty database (`--email`, `--name`, `--password`, `--force`, or `ADMIN_*` env vars) |
| `npm test` | Boots an isolated API server on :4999 with a temporary database and runs 295 integration checks, then 31 regression checks on :4996 52 owner-decision checks on :4995 and 54 production checks on :4994 (after 55 statutory-amount checks) (derived from the current date; see Testing → date simulations) |
| `npm run test:ui` | Runs the browser regression tests in `tests/ui/` (55 checks, 8 files) via `agent-browser` (skips cleanly locally if the CLI is not installed; fails in CI when it is missing; a `JWT_SECRET` and demo-seeding flag are supplied to the scratch server) |
| `npm run backup` | Writes a consistent copy of the database to `server/data/backups/officeregister-<timestamp>.db` via `VACUUM INTO` |
| `npm run restore -- <file>` | Checks the backup, saves the current database, then replaces it |

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | Port for the Express server |
| `JWT_SECRET` | **required** | Signs JWT session tokens. The API server refuses to start without it (`server/require-env.mjs`). `npm run dev` passes a development-only value; `npm test` / `npm run test:ui` pass their own test values. |
| `TRUST_PROXY` | unset | Express `trust proxy` setting when behind a reverse proxy: hop count like `1`, `true`, or proxy IP/CIDR list. Unset keeps the direct socket address (spoofed `X-Forwarded-For` ignored). |
| `SEED_DEMO_DATA` | off | When `1`, `true` or `yes`, an empty database is seeded with demo data/accounts on startup. `npm run dev` and the test runners enable it; production leaves it unset. |
| `DB_PATH` | `server/data/officeregister.db` | SQLite file location (directory must be writable; parent dir must exist) |
| `HOST` | all addresses | Address to listen on. Use `127.0.0.1` when an HTTPS proxy runs on the same machine |
| `BACKUP_COPY_DIR` | unset | A second folder for the daily backup, on another disk or a synced folder. It must already exist |
| `BACKUP_KEEP` | `30` | How many automatic backups to keep in each place |
| `AUTO_BACKUP` | on | `off` stops the automatic backups. The tests use it |

`npm start`, `backup`, `restore`, `seed` and `create-admin` also read these from a `.env` file. Copy `.env.example` to `.env` to start. A variable set in the shell wins over the file.

Setting variables (examples):

```powershell
# Windows PowerShell
$env:JWT_SECRET = "a-long-random-secret"; $env:PORT = "4100"; npm start
```

```bash
# macOS / Linux
JWT_SECRET="a-long-random-secret" PORT=4100 npm start
```

Notes:

- Changing `JWT_SECRET` invalidates all existing sessions (users must sign in again).
- `npm run seed` and `npm run create-admin` do **not** require `JWT_SECRET`; only the API server does.
- The integration test (`npm test`) overrides `PORT`, `DB_PATH`, `JWT_SECRET` and `SEED_DEMO_DATA` for its own temporary server; it never touches your main database.
- `SEED_DEMO_DATA` only matters when the database has no users yet; existing data (including a real database) is never modified by it.

## Demo data you get after seeding

`npm run seed` — and the automatic seed on startup when `SEED_DEMO_DATA` is enabled (as `npm run dev` does) — produces:

| Data | Count / description |
|---|---|
| Departments | 6 — Engineering, Human Resources, Finance, Sales, Operations, Customer Support |
| Employees | 20 (`EMP-0001`…`EMP-0020`) incl. one resigned employee with exit date, two recent joiners, reporting managers, probation/confirmation dates, statutory flags (one Contract employee with PF off) |
| Portal users | 5 — 1 admin, 1 HR (linked to employee), 3 employees (Priya, Rahul, Ritu) |
| Holidays | Current year + next year: New Year's Day, Republic Day, Independence Day, Gandhi Jayanti, Christmas |
| Attendance | ~770 rows covering the previous month and the current month up to today, including late arrivals, overtime, half days, absences and approved-leave days; today's record for Priya is left un-checked-in so you can try check-in/out |
| Leave requests | 14 across all statuses, including half-day, Comp Off, on-leave-today and future pending requests |
| Payroll | Previous two months marked **Paid** with statutory breakdown; current month left ungenerated |
| Onboarding | Manas Kundu (Completed) and Nisha Paul (In progress, 7/10 tasks); new employees get checklists automatically |
| Documents | Two sample text documents (Priya's offer letter, Ananya's masked ID proof) |
| Notifications | One read payroll notification for admin, one unread leave notification for HR, one unread payslip notification for Priya |

> **Warning:** seeding deletes all rows in every table. `npm run seed` therefore refuses to run when the database has data. `npm run seed -- --force` writes a backup to a `backups` folder beside the database, then replaces everything.

## Backups and restore

```bash
npm run backup
# → server/data/backups/officeregister-2026-12-30-11-41-01.db
```

The portal also backs itself up. When it starts, and then once an hour, it checks whether the newest automatic backup is a day old. If so it makes a new one, checks it is undamaged, and removes automatic backups beyond `BACKUP_KEEP`. Backups made by hand are never removed. Company owners get a notification if a backup fails.

**Keep a copy off this computer.** Set `BACKUP_COPY_DIR` to a folder on another disk or a synced folder. A backup holds everyone's salary and personal details, so only trusted people should be able to open it.

**Restore:** stop the portal, then run:

```bash
npm run restore -- server/data/backups/officeregister-2026-12-30-11-41-01.db
```

The script refuses a damaged file, and refuses while the portal is running on the configured port. It saves the current database as `officeregister-before-restore-<time>.db` before replacing it.

## Going live

1. Copy `.env.example` to `.env` and set `JWT_SECRET`, `HOST`, `TRUST_PROXY` and `BACKUP_COPY_DIR`.
2. Put an HTTPS proxy in front. With [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) on the same machine, the whole configuration is:

   ```
   portal.example.com {
     reverse_proxy 127.0.0.1:4000
   }
   ```

3. Run `npm ci`, `npm run build` and `npm start` under a service manager, so the portal starts again after a reboot.
4. Check that `/api/health` answers over HTTPS. It returns 503 if the database cannot be read.
5. Do one practice restore on another computer.
6. Read [Accounting rules](./accounting-rules.md) and have the first payroll checked.

## Upgrading a database from an earlier version

Startup migrations run automatically in `server/db.mjs`:

- Missing columns are added with `ALTER TABLE ... ADD COLUMN` (employee fields for manager/probation/exit/photo/statutory flags, payroll breakdown columns, `users.must_change_password`, `users.is_owner` — existing databases promote the earliest admin to owner once — `users.token_version`, `leave_requests.half_day`). Startup also backfills `exit_date` for legacy `Resigned` employees without one from a fixed stored date (N4).
- Missing tables are created (`holidays`, `notifications`, `audit_log`, `employee_documents`, `onboardings`, `onboarding_tasks`, `payroll_locks`).
- If the existing `leave_requests` table's CHECK constraint does not allow the `Comp Off` leave type, the table is rebuilt in a transaction (`leave_requests` → `leave_requests_legacy` → new table → copy rows → drop legacy). Rows are preserved; `half_day` defaults to 0 for old rows.

No manual migration command is needed. If you only want fresh demo data, run `npm run seed -- --force`.

## First five minutes (suggested tour)

1. **Admin** — Dashboard: 12-month headcount/payroll charts, attendance rate, today's exceptions.
2. **Employees** → open Priya Sen: photo, reporting manager, statutory flags, onboarding summary, documents (download the sample offer letter), leave history.
3. **Leave** → Team calendar (approved/pending chips + company holidays); back to Requests → review a pending request.
4. **Payroll** → Generate payroll for the current month → edit a draft payslip → mark it processed → "Mark paid" → lock the month (then unlock as admin).
5. **Holidays** → review the calendar; **Onboarding** → open Nisha Paul's checklist and tick a task.
6. Sign out → **Employee** (`priya.sen@chakraborty.in`): check in, apply for leave (try half-day), open payslips and print one.
7. Press `Ctrl + K` anywhere to try the command palette; click the bell to see notifications.

## Next steps

- New to the code? Read [Architecture](./architecture.md) and [Database](./database.md).
- Integrating or automating? See [API reference](./api-reference.md) and [Business rules](./business-rules.md).
- Something not working? See [Troubleshooting](./troubleshooting.md).
