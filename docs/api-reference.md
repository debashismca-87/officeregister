# API Reference

Base URL: `http://localhost:4000/api` (in Vite dev, `/api` is proxied from port 5173 — use relative `/api/...` in the browser).

## Conventions

- **Content type:** JSON for requests with a body (`Content-Type: application/json`) and for responses. Exceptions: `GET /api/documents/:id/download` returns the file bytes with its stored MIME type and a `Content-Disposition` header.
- **Authentication:** all endpoints except `POST /api/auth/login` and `GET /api/health` require:
  ```
  Authorization: Bearer <token>
  ```
  Tokens are JWTs valid for 12 hours; the server verifies the signature and re-loads the user from SQLite on every request (deleted/inactive users are rejected immediately).
- **Roles:** `admin`, `hr`, `employee`. Endpoint tables list access as **Any** (any signed-in user, scoped), **Manager** (`admin` or `hr`), **Admin** (only `admin`), or **Self** (employee can access only their own linked record; managers can access any).
- **Errors:** non-2xx responses are JSON `{ "error": "Human-readable message" }` (validation errors on employee create/update may also include an `errors` array of messages).
- **Common status codes**

| Status | Meaning |
|---|---|
| 200 | OK |
| 201 | Created |
| 400 | Validation error / bad body / invalid state transition inputs |
| 401 | Missing/invalid/expired token, inactive account, bad login |
| 403 | Authenticated but not allowed (role, ownership, first-login gate, self-approval/owner rules, or resigned-employee access restrictions) |
| 404 | Resource not found |
| 409 | Conflict — duplicate email/department/holiday, overlapping leave, locked month/payroll, cannot move status backwards, already checked in/out, already reviewed |
| 413 | Request body too large (JSON limit 100 KB default; 10 MB on authenticated import/upload/photo routes) |
| 429 | Too many failed login attempts (10 per email+IP, 100 per IP, per 15 minutes) |
| 500 | Unexpected server error (details are logged server-side only) |

- **Rate limiting:** only `POST /api/auth/login`. A successful login clears the `ip|email` counter; the per-IP counter expires after its 15-minute window. The per-IP ceiling is 100 failures per 15 minutes (raised from 30 — N9) so a shared office address is not blocked by colleague mistakes. `X-Forwarded-For` is ignored unless `TRUST_PROXY` is configured (required behind a reverse proxy).
- **Owner protection (N1):** only a company owner may change or delete an owner account (password, email, role, active, employee link) or change an owner's login email/employee delete through the employee record; at least one active owner must always remain (400). **Q10:** a working owner (active, first password changed, employment not ended) can only be deactivated, demoted, deleted, exited, or have their email or password changed by themselves (403 for other owners). An owner can give up their own status while another working owner exists. Accounts nobody has signed in to can still be removed. **N2:** nobody may change their own employee link (400), except a sole active owner (R2); only a company owner may delete an HR/administrator login or an employee linked to one (R1); only a company owner may change the role or employee link of an HR/administrator account, grant `hr`/`admin` roles, or create HR/admin accounts (403). **N3:** only a company owner may change `status` or `exit_date` for an HR/administrator employee (403); the last active owner cannot be resigned through the employee record (400). **Q9 sole owner exception:** `isSoleActiveOwner` — exactly one active `is_owner` account — lets that owner review their own leave, edit/delete/process/mark-paid their own payslip, and change their own salary/statutory flags; with multiple active owners self-approval is 403. `/auth/login` and `/auth/me` users include `soleOwner` (boolean).
- **Forced password change:** while `mustChangePassword` is true, every authenticated endpoint except `GET /auth/me` and `POST /auth/change-password` returns 403.
- **Session invalidation:** tokens carry a version (`tv`); a password change or admin reset increments `users.token_version`, so older tokens return 401.

