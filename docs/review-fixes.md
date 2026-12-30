# Code review: fix list

Reviewed 30 December 2026. This is a work list for the AI coder (or developer) fixing the portal.

**State at first review:** the client builds and `npm test` passes 118 of 118, but the app is not ready for real staff data.

**Review coverage:** all server, client and test code was read, except most of `client/src/styles.css`. `docs/api-reference.md`, `docs/database.md` and `docs/ui-design.md` were not reviewed. `npm audit` was not run.

**Evidence labels**

- **Reproduced:** seen happening on a scratch database or in a browser.
- **From code:** found by reading; confirm it before fixing.

Line numbers are from the review date and will move as you edit.

## Third review: 30 December 2026, 20:17 (commit eec7efc)

**After the fixes (same evening):** R1 to R5, 3.1 to 3.3, 3.5, 3.6, 3.4, 4.1 to 4.8 and 5.2 to 5.4 are fixed. `npm test` runs 523 checks and `npm run test:ui` 77; all pass. The CI workflow has not run yet because there is no Git remote. The list at the end shows what only people can finish.

**Result at review:** N1 to N9 were rechecked. Every bypass reported in the second review is now refused. One new pay bypass (R1) was found. Do R1 to R5 and 5.3 next, then Phase 4. Phase 3 still waits for Q3 to Q6.

**Checks run:** `npm test` 295 of 295, also on 8 simulated dates; browser tests 27 of 27; client builds and matches `client/dist`; `npm audit` 0 vulnerabilities. Still reproducible: 3.5, 4.1, 4.4 and both parts of 4.5.

### R1. A non-owner admin can bypass the pay rules by deleting an HR login (critical)

- **Evidence:** Reproduced. Editing an HR payslip returned 403. After deleting that person's login, the same admin added a 500,000 bonus and marked the payslip Paid.
- **Where:** `DELETE /:id` in `server/routes/users.mjs`. The pay checks look only at the role of the currently linked login.
- **Fix:** only an owner may delete an HR or admin login. From code, `DELETE /:id` in `server/routes/employees.mjs` needs the same rule for employees linked to HR or admin logins, because it only protects owners.
- **Done when:** a non-owner admin gets 403 for both, and the HR payslip is unchanged.
- **Status:** Fixed. Both deletes are owner-only for HR and admin accounts.

### R2. A sole owner cannot link their own employee record

- **Evidence:** Reproduced: the request returns 400, "You cannot change your own employee link."
- **Problem:** the Q9 rule needs that link, so a sole owner cannot use it without first creating a second owner.
- **Where:** `PATCH /:id` in `server/routes/users.mjs`
- **Fix:** let a sole active owner set or change their own employee link, and audit it. Keep it blocked for everyone else.
- **Status:** Fixed. A sole active owner may set or change their own employee link; the change is audited.

### R3. With two owners, one can switch the other off to approve their own pay

- **Evidence:** Reproduced. Owner 1 deactivated owner 2, gave themselves a 500,000 bonus, marked it Paid and reactivated owner 2.
- **OWNER DECISION (Q10):** whether owners fully trust each other. If yes, leave the rule as it is; the audit log records each step.
- **Fix if not:** an owner cannot deactivate, demote or delete another owner alone; for example, require the other owner to step down themselves.
- **Status:** Fixed (Q10). An owner who is active, has set their own password and still works here can only be changed by themselves. Remaining limit: an owner can still create an extra owner account and sign in with it; that is recorded in the audit log.

### R4. Exit dates are not checked consistently

- **Leave after leaving** (reproduced): someone serving notice can apply for leave that starts after their exit date. Refuse leave ending after it.
- **Active with a past exit date** (reproduced through the API): the person keeps full access. Refuse an exit date unless the status is Resigned. Check CSV import too.
- **Exit before joining** (reproduced): 2001-01-01 was accepted. Refuse an exit date before the joining date.
- **Notice staff missing from screens** (from code): `Attendance.jsx`, `Leave.jsx`, `Reports.jsx` and `server/routes/dashboard.mjs` hide everyone with status Resigned, including people still working their notice. Use the `isEmployedOn` rule.
- **Status:** Fixed. Exit dates are validated on create, update and import; leave cannot end after the exit date; registers, reports and the dashboard include staff until their exit date.

### R5. `npm run seed` is now a bigger risk

