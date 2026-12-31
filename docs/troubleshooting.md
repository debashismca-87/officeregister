# Troubleshooting

## Startup and runtime

### `node:sqlite` not found / `ERR_UNKNOWN_BUILTIN_MODULE`

**Cause:** Node.js is older than 22.13 (before that, `node:sqlite` is missing or needs a flag).

**Fix:** upgrade Node (`node --version` must be ≥ 22.13; developed on Node 26). No npm packages need reinstalling, but run `npm install` after switching Node versions to be safe.

### Server exits with "JWT_SECRET is not set"

**Cause:** the API refuses to start without `JWT_SECRET` (there is no usable fallback secret).

**Fix:** set a long random `JWT_SECRET` in the environment for `npm start` / `npm run dev:server` / `node server/index.mjs`. `npm run dev` already supplies a development-only value, and `npm test` / `npm run test:ui` supply their own. `npm run seed` and `npm run create-admin` do not need it. Setting a new value invalidates existing sessions.

### Port already in use (`EADDRINUSE`)

Ports used: `4000` (API / production), `5173` (Vite dev, may pick 5174 if busy), `4999` (integration tests).

Windows PowerShell — find and stop the process holding a port:

```powershell
Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 4000, 5173, 4999 } |
  Format-Table LocalPort, OwningProcess -AutoSize
Stop-Process -Id <OwningProcessPid> -Force
```

Alternatively set `PORT` for the API, or stop whichever previous terminal is still running `npm run dev`.

### `npm run dev` starts both processes but the browser shows "Cannot reach the server"

- Make sure both processes are still alive in the terminal (the dev script stops everything if either exits).
- Vite proxies `/api` to `http://localhost:4000`; if you changed `PORT` for the API, update the proxy target in `client/vite.config.js`.
- In production mode (`npm run build && npm start`), open **http://localhost:4000**, not 5173.

### Opening http://localhost:5173 after `npm start` gives a blank/404 page

`npm start` does not run Vite. Use http://localhost:4000 for the built client, or run `npm run dev` for the Vite dev server.

### "Cannot reach the server. Check that the API is running and try again."

The browser request to `/api/...` failed entirely (network or server down). Start the API (`npm run dev` or `npm start`), verify http://localhost:4000/api/health returns `{"ok":true,...}`.

### Session expired / unexpected sign-out

JWT tokens last 12 hours. Changing `JWT_SECRET` invalidates all tokens. If a user is deactivated (`active = 0`), their next request returns 401 because the API reloads the user row from the database on every request. Sign in again to get a fresh token.

### Empty production database: no demo accounts, no demo panel on the login page

- A production start (`npm start`) does **not** seed demo data; only `SEED_DEMO_DATA=1` (set by `npm run dev` and the test runners) or an explicit `npm run seed` does.
- The demo accounts panel on the login screen is shown only in development builds — a production bundle contains no demo credentials.
- On a fresh production database, create the first admin once: `npm run create-admin -- --email you@example.com --name "Your Name"` (prints a generated password once) or pass `--password` / `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD`. The script refuses a second admin without `--force`.

### "Too many failed sign-in attempts…" (HTTP 429)

The login endpoint allows **10 failed attempts per email + IP** and **100 failed attempts per IP across all accounts**, per 15 minutes (in-memory). The per-IP ceiling is high intentionally (raised from 30 — N9) because staff in one office often share a NAT address; 30 failures no longer block valid sign-ins, but after 100 failures the address is blocked. Wait 15 minutes, fix the password, or restart the API process (the counter is in memory) — for test/demo environments that is acceptable. If you run behind a reverse proxy set `TRUST_PROXY` (hop count or proxy IP/CIDR) so the real client IP is used; when unset, `X-Forwarded-For` is ignored to prevent spoofing.

### First sign-in lands on Profile and other pages redirect there / API returns 403

By design: accounts created by an admin/HR (or whose password was reset) have `must_change_password = 1`. The user must set a new password (≥ 10 characters) on **Profile** once. The API returns **403 for every endpoint except `GET /auth/me` and `POST /auth/change-password`** until then (the notification bell ignores that 403 quietly), and the SPA redirects to Profile. After saving, the flag clears, the session receives a fresh token, and normal navigation resumes. While the temporary password is active, Profile's My documents panel shows the 403 message; after the password change it automatically re-fetches and the stale message disappears without a reload (N9).