## Endpoint summary

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/health` | Public | `{ok, service}` + DB ping; 503 when the database cannot be read |
| GET | `/auth/options` | Public | `{ email }`: whether email is set up |
| POST | `/auth/forgot-password` | Public | `{ email }`. Same answer whether or not the account exists; 503 without email; 429 above 20 per address in 15 minutes |
| POST | `/auth/reset-password` | Public | `{ token, password }`. 400 when the link is used or expired |
| GET | `/email` | Owner | Status: `enabled`, `provider`, `from`, `problem`, `waiting`, `lastSentAt`, `lastError` |
| POST | `/email/test` | Owner | Sends a test email to the caller; 502 with the reason on failure |
| POST | `/auth/login` | Public | Sign in, returns token + user |
| GET | `/auth/me` | Any (also allowed while must-change or alumni) | Current user + linked employee summary; user includes `isOwner`, `employmentAccess`, `accessEndsAt` |
| POST | `/auth/change-password` | Any (also allowed while must-change or alumni) | Change own password (≥ 10; clears must-change flag, increments token version, returns fresh `token`) |
| GET | `/departments` | Any | List departments with employee counts |
| POST | `/departments` | Manager | Create department |
| PUT | `/departments/:id` | Manager | Update department |
| DELETE | `/departments/:id` | Admin | Delete department (409 if employees assigned) |
| GET | `/employees` | Manager | List/filter/sort/page employees |
| POST | `/employees/import` | Manager | Bulk CSV row import |
| GET | `/employees/:id` | Manager or self | Employee detail + login + onboarding summary |
| POST | `/employees` | Manager | Create employee (+ optional login, onboarding) |
| PUT | `/employees/:id` | Manager | Update employee |
| GET | `/employees/:id/photo` | Manager or self | `{ photo }`; 404 when there is none |
| PATCH | `/employees/:id/photo` | Manager or self | Set/remove profile photo |
| DELETE | `/employees/:id` | Admin | Delete employee and related records; 409 when processed/paid or locked-month payroll exists, 400 for the caller's own linked account |
| GET | `/employees/:id/documents` | Manager or self | List employee documents (metadata) |
| POST | `/employees/:id/documents` | Manager | Upload document (base64 JSON, ≤ 5 MB) |
| GET | `/documents/:id/download` | Manager or self | Download document bytes |
| DELETE | `/documents/:id` | Manager | Delete document |
| GET | `/holidays` | Any | List holidays (ordered by date) |
| POST | `/holidays` | Manager | Create holiday |
| PUT | `/holidays/:id` | Manager | Update holiday |
| DELETE | `/holidays/:id` | Manager | Delete holiday |
| POST | `/holidays/import` | Manager | Bulk holiday row import |
| GET | `/attendance` | Any (scoped) | Month records (enriched with late/OT) |
| GET | `/attendance/summary` | Any (scoped) | Per-employee monthly counts + late/OT |
| GET | `/attendance/today` | Employee-linked | Own today's record |
| POST | `/attendance/check-in` | Employee-linked | Check in for today |
| POST | `/attendance/check-out` | Employee-linked | Check out for today |
| POST | `/attendance/mark` | Manager | Upsert attendance for employee + date |
| DELETE | `/attendance/:id` | Manager | Clear an attendance entry |
| GET | `/leaves` | Any (scoped) | List leave requests |
| GET | `/leaves/balance` | Any (scoped) | Per-year leave balances for an employee |
| POST | `/leaves` | Any (linked/manager) | Apply for leave (self or on behalf) |
| PATCH | `/leaves/:id/review` | Manager | Approve/reject a pending request (never own unless sole active owner — Q9; HR/admin target requires company owner) |
| PATCH | `/leaves/:id/cancel` | Owner or Manager | Cancel a pending request, or (Manager) approved leave before it starts |
| GET | `/payroll` | Manager | Monthly payroll register + totals + lock |
| GET | `/payroll/preview` | Manager | Payslips to generate and unmarked working days for a month |
| GET | `/payroll/mine` | Employee-linked | Own Processed and Paid payslips |
| POST | `/payroll/generate` | Manager | Generate missing draft payslips for a month |
| POST | `/payroll/lock` | Manager | Lock a month |
| POST | `/payroll/unlock` | Admin | Unlock a month |
| POST | `/payroll/mark-paid` | Manager | Mark permitted Processed payslips Paid, skipping own/HR/admin ones and reporting `skipped` |
| PATCH | `/payroll/:id` | Manager | Edit payslip breakdown/status/notes (not own; HR/admin payslips require company owner) |
| POST | `/payroll/:id/recalculate` | Manager | Update a Draft/Processed payslip to current salary, dates, leave and attendance (same permissions as edit) |
| DELETE | `/payroll/:id` | Manager | Delete a Draft payslip (not own; HR/admin payslips require company owner) |
| GET | `/onboarding` | Manager | Onboarding workspace list |
| GET | `/onboarding/mine` | Employee-linked | Own onboarding + tasks |
| GET | `/onboarding/:employeeId` | Manager or self | Onboarding + tasks for an employee |
| PATCH | `/onboarding/tasks/:id` | Manager or own Employee task | Tick/reopen a task |
| PATCH | `/onboarding/:employeeId` | Manager | Update target date/notes |
| GET | `/notifications` | Any | Own notifications + unread count |
| PATCH | `/notifications/:id/read` | Owner | Mark one read |
| POST | `/notifications/read-all` | Any | Mark all own read |
| GET | `/audit` | Manager | Audit log (`limit`, `entityType`) |
| GET | `/dashboard` | Any | Role-aware dashboard payload |
| GET | `/users` | Admin | List portal users |
| POST | `/users` | Admin | Create portal user (must-change flag set) |
| PATCH | `/users/:id` | Admin | Update user / reset password / toggle active |
| DELETE | `/users/:id` | Admin | Delete user (not self) |

---

## Auth

### `POST /auth/login`

Body: `{ "email": "admin@chakraborty.in", "password": "Admin@123" }`

Response 200:
```json
{
  "token": "<jwt>",
  "user": { "id": 1, "name": "Sourav Chakraborty", "email": "admin@chakraborty.in", "role": "admin", "employeeId": null, "mustChangePassword": false, "isOwner": true, "employmentAccess": "active", "accessEndsAt": null }
}
```
Errors: 400 missing fields; 401 wrong email/password; 403 deactivated account or ended employment access; 429 rate limited.

### `GET /auth/me`

Response:
```json
{
  "user": { "id": 3, "name": "Priya Sen", "email": "priya.sen@chakraborty.in", "role": "employee", "employeeId": 1, "mustChangePassword": false, "isOwner": false, "employmentAccess": "active", "accessEndsAt": null },
  "employee": { "id": 1, "employee_code": "EMP-0001", "first_name": "Priya", "last_name": "Sen", "designation": "Senior Software Engineer", "status": "Active", "employee_email": "priya.sen@chakraborty.in", "phone": "+91 98301 24517", "photo": null, "department_name": "Engineering", "department_code": "ENG" }
}
```
`employee` is `null` for accounts not linked to an employee. `employmentAccess` is `active`, `alumni` (resigned; one-month read-only window until `accessEndsAt`), or blocked (`ended` should not be reachable — old sessions get 401). `isOwner` marks a company owner (admin); `soleOwner` is true when the caller is the only active company owner (Q9 — see owner rules above). Allowed by `authRequired` while `employmentAccess` is `alumni` (see 2.3 rules): `GET /auth/me`, `POST /auth/change-password`, `GET /payroll/mine`, own `GET /employees/:id`, own `GET /employees/:id/documents`, own `GET /documents/:id/download`; everything else returns 403. **N4:** setting Resigned requires an `exit_date` (API + CSV import); legacy Resigned rows without one use a fixed stored date (`updated_at`, then `joining_date`), never today, and are backfilled on startup, so the one-month window cannot renew forever. **N5:** `isEmployedOn` — employed up to and including the exit date — is used for check-in and leave applying (serving-notice staff may check in/apply until their exit date; payroll generation still excludes Resigned until Phase 3 item 3.3).

### `POST /auth/change-password`

Body: `{ "current_password": "...", "new_password": "..." }` (≥ 10 chars).
Response: `{ "message": "Password updated.", "token": "<fresh JWT>" }`. Sets `must_change_password = 0` and increments `token_version` (all older tokens return 401; store the returned token to stay signed in). Errors: 400 wrong current/missing/too short/current incorrect; 403 if the temporary password gate blocks a different endpoint. Audited.

---

## Departments

| Method | Path | Access | Body | Response |
|---|---|---|---|---|
| GET | `/departments` | Any | — | `{ departments: [{ id, name, code, description, created_at, employee_count }] }` |
| POST | `/departments` | Manager | `{ name, code, description? }` (code uppercased) | 201 `{ department }`; 409 duplicate name/code |
| PUT | `/departments/:id` | Manager | same as POST | `{ department }`; 404; 409 |
| DELETE | `/departments/:id` | Admin | — | `{ message }`; 409 `{ error }` when employees are assigned; 404 |

---

## Employees

### `GET /employees`

Access: Manager. Query parameters (all optional):

| Param | Description |
|---|---|
| `q` | Matches first/last/full name, email, employee code, designation (LIKE) |
| `departmentId` | Exact department id |
| `status` | Active / On Leave / Resigned |
| `sortBy` | `name` (default), `joining`, `salary`, `department`, `status`, `code` |
| `sortDir` | `asc` (default) / `desc` |
| `page` | 1-based page number (enables pagination when present) |
| `pageSize` | 1–100 (default 10) when paginating |

Without `page`/`pageSize`: `{ items, total }` (all matching rows, sorted).
With them: `{ items, total, page, pageSize, totalPages }` (server clamps page to `totalPages`).

Item shape: all `employees` columns plus `department_name`, `department_code`, `portal_role`, `reporting_manager_name`.

### `GET /employees/:id`

Access: Manager, or the employee linked to this id (otherwise 403).
Response: `{ employee, login, onboarding }`

- `employee` — employee row + `department_name`, `department_code`, `portal_role`, `reporting_manager_name`.
- `login` — `{ id, email, role, active, must_change_password }` or `null`.
- `onboarding` — `{ id, status, target_date, completed_at, total, done }` or `null`.

### `POST /employees`

Access: Manager. Body:

```json
{
  "first_name": "Test", "last_name": "Employee",
  "email": "test.employee@chakraborty.in", "phone": "+91 90000 00000",
  "dob": "1995-01-01", "gender": "Male", "address": "Kolkata",
  "department_id": 1, "designation": "QA Engineer", "joining_date": "2026-01-05",
  "employment_type": "Full-time", "status": "Active", "monthly_salary": 45000,
  "reporting_manager_id": 1, "probation_end_date": "2026-07-04", "confirmation_date": "2026-07-04",
  "exit_date": null, "exit_reason": "",
  "pf_enabled": true, "esi_enabled": false, "pt_enabled": true,
  "create_login": true, "login_role": "employee", "login_password": "Test@12345"
}
```

Validation rules:
- Required: `first_name`, `last_name`, `email` (valid format), `department_id` (must exist), `designation`, `joining_date` (valid date), `monthly_salary` (number ≥ 0).
- `employment_type` ∈ Full-time / Part-time / Contract / Intern; `status` ∈ Active / On Leave / Resigned.
- Optional dates must be valid `YYYY-MM-DD`. `reporting_manager_id` must exist and not equal the employee's own id (on update).
- Statutory flags accept true/false, yes/no, y/n or 1/0 in any case; blank uses the default; anything else is a 400 (or a row error on import).
- `pf_enabled` defaults on (1); `esi_enabled` defaults off (0); `pt_enabled` defaults on (1). `eps_enabled` (pension) is worked out from the salary when omitted, and kept as it is on update.
- Lists (employees, leave, payroll, onboarding) return `has_photo` (1 or 0) and never the photo itself.
- `bank_name`, `bank_account`, `bank_ifsc`, `pan`, `uan`, `esi_number` are optional; on update, one that is left out keeps its value.
- `reporting_manager_id` is refused when that person already reports to this employee.
- `email` unique across employees (case-insensitive) → 409.
- `exit_date` is refused (400) unless status is `Resigned`, or when it is before `joining_date`.
- `status: "Resigned"` requires a valid `exit_date` → otherwise 400 `"An exit date is required when marking an employee as Resigned."`.
- When `create_login`: `login_password` ≥ 10 chars, or left out when email is set up (the response then has `invited: true`); `login_role` ∈ employee/hr/admin; **only a company owner may grant `hr` or `admin`** (403 otherwise); the email must not already exist on a portal user. The created account gets `must_change_password = 1`.
- Employee code is generated as `EMP-####` (next number after the current max).
- Side effects: creates onboarding checklist (10 tasks), audit "created employee", notifies managers.

