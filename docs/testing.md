# Testing & CI

## Regression suite

**File:** `tests/regressions.test.mjs` · **Run:** part of `npm test` · **Checks:** 31. Uses its own server (:4996) and a scratch database in the system temp folder. Covers third-review items R1, R2, R4 and R5, plus 3.5, 4.1, 4.4, 4.5 and 4.7.

## Owner-decision suite

**File:** `tests/owner-decisions.test.mjs` · **Run:** part of `npm test` · **Checks:** 52. Own server (:4995) and scratch database. Covers Q3 to Q8 and Q10.

`tests/statutory.test.mjs` (55 checks, no server) covers both PF shares against the EPFO table (Q11, Q12), the professional tax slab edges, the October 2026 change, and ESI rounding, limits and contribution periods (Q5).

## Email suite

**File:** `tests/email.test.mjs` · **Run:** part of `npm test` · **Checks:** 35. Own server (:4993), with fake Resend and SMTP servers, so nothing is really sent. Covers notifications, retries, password links, invitations and both providers.

## Settings suite

**File:** `tests/settings.test.mjs` · **Run:** part of `npm test` · **Checks:** 65. Own server (:4992) and scratch database. Covers dated settings, carry forward, joiners, comp off, balance corrections, bank and statutory numbers, and the bank, PF and ESI files.

## Production suite

**File:** `tests/production.test.mjs` · **Run:** part of `npm test` · **Checks:** 55. Own server (:4994) and scratch folder. Covers company PF and ESI shares, the 4.8 fixes, automatic backups and restore.

## Automated API integration suite

**File:** `tests/api.test.mjs` · **Run:** `npm test` · **Checks:** 296 · **Runtime:** a few seconds. All test dates are derived from the current date (5.1), so the suite passes under a simulated clock.

### How it works

1. Deletes any previous `server/data/test-officeregister.db` (`-wal`/`-shm` too).
2. Spawns `server/index.mjs` as a child process with:
   - `PORT=4999`
   - `DB_PATH=server/data/test-officeregister.db`
   - `JWT_SECRET=<integration test value>` (required by the server; also ensures tokens signed with any other secret are rejected)
   - `SEED_DEMO_DATA=1`
   - stdout/stderr inherited (errors print on failure).
3. Waits (up to ~15 s) for `GET /api/health`.
4. Because the temporary database is empty and seeding is enabled for this child, the server seeds it on startup.
5. Runs sequential HTTP checks with `fetch` against `http://localhost:4999/api` using small helpers:
   - `call(method, uri, { token, body, headers, timeoutMs })` → `{ status, data, headers }` (`timeoutMs` aborts the request via `AbortSignal.timeout` and is used to assert the leave-range check answers promptly)
   - `check(name, condition, extra)` → logs `PASS`/`FAIL`, counts failures.
   - Some checks spawn short-lived helper processes (server without `JWT_SECRET`, `server/seed-cli.mjs`, `scripts/create-admin.mjs`, a production-start server on an empty DB) and inspect exit codes/output.
6. In `finally`: kills the child process, deletes the temporary database files, and exits with code `0` only if every check passed.

Your real database (`server/data/officeregister.db`) is **never touched** by the test run.

### Coverage