- **Evidence:** from code. `server/data/officeregister.db` is now the production database, and `npm run seed` still wipes it without asking (5.3).
- **Fix:** refuse to seed a database that has users unless an explicit flag is given, and take a backup first.
- **Status:** Fixed. Seeding a database that has data needs `--force` and writes a backup first.

## Second review: 30 December 2026, evening

**Result (updated after fixes):** Phase 1 and Phase 2 are fixed, including second-review items N1–N9 and owner decision Q9; 5.1 date-dependent tests are fixed. **N7 is resolved:** the demo database was archived under `server/data/backups/` (gitignored) and a fresh empty production database was bootstrapped with a single owner account via `npm run create-admin` — no demo accounts or demo passwords remain. Phases 3 and 4, and Phase 5 items 5.2–5.4, are still open. Owner decisions Q3–Q8 remain unanswered.

**Checks run (latest):** `npm test` 295 of 295 passed (also verified under simulated dates including 1 Jan 2027, 12 Jan 2027, 18 Jan 2027, weekend 16 Jan 2027, 1 Mar 2027 and 16 Feb 2028), browser tests 27 of 27 across 5 files, the client builds, `npm audit` found 0 vulnerabilities.

| Items | Status |
|---|---|
| 1.1 to 1.6 | Fixed |
| 2.1 Own leave and pay | Fixed (N1, N2, N3; Q9 sole-owner exception implemented) |
| 2.2 Admin email | Fixed (including N1 owner email protection) |
| 2.3 Resigned access | Fixed (N4, N5 check-in + leave, N6) |
| 2.4, 2.5 | Fixed |
| 2.6 | Fixed (including N9 login-limit side effect) |
| N7 Existing demo passwords | Fixed — fresh production DB, demo DB archived |
| N8 Mark paid + Q9 | Fixed — skip-and-report implemented; Q9 answered and implemented |
| 3.1 to 3.6 | Fixed |
| 4.1 to 4.8 | 4.1 to 4.7 fixed; 4.8 open |
| 5.1 Date-dependent tests | Fixed — all test dates derive from the current clock; suite passes on the simulated dates above |
| 5.2 Browser tests | Partly done: paging, login page, delete dialog, alumni payroll (N6) and Profile documents (N9); not in CI |
| 5.3 Data loss | Seed safety fixed (R5); scheduled off-machine backups and a restore test still open |
| 5.4 Git, engines, audit | Git and audit done; `engines` still missing |

### N1. A non-owner admin can take over or remove the owner (critical)

- **Evidence:** Reproduced. A non-owner admin reset the owner's password and signed in as the owner. They could also delete the only owner, leaving none.
- **Where:** `PATCH /:id` and `DELETE /:id` in `server/routes/users.mjs`; from code, `DELETE /:id` in `server/routes/employees.mjs` also deletes a linked owner login.
- **Fix:** only an owner may change or delete an owner's account (password, email, role, active, employee link). Always keep at least one active owner. Apply the same rule to the employee delete and to email changes through `PUT /employees/:id`.
- **Done when:** each of those requests from a non-owner admin returns 403, and removing the last active owner is refused.
- **Status:** Fixed (`server/routes/users.mjs`, `server/routes/employees.mjs`); covered by API checks.

### N2. The pay rules can be bypassed by changing account links or roles (critical)

- **Evidence:** Reproduced. A non-owner admin unlinked their own login from their employee record, gave themselves a 500,000 bonus, marked it Paid and linked it again. They also demoted an HR user, edited that person's payslip and restored the role.
- **Where:** `employee_id` and `role` in `PATCH /:id`, `server/routes/users.mjs`
- **Fix:** nobody may change their own employee link. Only an owner may change the role or employee link of an HR or admin account, or grant those roles.
- **Done when:** both sequences are refused at the first step.
- **Status:** Fixed — own employee-link change (400), HR/admin role/link changes and grants (users + employee login creation) are owner-only (403).

### N3. HR can lock out the owner through the employee record (critical)

- **Evidence:** Reproduced when the owner is linked to an employee. HR set the record to Resigned with a past exit date; the owner's session and login were both refused.
- **Where:** `PUT /:id` in `server/routes/employees.mjs`
- **Fix:** only an owner may change `status` or `exit_date` for an HR or admin employee. Nobody may resign the last active owner.
- **Status:** Fixed — owner-only status/exit changes for HR/admin-linked employees and last-active-owner resignation guard (400); covered by API checks.

### N4. Resigned staff with no exit date keep access forever

