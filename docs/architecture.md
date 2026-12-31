# Architecture

## System overview

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Browser (React 19 SPA, client/)                                          │
│  • React Router 7 routes with auth / role / first-login guards          │
│  • AuthContext (JWT in localStorage + /auth/me user + linked employee)   │
│  • api() fetch wrapper (Bearer token, JSON, 401 → sign-out event)        │
│  • ToastProvider, Modal/ConfirmDialog, NotificationBell, CommandPalette  │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ fetch /api/... (JSON, Authorization: Bearer)
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Express 5 API (server/index.mjs)                                         │
│  security headers + CSP → selective JSON parser (100 KB default) →      │
│  /api/health                                                              │
│  routes: auth · departments · employees · documents · holidays ·         │
│          attendance · leaves · payroll · dashboard · users ·             │
│          onboarding · notifications · audit                               │
│  static client/dist + SPA fallback (non-API GET → index.html)            │
│  shared helpers: auth · access · util · calendar · leave-utils ·         │
│                  onboarding-utils · audit · notify                        │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ node:sqlite DatabaseSync (synchronous)
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ SQLite file: server/data/officeregister.db (gitignored)                  │
│  15 tables · FKs with ON DELETE cascades · schema + migrations on boot   │
└──────────────────────────────────────────────────────────────────────────┘
```

Development uses two processes: Express (`:4000`) and Vite (`:5173`, proxying `/api`). Production uses one Express process on `:4000` serving both `client/dist` and `/api`.

## Startup sequence (`server/index.mjs`)

1. `require-env.mjs` runs first (imported at the top of `index.mjs`): if `JWT_SECRET` is missing or blank the process prints an explanation and exits with code 1 before the database is opened. There is no fallback secret. `scripts/dev.mjs` and the test runners pass their own values.
2. Import `db.mjs` → open/create SQLite file, `PRAGMA foreign_keys = ON`, run schema creation + migrations (including the idempotent N4 backfill of `exit_date` for legacy `Resigned` employees from a fixed stored date, and one-time promotion of the earliest admin to owner).
3. If `hasData()` is false (no users): when `SEED_DEMO_DATA` is enabled (`1`/`true`/`yes`; set by `npm run dev` and the test runners), `seedAll(db)` seeds demo data inside a transaction; otherwise nothing is seeded and the log explains how to create the first admin (`npm run create-admin`).
4. Create Express app, disable `x-powered-by`, apply `TRUST_PROXY` (only when configured), install security headers middleware (including Content-Security-Policy), and the selective JSON parser: general requests capped at 100 KB; the import/document-upload/photo routes skip the global parser and parse `10mb` bodies at route level after `authRequired`/`requireRole`.
5. `GET /api/health` (checks DB with `SELECT 1`).
6. Mount routers in order: `/api/auth`, `/api/departments`, `/api/employees`, `/api/holidays`, `/api/attendance`, `/api/leaves`, `/api/payroll`, `/api/dashboard`, `/api/users`, `/api/onboarding`, `/api/notifications`, `/api/audit`, then `documents` at `/api` (handles `/employees/:id/documents` and `/documents/:id/download`).
7. `/api` 404 JSON fallback.
8. If `client/dist` exists: serve static files + SPA fallback for non-API `GET`.
9. Error handler: JSON parse failure → 400, body too large → 413, otherwise logs and returns generic 500 JSON.
10. Listen on `PORT` (default 4000).

## Request lifecycle

1. **Transport** — Express middleware adds headers (security + CSP) and parses JSON with the 100 KB default parser (large-body routes skip it and parse later, after authentication).
2. **Authentication** (`server/auth.mjs` → `authRequired`) — reads `Authorization: Bearer <token>`, verifies the JWT with `JWT_SECRET`, then **reloads the user row from SQLite** (`id, name, email, role, employee_id, active, must_change_password, is_owner, token_version`).
   - Missing/invalid/expired token → `401`.
   - User deleted or `active = 0` → `401` ("session is no longer valid").
   - JWT `tv` claim must equal the row's `token_version`; password change/reset bumps the version → older tokens get `401`.
   - `req.user.employmentAccess` / `accessEndsAt` come from `server/access.mjs` (`getEmploymentAccess`): active employees (and resigned employees up to and including their exit date) are `active`; after the exit date they are `alumni`, limited by `alumniRequestAllowed` to `GET /auth/me`, `POST /auth/change-password`, `GET /payroll/mine`, own `GET /employees/:id`, own documents list/download — anything else → `403`; after the one-month window state is `ended` → `401` (and login refuses with `403`). Resigned rows require an `exit_date` (N4); legacy rows without one use a fixed stored date (`updated_at`, then `joining_date`), never today, so the window cannot renew forever. `isEmployedOn` in `util.mjs` (employed up to and including exit date) governs check-in and leave applying (N5).
   - If `mustChangePassword` is true, every endpoint except `GET /auth/me` and `POST /auth/change-password` → `403`.
   - `req.user` = `{ id, name, email, role, employeeId, mustChangePassword, isOwner, soleOwner }` (+ `employmentAccess`, `accessEndsAt`). `soleOwner` is true when the caller is the only active company owner (Q9).
3. **Authorization** — `requireRole('admin', 'hr')` on management endpoints; self-service endpoints check `req.user.employeeId` scoping (employees can only read own profile, attendance, leave, payslips, progress, documents). Owner rules (Q1 + N1/N2/N3): no self-review/self-payslip/self-pay edits; mark-paid skips protected rows and reports `skipped` (N8); leave review, payslip edits/deletes and salary/statutory flags for HR/administrator employees require `req.user.isOwner`; only owners can change/delete owner accounts, grant `hr`/`admin` roles, change an HR/admin account's role or employee link, or change status/exit date for HR/admin employees; nobody may change their own employee link; the last active owner can never be removed/resigned; owner status changes are owner-only.
4. **Validation** — each handler validates types/ranges/dates with helpers from `server/util.mjs` (`isDateStr`, `isMonthStr`, `isTimeStr`, `isValidEmail`, `str`, `toNumber`, enum arrays) and returns `400 { error }` or `409 { error }` for conflicts (duplicates, overlaps, locked state, status conflicts).
5. **Data access** — synchronous `db.prepare(sql).get/all/run(...)`; multi-statement writes (create employee + login + onboarding, leave review + attendance marking, payroll generate/mark-paid, imports) use `BEGIN`/`COMMIT`/`ROLLBACK`.
6. **Side effects** — `logAudit(req, action, entityType, entityId, details)` and `notifyUsers(userIds, {...})` write audit rows and in-app notifications in the same connection.
7. **Response** — JSON of the affected resource(s) or `{ message }`. Errors use `{ error: "human-readable message" }`.
8. **Client interception** — `api()` in `client/src/api.js` throws `ApiError` for non-2xx; on `401` (except login) it clears the token and dispatches `ce:unauthorized`, which clears the AuthContext user and sends the SPA to `/login`.

The server is synchronous (no async DB calls), so no request interleaving happens inside one Node process; SQLite constraints (UNIQUE, CHECK, FK) back up application checks.

## Server files

| File | Responsibility |
|---|---|
| `server/index.mjs` | Express app wiring, headers, static serving, error handling, port; conditional demo seeding (only when `SEED_DEMO_DATA` is enabled) |
| `server/require-env.mjs` | Startup guard imported first: exits with a clear message when `JWT_SECRET` is missing |
| `server/db.mjs` | Opens `node:sqlite` DB, creates tables, migrations (`ensureColumn`, `leave_requests` rebuild), `hasData()`, `nextEmployeeCode()` |
| `server/settings.mjs` | Company settings: dated rules for office hours, days off, leave and allowances |
| `server/pay-details.mjs`, `server/payroll-files.mjs` | Bank and statutory numbers; bank, PF and ESI files |
| `server/util.mjs` | Constants (leave types, statuses, roles, document categories, holiday types, `MAX_LEAVE_RANGE_DAYS=366`, `LEAVE_YEAR_WINDOW=2`), date/number helpers, `isLateTime`, `overtimeMinutes`, `calendarDaysInclusive`, `enrichAttendanceRecord` |
| `server/calendar.mjs` | Holiday-aware workday helpers: `getHolidayMap`, `getHolidaySet`, `isHoliday`, `isWorkingDay`, `workingDaysInRange`, `countWorkdaysWithHolidays` |
| `server/auth.mjs` | scrypt hash/verify, JWT sign/verify (`tv` token version), `authRequired` (active, token version, employment access, forced-password gate, alumni allowlist), `requireRole`, `publicUser` |
| `server/access.mjs` | `getEmploymentAccess(employeeId)` (active / alumni / ended with exit-date + 1-month window), `addMonthsClamped`, `alumniRequestAllowed(req, employeeId)` read-only allowlist |
| `server/leave-utils.mjs` | `getLeaveBalances(employeeId, year)` — approved used, pending held, remaining/available per type |
| `server/onboarding-utils.mjs` | `ONBOARDING_TEMPLATE` (10 tasks), `createOnboardingForEmployee`, `recomputeOnboardingStatus`, `getOnboardingWithTasks` |
| `server/audit.mjs` | `logAudit` insert into `audit_log` |
| `server/notify.mjs` | `notifyUsers`, `managerUserIds`, `userForEmployee` |
| `server/seed.mjs` | `resetAll`, `seedAll` — deterministic demo data relative to today |
| `server/seed-cli.mjs` | `npm run seed` entry |
| `scripts/dev.mjs` | Runs API + Vite; injects a development-only `JWT_SECRET` and `SEED_DEMO_DATA=1` for the API child |
| `scripts/create-admin.mjs` | `npm run create-admin`: bootstraps the first admin on an empty database (no `JWT_SECRET` needed; generates a strong password if none supplied) |

### Route modules (`server/routes/`)

| Module | Prefix | Notes |
|---|---|---|
| `auth.mjs` | `/api/auth` | Login (rate limited per email+IP and per IP — 100/15 min ceiling for shared office addresses), me, change password (≥ 10, bumps token version, returns fresh token) |
| `departments.mjs` | `/api/departments` | CRUD with headcount; delete blocked if employees reference it |
| `employees.mjs` | `/api/employees` | List (filter/sort/page), import CSV (persists exit date/reason; Resigned needs exit_date), get (self or manager), create/update (owner/self pay rules, owner-only status/exit for HR/admin, N1 owner email/last-owner guards), photo, delete (admin, cascading, owner/last-owner guards) |
| `documents.mjs` | `/api` | Employee documents list/upload/download/delete (mounted at `/api`) |
| `holidays.mjs` | `/api/holidays` | CRUD + CSV import |
| `attendance.mjs` | `/api/attendance` | Month records (enriched), summary (counts, late, OT), today, check-in/out, mark, delete |
| `leaves.mjs` | `/api/leaves` | List (scoped, includes target `employee_portal_role`), balances, apply (self/on-behalf, half-day, comp-off), review (no self-review; HR/admin target requires company owner), cancel |
| `payroll.mjs` | `/api/payroll` | Monthly register (rows include `portal_role`) + totals + lock, mine, generate (statutory defaults), lock/unlock, mark-paid (pays permitted rows, skips/reports protected ones — N8), patch payslip, delete draft (self/owner guards) |
| `dashboard.mjs` | `/api/dashboard` | Manager payload (overview, trends, exceptions, queues) or employee payload (today, balances, onboarding, payslips) |
| `users.mjs` | `/api/users` | Admin-only portal account CRUD, temporary-password flag, company owner flag (`is_owner`) governance, N1/N2 protections (owner accounts/last owner; role & employee-link grants) |
| `onboarding.mjs` | `/api/onboarding` | Workspace list, mine, by employee, task toggle (permissioned), target/notes |
| `notifications.mjs` | `/api/notifications` | Own list + unread count, mark read, read-all |
| `audit.mjs` | `/api/audit` | Admin/HR activity log with limit + entityType filter |

## Client structure (`client/src/`)

### Routes (`App.jsx`)

| Path | Page | Access |
|---|---|---|
| `/login` | Login | Public (redirects if signed in) |
| `/dashboard` | Dashboard (role-aware: manager or employee view) | Any signed-in user |
| `/employees` | Employees list | `admin`, `hr` |
| `/employees/new` | Add employee form | `admin`, `hr` |
| `/employees/:id` | Employee detail | `admin`, `hr` |
| `/employees/:id/edit` | Edit employee form | `admin`, `hr` |
| `/onboarding` | Onboarding workspace | `admin`, `hr` |
| `/departments` | Departments | `admin`, `hr` |
| `/attendance` | Attendance register (managers) / My attendance (employees) | All (role-scoped content) |
| `/leave` | Leave approvals + calendar (managers) / My leave (employees) | All (role-scoped content) |
| `/holidays` | Holidays | `admin`, `hr` |
| `/payroll` | Payroll register (managers) / My payslips (employees) | All (role-scoped content) |
| `/reports` | Reports + Activity | `admin`, `hr` |
| `/users` | Portal users | `admin` |
| `/profile` | Profile | All |
| `*` | Redirects to `/dashboard` | — |

**Guards**

- `RequireAuth` — shows boot spinner while `/auth/me` is loading; redirects to `/login` (preserving intended path/query in `location.state.from`) when unauthenticated; if `user.mustChangePassword` and the path is not `/profile`, redirects to `/profile` with a state flag; if `user.employmentAccess === 'alumni'` and the path is not `/payroll` or `/profile`, redirects to `/payroll` for **any prior role** (N6; the API enforces the same restrictions server-side).
- `RoleGate roles={[...]}` — redirects unauthorized roles to `/dashboard`.
- Layout hides admin-only nav items and shows the employee-specific 5-item nav for employees; **any** alumni (including former HR/admins — N6) get a 2-item nav (Payslips, Profile) and the notification bell is hidden. The bell's background `load()` catches errors silently (including the forced-password-change 403). `Payroll.jsx` renders `MyPayslips` whenever `employmentAccess === 'alumni'` (N6). Profile's My documents panel uses `uploaded_at` for the upload date and re-fetches when `mustChangePassword` clears, clearing the stale 403 message (N9). Leave (own review), Payroll (own payslip edit/delete/mark-paid) and EmployeeForm (own salary/statutory flags) unlock self-actions only when `user.isOwner && user.soleOwner` (Q9); with multiple active owners they remain disabled with explanatory hints.

### Providers and shared modules

| Module | Role |
|---|---|
| `main.jsx` | React root |
| `App.jsx` | BrowserRouter, providers, routes/guards |
| `auth.jsx` | `AuthProvider` / `useAuth`: `user`, `employee`, `loading`, `login`, `logout`, `refresh`; listens for `ce:unauthorized` |
| `api.js` | `api(path, {method, body})` JSON wrapper (token, JSON parse, 401 handling, ApiError), `apiDownload(path)` (authenticated binary download + filename parsing), `saveBlob` |
| `toast.jsx` | `ToastProvider` / `useToast` with `success`, `error`, `info` (auto-dismiss 4.5s, max 4 stacked) |
| `format.js` | Indian currency/date formatting, month/relative timestamps, workday counting (weekends + holiday set), late/overtime helpers, elapsed timer helpers, CSV parser (`parseCsv`, `csvToObjects`), `csvCell` (formula-injection escaping, numeric preservation), `downloadCsv`, file size, tone map |
| `ui.jsx` | `PageHeader`, `Badge`/`StatusBadge`, `Avatar` (initials, department color, or photo), `Field`, `Modal` (native `<dialog>` with `showModal`, Escape/backdrop close, `aria-labelledby`), `ConfirmDialog`, `LoadingBlock`, `ErrorBlock`, `EmptyState`, `Alert`, `SkeletonTable` |
| `components/Layout.jsx` | Sidebar + mobile drawer bar, role-based nav, user block with photo, sign-out, `NotificationBell`, `CommandPalette` |
| `components/NotificationBell.jsx` | Bell button + unread badge, polls `/notifications` every 60s and on window focus, modal panel, mark one/all read, navigates on click |
| `components/CommandPalette.jsx` | `Ctrl/Cmd + K` modal: pages, quick actions and (for managers) employees; keyboard navigation |
| `components/Charts.jsx` | `DepartmentBars`, `AttendanceTrend` (7-day stacked bars + legend), `MonthlyBars` (12-month bars) |
| `components/CheckInCard.jsx` | Today panel: status badges, late flag, in/out times, live elapsed timer, check-in/out actions, leave-today state |
| `components/LeaveBalances.jsx` | Per-type balance rows with used/pending bars; Unpaid has no limit |
| `components/ApplyLeaveModal.jsx` | Shared apply form (self or on-behalf), leave types from balances or defaults, half-day toggle, holiday-aware working-day preview |
| `components/LeaveCalendar.jsx` | Month grid (Mon–Sun) with approved/pending leave chips and holidays; uses `/leaves` + `/holidays` |
| `components/MonthPicker.jsx` | Prev/next month buttons + `<input type="month">`; `shiftMonth` helper |

### Pages (`client/src/pages/`)

`Login`, `Dashboard`, `Employees`, `EmployeeForm`, `EmployeeDetail`, `Onboarding`, `Departments`, `Attendance`, `Leave`, `Holidays`, `Payroll`, `Reports`, `Users`, `Profile`. Each page owns its data fetching (with cancellation/cleanup and reload counters), loading/error/empty states and its modal forms.

### Styling

- Single stylesheet `client/src/styles.css` (~3.5k lines) with CSS custom properties at `:root` and semantic class names; no CSS framework.
- Tokens: surfaces/ink/borders, dark sidebar, pine accent, semantic state colors (success/warning/danger/info/violet), radius, shadows, font stack. See [`.commandcode/design/design-system.md`](../.commandcode/design/design-system.md).
- Responsive breakpoints: `1200px` (grid collapses, metric strip 2-col), `960px` (sidebar becomes off-canvas drawer, mobile top bar), `820px` (login stacks), `640px` (single-column forms, 16px inputs to avoid iOS zoom, table cell padding, smaller calendar).
- Print: `@media print` isolates the open dialog (payslip print) and hides app chrome.
- Motion: short functional transitions only; `prefers-reduced-motion` collapses animations/transitions.

## Key flows

### Leave application → approval

1. `POST /api/leaves` validates type/dates/reason, target employee (self or manager's `employee_id`), half-day constraints, computes working days via `countWorkdaysWithHolidays` (or 0.5 for a valid half-day date), checks overlap (Pending/Approved, inclusive range), checks balance (`getLeaveBalances` for the request year — approved used + pending held + requested must fit entitlement), inserts `Pending`, audits, notifies all active managers, returns the row.
2. `PATCH /api/leaves/:id/review` (admin/HR) requires `Pending`, re-checks entitlement on approval, updates status/reviewer/note, and in the same transaction upserts attendance for each working day in the range (skipping weekends/holidays; `Leave`, or `Half Day` for half-day requests, clearing times). It audits, then notifies the employee's linked user (if any).
3. `PATCH /api/leaves/:id/cancel` allows the owning employee (or HR/Admin) only while Pending.

### Payroll generation → payment → lock

1. `POST /api/payroll/generate` validates month, checks lock, works out days paid for everyone employed in the month (`server/payroll-utils.mjs`), computes allowances (the month's rates) and statutory defaults per employee flags (PF, ESI, PT) with `server/statutory.mjs`, inserts with `INSERT OR IGNORE` (idempotent) as `Draft`, audits.
2. `PATCH /api/payroll/:id` validates non-negative breakdown fields, recomputes total deductions and net (basic + allowances + bonus + arrears − deductions, must be ≥ 0), enforces forward-only status transitions, sets `processed_at`/`payment_date`, blocks paid rows and locked months, audits, and notifies the employee when status changes to Processed/Paid.
3. `POST /api/payroll/mark-paid` (admin/HR, unlocked) promotes all `Processed` rows to `Paid` with today's `payment_date`, notifies each linked employee, audits.
4. `POST /api/payroll/lock` (admin/HR) and `POST /api/payroll/unlock` (admin only) toggle `payroll_locks` and audit; handlers for generate/edit/delete/mark-paid consult `payroll_locks`.

### Employee onboarding

- `POST /api/employees`, `POST /api/employees/import`, and the seed call `createOnboardingForEmployee` → `onboardings` row (target date = base + 14 days) + 10 `onboarding_tasks` with due dates at joining + offset.
- Ticking a task (`PATCH /api/onboarding/tasks/:id`) verifies permission (employee: own onboarding and `assignee === 'Employee'`), updates `done`/`done_at`, recomputes status (`Not started` / `In progress` / `Completed`), audits and notifies managers when it flips to Completed.
- Employees see the checklist on their dashboard; managers work from `/onboarding`.

### Documents and photos

- Documents: uploaded via JSON `{title, category, file_name, mime_type, data(base64)}`; extension/mime whitelisted, decoded and size-checked (≤ 5 MB), stored as BLOB in `employee_documents`. Download streams the BLOB with `Content-Disposition` and checks employee self-access. Delete requires admin/HR.
- Photos: `PATCH /api/employees/:id/photo` with `{ photo: dataURL | null }`; allowed for admin/HR for anyone, or the employee for their own record; validated `data:image/(png|jpeg|webp);base64,...` and length ≤ ~1.5 MB chars (≈ 1 MB file). Stored in `employees.photo`; returned by `/auth/me`, employee lists/detail, dashboard, leave/payroll/onboarding queries that include `e.photo`.

## Security model

- **Passwords:** scrypt with a random 16-byte salt per password, 64-byte derived key, stored as `salt:hash`, compared with `timingSafeEqual`. No plaintext anywhere; **new passwords must be at least 10 characters** (change-password, admin reset, user creation, employee portal login, `create-admin`).
- **Sessions:** JWT HS256 (`jsonwebtoken`), payload `{sub, role, employeeId, tv}`, 12-hour expiry, signed with `JWT_SECRET`. **`JWT_SECRET` is mandatory at startup** — `server/require-env.mjs` exits the process when it is missing, and `server/auth.mjs` reads it lazily (throwing if absent) so seed/admin scripts that only need password hashing still work. Tokens signed with any other secret (including the old development fallback) fail verification → 401. `tv` must match `users.token_version`; password change and admin reset bump the version, so **all older sessions are invalidated** (401); change-password returns a fresh token for the current session. Role/active/owner/employment access are re-read from SQLite on every request, so deactivation/deletion/role change takes effect immediately even before token expiry.
- **Demo credentials and demo seeding:** demo accounts exist only in seeded data (dev/seed). The login page renders the demo-account panel only in development builds (`import.meta.env.DEV`), and the production bundle contains no demo credentials. An empty database is seeded only when `SEED_DEMO_DATA` is explicitly enabled; production starts create no known-password accounts and use `npm run create-admin` to bootstrap an administrator (refuses an existing email or a second admin without `--force`; the bootstrap account is a company owner).
- **First-login password change:** `users.must_change_password` set when a user is created or their password is reset by an admin. Enforced **by the API** (`authRequired` returns 403 for everything except `GET /auth/me` and `POST /auth/change-password`) as well as by the SPA guard (redirect to Profile); cleared by `POST /api/auth/change-password`.
- **Resigned employees:** `server/access.mjs` computes access from employee status/exit date. Full access through the exit date (inclusive); then a one-month read-only window (exit date + 1 calendar month) allowed only for own payslips, own employee record, own documents/downloads, `/auth/me` and password change; afterward sessions get 401 and login is refused 403. **N4:** setting Resigned requires an exit date (API + CSV import); legacy rows without one are backfilled on startup and `getEmploymentAccess` falls back to a fixed stored date (`updated_at`, then `joining_date`), never today, so the window cannot renew forever. **N5:** `isEmployedOn` (in `util.mjs`) governs check-in and leave applying — serving-notice staff are employed through their exit date; payroll generation for serving-notice staff is deferred to Phase 3 item 3.3.
- **Company owner approvals & protections:** `users.is_owner` (admin only) marks a company owner. No self-review of leave, no editing/deleting own payslip, no changing own salary/statutory flags — **except a sole active owner (`isSoleActiveOwner`, Q9)**: when exactly one active `is_owner` account exists, that owner approves their own leave, edits/processes/deletes/marks-paid their own payslip and changes their own salary/statutory flags; with multiple active owners self-approval stays blocked. `soleOwner` is exposed on the session user (`/auth/login`, `/auth/me`). Mark paid pays permitted rows and skips/reports protected ones (N8). Leave review and payslip edit/delete/salary changes for HR/administrator employees require a company owner. **N1:** only an owner may change or delete an owner account (including login email / employee delete) and at least one active owner must remain. **N2:** nobody may change their own employee link; only an owner may change an HR/admin account's role or employee link, grant `hr`/`admin` roles, or create HR/admin accounts. **N3:** only an owner may change `status`/`exit_date` for an HR/admin employee; the last active owner cannot be resigned through the employee record. Only an owner can change `is_owner`, and an owner cannot remove their own owner status.
- **Rate limiting:** `POST /api/auth/login` tracks failed attempts per `ip|email` (10 per 15 min → 429) and per IP across all accounts (**100** per 15 min → 429; raised from 30 in N9 so shared office addresses are not locked out by colleagues' mistakes) in memory. Successful login clears the email+IP key. `TRUST_PROXY` sets Express `trust proxy` (hop count, `true`, or proxy IP/CIDR list) only when behind a reverse proxy; otherwise `X-Forwarded-For` is ignored. Counter resets on server restart.
- **Role checks:** every management endpoint uses `requireRole('admin','hr')` or `requireRole('admin')`; employee self-service endpoints verify `req.user.employeeId` and row ownership. Self-protection: an admin cannot deactivate, demote or delete their own account, and an owner cannot remove their own owner status.
- **Input validation & parameterized SQL:** all SQL uses `?` placeholders; sort keys are whitelisted in `employees.mjs`; mime/extension whitelists for uploads; dates/times validated with strict regex/round-trip checks; general JSON bodies capped at **100 KB**; large bodies (10 MB) are accepted only by the authenticated import, document upload and profile photo routes, which parse their own bodies after authentication. CSV employee import validates every row like create (Resigned rows need `exit_date`) and persists `exit_date`/`exit_reason`.
- **Output headers:** Content-Security-Policy (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: geolocation=(), microphone=(), camera=()`; `x-powered-by` disabled. No CORS is enabled (same-origin via dev proxy / production single origin).
- **XSS & CSV injection:** React escapes all rendered data; no `dangerouslySetInnerHTML`; image data URLs are restricted to image MIME prefixes for photos and served with their declared MIME for documents. CSV exports prefix text cells starting with `=`, `+`, `-`, `@` (and tab/CR) with `'` via `csvCell`, while numeric values (including negatives) stay numeric.
- **Audit trail:** sensitive mutations are recorded in `audit_log` with actor, action, entity and details (see [Business rules → Audit catalogue](./business-rules.md#audit-log-catalogue)).

## Performance and scale notes

- SQLite with synchronous API calls is ideal for an SME internal portal (hundreds of employees). Every query is indexed on the hot columns (`attendance(date)`, `leave_requests(employee_id)`, `payroll(month)`, `notifications(user_id, read)`, `audit_log(created_at)`, `employee_documents(employee_id)`, `onboarding_tasks(onboarding_id)`).
- The employees list is filtered in SQL and then sorted/paginated in memory (fine for thousands of rows); switch to SQL `LIMIT/OFFSET` with the whitelisted ORDER BY if the directory grows substantially.
- Dashboard computes 12-month headcount trend with one query per month (12 cheap `COUNT(*)` queries) and payroll trend with one grouped query.
- Document/photo storage lives in SQLite (single-file backup benefit); keep uploads ≤ 5 MB and archive/trim the audit table if it grows very large.
- Rate-limit counters are per-process memory: with multiple API instances use a shared store (Redis) instead. `TRUST_PROXY` must match the actual proxy topology (hop count or proxy IP/CIDR) so IP-based limits key on the real client address.
- All client pages fetch their data on mount with abort guards; the notification bell polls once a minute and on focus.

## Extension points

| To change… | Edit |
|---|---|
| Late / overtime thresholds | The Settings page; defaults in `server/settings.mjs` |
| Leave types / annual entitlements | `LEAVE_TYPES`, in `server/util.mjs`; days on the Settings page (+ `leave_requests` CHECK constraint in `server/db.mjs`, and the client type list fallback in `ApplyLeaveModal.jsx`) |
| Payroll statutory defaults | `server/statutory.mjs` |
| Onboarding task template | `ONBOARDING_TEMPLATE` in `server/onboarding-utils.mjs` (applies to newly created onboarding records) |
| Roles | `ROLES` in `server/util.mjs`, `users` CHECK constraint, `buildNav` in `Layout.jsx`, route `RoleGate`s in `App.jsx`, `requireRole` calls |
| Seed/demo data | `server/seed.mjs` |
| Design tokens | `:root` in `client/src/styles.css` (documented in `.commandcode/design/design-system.md`) |
| New API endpoint | Add a route file in `server/routes/`, mount it in `server/index.mjs`, add helpers in `util.mjs`/feature utils, add checks to `tests/api.test.mjs` |
| New page | Add `client/src/pages/X.jsx`, register route in `App.jsx` (with `RoleGate` if needed), add a nav entry in `Layout.jsx` (also picked up by the command palette) and a check in a browser/manual pass |