### A user cannot see pages after login ("dashboard" only) or gets 403 on API calls

- Role restrictions are enforced both in the UI (`RoleGate`) and the API (`requireRole`). Admin-only: Portal users, payroll unlock, deleting employees/departments. Admin/HR-only: Employees, Onboarding, Departments, Holidays management, Reports/Activity.
- Employee accounts that are not linked to an employee profile cannot use attendance/leave self-service; link them under **Portal users → Edit → Linked employee**.
- **Company owner rules (Q1 + Q9 + N1/N2/N3):** reviewing your own leave, editing/deleting your own payslip, or changing your own salary/statutory flags returns 403 — **except a sole active company owner (Q9)**: when exactly one active `is_owner` account exists, that owner may review their own leave, edit/delete/process/mark-paid their own payslip and change their own salary/statutory flags; once a second active owner exists, self-approval returns 403 again. `/auth/login` and `/auth/me` expose `soleOwner` for this. Leave requests and payslip edits/deletes/salary changes for HR or administrator employees require a company owner (`is_owner`; seeded admin and `create-admin` accounts are owners). Only an owner may change or delete an owner account (403 `"Only a company owner can change/delete a company owner's account."`), grant HR/Admin roles (403), change an HR/Admin account's role or employee link (403), or change status/exit date for an HR/Admin employee (403). Nobody can change their own employee link (400 `"You cannot change your own employee link."`). At least one active company owner must remain (400 `"At least one active company owner is required."`). Only an owner can grant/remove owner status. **Mark paid (N8)** no longer returns 403 for the whole month: it pays the permitted payslips, skips protected ones and reports `skipped`.
- **Resigned employees (alumni):** after the exit date only `GET /auth/me`, password change, `GET /payroll/mine`, own employee record and own documents/downloads work for one calendar month; everything else returns 403 and the client routes to Payslips/Profile (for any prior role — former HR/admins get My Payslips and the two-item menu). After the window ends, old sessions get 401 and login is refused 403. Marking an employee Resigned without an exit date is rejected (400 `"An exit date is required when marking an employee as Resigned."`) and CSV import rows for Resigned employees without `exit_date` are skipped. Legacy Resigned rows without an exit date use a fixed stored date (`updated_at`, then `joining_date`), never today, so the window does not renew forever.

### Password reset seems to log the user out / asks for a new password again

Setting a new password on a portal user sets `must_change_password = 1` and increments `token_version`, so all existing sessions are signed out (401). The user must sign in with the new password (≥ 10 characters) and change it once on Profile. Changing your own password keeps the current tab signed in via the fresh token returned by the API.

## Data and database

### Database file location and "I want to start fresh"

- File: `server/data/officeregister.db` (override with `DB_PATH`).
- Reset everything and re-seed demo data: `npm run seed -- --force` (backs up, then wipes all tables). Without `--force` it refuses when data exists.

### Schema error after pulling a newer version (e.g., `CHECK constraint failed` on `Comp Off`)

