# Business Rules

This document is the single source of truth for the rules the API enforces. Where a rule is implemented in code, the file is named so you know where to change it.

## Company settings

Implemented in `server/settings.mjs`; changed on the **Settings** page by company owners only.

- Rules have a start date, and each date uses the version in force then. Changing a rule never rewrites earlier days or months.

| Rule | Values | Starts | Default |
|---|---|---|---|
| `work` | `late_after`, `overtime_after`, `weekly_off` (0 = Sunday), `saturdays` (null = all, or for example `[2,4]`) | any day from the first of this month | 09:45, 18:30, Saturday and Sunday |
| `leave` | `Casual`, `Sick`, `Earned`, `carry_max`, `prorate` | 1 January | 12, 10, 15, 30, on |
| `pay` | `hra`, `conveyance` (% of basic, together 100 at most) | first of a month | 8, 2 |

- Only a version that has not started can be removed.
- Changing the days off counts pending and approved leave from that date again, like a holiday change.
- After a `pay` change, payslips already generated for the month must be recalculated.
- `company` (name, address, PF and ESI codes, logo) and `leave_start` have no date.

## Working days, weekends and holidays

Implemented in `server/calendar.mjs` and `server/settings.mjs`.

- Weekly days off come from the `work` rule in force on that date. "Weekend" below means those days.
- Any date present in the `holidays` table is **not** a working day.
- Adding, moving, importing or deleting a holiday counts pending and approved leave across that date again (`syncLeaveFrom`), and adds or clears its attendance mark. The API returns `leave_updated`.
- `workingDaysInRange(start, end)` returns the sorted list of dates in the inclusive range that are neither weekends nor holidays.
- `countWorkdaysWithHolidays(start, end)` returns that list's length.
- `isWorkingDay(date)` is false for weekends and holidays.
- Client-side preview uses the same logic with the holiday list fetched from `/api/holidays` (`format.js`: `countWorkdays(start, end, holidays)`, `isWorkingDayStr`). The server is always authoritative.
- Weekends/holidays are excluded everywhere: leave requests, overlap checks (by date range regardless), half-day validation, approval attendance marking, register weekend shading, and leave calendar classification.

## Leave rules

Implemented in `server/routes/leaves.mjs`, `server/leave-utils.mjs`, amounts in `server/settings.mjs`.

### Types and entitlements per calendar year

| Type | Annual entitlement (default) |
|---|---|
| Casual | 12 days |
| Sick | 10 days |
| Earned | 15 days, plus unused days carried forward |
| Comp Off | days worked on a day off or a holiday |
| Unpaid | uncapped (`null`) |

- **Carry forward:** unused earned leave moves to the next year, up to `carry_max`. Casual and sick leave do not. Counting begins with `leave_start`, by default the first year in use; nothing is carried from earlier years.
- **Days cannot be used twice:** a request is refused when it would take days that the next year's leave already uses.
- **New staff** get a part of the year (`prorate`), by months left and rounded to half days. The joining month counts when they join by the 15th.
- **Comp off:** Present or WFH on a day off earns 1 day, Half Day earns 0.5. Unused days carry over without a limit.
- **Corrections** (`leave_adjustments`): HR adds or removes days for one person, type and year, with a reason. Nobody corrects their own balance except a sole owner, and HR or administrator balances need a company owner.

### Balance calculation (`getLeaveBalances(employeeId, year)`)

- **used** = sum of `days` for requests with `status = 'Approved'` and `substr(start_date, 1, 4) = year`.
- **pending** = sum of `days` for requests with `status = 'Pending'` and `substr(start_date, 1, 4) = year`.
- **remaining** = `entitlement - used` (clamped at 0); `null` for uncapped types.
- **available** = `entitlement - used - pending` (clamped at 0); `null` for uncapped types.
- **Q8:** leave across New Year is split. Each year is charged for the working days that fall in it (`leaveDaysByYear` in `server/leave-utils.mjs`); the parts always add up to the stored `days`. A request starting 2027-01-04 counts against 2027.

### Applying (`POST /api/leaves`)