| Group | What is checked (examples) |
|---|---|
| Health & headers | health JSON, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, Content-Security-Policy with `data:` images and frame/object blocking |
| Auth | admin/HR/employee logins, bad password 401, seeded users don't need password change, **rate limit 429** after 10 failures (isolated email), per-IP limit (30 failures do not block valid office sign-ins; raised 100 ceiling still blocks; `X-Forwarded-For` ignored unless `TRUST_PROXY`), `/auth/me` shape (`isOwner`, `employmentAccess`), password change returns fresh token and invalidates old ones, admin reset invalidates sessions, forced-password-change 403 gate (only `/auth/me` + change-password allowed), password minimum 10 across change/reset/user/employee-login |
| Holidays | seeded holidays (national days), create, duplicate 409, update, delete, CSV import (1 created / 2 errors), employee forbidden |
| Dashboard | manager payload: 12-month headcount & payroll trends, attendance rate number, exceptions array + counts, active count; employee payload has personal data + onboarding fields |
| Departments | list, delete blocked while employees exist (409) |
| Employees | pagination (10/page, totals, page 2 differs), name sort asc, salary sort desc, employee 403 blocks, self-read only, create with manager/dates/flags/login/onboarding, own-manager rejected, update, photo self/other/invalid/remove + `/auth/me` photo, CSV import counts + error rows + onboarding created, HR cannot delete, admin delete cascades onboarding (404 after) |
| Onboarding | seeded records (Nisha In progress, Manas Completed), list forbidden for employees, task completion completes record, reopening returns to In progress, employee can tick own Employee task but not HR task, employee cannot view others, `/onboarding/mine`, target date + notes update |
| Documents | upload (metadata), list, own download content + Content-Disposition, other employee 403, MIME whitelist 400, delete |
| Attendance | month list enriched with `late`/`overtime_minutes`, employee self-scope, summary late/OT fields, today, check-in/late field, double check-in 409, check-out, mark computes late + 40 min overtime, status validation |
| Leave | seeded count and Comp Off presence, balances include Comp Off, holiday-aware counting (2 days for Mon–Wed spanning Republic Day), half-day on holiday rejected, half-day 0.5 days, approval marks `Half Day` attendance, Comp Off apply/cancel, approval marks working days only (skips holiday date), overlap 409, employee cannot review, cannot cancel approved, HR applies on behalf + cancels, notifications created, mark read / read all |
| Payroll | empty current month, lock → generate 409, HR unlock 403, admin unlock, generate for all active, idempotent second run, statutory defaults (Priya: PF 3000 capped, PT by slab), Contract employee PF 0, edit breakdown + Processed (bonus/arrears/tds), bulk mark-paid, paid row lock, backwards status 409, delete paid 409, delete draft, employee payslips include breakdown, employee notified |
| Users | list admin, HR 403, create sets must-change, deactivate, password reset sets must-change, delete, change-password clears must-change; owner flag: seeded admin is owner, login exposes `isOwner`, only owner can create/grant owner, owner cannot remove own owner status |
| Audit | records created employee / generated payroll / approved leave / locked payroll / uploaded document; entity filter; employee 403 |
| Secrets & startup (review 1.2, 1.3) | server refuses to start without `JWT_SECRET` (exit code + message); seed CLI still runs without the secret; forged token signed with old default secret gets 401; production bundle scan contains no demo credentials; production start on empty DB creates no known-password accounts; `create-admin` creates first admin (without secret), generated admin signs in as active admin, second admin without `--force` refused |
| Leave input limits (review 1.4) | >366 calendar day range rejected 400; implausible year (2099) rejected 400; 2030-01-01 → 9999-12-31 rejected 400 within 4 s (does not freeze the server) |
| Delete guards (review 1.5, 1.6) | employee with Paid payslip → delete 409 and nothing removed; Processed payslip → 409; payslip in locked month → 409; draft-only employee deletable once unlocked; mistake hire with no payroll history deletable; admin cannot delete own account via employee record (400) and can still use/sign in to the account; employee record intact |
| Owner approvals (review 2.1, Q1 + N8) | HR cannot review own leave; HR cannot approve an administrator leave; owner can approve both; HR cannot edit own payslip; non-owner admin cannot edit HR/admin payslips; owner can edit/process; mark-paid now pays permitted rows and skips/reports protected HR/admin/own rows (owner pays the rest); HR cannot change own salary/statutory flags, owner required for HR/admin pay fields; non-pay fields still editable; owner flag governance |
| Admin email protection (review 2.2) | HR cannot change an administrator's login email via `PUT /employees/:id` (403, email unchanged, old sign-in still works); HR can still edit non-email fields; an admin can change it and login follows; unrelated updates no longer rewrite login emails |
| Resigned access (review 2.3, Q2 + N4) | resigned with exit date today keeps full access; exit yesterday → alumni login succeeds, payslips/own record/own documents allowed, dashboard/leave/check-in/other employee/notifications 403; exit 40 days ago → old session 401 and fresh login 403; legacy no-exit-date rows use a fixed stored date (`updated_at`): recent → alumni window from the stored date, old → ended |
| Session invalidation (review 2.4) | password change returns fresh token, old token 401, fresh token works; admin reset 401s the existing session, old password fails, reset password works with forced change |
| Forced password change API gate (review 2.5) | temporary-password token gets 403 on dashboard/leaves/notifications, 200 on `/auth/me`; change-password unlocks dashboard and notifications |
| Smaller hardening (review 2.6) | `csvCell` escapes `= + - @` text prefixes and keeps negative numbers numeric/quotes safely; short passwords rejected on user create/reset/self-change/employee login; 413 for >100 KB general JSON; unauthenticated >100 KB upload 401 before parsing; authenticated >100 KB document upload 201; CSP header contents; per-IP login limit blocks valid credentials and other emails (429); spoofed X-Forwarded-For ignored |
| Owner protection (second review N1, N2, N3) | non-owner admin cannot reset/change/delete/disable an owner account or a second owner (403), owner login stays unchanged; non-owner admin cannot change an owner's login email or delete an owner-linked employee (403), owner can; last active owner cannot be deactivate/demoted/deleted/self-owner-removed (400); non-owner admin cannot change own employee link (400), demote/relink HR or change admin role, or grant HR/admin via user create or employee login creation (403); HR/non-owner admin cannot change HR/admin/owner employee status/exit date (403); last active owner cannot be resigned through the employee record (400); non-status fields remain editable |
| Exit date + legacy access (N4) | Resigned create/update without exit_date rejected (400); CSV import rejects Resigned row without exit_date and persists exit_date for valid row; legacy Resigned rows with NULL exit_date use fixed stored dates: old `updated_at` ends access (401/403), recent `updated_at` gives a fixed 1-month window from that stored date (not today) |
| Serving notice (N5) | Resigned employee with future exit date can check in and apply for leave (up to exit date); leave rejected after the exit date (400); payroll generation still excludes Resigned (Phase 3 item 3.3) |
| Alumni UI & mark-paid (N6, N8) | Mark paid pays permitted processed payslips and skips own/HR/admin ones, reports `skipped` counts, leaves skipped rows Processed, owner then pays the rest; UI browser tests cover former-HR My Payslips and two-item menu |
| Smaller issues (N9) | UI test runner fails in CI when `agent-browser` is missing (exit 1, FAIL); 30 failed logins from one address do not block valid office sign-ins; raised per-IP ceiling still blocks (429); browser tests cover My documents upload date and stale forced-password-change error clearing without reload |
| Sole owner self-approval (Q9) | logged-in user reports `soleOwner` false before handover / true after becoming the only active owner; sole owner can apply and approve own leave, edit/process own payslip, change own salary/statutory flags, and Mark paid pays own processed payslip (`updated 1, skipped 0`, row Paid); restoring a second active owner flips `soleOwner` false and self-review / own payslip edit return 403 again |
| Date independence (5.1) | Test dates derive from the current clock (leave week picks a free future Mon–Wed and creates/reuses a holiday; holidays/import dates follow the test year; seeded counts asserted by range); suite verified passing under simulated dates: 12 Jan 2027, 18 Jan 2027, 1 Jan 2027, weekend 16 Jan 2027, 1 Mar 2027, 16 Feb 2028 |
| Misc | unknown `/api` route returns 404 JSON |

