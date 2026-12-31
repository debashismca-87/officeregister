# Chakraborty Enterprise — Employee Management Portal

A full-stack employee management portal for **Chakraborty Enterprise**: employees, onboarding, holidays, attendance, leave, payroll, documents, reports and an audit trail with role-based portal access.

- **Frontend:** React 19 + Vite + React Router 7, custom design system (no UI kit), Lucide icons
- **Backend:** Express 5 REST API, JWT authentication (`jsonwebtoken`), scrypt password hashing
- **Database:** SQLite via Node's built-in `node:sqlite` (no native build step)
- **Currency:** INR (₹)

## Documentation

Complete documentation lives in [`docs/`](./docs/README.md):

| Guide | Covers |
|---|---|
| [docs/README.md](./docs/README.md) | Documentation index, at-a-glance facts, repository layout |
| [docs/getting-started.md](./docs/getting-started.md) | Prerequisites, install, dev/prod run, demo accounts, scripts, env vars, seeding, backups, upgrades |
| [docs/architecture.md](./docs/architecture.md) | System overview, request lifecycle, server/client structure, security model, flows, extension points |
| [docs/database.md](./docs/database.md) | All 15 tables and columns, relationships, migrations, seeding, backup/restore, debugging queries |
| [docs/features.md](./docs/features.md) | Full user guide for Admin/HR and Employee roles, notifications, documents, payroll, onboarding, reports |
| [docs/api-reference.md](./docs/api-reference.md) | Every REST endpoint, permissions, payloads, responses, errors, import formats, examples |
| [docs/business-rules.md](./docs/business-rules.md) | Holidays-aware working days, leave/half-day/comp-off rules, statutory payroll formulas, onboarding rules, notifications & audit catalogues |
| [docs/deploy-coolify.md](./docs/deploy-coolify.md) | Put the portal on a self-hosted Coolify server |
| [docs/email.md](./docs/email.md) | Email through Resend or SMTP: notifications, invitations, password links |
| [docs/deploy.md](./docs/deploy.md) | Put the portal on a cloud server: HTTPS, automatic start, backups, updates |
| [docs/accounting-rules.md](./docs/accounting-rules.md) | PF, ESI and professional tax: rules, sources, and what to confirm before filing |
| [docs/testing.md](./docs/testing.md) | 589-check API suite, UI regression tests, CI, design check, manual QA checklist |
| [docs/ui-design.md](./docs/ui-design.md) | Product UI conventions, tokens summary, responsive/print/accessibility, design check status |
| [docs/troubleshooting.md](./docs/troubleshooting.md) | Common problems and fixes |

Design system tokens/preview: [`.commandcode/design/design-system.md`](./.commandcode/design/design-system.md) and `design-system.html`.

## Quick start

Requires **Node.js 22.13+** (developed and tested on Node 26) because the API uses the built-in `node:sqlite` module. No database server or native dependencies are needed.

```bash
npm install
npm run dev
```

- App (Vite dev server): http://localhost:5173
- API: http://localhost:4000 (proxied through Vite under `/api`)

The database is created at `server/data/officeregister.db`. Demo data is seeded automatically **only when `SEED_DEMO_DATA` is enabled**; `npm run dev` sets that flag (and a development-only `JWT_SECRET`) for you. A production start (`npm start`) on an empty database creates no accounts — bootstrap the first administrator with `npm run create-admin -- --email you@example.com --name "Your Name"`. Existing databases from earlier versions are upgraded automatically on startup.

### Production-style run