- Target: the caller's linked employee; a manager may specify `employee_id` (on-behalf). Target must exist and be employed on the date of application — `isEmployedOn` (not Resigned, or Resigned with an exit date on/after today; serving notice can apply up to their exit date). A manager without `employee_id` and without a linked employee gets 400 ("Select the employee…"). Employees can only apply for themselves.
- `leave_type` ∈ Casual, Sick, Earned, Comp Off, Unpaid. `start_date` and `end_date` are valid `YYYY-MM-DD`, `start_date <= end_date`. `reason` required, 1–500 chars.
- **Half day** (`half_day: true`): `start_date === end_date`; that date must be a working day; `days = 0.5`.
- **Normal**: `days = countWorkdaysWithHolidays(start, end)`; if 0 → 400 ("no working days").
- **Overlap** (409): any request for the same employee with `status IN ('Pending','Approved')` where `start_date <= new_end AND end_date >= new_start`. Rejected/Cancelled requests do not block.
- **Date window** (400, enforced before any day counting): both dates must be within `LEAVE_YEAR_WINDOW` (2 years) of the server's current year — implausible years such as 2099 are rejected.
- **Range limit** (400, enforced before any day counting): the inclusive calendar-day span must be ≤ `MAX_LEAVE_RANGE_DAYS` (366). Both the window and the range checks use O(1) arithmetic (`calendarDaysInclusive`), so very long ranges such as 2030-01-01 → 9999-12-31 are rejected immediately instead of iterating day by day and blocking the single-threaded server. Constants live in `server/util.mjs`.
- **Balance** (400): for capped types, `available` must cover the request's days in each year it touches (so pending requests already reserve balance).
- Created with `status = 'Pending'`, `half_day` flag, `days`, `created_at` now. Audit "applied leave", notify all active managers.

### Review (`PATCH /api/leaves/:id/review`, admin/HR)

- Decision must be `Approved` or `Rejected`; request must exist (404) and be `Pending` (409 otherwise).
- On **Approval**, capped types are re-checked: `used + days > entitlement` → 400 (used excludes this pending request because it is not approved yet).
- In one transaction:
  - set `status`, `reviewed_by`, `reviewed_at`, `review_note` (≤ 500 chars);
  - on approval, for each date to mark (all working days in range, or the single date for a half-day request): upsert attendance `(employee_id, date)` with `status = 'Leave'` (or `'Half Day'` for half-day), keeping any check-in and check-out times, `notes = 'Approved <type> leave[ (half day)]'`. Weekends and holidays are skipped. Approval is refused when the leave runs past the employee's exit date, or when its days have all become holidays.
- Audit "approved leave"/"rejected leave" with details.
- Notify the employee's linked user (if any) with title "Leave approved"/"Leave rejected" and body containing type, half-day note, date range and review note.
- Rejection leaves attendance untouched.

### Cancel (`PATCH /api/leaves/:id/cancel`)

- **Pending:** the employee it belongs to, or a manager, may cancel. Someone else's request → 403. Audit "cancelled leave".
- **Approved (Q7):** only HR or an administrator, and only before the start date (409 otherwise; employees also get 409). Leave of HR/administrators needs a company owner, and nobody cancels their own approved leave except a sole owner (403). The balance is restored, attendance rows created by the approval are removed (rows HR corrected later stay), and the employee is notified. Audit "cancelled approved leave".
- If the leave was Unpaid and its month's payslip is already paid or locked, the response has a `warning` naming the month; pay the deduction back as arrears.

## Bank and statutory numbers

Implemented in `server/pay-details.mjs` and `server/payroll-files.mjs`.

- All optional. Account number 9 to 18 digits, always with an IFSC; PAN; UAN 12 digits; ESI number 10 digits. PAN, UAN and ESI number are unique.
- Seen by HR, administrators and the person. They are left out of lists. Changing them follows the salary rules: never your own, and an owner for HR and administrators.
- The person is notified when their account changes. The audit trail keeps only the last four digits.
- **Bank file:** Processed payslips with an account that the caller may pay. It is blocked while one of them is out of date.
- **PF and ESI files** wait until the month has no draft payslips. People without a UAN or ESI number are left out and named.
- When a payslip is paid, `paid_to` keeps the last four digits of the account.

## Attendance rules

Implemented in `server/routes/attendance.mjs` and `server/util.mjs`.