### Adding a check

```js
// inside the try block of tests/api.test.mjs
const res = await call('POST', '/holidays', { token: hr, body: { date: '2027-04-14', name: 'Bengali New Year', type: 'Company Holiday' } });
check('create holiday', res.status === 201 && res.data.holiday.date === '2027-04-14', JSON.stringify(res.data));
```

Rules of thumb:
- Keep tests order-dependence in mind: the suite is sequential and stateful against a freshly seeded temp DB. Use unique emails/dates (e.g., 2027 dates) for records you create.
- Do not use emails that appear in seed data for negative rate-limit tests — the suite uses `ratelimit@test.in` so real accounts are unaffected.
- Assert exact counts only when deterministic (seeded counts: 20 employees, 6 departments, 14 leaves before mutations, 19 active).

## CI workflow

`.github/workflows/ci.yml` — triggers on pushes to `main` and on pull requests:

1. `actions/checkout@v4`
2. `actions/setup-node@v4` with Node **22** and npm cache
3. `npm ci`
4. `npm run build` (Vite production build — catches client import/JSX errors)
5. `npm test` (589 API checks; date-independent via clock-relative test data)

No database service or secrets are needed: everything runs against `node:sqlite` and the temporary test database. The test runner supplies its own `JWT_SECRET` and `SEED_DEMO_DATA` to the child server; add env overrides in the workflow only if you want non-default values.