- **Evidence:** Reproduced by simulating a date one year later: login still worked, with a new end date a month ahead.
- **Where:** `getEmploymentAccess` in `server/access.mjs`. With no exit date it counts one month from today, every day.
- **Fix:** require an exit date when setting Resigned, including CSV import. For existing rows without one, use a fixed stored date, not today.
- **Status:** Fixed — required in create/update/import (exit date/reason persisted on import); startup backfill plus fixed stored-date fallback in `server/access.mjs`; covered by API checks.

### N5. Staff serving notice cannot check in or be paid

- **Evidence:** Reproduced. With status Resigned and exit date 31 January 2027, access is full, but check-in returns 400 and no January payslip is generated.
- **Where:** `server/routes/attendance.mjs` (check-in), `server/routes/leaves.mjs` (apply), `server/routes/payroll.mjs` (generate; see 3.3)
- **Fix:** use one shared rule everywhere: a person is employed up to and including their exit date.
- **Status:** Check-in and leave applying fixed with shared `isEmployedOn` (`server/util.mjs`). Payroll for them is fixed in 3.3.

### N6. Former HR and admins cannot see their payslips

- **Evidence:** API responses reproduced (`/payroll` 403, `/payroll/mine` 200); the page behaviour is from code.
- **Where:** `client/src/pages/Payroll.jsx:24`, `buildNav` in `client/src/components/Layout.jsx`
- **Problem:** the page picks the payroll register by role, so former HR staff get an error instead of their payslips. The menu also shows links they cannot use.
- **Fix:** when `employmentAccess` is `alumni`, always show `MyPayslips` and the two-item menu.
- **Status:** Fixed — `Payroll.jsx` renders `MyPayslips` for alumni of any prior role and `Layout.jsx` shows a two-item nav; covered by `tests/ui/alumni-payroll.test.mjs`.

### N7. The existing database still has demo passwords

- **Evidence:** checked read-only. All 5 accounts in `server/data/officeregister.db` still use a demo password, including the owner. Hiding them on the login page does not change this.
- **Fix:** for real use, start with a new empty database and `npm run create-admin`. Do not delete the current file without the owner's approval.
- **Status:** Done — the owner approved option 1. The demo database was backed up and archived to `server/data/backups/officeregister-demo-retired-<timestamp>.db` (gitignored); a fresh empty `server/data/officeregister.db` was created and bootstrapped with one owner account via `npm run create-admin`. Verified: owner login works, only one user exists, no employees/departments/demo accounts, and the old demo login returns 401.

### N8. Mark paid is blocked for the whole month

- **Evidence:** Reproduced. If one Processed payslip belongs to HR or an admin, HR cannot use Mark paid for anyone. A sole owner linked to an employee cannot process their own payslip or approve their own leave, and nobody else can either.
- **Fix:** pay the permitted payslips, skip the rest and report how many were skipped.
- **OWNER DECISION (Q9):** who approves the owner's own leave and pay when there is only one owner.
- **Status:** Fixed. Mark paid pays permitted processed payslips, skips protected own/HR/admin ones and reports `skipped`; the UI keeps the action available and explains skips. **Q9 answered:** the sole active company owner approves their own leave and pay (own leave review, own payslip edit/delete/process/mark-paid, own salary/statutory flags); with two or more active owners self-approval stays blocked (403). Implemented with `isSoleActiveOwner` and `soleOwner` on `/auth/login` + `/auth/me`; covered by API checks.

### N9. Smaller issues

- **Upload date is blank in My documents** (from code): `client/src/pages/Profile.jsx:364` reads `created_at`, but the API returns `uploaded_at`.
- **Office-wide login block:** 30 failed logins from one address block everyone behind it for up to 15 minutes, even with correct passwords. In one office, staff usually share an address. Raise the limit or slow down attempts instead. Behind a proxy, `TRUST_PROXY` must be set.
- **Stale message** (from code): after a forced password change, My documents keeps showing the earlier 403 message until the page is reloaded.
- **Browser tests pass silently when `agent-browser` is missing.** Make them fail in CI instead.
- **Phase 2 work is not committed.** Commit it before starting the next fixes.
- **Status:** All fixed — My documents uses `uploaded_at`; Profile re-fetches when the forced-password-change gate clears (stale 403 gone); per-IP ceiling raised 30 → 100 for shared office addresses (`TRUST_PROXY` documented); `requireAgentBrowser` makes UI tests fail in CI when `agent-browser` is missing (local skip preserved); Phase 2 plus second-review work is committed (`7edaae3`, `a4da965`, `d5421bc`). Covered by API checks and `tests/ui/profile-documents.test.mjs`.