```bash
npm run build   # builds client/dist
# JWT_SECRET is REQUIRED — the API refuses to start without it
$env:JWT_SECRET = "<long random string>"   # PowerShell (bash: JWT_SECRET="..." npm start)
npm start       # serves API + built client from http://localhost:4000
```

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Runs the API (port 4000) and Vite dev server (port 5173) together; supplies a dev-only `JWT_SECRET` and enables demo seeding (`SEED_DEMO_DATA=1`) |
| `npm run dev:server` | API only (requires `JWT_SECRET` in the environment) |
| `npm run dev:client` | Vite client only |
| `npm run build` | Builds `client/dist` |
| `npm start` | Serves the built client and API from port 4000 (requires `JWT_SECRET`) |
| `npm run seed` | Seeds demo data into an empty database. If the database has data it refuses; `npm run seed -- --force` backs it up, then replaces everything |
| `npm run create-admin` | Creates the first admin on an empty database (`--email`, optional `--name`, `--password`, `--force`) |
| `npm test` | Boots an isolated test server + database and runs 589 API checks (55 statutory, 296 integration, 31 regression, 52 owner decisions, 55 production, 35 email, 65 settings) |
| `npm run test:ui` | Runs the browser regression tests in `tests/ui/` (92 checks, 11 files; requires the `agent-browser` CLI — skips cleanly locally, fails in CI when missing) |
| `npm run backup` | Writes a consistent SQLite backup to `server/data/backups/` using `VACUUM INTO` |
| `npm run restore -- <file>` | Checks a backup, saves the current database, then replaces it. Stop the portal first |

CI workflow in `.github/workflows/ci.yml` builds the client and runs `npm test` on push/PR.

## Demo accounts

Demo accounts exist only when demo data has been seeded (development via `npm run dev`, or `npm run seed`). The login page's **Use** buttons and demo credential panel are shown in development builds only; production bundles contain no demo credentials.

| Role | Email | Password |
|---|---|---|
| Admin | `admin@chakraborty.in` | `Admin@123` |
| HR | `hr@chakraborty.in` | `Hr@1234` |
| Employee | `priya.sen@chakraborty.in` | `Welcome@123` |
| Employee | `rahul.banerjee@chakraborty.in` | `Welcome@123` |
| Employee | `ritu.agarwal@chakraborty.in` | `Welcome@123` |

The login screen has **Use** buttons that fill each demo account. New portal logins created by HR/Admin (via the employee form or **Portal users**) start with a temporary password: on first sign-in the user is redirected to **Profile** and must choose a new password before doing anything else.

## What's included

### Admin / HR workspace

- **Dashboard** — active headcount, attendance today, pending leave, payroll status, headcount by department, 7-day attendance trend, **12-month headcount and payroll cost charts**, attendance rate for the month, pending leave queue, **today's attendance exceptions** (not marked / absent / on leave / late) and recent joiners.
- **Employees** — search + department/status filters synced to the URL, **sortable columns, pagination**, profile page with photo, reporting manager, probation/confirmation/exit details, statutory flags, attendance summary, leave balances, onboarding summary, documents and recent leave. Add/edit forms with payroll statutory settings and optional portal login. **CSV import** (with template download, row-level error report, automatic onboarding checklists). Admin can delete employees (cascades attendance, leave, documents, onboarding, draft payslips and portal login); deletion is refused when the employee has processed/paid payslips or payslips in a locked month (mark them Resigned instead) or when the employee is linked to the admin's own account.
- **Onboarding** — automatic checklist for every new employee (10 tasks across HR, Finance, IT, Admin, Manager and Employee) with progress bar, due dates, target date/notes, and a workspace to tick off tasks. Filter tabs by status. New employees see their own Employee-assigned tasks on their dashboard. Completion notifies managers.
- **Holidays** — company holiday calendar (Public / Company / Optional) with CSV import and template. Holidays are excluded from leave day counts and approved-leave attendance marking; shown on the team leave calendar.
- **Departments** — create/edit/delete (blocked while employees exist), headcount per department.
- **Attendance** — monthly register matrix with sticky header/employee column, click-to-edit modal (status, check-in/out, notes), late = check-in after 09:45 and overtime = check-out after 18:30 shown in tooltips and summaries, future days disabled.
- **Leave** — status tabs with counts, review modal with note (approval marks working days — skipping weekends and holidays — as `Leave`, or `Half Day` for half-day requests), **team leave calendar** (approved + pending + holidays), **apply on behalf of an employee**, half-day support and a `Comp Off` leave type.
- **Payroll** — month picker, generate draft payslips with **statutory defaults** (basic salary by calendar days, less unpaid leave and absences; allowances 10% (HRA 8%, conveyance 2%); PF 12% of basic up to ₹25,000 a month (₹15,000 before October 2026); ESI 0.75% rounded up when enabled and monthly basic ≤ ₹21,000; professional tax by West Bengal slab), editable **allowances, bonus, arrears, PF, ESI, professional tax, TDS and other deductions** with live net preview, status workflow `Draft → Processed → Paid` (paid rows locked), **bulk mark processed payslips paid**, **lock/unlock the month** (lock blocks generate/edit/delete; unlock is admin-only), delete drafts, CSV export, printable payslips.
- **Bank and return files** — bank payment sheet, PF return (ECR) and ESI sheet from the processed payslips
- **Settings** (owners) — company details for payslips, office hours, weekly days off, leave rules, allowance rates
- **Reports** — Headcount, Attendance (present/WFH/half day/leave/absent, late days, overtime, attendance %, marked days), Leave (yearly approved days per type incl. Comp Off), Payroll (register, totals and **cost by department**), and **Activity** (audit log with entity filter) — each with CSV export.
- **Portal users** (Admin only) — create/edit accounts, roles, employee link, activate/deactivate, password reset (forces change at next sign-in), temporary-password badge. Admins cannot deactivate or demote themselves.
- **Profile** — account details, **profile photo upload/remove**, password change.

