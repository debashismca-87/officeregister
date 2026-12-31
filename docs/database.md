# Database

The portal uses a single SQLite database file through Node's built-in `node:sqlite` (`DatabaseSync` — synchronous API). Default location: `server/data/officeregister.db` (override with `DB_PATH`). `PRAGMA foreign_keys = ON` is set on the connection.

Schema is created in `server/db.mjs` with `CREATE TABLE IF NOT EXISTS`, followed by lightweight startup migrations (see [Migrations](#migrations-and-schema-evolution)). There are no separate migration files.

## Conventions

- **Dates** — `YYYY-MM-DD` strings (local calendar dates).
- **Timestamps** — `YYYY-MM-DD HH:MM:SS` local strings from the `nowStamp()` helper. The `datetime('now')` column defaults are **UTC**, so inserts whose stamp is shown to users pass `nowStamp()` explicitly; `processed_at`, `locked_at`, `reviewed_at`, `done_at`, `uploaded_at`, `completed_at` follow this.
- **Months** — `YYYY-MM` for payroll and payroll locks.
- **Times** — `HH:MM` (24-hour) for check-in/check-out.
- **Money** — SQLite `REAL`, rounded to 2 decimals where derived (INR, integer rupees in practice).
- **Booleans** — `INTEGER` 0/1.
- **Files** — documents stored as a BLOB in `employee_documents.content`; profile photos stored as image data URLs in `employees.photo`.
- **Enums** — enforced in application code (and by CHECK constraints on `users.role`, `attendance.status`, `leave_requests.leave_type`/`status`, `payroll.status`).

## Entity relationships

```
departments 1 ─── * employees
employees  1 ─── * users            (users.employee_id; SET NULL if employee deleted)
employees  1 ─── * employees        (reporting_manager_id, ON DELETE SET NULL)
employees  1 ─── * attendance       (ON DELETE CASCADE)
employees  1 ─── * leave_requests   (ON DELETE CASCADE)   users 1 ─── * leave_requests (reviewed_by, SET NULL)
employees  1 ─── * payroll          (ON DELETE CASCADE)
employees  1 ─── * employee_documents (ON DELETE CASCADE)
employees  1 ─── 1 onboardings      (ON DELETE CASCADE)   onboardings 1 ─── * onboarding_tasks (ON DELETE CASCADE)
users      1 ─── * notifications    (ON DELETE CASCADE)
holidays   (standalone, unique date)
audit_log  (standalone, user_id/user_name snapshot)
payroll_locks (month primary key, standalone)
retired_employee_codes (employee_code primary key, standalone)
password_links (token_hash primary key, → users)
```

Deleting an employee (admin only) removes: linked `users` rows (explicit delete in route), attendance, leave requests, payroll rows, documents, onboarding + tasks (FK cascades). Department deletion is blocked while any employee references it; `users.employee_id` is `SET NULL`.

## Tables

### `departments`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `name` | TEXT NOT NULL UNIQUE | e.g. Engineering |
| `code` | TEXT NOT NULL UNIQUE | Uppercased short code (ENG, HR, FIN, SAL, OPS, CS); also drives CSS avatar/bar color classes (`av-ENG`, `dept-ENG`). Codes not present in the CSS palette render without a color until you add matching classes in `styles.css`. Missing department falls back to the neutral `av-default`. |
| `description` | TEXT NOT NULL DEFAULT '' | |
| `created_at` | TEXT DEFAULT datetime('now') | |

### `employees`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `employee_code` | TEXT NOT NULL UNIQUE | Generated `EMP-####` from max numeric suffix + 1 |
| `first_name`, `last_name` | TEXT NOT NULL | |
| `email` | TEXT NOT NULL UNIQUE | Lowercased; synced to linked `users.email` on update |
| `phone` | TEXT NOT NULL DEFAULT '' | |
| `dob` | TEXT | optional `YYYY-MM-DD` |
| `gender` | TEXT NOT NULL DEFAULT '' | Not specified / Male / Female / Other |
| `address` | TEXT NOT NULL DEFAULT '' | |
| `department_id` | INTEGER → departments(id) ON DELETE SET NULL | |
| `designation` | TEXT NOT NULL | |
| `joining_date` | TEXT NOT NULL | ISO date |
| `employment_type` | TEXT NOT NULL DEFAULT 'Full-time' | Full-time / Part-time / Contract / Intern |
| `status` | TEXT NOT NULL DEFAULT 'Active' | Active / On Leave / Resigned |
| `monthly_salary` | REAL NOT NULL DEFAULT 0 | Monthly **basic** salary (payroll uses it as basic) |
| `reporting_manager_id` | INTEGER → employees(id) ON DELETE SET NULL | Self-reference; cannot equal own id (validated) |
| `probation_end_date`, `confirmation_date` | TEXT | optional dates |
| `exit_date`, `exit_reason` | TEXT / TEXT DEFAULT '' | meaningful when status = Resigned (text cleared in payload when not resigned) |
| `photo` | TEXT | image data URL (PNG/JPEG/WebP, ≤ ~1.5 MB string) or NULL |
| `pf_enabled` | INTEGER NOT NULL DEFAULT 1 | Apply PF (12% of basic up to ₹25,000 a month (₹15,000 before October 2026)) on payroll generation |
| `esi_enabled` | INTEGER NOT NULL DEFAULT 0 | Apply ESI (0.75%, rounded up, when monthly gross ≤ ₹21,000) |
| `pt_enabled` | INTEGER NOT NULL DEFAULT 1 | Apply professional tax (West Bengal slab) |
| `eps_enabled` | INTEGER NOT NULL DEFAULT 1 | Pension (EPS) member. Set from the salary when omitted, and once for existing rows on upgrade |
| `created_at`, `updated_at` | TEXT | |

Also `bank_name`, `bank_account`, `bank_ifsc`, `pan`, `uan` and `esi_number` (text, optional; `PAY_DETAIL_FIELDS`).

### `users`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `name` | TEXT NOT NULL | |
| `email` | TEXT NOT NULL UNIQUE | Login identifier (case-insensitive lookup) |
| `password_hash` | TEXT NOT NULL | `salt:scryptHash` |
| `role` | TEXT CHECK IN ('admin','hr','employee') DEFAULT 'employee' | |
| `employee_id` | INTEGER → employees(id) ON DELETE SET NULL | At most one account per employee (checked on create/update) |
| `active` | INTEGER NOT NULL DEFAULT 1 | Inactive accounts cannot sign in (401/403) |
| `must_change_password` | INTEGER NOT NULL DEFAULT 0 | Set to 1 on creation and password reset; cleared by change-password |
| `is_owner` | INTEGER NOT NULL DEFAULT 0 | Company owner flag (admin users only): approves HR/admin leave and pay-related actions, manages other owners; owner accounts/last owner are protected (N1/N2/N3) |
| `token_version` | INTEGER NOT NULL DEFAULT 0 | JWT `tv` claim must match; incremented on password change/reset to invalidate older sessions |
| `created_at` | TEXT | |

### `attendance`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `employee_id` | INTEGER NOT NULL → employees(id) ON DELETE CASCADE | |
| `date` | TEXT NOT NULL | YYYY-MM-DD; **UNIQUE(employee_id, date)** |
| `status` | TEXT CHECK IN ('Present','Absent','Half Day','Leave','WFH') DEFAULT 'Present' | |
| `check_in`, `check_out` | TEXT NULL | `HH:MM` 24h; `check_in > '09:45'` ⇒ late; `check_out > '18:30'` ⇒ overtime minutes |
| `notes` | TEXT NOT NULL DEFAULT '' | |

Late/overtime are derived at read time (enriched fields `late`, `overtime_minutes`); summary counts are computed in SQL.

### `leave_requests`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `employee_id` | INTEGER NOT NULL → employees(id) ON DELETE CASCADE | |
| `leave_type` | TEXT NOT NULL CHECK IN ('Casual','Sick','Earned','Comp Off','Unpaid') | |
| `start_date`, `end_date` | TEXT NOT NULL | inclusive |
| `days` | REAL NOT NULL | working days counted (weekends + holidays excluded); `0.5` for half-day |
| `reason` | TEXT NOT NULL | ≤ 500 chars |
| `status` | TEXT DEFAULT 'Pending' CHECK IN ('Pending','Approved','Rejected','Cancelled') | |
| `reviewed_by` | INTEGER → users(id) ON DELETE SET NULL | |
| `reviewed_at` | TEXT | |
| `review_note` | TEXT NOT NULL DEFAULT '' | |
| `created_at` | TEXT | |
| `half_day` | INTEGER NOT NULL DEFAULT 0 | 1 = half-day (single working date, 0.5 days) |

### `payroll`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `employee_id` | INTEGER NOT NULL → employees(id) ON DELETE CASCADE | |
| `month` | TEXT NOT NULL | YYYY-MM; **UNIQUE(employee_id, month)** |
| `basic_salary` | REAL NOT NULL | Employee monthly salary at generation time |
| `allowances` | REAL DEFAULT 0 | default by the `pay` rule, 10% of basic; always `hra + conveyance` |
| `hra`, `conveyance` | REAL, nullable | The two parts of `allowances` (Q13); NULL on payslips paid before they existed |
| `bonus` | REAL DEFAULT 0 | editable |
| `arrears` | REAL DEFAULT 0 | carried-forward amount; editable |
| `pf` | REAL DEFAULT 0 | default 12% of basic up to ₹25,000 a month (₹15,000 before October 2026) when PF enabled |
| `esi` | REAL DEFAULT 0 | default 0.75% of earned basic, rounded up, when enabled and full-month basic ≤ 21,000 |
| `professional_tax` | REAL DEFAULT 0 | default from the West Bengal slab when enabled |
| `tds` | REAL DEFAULT 0 | manual |
| `other_deductions` | REAL DEFAULT 0 | manual |
| `deductions` | REAL DEFAULT 0 | derived total = pf + esi + professional_tax + tds + other_deductions |
| `net_pay` | REAL NOT NULL | derived = basic + allowances + bonus + arrears − deductions |
| `status` | TEXT CHECK IN ('Draft','Processed','Paid') DEFAULT 'Draft' | forward-only |
| `notes` | TEXT DEFAULT '' | shown on payslip |
| `processed_at` | TEXT | set when status leaves Draft |
| `payment_date` | TEXT | set when status becomes Paid |
| `monthly_salary`, `month_days`, `employed_days`, `unpaid_days`, `unpaid_amount` | REAL/INTEGER, nullable | How basic pay was worked out (Q3/Q4); NULL on older payslips |
| `employer_eps`, `employer_epf`, `employer_edli`, `employer_admin`, `employer_esi` | REAL, nullable | What the company pays on top of net pay (Q12); NULL on older payslips |
| `created_at` | TEXT | |

Also `paid_to`: last four digits of the account, set when the payslip is paid.

### `holidays`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `date` | TEXT NOT NULL UNIQUE | YYYY-MM-DD |
| `name` | TEXT NOT NULL | |
| `type` | TEXT DEFAULT 'Public Holiday' | Public Holiday / Company Holiday / Optional Holiday |
| `created_at` | TEXT | |

### `notifications`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `user_id` | INTEGER NOT NULL → users(id) ON DELETE CASCADE | recipient |
| `title` | TEXT NOT NULL | |
| `body` | TEXT DEFAULT '' | |
| `type` | TEXT DEFAULT 'system' | leave / payroll / onboarding / system |
| `link` | TEXT DEFAULT '' | client route opened on click |
| `read` | INTEGER NOT NULL DEFAULT 0 | |
| `created_at` | TEXT | |

### `audit_log`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `user_id` | INTEGER | actor id (nullable — system) |
| `user_name` | TEXT DEFAULT 'System' | snapshot of actor name |
| `action` | TEXT NOT NULL | e.g. `created employee` (see catalogue in business rules) |
| `entity_type` | TEXT DEFAULT '' | Employee / Leave / Payroll / Attendance / Document / Onboarding / User / Holiday / Department |
| `entity_id` | TEXT DEFAULT '' | id or month string |
| `details` | TEXT DEFAULT '' | human-readable summary |
| `created_at` | TEXT | |

### `employee_documents`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `employee_id` | INTEGER NOT NULL → employees(id) ON DELETE CASCADE | |
| `category` | TEXT DEFAULT 'Other' | Offer Letter / Appointment Letter / ID Proof / Address Proof / Educational Certificate / Experience Letter / Medical / Other |
| `title` | TEXT NOT NULL | ≤ 150 chars |
| `file_name` | TEXT NOT NULL | original name |
| `mime_type` | TEXT | whitelisted MIME (pdf, png, jpeg, webp, txt, csv, doc, docx) |
| `size` | INTEGER | bytes (≤ 5 MB) |
| `content` | BLOB NOT NULL | raw file bytes |
| `uploaded_by` | INTEGER | user id |
| `uploaded_by_name` | TEXT DEFAULT '' | snapshot |
| `uploaded_at` | TEXT | |

### `onboardings`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `employee_id` | INTEGER NOT NULL UNIQUE → employees(id) ON DELETE CASCADE | one record per employee |
| `status` | TEXT DEFAULT 'Not started' | Not started / In progress / Completed |
| `target_date` | TEXT | default joining + 14 days (base = joining if future, else today on auto-create) |
| `notes` | TEXT DEFAULT '' | ≤ 500 chars |
| `completed_at` | TEXT | set when all tasks done |
| `created_at` | TEXT | |

### `onboarding_tasks`

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `onboarding_id` | INTEGER NOT NULL → onboardings(id) ON DELETE CASCADE | |
| `title` | TEXT NOT NULL | from `ONBOARDING_TEMPLATE` |
| `assignee` | TEXT DEFAULT 'HR' | HR / Finance / IT / Admin / Manager / Employee |
| `due_date` | TEXT | base + offset days |
| `done` | INTEGER NOT NULL DEFAULT 0 | |
| `done_at` | TEXT | set when completed, cleared on reopen |
| `position` | INTEGER DEFAULT 0 | template order |

### `password_links`

Single-use links for choosing a password. `token_hash` is the SHA-256 of the link's token, so the table and its backups hold no usable link; `expires_at` is in milliseconds. A user has at most one.

### `settings`

Dated versions: `name`, `effective_from`, `value` (JSON). No row means the default in `server/settings.mjs`.

### `leave_adjustments`

HR's balance corrections: `employee_id`, `year`, `leave_type`, `days` (can be negative), `reason`, `created_by_name`, `created_at`.

### `retired_employee_codes`

Codes of deleted employees, so `nextEmployeeCode` never gives one out again. Codes deleted before this table existed are not in it.

### `payroll_locks`

| Column | Type / constraint | Notes |
|---|---|---|
| `month` | TEXT PRIMARY KEY | YYYY-MM |
| `locked` | INTEGER NOT NULL DEFAULT 0 | 1 blocks generate/edit/delete/mark-paid |
| `locked_at` | TEXT | |
| `locked_by` | TEXT | user name |

Only months that have been locked have rows (`INSERT ... ON CONFLICT DO UPDATE` on lock, `UPDATE` to 0 on unlock). A month is unlocked when no row exists or `locked = 0`.

## Indexes

Created with `CREATE INDEX IF NOT EXISTS` in `server/db.mjs`:

| Index | Table | Columns |
|---|---|---|
| `idx_attendance_date` | attendance | `date` |
| `idx_leave_employee` | leave_requests | `employee_id` |
| `idx_payroll_month` | payroll | `month` |
| `idx_notifications_user` | notifications | `user_id, read` |
| `idx_audit_created` | audit_log | `created_at` |
| `idx_documents_employee` | employee_documents | `employee_id` |
| `idx_onboarding_tasks_parent` | onboarding_tasks | `onboarding_id` |

Unique constraints also index `attendance(employee_id, date)` and `payroll(employee_id, month)`.

## Migrations and schema evolution

`server/db.mjs` runs automatically on every server start:

1. **Create tables/indexes** — all 15 tables with `IF NOT EXISTS` (fresh databases get the latest schema; older databases keep their existing tables).
2. **`leave_requests` CHECK rebuild** — if the existing table SQL does not include `'Comp Off'`, the table is rebuilt inside a transaction:
   - `PRAGMA foreign_keys = OFF`, `BEGIN`
   - rename `leave_requests` → `leave_requests_legacy`
   - create the new table (new CHECK constraint + `half_day`)
   - copy all rows (half_day = 0 for legacy rows)
   - drop `leave_requests_legacy`, `COMMIT`, `PRAGMA foreign_keys = ON`
3. **`ensureColumn(table, column, ddl)`** — checks `PRAGMA table_info(table)` and runs `ALTER TABLE ... ADD COLUMN` when missing:
   - `employees`: `reporting_manager_id`, `probation_end_date`, `confirmation_date`, `exit_date`, `exit_reason`, `photo`, `pf_enabled`, `esi_enabled`, `pt_enabled`, `eps_enabled`
   - `users`: `must_change_password`, `is_owner` (existing DBs: earliest admin promoted to owner once when added), `token_version`
   - `leave_requests`: `half_day`
   - `payroll`: `bonus`, `arrears`, `pf`, `esi`, `professional_tax`, `tds`, `other_deductions`, `payment_date`, `monthly_salary`, `month_days`, `employed_days`, `unpaid_days`, `unpaid_amount`, `hra`, `conveyance`, `employer_eps`, `employer_epf`, `employer_edli`, `employer_admin`, `employer_esi`
   - **N4 backfill (idempotent):** `Resigned` employees without an `exit_date` are given a fixed stored date — `COALESCE(date(updated_at), date(joining_date), date('now'))` — once at startup, never re-derived from today on each request.
4. New tables (`holidays`, `notifications`, `audit_log`, `employee_documents`, `onboardings`, `onboarding_tasks`, `payroll_locks`, `retired_employee_codes`) are created by step 1 for old databases automatically.

**To add a column in future:** add it to the `CREATE TABLE` definition in `db.mjs`, add an `ensureColumn(...)` line, and use it in routes. For new tables, add `CREATE TABLE IF NOT EXISTS` (and include the table in `resetAll` in `seed.mjs`).

## Seeding and reset

`server/seed.mjs` exposes `resetAll(db)` and `seedAll(db)`:

- `resetAll` temporarily disables foreign keys, `DELETE FROM` every table (children first: onboarding_tasks, onboardings, employee_documents, notifications, audit_log, payroll_locks, holidays, payroll, leave_requests, attendance, users, employees, departments), clears `sqlite_sequence` (so AUTOINCREMENT ids restart at 1 and employee codes restart at `EMP-0001`), re-enables foreign keys.
- `seedAll` runs one transaction: holidays → departments → employees (+ reporting manager updates) → users → leave requests → attendance (two months, using approved leaves) → payroll (previous two months Paid) → onboarding (Manas completed, Nisha 7/10) → documents (two sample text docs) → notifications (3 demo rows).
- All seed dates are computed from **today**, so demos stay relevant whenever you seed.
- `npm run seed` runs `server/seed-cli.mjs`, refuses when data exists unless `--force` is given (then backs up first), calls `seedAll` and prints a count summary.

## Backup and restore

`npm run backup` (`scripts/backup.mjs`) runs `VACUUM INTO 'server/data/backups/officeregister-<timestamp>.db'` — a transactional, compacted copy of the whole database including BLOBs (documents, photos). Restore by stopping the server and replacing `server/data/officeregister.db`.

## Useful debugging queries

Run with any SQLite client or `node -e` using `node:sqlite`:

```sql
-- Active headcount by department
SELECT d.name, COUNT(e.id) AS active
FROM departments d LEFT JOIN employees e ON e.department_id = d.id AND e.status != 'Resigned'
GROUP BY d.id ORDER BY active DESC;

-- Who is on approved leave today
SELECT e.first_name, e.last_name, l.leave_type, l.start_date, l.end_date, l.half_day
FROM leave_requests l JOIN employees e ON e.id = l.employee_id
WHERE l.status = 'Approved' AND l.start_date <= date('now','localtime') AND l.end_date >= date('now','localtime');

-- Payroll totals for a month
SELECT month, COUNT(*) AS payslips, SUM(deductions) AS deductions, SUM(net_pay) AS net
FROM payroll GROUP BY month ORDER BY month DESC;

-- Late arrivals this month
SELECT e.first_name, e.last_name, a.date, a.check_in
FROM attendance a JOIN employees e ON e.id = a.employee_id
WHERE a.date BETWEEN '2026-12-01' AND '2026-12-31' AND a.check_in > '09:45' ORDER BY a.date;

-- Latest audit activity
SELECT created_at, user_name, action, entity_type, details FROM audit_log ORDER BY id DESC LIMIT 20;

-- Leave balances source data for one employee/year
SELECT leave_type, status, SUM(days) AS days FROM leave_requests
WHERE employee_id = 1 AND substr(start_date,1,4) = '2026' GROUP BY leave_type, status;

-- Locked months
SELECT month, locked, locked_at, locked_by FROM payroll_locks WHERE locked = 1;
```

Quick Node one-liner (PowerShell-friendly, no special quotes):

```bash
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('server/data/officeregister.db');console.table(db.prepare('SELECT id, employee_code, first_name, last_name, status, monthly_salary FROM employees ORDER BY id LIMIT 10').all());"
```