## Instructions for the AI coder

1. **Protect the data first.** Run `npm run backup`. Never run `npm run seed -- --force` against `server/data/officeregister.db`: it replaces every record with demo data. For manual testing, set `DB_PATH` to a scratch file and `PORT` to a spare port.
2. **Commit before you start** and after each item, so changes can be rolled back.
3. **Work in the phase order below**, one item at a time. For each item, add a test that fails before the fix and passes after it.
4. **Do not guess on items marked OWNER DECISION.** Ask, and leave that item until answered. The questions are collected at the end.
5. **Keep existing data working.** Make schema changes through the startup migrations in `server/db.mjs` (`ensureColumn`), and test them on a copy of an existing database.
6. **After each phase**, run `npm run build` and `npm test`, and update the docs that describe changed behaviour, mainly `docs/business-rules.md`.
7. Do not weaken or delete an existing check to make the suite pass. If a rule changed on purpose, update the check and say so.

## Phase 1: critical

### 1.1 Employee list cannot leave page 1

- **Evidence:** Reproduced in a browser. Clicking Next changes the URL to `?page=2`, then immediately back to `?page=1`.
- **Where:** `client/src/pages/Employees.jsx:96`
- **Cause:** the effect that syncs the URL to `data.page` also runs when `searchParams` changes. At that moment `data` is still the old page, so it undoes the click.
- **Fix:** correct the URL only when a new response arrives, for example by depending on `data` alone and using the functional form of `setSearchParams`. Keep the useful case: if the requested page is beyond the last page, the URL should move to the page the server returned.
- **Done when:** Next and Previous work, refreshing on `?page=2` stays there, `?page=99` moves to the last page, and changing a filter returns to page 1.

### 1.2 Admin login can be forged when `JWT_SECRET` is not set

- **Evidence:** Reproduced. A token signed with the default secret opened `/api/users`.
- **Where:** `server/auth.mjs:5`
- **Fix:** remove the usable fallback. The API server must refuse to start without `JWT_SECRET`, with a clear message. Have `scripts/dev.mjs` and the test runner pass their own development value.
- **Watch out:** `server/seed.mjs` imports `auth.mjs`, so a check that throws on import would also break `npm run seed`. Check at server start instead.
- **Done when:** `npm start` without the variable exits with an explanation, `npm run dev`, `npm test` and `npm run seed` still work, and a token signed with the old default secret gets 401.

### 1.3 Demo passwords are public and demo accounts are created automatically

- **Evidence:** From code.
- **Where:** `client/src/pages/Login.jsx` (`DEMO_ACCOUNTS`), `server/index.mjs:23`
- **Problem:** the login page always lists the admin, HR and employee demo passwords. An empty database is always filled with those accounts, including on a production start.
- **Fix:** show the demo panel only in development builds (`import.meta.env.DEV`). Seed demo data only when explicitly enabled. Add a safe way to create the first admin on an empty production database.
- **Done when:** the production bundle contains no demo passwords, and a production start on an empty database creates no known-password accounts.

### 1.4 One leave request can freeze the server

- **Evidence:** Reproduced. An employee's Unpaid request from 2030-01-01 to 9999-12-31 was accepted and blocked the server for about 32 seconds.
- **Where:** `server/routes/leaves.mjs:121`, `dateRange` in `server/util.mjs:73`
- **Fix:** reject an over-long range with 400 **before** counting its days. Suggested limit: 366 calendar days. Also reject implausible years.
- **Done when:** that request returns 400 immediately and normal requests are unaffected.

### 1.5 Deleting an employee destroys paid and locked payroll

- **Evidence:** Reproduced. A Paid payslip in a locked month disappeared.
- **Where:** `server/routes/employees.mjs:499`; `ON DELETE CASCADE` on `payroll` in `server/db.mjs`
- **Fix:** return 409 when the employee has any Processed or Paid payslip, or any payslip in a locked month. Tell the admin to mark them Resigned instead. Update the delete dialog text in `Employees.jsx` and `EmployeeDetail.jsx`.
- **Done when:** such a delete returns 409 and removes nothing, while an employee created by mistake with no payroll history can still be deleted.

### 1.6 An admin can delete their own login through the employee record