### Employee self-service

- **Dashboard** — today's check-in/out panel with **live "working today" timer** and late indicator, leave balances, **personal onboarding checklist** (ticks only the tasks assigned to the Employee), monthly attendance summary, latest payslip, recent leave requests.
- **My attendance** — check in / check out once per day (blocked on approved leave), month navigation, daily records with **Late / OT flags**, monthly late-day count and total overtime.
- **Leave** — balances (Casual 12, Sick 10, Earned 15, Comp Off earned by working on days off, Unpaid uncapped), apply for leave with **working-day count that excludes weekends and company holidays**, half-day option (0.5 day on a single working date), cancel pending requests, view review notes. HR can cancel approved leave before it starts; leave across New Year is charged to each year.
- **Payslips** — monthly slips with full earnings/deduction breakdown and **Print payslip**.
- **Profile** — account info, photo, password change.

### Cross-cutting

- **Notifications** — bell in the sidebar/mobile bar with unread count and a panel (mark one / mark all read). Triggered by: new leave requests (managers), leave decisions (employee), payslip processed/paid (employee), new employee onboarded (managers), onboarding completed (managers), imported employees (managers).
- **Command palette** — press `Ctrl + K` (or `Cmd + K`) to jump to pages, actions (Add employee, Onboarding) and employees.
- **Audit log** — key actions recorded with user, entity and details: employee create/update/delete/photo, department changes, attendance mark/clear/check-in/out, leave apply/review/cancel, payroll generate/edit/delete/lock/unlock/mark-paid, portal user changes, holiday changes, document upload/delete, onboarding task toggles, password changes.
- **Documents** — per-employee document storage (offer/appointment letters, ID/address proofs, certificates, medical, other). PDF, PNG, JPG, WebP, DOC/DOCX, TXT, CSV up to 5 MB, stored inside SQLite (so backups include them); download is authenticated and employees can only download their own.
- **Profile photos** — PNG/JPG/WebP up to ~1 MB, stored as data URLs, shown across the app (sidebar, lists, calendars, payslips). HR can edit any employee's photo; employees can edit their own.
- **Security hardening:** first-login password change enforced by the API (403 until changed; new passwords ≥ 10 chars), token-versioned sessions invalidated on password change/reset, login rate limiting (10 failures per email+IP and **100** per IP per 15 minutes — raised so a shared office NAT address is not locked out; `TRUST_PROXY` required behind a reverse proxy), 100 KB JSON default (10 MB only on authenticated import/upload/photo routes), Content-Security-Policy allowing `data:` images, CSV formula-injection escaping, and security headers (`nosniff`, `X-Frame-Options`, Referrer-Policy, Permissions-Policy). UI tests fail in CI if `agent-browser` is missing (locally they skip).
- **Company owner protections & approvals:** an admin flagged as company owner (`is_owner`) approves leave and pay changes for HR/administrators. Nobody can approve their own leave, edit/delete their own payslip, or change their own salary/statutory flags — **except a sole active company owner (Q9)**, who may approve their own leave/pay while they are the only active owner; with a second active owner self-approval stays blocked. Only an owner may change/delete an owner account, grant HR/admin roles, change an HR/admin account's role or employee link, or change an HR/admin employee's status/exit date; nobody may change their own employee link; at least one active owner must always remain (and cannot be resigned through the employee record). Mark paid pays permitted payslips and skips/reports protected ones. `create-admin` and the seeded admin are owners; owner status can only be granted by an owner.
- **Resigned employees:** full access through the exit date, then a one-month read-only window for payslips and documents, then no access. An exit date is required when marking someone Resigned (API + CSV import); legacy rows without one use a fixed stored date (never today's sliding window). Staff serving notice can check in and apply for leave up to and including their exit date (payroll generation for serving-notice staff is Phase 3 item 3.3). Former HR/admins also get the alumni My Payslips view and two-item menu; Profile lists their documents with upload dates and refreshes after a forced password change.

## Roles and permissions

| Capability | Admin | HR | Employee |
|---|---|---|---|
| Dashboard | Company-wide | Company-wide | Personal |
| Employees (view, add, edit, import) | Yes | Yes | Own profile only (403 for others) |
| Delete employee | Yes | No | No |
| Onboarding workspace | Yes | Yes | Own checklist only (Employee-assigned tasks only are tickable) |
| Departments | All (incl. delete) | View, add, edit | No |
| Holidays | Yes | Yes | View only (used for leave previews) |
| Attendance register | Yes | Yes | Own records only |
| Leave review / on-behalf apply | Yes | Yes | Own requests only |
| Payroll generation/edit/mark-paid/lock | Yes | Yes | Own payslips only |
| Payroll unlock | Yes | No | No |
| Reports & Activity (audit) | Yes | Yes | No |
| Portal users | Yes | No | No |
| Documents | All | All | Own only |

## Business rules

- **Working days:** Monday–Friday, excluding dates on the **Holidays** calendar. Leave day counts, overlap calculations, half-day validation and approved-leave attendance marking all use this rule.
- **Leave entitlements per calendar year:** Casual 12, Sick 10, Earned 15 by default, plus unused earned leave carried forward (30 days at most). Comp Off is earned by working on a day off; Unpaid is uncapped. Owners change these, office hours, days off and allowance rates on the **Settings** page. Balances are computed per year of the request's start date (approved = used, pending = held against availability). Applying checks overlaps with pending/approved requests and available balance. **Input limits:** requests cannot span more than 366 calendar days, and dates must be within 2 years of the current year (both rejected with 400 before day counting).
- **Half-day leave:** single working date, 0.5 day; approving marks `Half Day` on that date. Comp Off needs days earned on days off.
- **Attendance:** `Present`, `WFH`, `Half Day`, `Leave`, `Absent`. Check-in/out once per day; blocked if an approved leave covers today. Late = check-in after **09:45**; overtime = minutes after **18:30** (both changeable in Settings).
- **Payroll generation:** creates a `Draft` row for everyone employed in the month who has no payslip for it. Existing rows are never overwritten. Net pay = basic + allowances + bonus + arrears − (PF + ESI + professional tax + TDS + other deductions). PF is 12% of basic up to ₹25,000 a month (₹15,000 before October 2026); ESI is 0.75% of earned basic, rounded up, when enabled and the full monthly basic is ≤ ₹21,000; professional tax follows the West Bengal slab; TDS/other/arrears start at zero. Statutory flags are per employee (default PF on, ESI off, professional tax on; contract staff seeded with PF off).
- **Payroll lock:** locking a month blocks generate, payslip edits/deletes and status changes. Unlock is admin-only. Status cannot move backwards; paid payslips are locked.
- **Onboarding:** each new employee (form, import or seed) gets a 10-task checklist with due dates relative to joining. Ticking all tasks marks it Completed and notifies managers. Employee logins can only tick tasks whose assignee is `Employee`.
- **Employee deletion** is admin-only and permanently removes the linked portal login, attendance, leave requests, documents, onboarding checklist and draft payroll rows. It is refused (409) when the employee has any Processed/Paid payslip or any payslip in a locked month (mark the employee Resigned instead), and refused (400) when the employee is linked to the caller's own admin account.
- **First sign-in:** admin-created/reset passwords set `must_change_password`. Those users are routed to Profile until they set a new password. Changing your own password clears the flag.
- **Notifications** are in-app per user; the bell polls every 60 seconds and refreshes on window focus.

## Project structure

```
officeregister/
├─ package.json            # scripts + all dependencies
├─ scripts/dev.mjs         # runs API + Vite together (dev JWT secret + demo seeding)
├─ scripts/backup.mjs      # VACUUM INTO backup into server/data/backups
├─ scripts/create-admin.mjs # first-admin bootstrap for an empty database
├─ tests/api.test.mjs      # isolated integration test suite (spawns own server + DB)
├─ tests/ui/               # agent-browser regression tests (npm run test:ui)
├─ .github/workflows/ci.yml
├─ server/
│  ├─ index.mjs            # Express app, security headers, static client serving, routes
│  ├─ require-env.mjs      # startup guard: refuses to start without JWT_SECRET
│  ├─ db.mjs               # node:sqlite schema + startup migrations (columns/tables)
│  ├─ seed.mjs             # deterministic demo data relative to today
│  ├─ seed-cli.mjs         # `npm run seed`
│  ├─ auth.mjs             # scrypt hashing, JWT sign/verify (required secret), roles, must-change flag
│  ├─ util.mjs             # dates, workdays, late/overtime, validation helpers
│  ├─ calendar.mjs         # holiday-aware working-day helpers
│  ├─ leave-utils.mjs      # per-year leave balance calculation
│  ├─ onboarding-utils.mjs # onboarding template, status recompute, queries
│  ├─ audit.mjs            # audit log helper
│  ├─ notify.mjs           # notification helper + manager/employee lookup
│  └─ routes/              # auth, departments, employees, documents, holidays, attendance,
│                          # leaves, payroll, dashboard, users, onboarding, notifications, audit
├─ client/
│  ├─ index.html
│  ├─ vite.config.js       # root=client, /api proxy to :4000, build to client/dist
│  └─ src/
│     ├─ main.jsx, App.jsx # routes, role gates, must-change-password gate
│     ├─ api.js            # fetch wrapper, token storage, 401 handling, downloads
│     ├─ auth.jsx, toast.jsx
│     ├─ format.js         # INR/date formatting, CSV parse/download, workday/OT helpers, file sizes
│     ├─ ui.jsx            # Modal, ConfirmDialog, badges, fields, skeleton table, states
│     ├─ styles.css        # design tokens, components, responsive + print styles
│     ├─ components/       # Layout, CommandPalette, NotificationBell, charts, CheckInCard,
│     │                    # LeaveBalances, ApplyLeaveModal, LeaveCalendar, MonthPicker
│     └─ pages/            # Login, Dashboard, Employees, EmployeeForm, EmployeeDetail,
│                          # Onboarding, Departments, Attendance, Leave, Holidays, Payroll,
│                          # Reports, Users, Profile
└─ .commandcode/design/    # design-system.md + design-system.html (token spec and preview)
```

## API overview

All endpoints are under `/api`; everything except `POST /api/auth/login` and `GET /api/health` requires `Authorization: Bearer <token>`.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/login`, `GET /auth/me`, `POST /auth/change-password` |
| Departments | `GET /departments`, `POST /departments`, `PUT /departments/:id`, `DELETE /departments/:id` |
| Employees | `GET /employees` (filters, `sortBy`, `sortDir`, optional `page`/`pageSize`), `GET /employees/:id`, `POST /employees`, `PUT /employees/:id`, `PATCH /employees/:id/photo`, `DELETE /employees/:id`, `POST /employees/import` |
| Documents | `GET /employees/:id/documents`, `POST /employees/:id/documents`, `GET /documents/:id/download`, `DELETE /documents/:id` |
| Holidays | `GET /holidays`, `POST /holidays`, `PUT /holidays/:id`, `DELETE /holidays/:id`, `POST /holidays/import` |
| Attendance | `GET /attendance?month=|employeeId=`, `GET /attendance/summary?month=`, `GET /attendance/today`, `POST /attendance/check-in`, `POST /attendance/check-out`, `POST /attendance/mark`, `DELETE /attendance/:id` |
| Leave | `GET /leaves`, `GET /leaves/balance?year=&employeeId=`, `POST /leaves` (supports `half_day`, manager `employee_id`), `PATCH /leaves/:id/review`, `PATCH /leaves/:id/cancel` |
| Payroll | `GET /payroll?month=`, `GET /payroll/mine`, `POST /payroll/generate`, `PATCH /payroll/:id`, `DELETE /payroll/:id`, `POST /payroll/lock`, `POST /payroll/unlock`, `POST /payroll/mark-paid` |
| Onboarding | `GET /onboarding`, `GET /onboarding/mine`, `GET /onboarding/:employeeId`, `PATCH /onboarding/tasks/:id`, `PATCH /onboarding/:employeeId` |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all` |
| Audit | `GET /audit?limit=&entityType=` (admin/HR) |
| Dashboard | `GET /dashboard` (role-aware payload) |
| Users | `GET /users`, `POST /users`, `PATCH /users/:id`, `DELETE /users/:id` (admin only) |

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | API/dev server port |
| `JWT_SECRET` | **required** | Signs JWT session tokens. The API server refuses to start without it. `npm run dev` supplies a development-only value; `npm test` supplies its own test value. |
| `TRUST_PROXY` | optional | Express `trust proxy` setting (hop count like `1`, `true`, or proxy IP/CIDR list). Leave unset when clients connect directly so `X-Forwarded-For` cannot be spoofed. |
| `SEED_DEMO_DATA` | off | When `1`/`true`/`yes`, an empty database is seeded with demo accounts on startup. `npm run dev` enables it; production starts leave it unset. |
| `DB_PATH` | `server/data/officeregister.db` | SQLite file location |

For production use: set `JWT_SECRET`, run behind HTTPS, create the first admin with `npm run create-admin -- --email you@example.com --name "Your Name"` (a strong password of at least 10 characters is generated and printed if `--password` is omitted; this account is also the company owner), schedule `npm run backup`, and keep `DB_PATH` + `server/data/backups` backed up. Passwords are stored as salted scrypt hashes (new passwords must be at least 10 characters); tokens expire after 12 hours and are invalidated on password change/reset. Login is rate limited per email/IP and per IP. Documents and photos live in the database so a single DB backup covers them.

## Data reset & migrations

- `npm run seed` (with `-- --force` when data exists) wipes and re-seeds everything relative to today's date (it is also what runs in dev when the database is empty and `SEED_DEMO_DATA` is enabled): 6 departments, 20 employees (with reporting managers, probation/confirmation dates, one exit record), 5 portal users, public/company holidays, ~2 months of attendance (with late/overtime variation), 14 leave requests (half-day, Comp Off, on-leave-today cases), paid payroll for the previous two months, onboarding checklists for recent joiners (one completed, one in progress), sample documents and notifications. The current month's payroll is left ungenerated so you can try the generate workflow.
- Databases created by older versions are upgraded on startup: new columns are added via `ALTER TABLE` and the `leave_requests` table is rebuilt safely (preserving rows) to allow the `Comp Off` leave type. If the leave-type rebuild is interrupted on a demo database, run `npm run seed -- --force` to recreate demo data.