- **Statuses:** `Present`, `WFH`, `Half Day`, `Leave`, `Absent`.
- **One record per employee per date** (`UNIQUE(employee_id, date)`); manager marking is an upsert replacing status, times and notes.
- **Marking is refused** for a future date, before the joining date, after the exit date, or when check-out is before check-in.
- **Check-in** (`POST /attendance/check-in`):
  - requires a linked employee profile (400 otherwise), employee employed today via `isEmployedOn` — Resigned staff may check in up to and including their exit date, after it 400, no Approved leave covering today (400), no existing `check_in` today (409);
  - stores today's date, status `Present` (if an existing record is `WFH`, it stays `WFH`; otherwise it becomes `Present`), `check_in = HH:MM` local time.
  - If a record already exists for today with `check_in = NULL` (e.g., seeded as Present), check-in fills it in.
- **Check-out** (`POST /attendance/check-out`): requires today's record with a `check_in` (400 "Check in before checking out.") and no existing `check_out` (409); stores `check_out = HH:MM` local time.
- **Derived fields** (`enrichAttendanceRecord`): `late = check_in > '09:45'` (strictly later; 09:45 itself is not late); `overtime_minutes` = minutes past 18:30 (`check_out - 1110` if `check_out > '18:30'`, else 0). Both times are defaults; the `work` rule of that date decides.
- **Manager mark** (`POST /attendance/mark`): validates employee exists, date, status, optional `HH:MM` times; upserts. **Clear** (`DELETE /attendance/:id`) removes the record. Both audited with employee/date/status details.
- **Manager register:** non-resigned employees only; resigned employees' records are hidden from the matrix (but still in the database until deletion).
- **Attendance %** (Reports → Attendance): `(Present + WFH + 0.5 × Half Day) / (Present + WFH + Half Day + Absent)` × 100, rounded; `—` when the denominator is 0. `Leave` records are excluded from both numerator and denominator.
- **Dashboard exceptions today** (priority order): employee has no record today → `Not marked`; record status `Absent` → `Absent`; status `Leave` → `On leave`; `check_in > 09:45` → `Late` (even if WFH/Half Day); otherwise normal. Up to 12 entries shown.

## Payroll rules

Implemented in `server/routes/payroll.mjs`.

### Days paid (Q3, Q4)

Implemented in `server/payroll-utils.mjs` (`payrollForMonth`).

- Everyone employed on at least one day of the month gets a payslip, including people who leave during it (their final payslip).
- Basic = monthly salary × (days employed − unpaid days) ÷ calendar days in the month, rounded to the rupee. Joining and exit dates both count. A full month pays the exact salary.
- Unpaid days, on working days only: approved Unpaid leave (half day = 0.5) and days marked Absent. A later attendance correction wins over the leave. A Half Day mark without unpaid leave is not deducted.
- Unmarked past working days are **not** deducted. `GET /payroll/preview` lists them and the Generate dialog shows them.
- Draft and Processed payslips are flagged `stale` when salary, dates, leave or attendance change later. `POST /payroll/:id/recalculate` updates them: allowances, PF, ESI and professional tax return to defaults; bonus, arrears, TDS, other deductions and notes stay. Paid payslips never change and are not flagged.
- Allowances, PF and professional tax use the reduced basic. The ESI limit is checked against the full monthly wages. Rates are in `server/statutory.mjs`; sources are in [Accounting rules](./accounting-rules.md).

### Generation (`POST /payroll/generate`)

- Valid `YYYY-MM`; blocked (409) when `payroll_locks.locked = 1` for the month.
- Scope: everyone employed on at least one day of the month.
- For each, if no row exists (unique `(employee_id, month)` with `INSERT OR IGNORE`):
  - `basic_salary` = the reduced basic from Days paid above
  - `allowances = round(basic × 0.10)`, split into `hra` (8% of basic) and `conveyance` (the rest) (Q13)
  - `bonus = 0`, `arrears = 0`, `tds = 0`, `other_deductions = 0`
  - `pf` = if `pf_enabled`: `round(min(basic, limit) × 0.12)` else 0. The limit is 25,000 from October 2026 (at most 3,000) and 15,000 before (at most 1,800). September 2026 changed limit on the 17th; HR works out that split by hand
  - PF and ESI wages = `basic`; the allowance is HRA or conveyance and does not count (Q12)
  - `esi` = if `esi_enabled` and full-month wages `<= 21000`, or ESI was paid earlier in the same contribution period: 0.75% of the wages earned, rounded **up**; else 0. Also 0 when the average is ₹176 a day or less. Bonus is not counted
  - `professional_tax` = if `pt_enabled`: the West Bengal slab for `basic + allowances + bonus`. From October 2026: up to 20,000 nil; 30,000 → 100; 50,000 → 140; 1,00,000 → 170; above → 208. Earlier months: 10,000 nil; 15,000 → 110; 25,000 → 130; 40,000 → 150; above → 200
  - Editing a bonus does not change professional tax automatically; HR checks the slab
  - Company shares, stored as `employer_*` and never taken from net pay: EPS 8.33% of PF wages when `eps_enabled`, EPF the rest of 12%, EDLI 0.5%, administration 0.5% (at least 500 a month for the company), ESI 3.25% rounded up
  - Entered by hand: ESI for persons with disabilities (limit 25,000)
  - `deductions = pf + esi + professional_tax`
  - `net_pay = basic + allowances + bonus + arrears − deductions`
  - `status = 'Draft'`