- **Evidence:** Reproduced. Deleting the employee linked to the signed-in admin also deleted that admin's account.
- **Where:** `server/routes/employees.mjs:506`
- **Problem:** this bypasses the "You cannot delete your own account" rule in `users.mjs`.
- **Fix:** return 400 when the employee is linked to the caller's own account.
- **Done when:** the request is refused and the admin can still sign in.

## Phase 2: access control

### 2.1 HR can approve their own leave and change their own pay

- **Evidence:** Reproduced. HR approved their own leave, then gave themselves a 500,000 bonus and marked it Paid.
- **Where:** `server/routes/leaves.mjs:182`, `server/routes/payroll.mjs:189` and `:250`, `server/routes/employees.mjs:387`
- **Fix:** block a user from reviewing their own leave, editing their own payslip, or changing their own salary and statutory flags. Bulk mark-paid needs a matching rule. Hide or disable these actions in the UI too.
- **OWNER DECISION (Q1):** whether admins are also blocked, and who approves when there is only one admin.

### 2.2 HR can change an admin's login email

- **Evidence:** Reproduced when the admin account is linked to an employee record.
- **Where:** `server/routes/employees.mjs:401` and `:446`
- **Fix:** if the linked user is an admin, only an admin may change that email.
- **Done when:** HR gets 403 and the admin's login email is unchanged.

### 2.3 Resigned employees can still sign in

- **Evidence:** Reproduced. Both the old session and a fresh login worked.
- **Where:** `server/routes/employees.mjs:387`, `server/auth.mjs:40`, `server/routes/auth.mjs:31`
- **OWNER DECISION (Q2):** when access should end, and whether former staff keep read-only payslip access.
- **Suggested default:** end access after the exit date, or immediately if none is set. Check this at login and on each request, because an exit date can be in the future.

### 2.4 Old sessions survive a password change or reset

- **Evidence:** Reproduced for a password change. From code for an admin reset, which has no session invalidation either. The Portal users screen wrongly says a reset signs the user out.
- **Where:** `server/auth.mjs:21` and `:40`, `server/routes/auth.mjs:83`, `server/routes/users.mjs:95`
- **Fix:** add a `token_version` column to `users`, include it in the JWT, compare it on each request, and increase it on every password change or reset. Return a fresh token from change-password so the current user stays signed in, and store it in the client.
- **Done when:** every older token gets 401 after a change or reset, and the person changing their password stays signed in.

### 2.5 Forced password change is not enforced by the API

- **Evidence:** Reproduced. A temporary-password user could call `/api/payroll/mine`. The docs list this as a known limitation.
- **Fix:** while `must_change_password` is set, return 403 for everything except `/auth/me` and `/auth/change-password`. Make sure the notification bell handles that 403 quietly.

### 2.6 Smaller security improvements

All from code:

- The password minimum is 6 characters. Raise it to at least 10 for new passwords, on both server and client.
- Login limiting is per IP and email only, so one address can try many accounts. Add a per-IP limit. If a reverse proxy is used, configure Express `trust proxy` for that proxy only.
- `express.json` accepts 10 MB before authentication. Use a small default limit, and allow large bodies only on upload and import routes, after authentication.
- There is no Content-Security-Policy header. Add one that allows `data:` images for profile photos.
- CSV exports do not neutralise cells starting with `=`, `+`, `-` or `@`. Escape text cells in `downloadCsv` (`client/src/format.js:303`), but keep negative numbers numeric.

## Phase 3: payroll

Get the owner's answers before changing calculations. Confirm statutory rules with their accountant.

### 3.1 No proration for joining or leaving mid-month

- **Evidence:** Reproduced. Someone who joined on the 28th with a 31,000 salary received the full month.
- **Where:** `server/routes/payroll.mjs:116`
- **OWNER DECISION (Q3):** calendar days, working days or a fixed 30 days, and how to round.
- **Status:** Fixed (Q3), by calendar days.

### 3.2 Unpaid leave and absence do not reduce pay

- **Evidence:** Reproduced for 2 approved Unpaid days: net pay was still 32,100. From code for Absent days, which payroll generation never reads.
- **OWNER DECISION (Q4):** whether Absent, unpaid half days and unmarked days are deducted.
- **Fix:** show unpaid days and the deduction as their own payslip fields, so staff can see how pay was calculated.
- **Status:** Fixed (Q4). Unmarked days are paid and reported to HR first.

### 3.3 Resigned employees get no final payslip