## UI regression tests (agent-browser)

**Location:** `tests/ui/` · **Run:** `npm run test:ui` (after `npm run build`).

These drive the built client in a real browser via the `agent-browser` CLI (served with the production Content-Security-Policy active). They cover the review UI fixes:

| Test file | Covers | Checks |
|---|---|---|
| `tests/ui/employees-paging.test.mjs` | Item 1.1 — employee list paging: Next moves to page 2 and stays there in URL/UI; refresh on `?page=2` stays; Previous returns; `?page=99` clamps to last page and URL is corrected; changing a filter resets to page 1 | 12 |
| `tests/ui/login-page.test.mjs` | Item 1.3 — production login page renders the form, hides the demo accounts panel, mentions no demo credentials | 3 |
| `tests/ui/delete-dialog.test.mjs` | Item 1.5 (UI copy) — delete-employee confirmation warns that processed/paid or locked payroll blocks deletion and says to mark the employee Resigned; cancel closes without deleting | 4 |
| `tests/ui/alumni-payroll.test.mjs` | N6 — former HR (resigned after exit date) sign-in lands on Payslips, sees My Payslips (not the register), two-item alumni menu, no permission error | 4 |
| `tests/ui/profile-documents.test.mjs` | N9 — My documents shows the real upload date (`uploaded_at`, not “Uploaded —”); after changing a forced temp password the stale 403 error clears and documents reload without a page reload | 4 |
| `tests/ui/stale-month.test.mjs` | 4.6 — when a month fails to load, Payroll and Attendance show the error instead of the old month's figures, and payroll actions are unavailable | 5 |
| `tests/ui/payroll-leave.test.mjs` | Q3/Q4/Q7/Q10 — out-of-date payslips and recalculation, unmarked-day warning, cancelling approved leave, protected owner account | 10 |

Total: **27 UI checks across 5 files**.

How they work (`tests/ui/helpers.mjs`):