Response 201: `{ employee, login, onboarding }`.

### `PUT /employees/:id`

Access: Manager. Same body fields as create (except `create_login`, `login_role`, `login_password`). All fields are replaced from the payload (the client sends the full record). If the **employee's own email changes** and a linked login exists, the login's email is updated (conflict-checked); an unrelated edit never rewrites the login email. Changing an administrator's login email this way is admin-only (403 for HR); changing a company owner's login email is company-owner-only (403 for non-owner admins — N1). **N3:** changing `status` or `exit_date` for an HR/administrator-linked employee requires a company owner (403); resigning the last active company owner through the employee record is refused (400). Salary (`monthly_salary`) and statutory flags (`pf_enabled`, `esi_enabled`, `pt_enabled`) cannot be changed by the linked employee themselves (403) unless they are the sole active company owner (Q9); for HR/administrator-linked employees they require a company owner (403). Self-manager id rejected. Audit "updated employee" (with status/salary/department changes if any). Response `{ employee, login, onboarding }`.

### `PATCH /employees/:id/photo`

Access: Manager, or the employee themselves (403 otherwise).
Body: `{ "photo": "data:image/png;base64,..." }` or `{ "photo": null }` to remove.
Validation: must match `^data:image/(png|jpeg|webp);base64,` and be ≤ `1_500_000` characters. Response: `{ photo }`. Audit "updated photo"/"removed photo".