- **Evidence:** Reproduced for someone marked Resigned before that month's payroll was generated.
- **Where:** `server/routes/payroll.mjs:125`
- **Fix:** include employees whose `exit_date` falls in or after the payroll month, prorated by 3.1. Require an exit date when marking someone Resigned.
- **Also check:** the "active employees" and "missing payslips" counts on the Payroll page must use the same rule.
- **Status:** Fixed. Anyone employed for part of the month gets a payslip up to their exit date.

### 3.4 Statutory amounts need checking

- **Evidence:** the calculations are from code; whether they are legally correct was not checked.
- **Where:** `statutoryDefaults` in `server/routes/payroll.mjs:35`
- **OWNER DECISION (Q5):**
  - Professional tax is a flat 200 from 15,000 gross. The reviewer believes West Bengal uses slabs, so get the current table.
  - ESI is rounded to the nearest rupee, and eligibility is judged on gross including bonus. Confirm both.
  - Editing allowances or bonus does not recalculate ESI or professional tax. Confirm whether it should.
- **Fix:** keep rates and slabs in one configuration with effective dates, so past months are not recalculated with new rates.
- **Status:** Fixed (Q5, Q11) in `server/statutory.mjs`. Accountant still to confirm: the PF limit for existing staff, and that PF leaves out the 10% allowances.
- **Checked on 30 December 2026:** ESIC's site confirms 0.75% and the ₹176 rule. The October 2026 slab (Notification 1607-F.T.) was confirmed only on compliance sites, not in the gazette itself.
- **Entered by hand:** ESI for persons with disabilities (limit 25,000), and ESI that continues to the end of a contribution period after a raise.

### 3.5 CSV import silently turns PF and professional tax off

- **Evidence:** Reproduced. `pf_enabled: TRUE` and `pt_enabled: yes` were both stored as 0. From code, a blank cell also becomes 0.
- **Where:** `toFlag` in `server/routes/employees.mjs:30`
- **Fix:** ignore case and spaces; accept true/false, yes/no and 1/0; treat blank as the default; report anything else as a row error.
- **Done when:** tests cover `TRUE`, `yes`, `no`, blank and an invalid value.
- **Status:** Fixed. Accepts true/false, yes/no, y/n and 1/0 in any case; blank uses the default; anything else is a row error.

### 3.6 Employees can see Draft payslips

- **Evidence:** Reproduced. The docs describe this as intended.
- **OWNER DECISION (Q6):** whether to hide drafts until they are Processed. If so, change both `/payroll/mine` and the employee dashboard.
- **Status:** Fixed (Q6).

## Phase 4: leave, attendance and other bugs

### 4.1 Staff on an approved half day cannot check in

- **Evidence:** Reproduced. The API returns "You are on approved leave today" while the page still shows a Check in button.
- **Where:** `server/routes/attendance.mjs:130` and `:147`
- **Fix:** let half-day leave through the leave check, **and** keep the `Half Day` status at check-in. The current upsert would change it to `Present`.
- **Done when:** check-in and check-out both work and the day stays `Half Day`.
- **Status:** Fixed. The day stays `Half Day` at check-in and check-out.

### 4.2 Approved leave cannot be cancelled

- **Evidence:** From code; the existing suite asserts the 409 for an employee.
- **Where:** `server/routes/leaves.mjs:285`
- **OWNER DECISION (Q7):** who may cancel approved leave, and up to when.
- **Fix:** in one transaction, cancel the request, restore the balance and remove only attendance rows created by that approval. Audit it and notify the employee. Do not delete rows edited since then; linking attendance rows to the leave request makes this safe. Consider months whose payroll is already Paid.
- **Status:** Fixed (Q7).

### 4.3 Year-end leave is charged entirely to the starting year

- **Evidence:** Reproduced. 27 December 2027 to 5 January 2028 used 8 days from 2027 and none from 2028. The docs describe this as the current rule.
- **Where:** `server/leave-utils.mjs`, `server/routes/leaves.mjs:142` and `:200`
- **OWNER DECISION (Q8):** split by calendar year (suggested) or keep the rule.
- **Fix if split:** check both years' balances when applying and approving, and use the same rule in the Leave report.
- **Status:** Fixed (Q8).

### 4.4 New notifications look about 5.5 hours old