- Existing rows for the month are never modified.
- Response includes `created` and `skipped`; audit "generated payroll".

### Editing (`PATCH /payroll/:id`)

- Month must be unlocked (409) and the row must not be `Paid` (409).
- `allowances` is always `hra + conveyance`. A total sent alone is split the default way; a total that does not match its parts → 400.
- Amount fields: `hra`, `conveyance`, `allowances`, `bonus`, `arrears`, `pf`, `esi`, `professional_tax`, `tds`, `other_deductions`, and the five `employer_*` fields — each must be a finite number ≥ 0 (rounded to 2 decimals); omitted fields keep their current values.
- `deductions` is always recomputed as the sum of the five deduction fields (even when only retained values are used).
- `net_pay = basic + allowances + bonus + arrears − deductions`; `< 0` → 400.
- `status`: Draft → Draft/Processed/Paid; Processed → Processed/Paid; Paid → blocked entirely by the paid lock. Moving backwards is 400.
- `processed_at` is set the first time status leaves Draft; `payment_date` is set to today the first time status becomes Paid.
- `notes` ≤ 500 chars.
- Audit "updated payslip" (mentions status transition or "amounts adjusted"). When the status changes to Processed or Paid, the linked employee user is notified.
- Paid rows are read-only in the UI (open modal exposes only Print).

### Bulk mark paid (`POST /payroll/mark-paid`)

- Month unlocked (409 otherwise). Selects all rows with `status = 'Processed'` and pays only the ones the caller is allowed to pay (N8): never their own payslip, and HR/administrator payslips only when the caller is a company owner. Permitted rows become `Paid` with `payment_date = today` (`processed_at` filled if missing); skipped rows stay `Processed`. Draft rows are untouched. Each affected employee's linked user is notified ("Payslip paid"). Returns `{ updated, skipped, drafts, message }`; when no processed rows exist the message explains that drafts must be processed first (or that there are no payslips). When every processed row is protected, `updated = 0`, `skipped` counts them and the message explains why; the request is still 200.
- Audit "marked payslips paid" (notes how many were skipped).

### Locking

- `POST /payroll/lock` (admin/HR) and `POST /payroll/unlock` (admin only) upsert `payroll_locks`. When locked, generate, payslip PATCH/DELETE and mark-paid all return 409. Locking is allowed even with draft rows (an admin can unlock to continue). Audited as "locked payroll"/"unlocked payroll".

### Deleting

- `DELETE /payroll/:id`: Draft rows only (409 otherwise), month unlocked (409). Audited.

### Employee view

- `GET /payroll/mine` returns the employee's own Processed and Paid rows, newest month first; Drafts are hidden (Q6), also on their dashboard. The payslip modal shows the full earnings/deduction breakdown.

## Onboarding rules

Template (`ONBOARDING_TEMPLATE` in `server/onboarding-utils.mjs`), in order:

| # | Task | Assignee | Due offset (days) |
|---|---|---|---|
| 1 | Share signed offer and appointment letter | HR | 0 |
| 2 | Collect bank details and PAN for payroll | Finance | 1 |
| 3 | Set up laptop, email and portal accounts | IT | 0 |
| 4 | Prepare ID card and office access pass | Admin | 0 |
| 5 | Induction, team introduction and HR policy briefing | HR | 0 |
| 6 | Upload ID proof and educational certificates | Employee | 1 |
| 7 | Sign code of conduct and HR policy acknowledgement | Employee | 2 |
| 8 | PF and ESI enrolment forms | Finance | 4 |
| 9 | Assign reporting manager and probation goals | Manager | 6 |
| 10 | First-week check-in and onboarding feedback | HR | 14 |