### `DELETE /employees/:id`

Access: Admin (HR gets 403).

Guards:
- **400** when the employee is linked to the caller's own portal account (`You cannot delete your own account through the employee record.`) — prevents deleting the signed-in admin's login through the employee record.
- **403** when the employee is linked to a company owner and the caller is not a company owner (N1); **400** when it would remove the last active company owner.
- **409** when the employee has any payslip with status `Processed`/`Paid`, or any payslip in a locked month (`payroll_locks.locked = 1`) — response explains to mark the employee as Resigned instead. Employees with only Draft payslips in an unlocked month, or with no payroll history, can still be deleted.

Otherwise: transaction deletes the linked `users` row, then the employee (FK cascades attendance, leave, payroll, documents, onboarding/tasks). Audit includes name + code. Response `{ message: "Employee deleted." }`.

### `POST /employees/import`

Access: Manager. Body: `{ "rows": [{ "first_name": "...", "last_name": "...", "email": "...", "department": "ENG", "designation": "...", "joining_date": "2027-01-04", "employment_type": "Full-time", "status": "Active", "exit_date": "", "exit_reason": "", "monthly_salary": 48000, "phone": "", "gender": "", "dob": "", "address": "" }, ...] }`

- The six bank and statutory fields are optional columns.
- Max 500 rows. Each row validated like create; `department` matched case-insensitively against department name, code, or numeric id.
- **N4:** `status: "Resigned"` rows must include `exit_date` (otherwise skipped with that error); `exit_date`/`exit_reason` are persisted on inserted rows.
- Row numbers in `errors` are CSV line numbers (`row = index + 2`).
- Valid rows are inserted in one transaction with sequential employee codes, onboarding checklists; invalid rows skipped.
- Audit + manager notification if any created.

Response:
```json
{ "created": 2, "skipped": 2, "errors": [ { "row": 4, "email": "import.baddept@...", "message": "Unknown department \"NoSuchDept\"..." } ], "total": 4 }
```

---

## Documents