- **Evidence:** Reproduced in the stored data: 12:02 was stored when local time was 17:32.
- **Where:** `server/notify.mjs:5`; the client reads the value as local time in `client/src/format.js:119`
- **Cause:** SQLite's `datetime('now')` default is UTC, while `nowStamp()` is local.
- **Fix:** use one convention everywhere. The smallest change is to pass `nowStamp()` explicitly on every insert that shows a timestamp: notifications, leave requests and documents.
- **Watch out:** existing rows are mixed, because seeded stamps are local. Do not shift all old rows blindly.
- **Status:** Fixed for new notifications, leave requests and documents. Older rows were not shifted.

### 4.5 Bad input causes 500 errors

- **Evidence:** Reproduced for both cases.
- **Payslip status:** `server/routes/payroll.mjs:284` uses `in`, so `"constructor"` passes validation. Use `Object.hasOwn`.
- **Holiday import:** `server/routes/holidays.mjs:73` crashes on a `null` row. Validate it as the employee import does.
- **Done when:** the status returns 400 and the bad row is reported as a row error.
- **Status:** Fixed.

### 4.6 A failed month load shows the wrong month's figures

- **Evidence:** From code.
- **Where:** `client/src/pages/Payroll.jsx`; the same pattern is in both views in `client/src/pages/Attendance.jsx`
- **Problem:** errors appear only when there is no data yet. If the next month fails to load, the old figures stay under the new month's name, and Mark paid would act on the new month.
- **Fix:** show the error and hide or clear data that does not match the selected month. Disable month actions until they match.
- **Status:** Fixed in Payroll and both Attendance views; covered by `tests/ui/stale-month.test.mjs`.

### 4.7 Department changes are not audited

- **Evidence:** From code. The README says they are, `docs/business-rules.md` says they are not, and the Activity filter offers Department.
- **Where:** `server/routes/departments.mjs`
- **Fix:** call `logAudit` on create, update and delete, then correct the docs.
- **Status:** Fixed.

### 4.8 Smaller issues

**Status:** All fixed, with tests in `tests/production.test.mjs` and `tests/ui/daily-work.test.mjs`. The single import message and the attendance register's greyed-out days have no test.

All from code:

- `/attendance/mark` accepts future dates, dates before joining, and a check-out earlier than check-in.
- Approving leave erases existing check-in and check-out times for those days. Warn first or keep them.
- Leave can still be approved after the employee has resigned.
- Adding or deleting a holiday does not update leave already approved across that date.
- Reporting managers can form a loop (A reports to B, B reports to A).
- Renaming an employee does not rename the linked portal user.
- The dashboard lists everyone as "Not marked" on weekends and holidays.
- Employee, leave, onboarding and payroll lists include full base64 photos in every row. Serve photos separately or use thumbnails.
- `nextEmployeeCode` can reuse the code of a deleted employee.
- Error toasts can be hidden behind an open confirmation dialog. Show the error inside the dialog.
- A brief network or server failure in `loadMe` (`client/src/auth.jsx:11`) signs the user out on screen. Only a 401 should.
- The Activity entity filter searches only the latest 250 rows. Use the API's `entityType` parameter.
- Employee import shows two success messages.

## Phase 5: tests and maintenance

### 5.1 The test suite depends on today's date

- **Evidence:** Reproduced by simulating other dates.

| Simulated date | Result | Likely cause |
|---|---|---|
| 12 Jan 2027 | Passed | |
| 18 Jan 2027 | Failed, run aborted | Fixed test leave dates overlap a seeded request for the same employee |
| 1 Mar 2027 | 1 failure | Expects over 100 attendance rows on the first of a month |
| 16 Feb 2028 | 2 failures | Holidays are seeded only for the current and next year; the seeded leave count varies by date |

- **Fix:** run the test server and test script with one fixed clock, or derive all test dates from the current date.
- **Done when:** the suite passes on all four dates, plus a weekend and 1 January.

### 5.2 Add browser tests

**Status:** Done. Eight files; CI installs `agent-browser` and runs them.

There are none, which is why 1.1 was missed. Cover sign-in, employee paging, applying for and approving leave, check-in, and the payroll flow. Run them in CI.

### 5.3 Protect against accidental data loss

**Status:** Done, except that the owner must choose the second place (`BACKUP_COPY_DIR`). Daily checked backups, and `npm run restore` with a test.

- `npm run seed` wipes the database without asking. Require an explicit flag, and refuse or back up first when data exists.
- Schedule `npm run backup`, keep copies off the machine, and test a restore.

### 5.4 Version control and requirements

**Status:** Done. `engines` is 22.13, the first 22.x where `node:sqlite` needs no flag. `npm audit` found 0 vulnerabilities on 30 December 2026.