- **Creation:** `POST /employees`, `POST /employees/import` (valid rows) and the seed create one onboarding per employee. Base date = joining date if it is in the future, else today; `target_date = base + 14 days`; each task `due_date = base + offset`; initial status `Not started`. An employee can only have one onboarding record (`UNIQUE(employee_id)`).
- **Status derivation (`recomputeOnboardingStatus`):** none done → `Not started`; all done → `Completed` with `completed_at` (preserved once set while completed); otherwise `In progress`. Reopening a task resets to `In progress`/`Not started` and clears `completed_at`.
- **Task toggle:** managers can toggle any task. Employees may toggle only tasks on their own onboarding with `assignee === 'Employee'` (403 otherwise). Updates `done` and `done_at` (`nowStamp()` when done, NULL when reopened). When the status flips from non-Completed to Completed, managers are notified ("Onboarding completed").
- **Workspace list** excludes onboarding records of resigned employees and sorts not-completed first, then newest joiners.
- **Meta update:** managers can set `target_date` (valid date or null) and `notes` (≤ 500 chars).
- All task toggles and meta updates are audited under entity type `Onboarding` (entity id = employee id).

## Employee lifecycle rules

Implemented in `server/routes/employees.mjs`.

- **Employee code:** `EMP-` + zero-padded (4) next number. Codes of deleted employees are kept in `retired_employee_codes` and never used again.
- **Email:** lowercased, unique across employees; when a linked portal user exists and the employee's email changes, the login email is updated in the same transaction (must remain unique among users). Creating an employee with a login also requires the email to be unused on `users`.
- **Reporting manager:** optional; must be an existing employee; on update cannot be the employee themselves or anyone who already reports to them, directly or through others.
- **Dates:** `dob`, `joining_date`, `probation_end_date`, `confirmation_date`, `exit_date` (when provided) must be valid calendar dates.
- **Status / exit:** exit fields are stored as sent; the client clears exit date/reason unless status is Resigned. **An exit date can only be set when status is Resigned, and cannot be before the joining date** (400). Leave cannot end after the exit date. **An exit date is required whenever status is Resigned** (create, update and CSV import — 400 `"An exit date is required when marking an employee as Resigned."`). Resigned employees stay in the attendance register, leave list, reports and dashboard until their exit date, get a final part-month payslip, but are excluded from the onboarding workspace; they can still be listed and edited. **Only a company owner may change `status` or `exit_date` for an employee linked to an HR or administrator login (403 for HR and non-owner admins), and nobody may resign the last active company owner through the employee record (400 `"At least one active company owner is required."`).** Portal access for a resigned employee follows the exit-date rule under Authentication below. Changing the employee email syncs the linked login email **only when the employee's own email changes**; changing an administrator's login email through the employee record is admin-only (403 for HR), and changing a company owner's login email is owner-only (403). Salary and statutory flags cannot be changed by the employee themselves (403), and changes for HR/administrator records require a company owner (403).
- **Portal login (create):** `create_login` requires password ≥ 10 chars; role employee/hr/admin; only a company owner may grant the `hr` or `admin` portal role (all callers, including non-owner admins, get 403); creates `users` row with `must_change_password = 1` and `active = 1`.
- **Portal login (update):** login role/active/password are not editable from the employee form; administrators manage them in Portal users.
- **Photo:** manager or the employee themselves; data URL PNG/JPEG/WebP; ≤ 1.5 MB string; `null` removes.
- **Import:** up to 500 rows; rows are validated independently; `department` resolves by department name/code/numeric id (case-insensitive for names/codes); duplicate emails within the batch or database are rejected per row; valid rows are inserted in one transaction; row numbers in errors are `index + 2` (CSV header is line 1). Resigned rows without `exit_date` are rejected per row (`An exit date is required...`); `exit_date` and `exit_reason` columns are persisted on insert.
- **Delete (admin only):** refused with **400** when the employee record is linked to the caller's own portal account (prevents deleting the signed-in admin's login through the employee record). **N1:** refused with **403** when the employee is linked to a company owner and the caller is not a company owner; refused with **400** when it would remove the last active company owner. Refused with **409** when the employee has any payslip with status `Processed` or `Paid`, or any payslip whose month is locked in `payroll_locks` — the admin is told to mark the employee `Resigned` instead so payroll history is kept. Otherwise: transaction deletes the linked `users` row, then the employee; FK cascades remove attendance, leave requests, remaining Draft/unlocked payroll rows, employee documents, onboarding + tasks. Departments are unaffected. `users.employee_id` on *other* users referencing the employee is `SET NULL` by FK. Audit "deleted employee".