- Each test starts the built server (`node server/index.mjs`) on its own scratch port (4981/4983/4984/4985/4986) with a temporary database (`server/data/test-ui-*.db`), a test `JWT_SECRET` and `SEED_DEMO_DATA=1`; the scratch DB is deleted afterwards.
- The browser runs in a private `AGENT_BROWSER_SESSION` per test and is closed at the end.
- Action commands spawn with ignored stdio (the launched browser inherits pipe handles otherwise); `eval` uses captured output and JSON parsing. A small `waitFor(expression)` poll helper avoids fixed sleeps for state assertions.
- If `agent-browser` is not installed the scripts print `SKIP …` and exit 0 locally (N9: in CI — `CI`/`GITHUB_ACTIONS` set — they print `FAIL …` and exit 1 so CI cannot pass silently). On Windows the helper resolves the installed binary under `%APPDATA%\npm\node_modules\agent-browser\bin\`; `requireAgentBrowser(testFile)` in `helpers.mjs` implements the skip/fail rule.
- The UI tests are **not yet part of `.github/workflows/ci.yml`** — wiring browser tests into CI is review item 5.2 (Phase 5).
- Prerequisite for UI tests: run `npm run build` first so `client/dist` matches the code under test.

## Design check (development aid)

During development the bundled design checker was run against the project:

```powershell
node "<design-skill-dir>/scripts/check.mjs" "D:\officeregister"
```

Result at delivery: **0 FAIL, 5 WARN** (the script measures CSS hex contrast and heuristics; it does not read JSX, so JSX styling is not measured).

The 5 warnings are expected and documented:

- 4 contrast warnings for `.brand-sub`, `.sidebar-user-role`, `.login-demo h2`, `.demo-account .who span` — the checker compares `--sidebar-muted` (#8da297) against the **page background** (#f2f5f2). In the real UI these sit on the dark sidebar (`#12211a`), where contrast is ≈ 6.1:1.
- 1 “pill radius” warning for `.spinner | .badge::before | .avatar | .notif-dot` — intentional circles (spinner ring, status dot, round avatars/notification dots), not pill-shaped buttons.

Two contrast FAILs found earlier were fixed: `--muted` was darkened from `#67746d` to `#5b6760` (now ≥ 5.0:1 on all surfaces), and the unmarked-cell / empty-state icon colors were updated.

## Backup verification

`npm run backup` was run during verification: the script produced `server/data/backups/officeregister-<timestamp>.db` (~220 KB) via `VACUUM INTO`, and the file was removed after confirming. `server/data/backups/` is gitignored.

## Manual QA checklist

Use `npm run seed -- --force` on a demo database before a manual pass to get consistent demo data. Reseed again afterwards if needed.

### Admin / HR

- [ ] Login page: each demo **Use** fills fields; bad password shows an error; empty fields blocked by native validation.
- [ ] Dashboard: metrics, department bars, 7-day trend, 12-month headcount & payroll charts, pending list, exceptions list/counts (today: 0 not marked, 0 absent, 2 late, 1 on leave on the seeded date), recent joiners.
- [ ] Employees: typing in search updates the URL (`q=`) and table after ~200 ms; department/status filters; click a header to sort, click again to reverse (`aria-sort` on `th`); pagination "Page 1 of 2" → Next; refresh keeps filters; Clear filters resets.
- [ ] Import CSV: download template; upload a CSV with valid + invalid rows; results show created/skipped and row errors; imported employees get onboarding records.
- [ ] Add employee: sections render; reporting manager excludes self; PF/ESI/PT checkboxes; create a login and confirm a **Temporary password** badge appears on the new employee and for the user in Portal users.
- [ ] Employee detail: photo add/change/remove; documents upload/download/delete; onboarding progress + link; leave history; resignation shows exit fields in the form and detail.
- [ ] Onboarding: tabs with counts; open a checklist; tick tasks → progress changes; completing the last task shows Completed + toast; unticking returns to In progress; target date/notes save.
- [ ] Holidays: add/edit/delete; duplicate date 409 error in modal; CSV import template/result; year filter.
- [ ] Departments: add/edit; delete disabled with count; admin delete blocked via API on populated department.
- [ ] Attendance: month navigation; today column highlighted; weekend shading; future cells disabled; cell modal saves/corrects/clears; tooltip shows late/OT when applicable.
- [ ] Leave: status tabs + counts; `?status=Pending` opens that tab; review modal approve (attendance becomes Leave/Half Day on working days; employee notified) and reject; on-behalf modal has Employee select; team calendar shows chips, holidays, today ring, legend.
- [ ] Payroll: empty state → Generate modal → generated table with statutory defaults (Ishita/any employee: PF 12% of basic up to 3,000, PT by slab; Contract employee PF 0); edit modal live net; status Processed; Mark paid (N) confirm; locked state shows banner and disables actions; admin unlock; Export CSV downloads; paid row opens read-only with Print.
- [ ] Reports: all 5 tabs render; Attendance shows Late/Overtime/Attendance %; Payroll shows cost by department + register totals; Activity shows entries and entity filter; Export CSV works on each.
- [ ] Portal users: add (must-change set), edit/deactivate, reset password sets Temp password badge, self-guard disables own role/active.
- [ ] Notifications: bell opens panel; mark one read decreases badge; mark all read clears it; clicking a notification with a link navigates.