- Once the owner agrees, create a Git repository. The CI workflow cannot run without one. Confirm that databases and backups stay ignored.
- State the supported Node version in `package.json` under `engines`. Check the documented 22.5 minimum, because early 22.x releases may need a flag for `node:sqlite`.
- Run `npm audit` and review the results.

## Decisions needed from the owner

| No. | Question | Suggested answer |
|---|---|---|
| Q1 | Who approves leave and pay changes for HR and admins? | **Answered:** the Owner of the company/organization. Implemented as `users.is_owner` (company owner): only an owner can review HR/administrator leave and change/delete/process/mark-paid HR/administrator pay; nobody approves their own leave, payslip or pay. `create-admin` and the seeded admin are owners; owners can designate other admins. |
| Q2 | When does a resigned person lose access? | **Answered:** access ends after the exit date (immediately if no exit date is set), but former staff keep **1 month** of access to payslips and other formalities (read-only window for own payslips, own documents/downloads, own profile, password change), then no access. |
| Q3 | How is a part month's salary calculated? | **Answered (common Indian corporate practice, which the owner delegated):** calendar days. Salary × calendar days employed ÷ calendar days in the month, counting the joining and exit dates. Example: 31,000 joining on 28 December = 31,000 × 4 ÷ 31 = 4,000. |
| Q4 | Which days reduce pay? | **Answered (same delegation):** approved Unpaid leave and days marked Absent reduce pay by salary ÷ calendar days in the month; an unpaid half day counts as 0.5. Paid leave, weekends and holidays never reduce pay. Unmarked days are not deducted, but HR gets a warning before generating payroll. |
| Q5 | What are the correct professional tax and ESI rules? | **Answered:** West Bengal slab from 1 October 2026 (nil to 20,000; 100; 140; 170; 208). ESI 0.75% rounded up, limit 21,000 on the full monthly wage without bonus. All three deductions use the pay actually earned that month. |
| Q6 | Should staff see Draft payslips? | **Answered:** no. Staff see only Processed and Paid payslips. |
| Q7 | Who can cancel approved leave? | **Answered:** HR or admin, before the leave starts; the balance is restored. Cancelling approved HR/admin leave needs an owner, matching the approval rule. Staff cannot cancel approved leave themselves. |
| Q8 | Should year-end leave be split between years? | **Answered:** yes. Each day counts against the balance of the calendar year it falls in. |
| Q9 | Who approves the owner's own leave and pay if there is only one owner? | **Answered:** the single active owner approves their own leave and pay (self-review, edit/delete/process/mark-paid own payslip, own salary/statutory flags) while they are the only active owner; if another active owner exists, self-approval stays blocked. Implemented with `isSoleActiveOwner` and the `soleOwner` session field. |
| Q10 | May one owner deactivate another owner, which allows self-approval? | **Answered:** no. An owner cannot deactivate, demote or delete another owner; an owner gives up owner status themselves. The last active owner still cannot step down. |
| Q11 | Should PF use the new wage limit? | **Answered:** yes, 25,000 (at most 3,000 a month) from October 2026; 15,000 before. The limit changed on 17 September 2026 under S.O. 5109(E), so HR works out September by hand. The gazette itself was not checked. |
| Q12 | Does the 10% allowance count for PF and ESI, and what does the company pay? | **Answered:** no. The allowance is HRA or conveyance, so PF and ESI use basic alone. Company shares are calculated and shown. See [Accounting rules](./accounting-rules.md). |
| Q13 | How is the 10% allowance split? | **Answered:** "industry standard", which the portal applies as HRA 8% and conveyance 2% of basic, with the total unchanged. |

## What to keep

- Parameterised SQL and the whitelisted sort columns.
- Salted scrypt password hashing.
- Reloading the user's role and active status on every request.
- Ownership checks on employee data.
- Transactions around multi-step writes.

## Final check before real use

- [x] Every Phase 1 and Phase 2 item is done and tested.
- [x] The owner has answered Q1 to Q11.
- [x] The owner has confirmed what the 10% allowance is (Q12).
- [ ] A qualified person has checked the first real payroll.
- [x] `npm run build`, `npm test` and the browser tests pass.
- [x] Migrations were tested on a copy of the existing database.
- [ ] `JWT_SECRET` is set, demo accounts are gone and HTTPS is on.
- [x] A backup has been restored successfully (automatic test).
- [ ] A real backup has been copied to another disk and restored there.
- [x] The docs match the new behaviour.