## Portal user rules

Implemented in `server/routes/users.mjs` (admin only).

- **Create:** name required; valid email (lowercased, unique among users); password ≥ 10; role ∈ admin/hr/employee; optional `employee_id` must exist and not already be linked to another user. New users start `active = 1`, `must_change_password = 1`, `is_owner = 0`. **N2:** only a company owner may grant the `hr` or `admin` role or create an owner (`is_owner: true`, admin role only) — 403 otherwise.
- **Update:** any subset of name/email/role/active/password/employee_id/is_owner. Setting a non-empty password (≥ 10) hashes it, sets `must_change_password = 1`, and increments `token_version` (all existing sessions are rejected 401). Email unique; employee link unique excluding self. **Self-protection:** an admin cannot set their own `active = 0`, change their own role away from `admin`; cannot delete themselves. **Q10:** a working owner (active, first password changed, employment not ended) can only be deactivated, demoted, deleted, exited, or have their email or password changed by themselves (403 for other owners). An owner can give up their own status while another working owner exists. Accounts nobody has signed in to can still be removed. **N1:** only a company owner may change any field of a company owner's account (password, email, role, active, employee link) — 403 otherwise; at least one active company owner must always remain (400 otherwise). **N2:** nobody may change their own employee link (400); only a company owner may change the role or employee link of an HR/administrator account, or grant the `hr`/`admin` role (403 otherwise). Only a company owner can change `is_owner` (403), only admin-role accounts can be owners (400); removing the admin role also clears owner status.
- **Delete:** only a company owner may delete an owner's account, and never a working co-owner's (Q10, 403); at least one active company owner must always remain (400). Deleting another user is allowed; the employee record stays and is just unlinked (`employee_id` on the user row is gone; other data untouched).
- **Password change:** `POST /auth/change-password` verifies the current password, sets a new hash (≥ 10), clears `must_change_password`, increments `token_version` (every older token is rejected 401), and returns a fresh `token` for the current session. Audited as "changed password".
- **Session invalidation:** JWT payloads carry `tv` (the user's `token_version`); `authRequired` rejects tokens whose version no longer matches the user row. Password change and admin password reset bump the version.
- **Forced password change:** while `must_change_password = 1`, `authRequired` returns 403 for every API endpoint except `GET /auth/me` and `POST /auth/change-password` (the notification bell ignores the 403 quietly).
- **Company owner & approvals (owner decision Q1 + Q9):** a company owner is an `admin` portal user with `is_owner = 1` (`create-admin` creates an owner; the seeded admin is an owner; owners can designate other admins as owners in Portal users). Nobody may review their own leave, edit or delete their own payslip, or change their own salary/PF/ESI/PT flags (403) — **except a sole active company owner (Q9): when no other working owner exists (active, first password changed, employment not ended), that owner may approve their own leave, edit/delete/process/mark-paid their own payslip, and change their own salary/statutory flags. With two or more active owners, self-approval remains blocked.** Leave requests belonging to HR or administrator employees may only be reviewed by a company owner. Payslip edits/deletes and salary/statutory changes for HR or administrator employees require a company owner (403). **Mark paid skips payslips the caller is not allowed to pay** (own payslip unless sole active owner, and HR/administrator payslips without owner) and reports `skipped`; the permitted rows are still paid. **Owner protection (N1/N2/N3):** only an owner may change/delete an owner account, grant `hr`/`admin` roles or change an HR/admin role or employee link; nobody may change their own employee link; only an owner may change status/exit date for HR/admin employees; the last active owner cannot be deactivated, demoted, deleted, unlinked or resigned. The UI hides/disables blocked actions with explanatory text; the session user exposes `soleOwner` (`/auth/login`, `/auth/me`) so the Leave, Payroll and Employee form unlock their own actions only for a sole active owner.
- **Resigned employee access (owner decision Q2 + N4):** a portal user linked to a Resigned employee keeps full access through their `exit_date` (inclusive). After the exit date they get a **one-month read-only window** (exit date + 1 calendar month, day clamped) limited to `GET /auth/me`, password change, `GET /payroll/mine`, own employee record (`GET /employees/:id`) and own documents list/download. Every other endpoint returns 403 with an explanatory message. After the window ends, existing tokens return 401 and fresh logins are refused 403. **N4:** an exit date is required when setting Resigned (API and CSV import). Legacy rows without one are backfilled on startup from a fixed stored date (`updated_at`, then `joining_date`, then the migration day) and `getEmploymentAccess` falls back to the same stored date — never today — so the window cannot renew forever. The client redirects alumni (any prior role, including former HR/admins — N6) to Payslips/Profile with a two-item menu, shows a banner, hides the bell/photo editing, and lists own documents on Profile.
- **Login rate limit:** 10 failed attempts per `ip|email` and **100** failed attempts per IP across all accounts in 15 minutes → 429 (in-memory; email+IP key cleared on success/restart). The per-IP ceiling was raised from 30 (N9) so a shared office NAT address is not locked out by colleague mistakes; behind a reverse proxy `TRUST_PROXY` must be configured (hop count, `true`, or IP/CIDR list) so the limit keys on the real client address; otherwise `X-Forwarded-For` is ignored.
- **Smaller hardening:** new passwords are ≥ 10 characters everywhere (change, admin reset, user creation, employee portal login, `create-admin`); general JSON bodies are capped at 100 KB with 10 MB allowed only on authenticated import/upload/photo routes; responses carry a Content-Security-Policy (`default-src 'self'`, `img-src 'self' data: blob:`, `frame-ancestors 'none'`, `object-src 'none'`, inline styles allowed); CSV export prefixes text cells starting with `=`, `+`, `-`, `@` (or tab/CR) with `'` while keeping numeric values (including negatives) numeric.

## Notification catalogue

Notifications are written by `notifyUsers(userIds, { title, body, type, link })`; managers = all users with `active = 1` and role admin or hr.

| Trigger | Recipients | Title | Type | Link |
|---|---|---|---|---|
| `POST /leaves` | Managers | New leave request | leave | `/leave?status=Pending` |
| Leave reviewed (approve or reject) | Linked user of the employee | Leave approved / Leave rejected | leave | `/leave` |
| `POST /employees` | Managers | New employee onboarded | onboarding | `/onboarding` |
| `POST /employees/import` (created > 0) | Managers | N employee(s) imported | onboarding | `/onboarding` |
| Payslip status → Processed or Paid (`PATCH /payroll/:id`) | Employee's linked user | Payslip processed / Payslip paid | payroll | `/payroll` |
| `POST /payroll/mark-paid` (per updated row) | Each employee's linked user | Payslip paid | payroll | `/payroll` |
| Onboarding completed (task toggle) | Managers | Onboarding completed | onboarding | `/onboarding` |

Users only ever see their own notifications (`GET /notifications`, mark read), newest unread-first; the bell shows the unread count and refreshes every 60 seconds / on focus. Mark-read and read-all are per user.

## Audit log catalogue

`logAudit(req, action, entityType, entityId, details)` writes to `audit_log` (actor `req.user.id` + name snapshot; failures are logged and never break the request).

| Entity type | Actions | Where |
|---|---|---|
| Employee | `created employee`, `updated employee`, `deleted employee`, `updated photo`, `removed photo`, `imported employees` | employees.mjs |
| Leave | `applied leave`, `approved leave`, `rejected leave`, `cancelled leave`, `cancelled approved leave` | leaves.mjs |
| Attendance | `checked in`, `checked out`, `marked attendance`, `cleared attendance` | attendance.mjs |
| Payroll | `generated payroll`, `updated payslip`, `recalculated payslip`, `deleted draft payslip`, `locked payroll`, `unlocked payroll`, `marked payslips paid` | payroll.mjs |
| Onboarding | `completed onboarding task`, `reopened onboarding task`, `updated onboarding` | onboarding.mjs |
| Document | `uploaded document`, `deleted document` | documents.mjs |
| Holiday | `created holiday`, `updated holiday`, `deleted holiday`, `imported holidays` | holidays.mjs |
| Department | created department, updated department, deleted department | departments.mjs |
| User | `created portal user`, `updated portal user`, `deleted portal user`, `changed password` | users.mjs, auth.mjs |

The Activity report shows the newest 250 entries (or filtered by entity type) with export; `GET /api/audit` supports `limit` (1–300) and `entityType`.

## Documents and photos

- **Documents:** `title` (≤ 150) required; file name ≤ 200; category from the fixed list (otherwise Other); MIME must be one of `application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `text/plain`, `text/csv`, `application/msword`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document` (the client maps file extensions to these types); base64 body decoded, must be non-empty and ≤ 5 MB. Stored as BLOB. Downloads always check access (managers any; employees own documents only) and return `Content-Disposition: attachment`. Deleting is audited.
- **Profile photos:** `data:image/(png|jpeg|webp);base64,...`, string ≤ 1,500,000 chars, or `null`. The client enforces 1 MB file size and image type before upload. Photos are echoed in `/auth/me`, employee list/detail, dashboard, leave/payroll/onboarding rows that join the employee.

## First-login password policy

- `must_change_password = 1` when: a portal user is created; a user's password is reset by an admin (PATCH with non-empty `password`); an employee is created with a portal login. Password changes and resets also increment `token_version`, invalidating older sessions.
- While `must_change_password = 1` the **API itself** returns 403 for everything except `GET /auth/me` and `POST /auth/change-password`; the SPA also redirects to `/profile` until the password is changed (which clears the flag and returns a fresh session token).
- `must_change_password` is returned in `user` objects (`/auth/login`, `/auth/me`) and `login` objects (`GET /employees/:id`, `/users`).

## Limits and constants reference

| Rule | Value | Source |
|---|---|---|
| Timezone | Server local time (`toDateStr`, `timeNow`) | util.mjs |
| Date format | `YYYY-MM-DD`; month `YYYY-MM`; time `HH:MM`; stamp `YYYY-MM-DD HH:MM:SS` | util.mjs |
| Working week | Mon–Fri (default), excluding holidays table | settings.mjs, calendar.mjs |
| Leave entitlements | Casual 12, Sick 10, Earned 15 (defaults) | settings.mjs |
| Late threshold | `09:45` (default) | settings.mjs |
| Overtime threshold | `18:30` (default) | settings.mjs |
| PF | 12% of basic up to 25000 (15000 before October 2026) | statutory.mjs |
| ESI | 0.75% of earned basic, rounded up, when enabled and full-month basic ≤ 21000 or already covered this period | statutory.mjs |
| Professional tax | West Bengal slab on the month's gross, by month | statutory.mjs |
| Payroll gross | basic + allowances + bonus (+ arrears for net) | payroll.mjs |
| Payroll net | basic + allowances + bonus + arrears − (pf + esi + pt + tds + other) | payroll.mjs |
| Status order | Draft(0) < Processed(1) < Paid(2), forward only | payroll.mjs |
| Onboarding target | base + 14 days (base = joining if future else today) | onboarding-utils.mjs |
| Document upload | ≤ 5 MB; whitelisted MIME types | documents.mjs |
| Photo upload | ≤ ~1 MB file; PNG/JPEG/WebP | employees.mjs / client |
| CSV import max rows | 500 per request (employees, holidays) | employees.mjs / holidays.mjs |
| Leave date window | ±2 years from the current year (`LEAVE_YEAR_WINDOW`) | util.mjs / routes/leaves.mjs |
| Leave max range | 366 inclusive calendar days (`MAX_LEAVE_RANGE_DAYS`) | util.mjs / routes/leaves.mjs |
| JSON body limit | 100 KB default; 10 MB on authenticated import/upload/photo routes | index.mjs + route-level parsers |
| Password minimum | 10 characters (all new passwords) | auth routes / users / employees / create-admin |
| Token lifetime | 12 hours | auth.mjs |
| Session invalidation | JWT `tv` matches `users.token_version`; bumped on password change/reset | auth.mjs |
| Login rate limit | 10 failures / 15 min per ip+email; 100 failures / 15 min per IP | routes/auth.mjs |
| Reverse proxy trust | `TRUST_PROXY` env (unset by default; X-Forwarded-For ignored) | index.mjs |
| Content-Security-Policy | `default-src 'self'`; `img-src 'self' data: blob:`; `frame-ancestors 'none'`; `object-src 'none'` | index.mjs |
| Notification panel | latest 40, refresh 60s + on focus | notifications.mjs / NotificationBell.jsx |
| Audit report | latest 250 shown; API limit 1–300 | Reports.jsx / audit.mjs |