### Employee (Priya / Nisha / Rahul)

- [ ] Dashboard: Today panel check-in (fills time; if after 09:45 shows Late arrival; live "Working today" timer appears once checked in), check-out, complete message; leave balances (Comp Off/Unpaid uncapped notes); Nisha: onboarding checklist with only Employee tasks enabled; attendance counts; latest payslip; recent leave.
- [ ] Check-in/out rules: double check-in 409 toast; check-out before check-in blocked; leave-today shows leave banner and blocks check-in.
- [ ] My attendance: month navigation; summary incl. Late days and Overtime; daily records with Flags (Late/OT).
- [ ] Leave: apply modal type select shows availability; holiday-aware day count; half-day checkbox locks end date and shows 0.5 day note; overlap/balance errors inline; cancel pending request; reviewed note visible.
- [ ] Payslips: table + modal breakdown; Print payslip calls print dialog (print preview shows only the payslip).
- [ ] Profile: photo upload/remove; change password success clears temporary-password warning; banner + redirect gate on first login with a temp password.

### Responsive / accessibility / print

- [ ] At 390 px width: no horizontal page scroll; hamburger opens the drawer (slides over ~200 ms), backdrop/Esc closes; tables scroll inside their cards; forms single column with ≥ 16px inputs; calendar cells shrink; toast full-width.
- [ ] Keyboard: Tab reaches all controls with a visible accent focus ring; skip link at top ("Skip to main content"); dialogs trap focus natively, Escape closes, focus returns to trigger; command palette opens with Ctrl+K, arrows move, Enter navigates, Esc closes.
- [ ] Reduced motion: with OS "reduce motion", transitions/animations are effectively disabled.
- [ ] Print: payslip print preview shows only payslip content at full width, no app chrome, no modal buttons.
- [ ] Browser console: no errors/warnings during the walkthrough (verified in a real browser at 1440×900 and 390×844 during development).

## Known limitations of this test setup

- Eleven browser test files (92 checks) run through `agent-browser`. CI installs it and runs them, but the workflow has not run yet because the repository has no remote.
- The suite runs sequentially against one shared temp database (UI tests each use their own scratch DB/port); adding parallel API checks would need separate DBs/ports.
- Login rate limiting is in-memory per process (`ip|email` 10/15 min and per-IP 100/15 min) — restarting the server resets counters (intentional for a single-instance SME deployment). Behind a reverse proxy set `TRUST_PROXY` so per-IP keys use the real client address.
- Note the per-IP login limit is exercised at the very end of the API suite (it temporarily blocks the test client's IP for logins).
- **5.1 date simulations:** all API test dates are relative to `new Date()` (the seeded data moves with “today” too), so simulating a clock (for example by preloading a Date override into the test and server process) passes on 12 Jan 2027, 18 Jan 2027, 1 Jan 2027, a weekend (16 Jan 2027), 1 Mar 2027 and 16 Feb 2028. The leave tests pick a free future Mon–Wed week (avoiding seeded leave overlap), create/reuse a holiday on its Tuesday, and derive holiday/import months from the simulated year; seeded counts are asserted by healthy ranges instead of one exact number and the current-month attendance assertion no longer assumes more than 100 rows on the 1st.
- Native date inputs in browser automation often need direct value dispatch; this affects automation tooling, not real users.
- The design check script does not parse JSX; contrast checks cover `styles.css` only.