Mounted at `/api`:

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/employees/:id/documents` | Manager or self | `{ documents: [{ id, employee_id, category, title, file_name, mime_type, size, uploaded_by_name, uploaded_at }] }` |
| POST | `/employees/:id/documents` | Manager | Body `{ title, category, file_name, mime_type, data }` — `data` is base64 (no data-URL prefix). Whitelisted MIME: pdf, png, jpeg, webp, text/plain, text/csv, doc, docx. Decoded size ≤ 5 MB. Returns 201 `{ document }` (metadata). |
| GET | `/documents/:id/download` | Manager or self | Raw file response; headers `Content-Type` and `Content-Disposition: attachment; filename="..."; filename*=UTF-8''...` |
| DELETE | `/documents/:id` | Manager | `{ message }`; audit |

`category` ∈ Offer Letter / Appointment Letter / ID Proof / Address Proof / Educational Certificate / Experience Letter / Medical / Other (falls back to Other).

---

## Holidays

| Method | Path | Access | Body | Response |
|---|---|---|---|---|
| GET | `/holidays` | Any | — | `{ holidays: [{ id, date, name, type, created_at }] }` |
| POST | `/holidays` | Manager | `{ date, name, type? }` | 201 `{ holiday, leave_updated }`; 409 duplicate date; 400 invalid date/name |
| PUT | `/holidays/:id` | Manager | `{ date, name, type? }` | `{ holiday, leave_updated }`; 409 conflict; 404 |
| DELETE | `/holidays/:id` | Manager | — | `{ message, leave_updated }` |
| POST | `/holidays/import` | Manager | `{ rows: [{ date, name, type? }] }` | `{ created, skipped, errors: [{ row, message }], total, leave_updated }` |

`type` ∈ Public Holiday / Company Holiday / Optional Holiday, default Public Holiday (unknown values default to Public Holiday). Max 500 rows.

---

## Settings (company owners)

| Request | What it does |
|---|---|
| `GET /settings` | `{ company, leave_start, rules: { work, leave, pay } }`; each rule is a list of `{ from, value }`, newest first |
| `PUT /settings/company` | `{ name, address, pf_code, esi_code, logo }`; logo is a PNG or JPG data URL of 400,000 characters at most, or null |
| `PUT /settings/leave-start` | `{ year }` |
| `POST /settings/rules/:name` | `work`, `leave` or `pay` values plus `effective_from`; the response adds `leave_updated` |
| `DELETE /settings/rules/:name/:from` | Removes a version that has not started (409 otherwise) |

Values are described in [business rules](./business-rules.md). Others get 403. `GET /auth/me` returns `rules.work` to everyone, and `rules.pay` to managers.

## Attendance

**Enriched record fields** (returned by `GET /attendance`, `/today`, check-in/out, mark): all `attendance` columns + `late` (boolean) + `overtime_minutes`, by the `work` rule of that date.

### `GET /attendance?month=YYYY-MM&employeeId=`

Access: Any. Employees are forced to their own `employeeId` (400 if account is unlinked). Managers may pass `employeeId`. `month` defaults to the current month.
Response: `{ month, start, end, records }` — records joined with employee name/code, ordered by employee then date.

### `GET /attendance/summary?month=YYYY-MM&employeeId=`

Response: `{ month, summary: [{ employee_id, present, wfh, half_day, leave, absent, late_count, overtime_minutes, marked }], statuses }` (one row per employee with records; employees without records are absent from the array — join client-side with the employee list).

### `GET /attendance/today`

Access: requires linked employee. Response: `{ date: "YYYY-MM-DD", record: {...enriched} | null }`.

### `POST /attendance/check-in` / `POST /attendance/check-out`

No body. Responses: `{ date, record }`.
Errors (check-in): 400 unlinked / resigned / on approved leave; 409 already checked in. (check-out): 400 no check-in today / unlinked; 409 already checked out. Late/overtime is derived from the stored local time.

### `POST /attendance/mark` — Manager

Refused (400) for a future date, before joining, after the exit date, or when `check_out` is before `check_in`.

Body: `{ employee_id, date, status, check_in?, check_out?, notes? }`
- `status` ∈ Present / Absent / Half Day / Leave / WFH; `date` valid; `check_in`/`check_out` optional `HH:MM`.
- Upsert on `(employee_id, date)`.
Response: `{ record }` (enriched, with employee name/code).

### `DELETE /attendance/:id` — Manager

Response: `{ message }`; audit.

---

## Leave

### `GET /leaves?status=&employeeId=`

Access: Any. Employees see only their own (empty array if unlinked). Managers see all, optionally filtered by `status` (Pending/Approved/Rejected/Cancelled) and `employeeId`.
Item: `leave_requests` row + `first_name, last_name, employee_code, designation, has_photo, department_name, department_code, reviewed_by_name`.

### `GET /leaves/balance?year=YYYY&employeeId=`

- Employees: own balances; managers: `employeeId` required (400 without).
- `year` defaults to the current year.
Response: `{ year, employeeId, balances: [{ type, entitlement, yearly, carried, adjusted, used, pending, remaining, available }] }` — one entry per type. `entitlement` = `yearly + carried + adjusted`. For Unpaid, `entitlement/remaining/available` are `null`.

### `/leaves/adjustments` — Manager

- `GET ?employeeId=` → `{ items }`.
- `POST { employee_id, leave_type, year, days, reason }` → 201 `{ balances }`. `year` within one year of now; `days` in halves, negative to take away.
- `DELETE /leaves/adjustments/:id`.

### `POST /leaves`

Body: `{ leave_type, start_date, end_date, reason, half_day?, employee_id? }`

- Employees: own `employeeId` only (`employee_id` ignored). Managers: `employee_id` selects the target (required if the manager's own account is not linked; target must exist and not be resigned). A manager without `employee_id` falls back to their own linked employee.
- `leave_type` ∈ Casual / Sick / Earned / Comp Off / Unpaid; dates valid, `start <= end`; reason 1–500 chars.
- Half day: `half_day: true` requires `start_date === end_date` and that day to be a working day (weekday, not a holiday); `days = 0.5`.
- Normal: `days` = number of Mon–Fri non-holiday dates in range; must be ≥ 1.
- Date limits (400, checked before any day counting): both dates must be within 2 years of the server's current year, and the inclusive calendar-day span must be ≤ 366 days. The checks are O(1), so far-future ranges like `2030-01-01` → `9999-12-31` are rejected immediately.
- Overlap (409): any Pending/Approved request for the same employee where `start_date <= new_end AND end_date >= new_start`.
- Balance (400): for capped types, `available` (from balances for `start_date`'s year) must be ≥ `days`.
- Side effects: audit "applied leave"; notify active managers; status Pending.

Response 201: `{ item }`.

### `PATCH /leaves/:id/review` — Manager

Body: `{ "status": "Approved" | "Rejected", "review_note": "..." }` (note ≤ 500 chars, optional).
- Only Pending requests (409 otherwise). On approval, re-checks that `used + days <= entitlement` (capped types).
- Transaction: updates status, `reviewed_by = req.user.id`, `reviewed_at = nowStamp()`, `review_note`; on approval upserts attendance for each working day in range (`Leave`, or `Half Day` for half-day requests, keeping check-in/out times, notes "Approved <type> leave…"), skipping weekends/holidays.
- Audit + notify the employee's linked user (if any). Response: `{ item }` (with employee + reviewer names).

### `PATCH /leaves/:id/cancel`

Response `{ item, warning }`. `warning` is null, or names paid/locked payslips that still contain the deduction. Approved leave: Manager only, before the start date (Q7); see business rules. `GET /leaves` items include `days_by_year`, e.g. `{ "2027": 9, "2028": 5 }` (Q8).

Pending: owning employee or manager. Approved: see above. Other statuses 409. Audit.

---

## Payroll

Payroll row = all `payroll` columns. Timestamps: `processed_at`, `payment_date`, `created_at`.

### `GET /payroll?month=YYYY-MM` — Manager

Response:
```json
{
  "month": "2026-12",
  "rows": [ { "id": 36, "employee_id": 20, "month": "2026-12", "basic_salary": 25000, "allowances": 2500, "bonus": 0, "arrears": 0, "pf": 3000, "esi": 0, "professional_tax": 100, "tds": 0, "other_deductions": 0, "deductions": 3100, "net_pay": 24400, "status": "Draft", "notes": "", "processed_at": null, "payment_date": null, "first_name": "Ishita", "last_name": "Kar", "employee_code": "EMP-0020", "designation": "...", "photo": null, "department_name": "Customer Support", "department_code": "CS" } ],
  "totals": { "basic": 0, "allowances": 0, "bonus": 0, "arrears": 0, "pf": 0, "esi": 0, "professional_tax": 0, "tds": 0, "other_deductions": 0, "deductions": 0, "net": 0, "paid": 0, "processed": 0, "draft": 0 },
  "activeEmployees": 19,
  "locked": false,
  "lock": null
}
```
`lock` is `{ at, by }` when locked else `null`. `month` defaults to the current month; ordering is by department then name.

Rows also have `monthly_salary`, `month_days`, `employed_days`, `unpaid_days`, `unpaid_amount` (null on payslips generated before they existed) and `stale`. `activeEmployees` counts people employed in the month; `missing` counts those without a payslip.

Rows and `totals` also have `hra` and `conveyance`, the two parts of `allowances` (null on payslips paid before they existed), and the company's shares: `employer_eps`, `employer_epf`, `employer_edli`, `employer_admin`, `employer_esi`. `PATCH /payroll/:id` accepts them. `deposits` has the amounts to pay in: `pf` (`members`, `employee`, `eps`, `epf`, `edli`, `admin`, `total`), `esi` (`employee`, `employer`, `total`), `professional_tax`, and `incomplete` (payslips with no company share recorded).

### `GET /payroll/files?month=YYYY-MM` — Manager

`{ month, bank, pf, esi }`, each `{ count, total, leftOut: [{ employee_id, name, reason }], notes, blocked }`. `GET /payroll/files/:kind?month=` (`bank`, `pf` or `esi`) downloads the file; 409 with the reason while blocked. Downloads are audited.

### `GET /payroll/preview?month=YYYY-MM` — Manager

`{ month, toGenerate, monthComplete, unmarked: [{ employee_id, name, employee_code, days }] }`.

### `GET /payroll/mine`

Own payslips ordered by month descending → `{ items, person: { pan, uan, esi_number }, company }` (`items` empty when unlinked).

### `POST /payroll/generate` — Manager

Body: `{ "month": "2026-12" }`. 409 if the month is locked.
Creates Draft rows (`INSERT OR IGNORE`) for everyone employed in the month, with `basic` reduced for part months and unpaid days (Q3, Q4): `allowances` = HRA and conveyance at the month's `pay` rates, statutory defaults from the employee's PF/ESI/PT flags, `bonus = arrears = tds = other = 0`, `deductions = pf + esi + pt`, `net = basic + allowances - deductions`.
Response: `{ month, created, skipped, message }`. Audit + no per-employee notification on generation.

### `PATCH /payroll/:id` — Manager

Body (any subset): `{ hra?, conveyance?, allowances?, bonus?, arrears?, pf?, esi?, professional_tax?, tds?, other_deductions?, status?, notes? }` — each amount must be a number ≥ 0; `status` ∈ Draft/Processed/Paid and cannot move backwards; `notes` ≤ 500 chars.
Blocks: 409 if month locked; 409 if the row is already Paid; 400 if resulting net < 0.
Recalculates `deductions` (sum of five deduction columns) and `net_pay = basic + allowances + bonus + arrears - deductions`; sets `processed_at` when leaving Draft; sets `payment_date = today` when Paid.
Side effects: audit "updated payslip" (status change or amounts adjusted); notify employee user when status changes to Processed or Paid.
Response: `{ item }`.

### `POST /payroll/:id/recalculate` — Manager

No body. Response `{ item }`. 409 when Paid, locked, or the person was not employed that month; 400 when net pay would be negative; 403 as for PATCH.

### `DELETE /payroll/:id` — Manager

Draft only; month unlocked. Response `{ message }`. Audit.

### `POST /payroll/lock` (Manager) / `POST /payroll/unlock` (Admin)

Body `{ "month": "YYYY-MM" }`. Upserts `payroll_locks` (`locked` 1/0, `locked_at`, `locked_by` name). Response `{ month, locked }`. Audit. Locked months reject generate, payslip PATCH/DELETE and mark-paid with 409.

### `POST /payroll/mark-paid` — Manager

Body `{ "month": "YYYY-MM" }`. 409 if locked. Considers rows with status `Processed`. **N8:** pays only the payslips the caller may pay — never their own payslip, and HR/administrator payslips only when the caller is a company owner. Permitted rows become `Paid` with `payment_date = today` (`processed_at` filled if missing) and each affected employee is notified; the rest stay `Processed` and are counted as `skipped`. The request returns 200 even when every processed row is protected (`updated: 0`).
Response: `{ month, updated, skipped, drafts, message }` — `updated` = rows promoted, `skipped` = protected processed rows left unchanged, `drafts` = remaining Draft count; messages explain skipped rows and pending drafts. **Q9:** when the caller is the sole active company owner, their own processed payslip is permitted (not skipped).

`PATCH /payroll/:id` and `DELETE /payroll/:id` apply the same rule: 403 for your own payslip unless you are the sole active company owner (Q9), and 403 for HR/administrator payslips unless the caller is a company owner. `GET /payroll` rows include `portal_role` (`admin`/`hr`/`employee`/null) so the UI can disable blocked actions.

---

## Onboarding

### `GET /onboarding` — Manager

Response: `{ items: [{ ...onboarding, first_name, last_name, employee_code, designation, joining_date, has_photo, employee_status, department_name, department_code, total, done }] }` — only for non-resigned employees, ordered as not-completed first then newest joiners.

### `GET /onboarding/mine`

Own onboarding (requires linked employee; otherwise `{ onboarding: null, tasks: [] }`). Response `{ onboarding, tasks }`; onboarding includes `done` and `total` plus employee/photo/department fields; tasks ordered by `position`.

### `GET /onboarding/:employeeId`

Access: Manager or the employee themselves (403 otherwise). 404 when no onboarding record exists. Response `{ onboarding, tasks }`.

### `PATCH /onboarding/tasks/:id`

Body `{ "done": true | false }`.
Permissions: managers can toggle any task; employees only tasks on their own onboarding whose `assignee === 'Employee'` (403 otherwise).
Updates `done`/`done_at`, recomputes onboarding status (`Not started` when none done; `Completed` with `completed_at` when all done; otherwise `In progress`), audits, notifies managers when it flips to Completed.
Response: `{ task, onboarding: { id, status, done, total, completed_at } }`.

### `PATCH /onboarding/:employeeId` — Manager

Body `{ target_date?: "YYYY-MM-DD" | null, notes?: string }` (notes ≤ 500). Response `{ onboarding, tasks }`. Audit.

---

## Notifications

| Method | Path | Access | Response |
|---|---|---|---|
| GET | `/notifications` | Any | `{ notifications: [{ id, title, body, type, link, read, created_at }], unreadCount }` — latest 40, unread first |
| PATCH | `/notifications/:id/read` | Owner (404 otherwise) | `{ unreadCount }` |
| POST | `/notifications/read-all` | Any | `{ unreadCount: 0 }` |

---

## Dashboard — `GET /dashboard`

Returns one of two payloads depending on the caller's role.

**Manager (`admin`/`hr`):**
```json
{
  "role": "manager",
  "today": "2026-12-30", "month": "2026-12", "period": { "start": "2026-12-01", "end": "2026-12-31" },
  "overview": {
    "activeEmployees": 19, "departments": 6,
    "workingToday": 18,
    "attendanceToday": { "Present": 17, "WFH": 1, "Half Day": 0, "Leave": 1, "Absent": 0, "notMarked": 0 },
    "onLeaveToday": 1, "pendingLeaves": 5, "attendanceRate": 92
  },
  "departmentDistribution": [ { "name": "Engineering", "code": "ENG", "count": 4 } ],
  "attendanceTrend": [ { "date": "2026-12-22", "Present": 16, "WFH": 2, "Half Day": 1, "Leave": 0, "Absent": 0, "marked": 19 } ],
  "headcountTrend": [ { "month": "2026-01", "count": 18 } ],
  "payrollTrend": [ { "month": "2026-11", "net": 987000, "count": 19 } ],
  "pendingLeaves": [ { "...leave row": true, "first_name": "Aniket", "last_name": "Ghosh", "department_code": "SAL" } ],
  "exceptions": [ { "employee_id": 8, "first_name": "Ananya", "last_name": "Bhattacharya", "department_code": "FIN", "type": "On leave", "check_in": null } ],
  "exceptionCounts": { "notMarked": 0, "absent": 0, "onLeave": 1, "late": 2 },
  "recentJoiners": [ { "id": 9, "first_name": "Nisha", "last_name": "Paul", "employee_code": "EMP-0009", "designation": "Junior Accountant", "joining_date": "2026-12-15", "department_name": "Finance", "department_code": "FIN" } ],
  "payroll": { "month": "2026-12", "generated": 0, "paid": 0, "processed": 0, "draft": 0, "basicTotal": 0, "allowancesTotal": 0, "deductionsTotal": 0, "netTotal": 0 }
}
```
- `headcountTrend`/`payrollTrend` cover the last 12 months ending with the current month (count at each month end; net payroll grouped by month).
- `exceptions` capped at 12, ordered Not marked → Absent → On leave → Late (classification priority per employee).
- `attendanceRate` is `null` when no countable attendance exists for the month.

**Employee:**
```json
{
  "role": "employee", "today": "2026-12-30", "month": "2026-12",
  "personal": {
    "employee": { "id": 1, "employee_code": "EMP-0001", "first_name": "Priya", "last_name": "Sen", "designation": "...", "status": "Active", "email": "...", "joining_date": "...", "employment_type": "Full-time", "photo": null, "department_name": "Engineering", "department_code": "ENG" },
    "todayRecord": { "id": 43, "date": "2026-12-30", "status": "Present", "check_in": null, "check_out": null, "late": false, "overtime_minutes": 0, "...": "..." },
    "monthAttendance": { "Present": 19, "WFH": 1, "Half Day": 2, "Leave": 0, "Absent": 0 },
    "balances": [ { "type": "Casual", "entitlement": 12, "used": 0, "pending": 0, "remaining": 12, "available": 12 } ],
    "pendingLeaves": 1,
    "upcomingLeave": { "...leave row": true },
    "recentLeaves": [ { "...leave row": true } ],
    "latestPayroll": { "...payroll row": true },
    "payslips": [ { "...payroll row": true } ],
    "onboarding": { "...onboarding + done/total + employee/department fields": true },
    "onboardingTasks": [ { "id": 91, "title": "...", "assignee": "HR", "due_date": "2026-12-15", "done": 1, "done_at": "...", "position": 0 } ]
  }
}
```
`personal` is `null` when the user has no linked employee.

---

## Users (Admin only)

| Method | Path | Body | Response / guards |
|---|---|---|---|
| GET | `/users` | — | `{ users: [{ id, name, email, role, employee_id, active, must_change_password, is_owner, created_at, first_name, last_name, employee_code, protected_owner }] }` (`protected_owner`: another working owner, Q10) |
| POST | `/users` | `{ name, email, password, role, employee_id?, is_owner? }` | 201 `{ user }`; password ≥ 10; unique email; employee must exist and not already be linked; sets `must_change_password = 1`; **N2:** only a company owner may grant `hr`/`admin` roles (403); `is_owner: true` allowed only for admin role and only when the caller is a company owner (403 otherwise, 400 non-admin role) |
| PATCH | `/users/:id` | any of `{ name, email, role, active, employee_id, password, is_owner }` | `{ user }`; password (if non-empty) ≥ 10 resets hash, sets `must_change_password = 1`, and increments `token_version` (older sessions 401); **N1:** only a company owner may change a company owner's account (403), and at least one active owner must remain (400); **N2:** nobody may change their own employee link (400), only a company owner may change the role or employee link of an HR/administrator account or grant `hr`/`admin` (403); `is_owner` changes are owner-only (403); only admins can be owners (400); self-guards: cannot set own `active = 0`, own non-admin role, or remove own owner status; unique email & employee link; audit |
| DELETE | `/users/:id` | — | `{ message }`; not self; 404 if missing; **N1:** only a company owner may delete a company owner's account (403), last active owner cannot be removed (400); audit |

---

## Audit (Admin/HR)

`GET /audit?limit=100&entityType=` — `limit` 1–300 (default 100); `entityType` optional exact match (Employee, Onboarding, Leave, Attendance, Payroll, Document, Holiday, Department, User).
Response: `{ items: [{ id, user_id, user_name, action, entity_type, entity_id, details, created_at }], total }` — newest first, `total` = all rows in `audit_log` (not filtered count).

---

## Examples

### Login and call an endpoint (curl)

```bash
TOKEN=$(curl -s -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@chakraborty.in","password":"Admin@123"}' | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).token")
curl -s http://localhost:4000/api/dashboard -H "Authorization: Bearer $TOKEN"
```

### Apply for leave (employee)

```bash
curl -s -X POST http://localhost:4000/api/leaves \
  -H "Authorization: Bearer $EMP_TOKEN" -H "Content-Type: application/json" \
  -d '{"leave_type":"Casual","start_date":"2027-02-01","end_date":"2027-02-01","half_day":true,"reason":"Bank work"}'
```

### Upload a document (manager)

```json
POST /api/employees/1/documents
{
  "title": "Offer letter",
  "category": "Offer Letter",
  "file_name": "offer.pdf",
  "mime_type": "application/pdf",
  "data": "<base64 of the file bytes>"
}
```

### Edit a payslip and mark processed

```json
PATCH /api/payroll/36
{ "allowances": 5000, "bonus": 5000, "arrears": 1000, "tds": 500, "status": "Processed" }
```

### Toggle an onboarding task

```json
PATCH /api/onboarding/tasks/95
{ "done": true }
```

### Error response

```json
HTTP 409
{ "error": "Payroll for 2026-12 is locked. Unlock it before making changes." }
```