Startup migrations should handle this automatically: the `leave_requests` table is rebuilt to allow `Comp Off`, with existing rows copied. If the server was upgraded while an old DB was opened read-only or the rebuild was interrupted, the simplest fix is `npm run seed -- --force` for demo data, or manually rebuild using the SQL in [Database → migrations](./database.md#migrations-and-schema-evolution).

### `database is locked` / SQLITE_BUSY

SQLite allows one writer at a time. This can occur if another process holds a write transaction (e.g., a running server plus a long-running script). Stop the other process and retry. The backup script uses `VACUUM INTO`, which is safe while the server is idle but briefly takes a lock; run backups when no heavy writes are happening.

### Imported CSV rows are skipped

The import endpoint validates every row and returns `{created, skipped, errors: [{row, email, message}]}` where `row` is the CSV line number (header = row 1, first data row = row 2).

Common reasons:
- **Employees import:** missing first name/last name/email/department/designation/joining date/salary; invalid email; invalid dates (use `YYYY-MM-DD`); unknown department (use department name or code from the template); salary not a number ≥ 0; duplicate email already in the database or earlier in the same file; `employment_type` not one of `Full-time`, `Part-time`, `Contract`, `Intern`; `status` not one of `Active`, `On Leave`, `Resigned`. **N4:** a row with `status` = `Resigned` and no `exit_date` is rejected with `"An exit date is required when marking an employee as Resigned."`; include `exit_date` (and optional `exit_reason`) in the file to import resigned employees — those columns are now in the template.
- **Holidays import:** invalid date; missing name; duplicate date; `type` defaults to `Public Holiday` if not one of the three allowed values (note: holiday type is lenient, date/name are strict).
- The file must be a CSV with a header row; download the template from the import modal to see exact columns.

### Uploaded document rejected

- Allowed types: PDF, PNG, JPG/JPEG, WebP, DOC, DOCX, TXT, CSV (checked by extension and mapped to MIME type; the server also verifies the MIME whitelist).
- Maximum size: **5 MB** per document.
- Profile photos: PNG/JPEG/WebP, **1 MB** max (stored as data URLs; max ~1.5 MB data-URL length server-side).
- Error messages are shown inside the upload modal (e.g., "Documents must be 5 MB or smaller.").
- `413 Request body is too large.` — general API requests are capped at **100 KB**; document upload, profile photo and the two CSV import routes allow up to **10 MB** and only after authentication. Large uploads sent without a valid token get 401 before the body is parsed.

### Payroll actions return 409

- `Payroll for YYYY-MM is locked. Unlock it before making changes.` — the month is locked. An **admin** must unlock it from the Payroll page (`Unlock payroll`).
- `Paid payslips are locked and cannot be edited.` — status is already Paid; rows cannot be edited or deleted (only Draft rows can be deleted, and only Draft/Processed rows can be edited).
- `Payslip status cannot move backwards.` — workflow is Draft → Processed → Paid only.
- `Only draft payslips can be deleted.` — mark-paid or processing happened first.
- `Generate` while locked is blocked; unlock first.
- **403** — you cannot edit/delete your own payslip unless you are the sole active company owner (Q9), or you are editing/deleting a payslip belonging to an HR or administrator employee and you are not a company owner. The buttons are disabled with an explanatory tooltip in the UI; the API enforces the same rule. **Mark paid** is different (N8/Q9): instead of failing the whole month, it pays the permitted processed payslips, skips your own (unless you are the sole active owner) and (unless you are a company owner) HR/administrator payslips, and the response toast reports how many were skipped.

### Attendance check-in/check-out rejected

- `You have already checked in today.` / `You have already checked out today.` — one check-in and one check-out per employee per day.
- `Check in before checking out.` — no check-in record for today.
- `You are on approved leave today.` — check-in is blocked while an approved full-day leave covers today (half-day leave allows check-in); the attendance record is already marked for you by the approval.
- `Your portal account is not linked to an employee profile.` — link the user to an employee under Portal users.
- `Your employment has ended. Check-in is only available up to and including your exit date.` — the employee is Resigned and today is after their exit date. Resigned staff serving notice (exit date today or later) **can** check in up to and including their exit date (N5).

### Leave request rejected

- `The selected dates contain no working days. Weekends and company holidays are not counted.` — every day in the range is a weekend or a holiday on the **Holidays** page.
- `Leave dates must be within 2 years of the current year (YYYY).` — start and end dates must be within ±2 years of the server's current year (implausible years are rejected before any counting).
- `A leave request cannot span more than 366 calendar days.` — long ranges are rejected with 400 immediately; split them into separate requests if genuinely needed.
- `Half-day leave cannot be taken on a weekend or holiday.` / `Half-day leave must start and end on the same date.`
- `... already has a pending or approved leave request overlapping these dates.` — cancel or wait for the existing request.
- `Not enough <type> leave. N day(s) available, M requested.` — available = entitlement − approved − pending for that year (yearly days are on the Settings page; HR can correct one person with **Change balance**).
- `This request has already been reviewed.` / `Only pending requests can be cancelled.`
- **403** — you cannot review your own leave request (unless you are the sole active company owner — Q9), or the request belongs to an HR/administrator employee and you are not a company owner. The review button is replaced by a hint in the UI for those rows (sole active owners see it on their own requests).

### Employee delete says 403 or 409 / department delete says 409

- Employee deletion is **admin-only**; HR receives 403.
- **409** — the employee has processed or paid payslips, or payslips in a locked month. Deleting would destroy payroll history, so mark the employee **Resigned** instead (employees with only Draft payslips in an unlocked month, or no payroll history at all, can still be deleted).
- **400** — the employee is linked to the signed-in admin's own portal account ("You cannot delete your own account through the employee record."). Unlink the account first or use another admin.
- **403** — the employee is linked to a company owner and you are not a company owner (N1); a user account owned by a company owner can only be changed by that owner while they are active (Q10); changing an HR/Admin account's role/employee link or granting HR/Admin roles is owner-only (N2); changing status/exit date for an HR/Admin employee is owner-only (N3); resigning the last active owner is refused (400).
- A department cannot be deleted while any employee (including resigned ones) still references it — reassign those employees first. This is enforced in `server/routes/departments.mjs`.

## Frontend and browser

### Old UI after rebuilding / stale screenshots

Hard refresh (`Ctrl + F5`) or restart the dev server. In production mode, `npm run build` must be re-run before `npm start`; Vite emits hashed asset filenames, so stale caches usually resolve on reload.

### Print payslip prints blank or prints the app

Use the payslip's **Print payslip** button (or browser print) while the payslip modal is open. Print CSS hides everything except the open dialog, removes its header/footer, and expands it to full width — choose "Save as PDF" or a printer in the browser dialog. The **Processed/Paid** payroll modal also exposes Print for paid rows.

### A modal looks cut off on a phone

Modals use native `<dialog>` with `max-height: calc(100vh - 32px)` and a scrolling modal body. Ensure the browser is not forcing desktop zoom; the layout is tested at 390 px width with no horizontal page scroll (wide tables scroll inside their cards).

### Date inputs show MM/DD/YYYY instead of DD/MM/YYYY

Native `<input type="date">` and `<input type="month">` follow the browser's locale. The app displays all dates in `DD Mon YYYY` format elsewhere. Change the browser locale to get day-first native pickers.

## Backup and restore issues

- `npm run backup` fails with `VACUUM INTO` error: ensure `server/data/backups/` is writable and the database isn't in a long-running write transaction; retry.
- **"Automatic backup failed" notification:** the reason is in the message. Usually the `BACKUP_COPY_DIR` disk is unplugged or the folder was renamed. The portal tries again every hour, and the copy beside the database is still made.
- **"The portal is running" from `npm run restore`:** stop the portal first, then run it again.
- Restoring: stop the server first, copy the backup over `server/data/officeregister.db`, delete `officeregister.db-wal` / `-shm` if present, then start the server. Startup migrations will run if the backup came from an older version.

## Integration tests

### `npm test` fails immediately with "Test server did not start"

- Port **4999** may be in use — stop that process or change `PORT` in `tests/api.test.mjs`.
- Node version < 22.13 (`node:sqlite` missing).
- A leftover `server/data/test-officeregister.db` can be deleted; the test removes it at start and end.

### Tests fail after changing server code

Run `npm test` and read the first `FAIL` line — the suite prints the failing check name and extra JSON details where applicable. Tests spawn a fresh seeded database every run, so stale data is never the cause.

## Logs and diagnostics

- API logs: stdout/stderr of `server/index.mjs` (errors from request handlers are logged via `console.error` and returned to the client as generic 500 JSON unless they are validation/HTTP errors).
- Health check: `GET /api/health` → `{"ok":true,"service":"chakraborty-enterprise-portal"}` (also checks the DB with `SELECT 1`).
- Verify a token/user quickly:

```bash
curl -s -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@chakraborty.in","password":"Admin@123"}'
```

```powershell
# PowerShell
$login = Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/auth/login `
  -ContentType 'application/json' `
  -Body '{"email":"admin@chakraborty.in","password":"Admin@123"}'
Invoke-RestMethod -Uri http://localhost:4000/api/dashboard `
  -Headers @{ Authorization = "Bearer $($login.token)" }
```
