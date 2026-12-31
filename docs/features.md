# Features & User Guide

This guide walks through every feature by role. For exact rules and formulas behind behaviour, see [Business rules](./business-rules.md).

## Signing in and account basics

- Open the app (`http://localhost:5173` in dev, `http://localhost:4000` in production).
- In development builds the login screen lists **demo accounts** with a **Use** button that fills the email and password for you (the panel and credentials are excluded from production bundles). Otherwise enter your work email and password. A production database starts with no accounts until an administrator is created with `npm run create-admin`.
- After sign-in you land on **Dashboard**. If you came from a deep link, you are returned to that page (unless a password change is required).
- **On a phone:** lists show as cards, a menu bar stays at the bottom, dialogs open from the bottom edge, attendance opens as a list for one day, and the team calendar lists only the days with leave or a holiday.
- **Install on a phone:** open the portal and choose **Add to Home screen** (Chrome's menu on Android, Share in Safari on iPhone). It then opens like an app. It still needs the internet.
- **Forgot your password?** When [email](./email.md) is set up, the sign-in page sends a one-time link to choose a new password. New logins get an invitation, so nobody has to pass on a temporary password.
- **First sign-in with a temporary password:** accounts created by HR/Admin (or whose password an admin reset) have `must_change_password`. Those users are redirected to **Profile**, where a warning explains the situation. They must set a new password; until then every other route redirects back to Profile, **and the API returns 403 for everything except `/auth/me` and `/auth/change-password`** (the notification bell silently ignores that 403). After updating, all pages unlock; the new password must be at least 10 characters and the session receives a fresh token (older sessions are signed out).
- **Sign out** is at the bottom of the sidebar.
- **Sidebar navigation** depends on role:
  - Admin/HR: Dashboard, Employees, Onboarding, Departments, Attendance, Leave, Holidays, Payroll, Reports, (Portal users — admin only), Profile.
  - Employee: Dashboard, My attendance, Leave, Payslips, Profile.
- **On narrow screens** the sidebar becomes a slide-in drawer opened from the ☰ button in the top bar. The bell and a profile shortcut sit in the top bar.
- **Notifications bell** (sidebar header and mobile bar): shows an unread count badge. Clicking opens the Notifications panel listing latest 40 notifications, unread first, with type badges and relative times. Clicking a notification marks it read and opens its linked page; **Mark all as read** clears the badge. The bell refreshes every 60 seconds and when the window regains focus.
- **Command palette:** press `Ctrl + K` (or `Cmd + K`) anywhere. Type to search pages, quick actions (Add employee, Onboarding checklist — managers only) and employees (managers only). Use ↑/↓ and Enter, or click. Esc closes.
- **Session:** tokens last 12 hours. If the session expires or the account is deactivated, the next API call signs you out and returns you to login.

## Profile (all roles)

- **Account** panel: avatar photo (or initials with department color), name, email, role badge, account status, linked employee code and department.
- **Photo:** if your account is linked to an employee record, you can **Add photo / Change / Remove** (PNG, JPG or WebP up to 1 MB). HR/Admin can also change photos from the employee detail page.
- **Change password:** current password, new password (min 10 characters), confirmation. On success the temporary-password flag is cleared, older sessions are invalidated, the current session stores the fresh token and the sidebar updates.
- **My documents:** lists documents shared with your employee record (title, category, filename, real upload date from `uploaded_at`) with authenticated download buttons — available to every linked employee, and the other "formality" former staff can access in their post-exit window. After a forced password change clears, the panel re-fetches automatically so the earlier 403 message and loading state are not left behind (N9).
- **Alumni (exited employee) view:** for a resigned employee after their exit date, the sidebar shrinks to **Payslips** and **Profile** for **any prior role — including former HR and admins (N6)**, a banner states the access window end date, photo editing and the notification bell are hidden, and only payslips/documents/own profile are reachable until the one-month window ends. The payslip page always shows **My Payslips** for alumni (never the payroll register). See README/business rules for the full access rule.
- **Company owner badge:** a portal user flagged as company owner sees a **Company owner** badge next to their role.
- **Employee record** panel shows your code, designation, department, employment status, work email and phone. Contact HR to correct employee details; only admins can change role/email.

## Admin / HR workspace

### Dashboard

Company-wide overview for the current date:

- **Overview strip:** Active employees (+ department count); Working today (Present + WFH + Half Day, with breakdown — or "Attendance not marked yet"); Pending leave requests with a **Review requests** link; Payroll status for the current month (net payable or "Not generated" + Generate payroll link).
- **Headcount by department** — horizontal bars per department (active employees) using department colors.
- **Attendance, last 7 working days** — stacked bars per working day (Present / WFH / Half day / Leave / Absent) with counts and legend; "Open register" link.
- **Headcount, last 12 months** — month-end active headcount (bars). Header shows the current **attendance rate** for the month (Present + WFH + ½ Half Day over Present + WFH + Half Day + Absent; leave and marked days excluded).
- **Payroll cost, last 12 months** — net payroll total per month (empty months show no bar).
- **Pending leave requests** — latest five pending requests; **Review** opens the Leave page filtered to Pending.
- **Today's exceptions** — summary counts (not marked / absent / late) and a list up to 12 entries: Not marked → Absent → On leave → Late (check-in after 09:45), with badge per entry and a link to the register.
- **Recent joiners** — five most recent employees by joining date.

### Employees

**List page** (`/employees`)

- **Search** by name, code, email or designation; **All departments** filter; **All statuses** filter (Active / On Leave / Resigned). Filters, sort and page are synced to the URL, so a filtered view can be bookmarked or shared. **Clear filters** appears when any filter is active.
- **Sortable columns:** click a column header (Employee, Department, Joined, Status, Monthly salary) to sort ascending; click again to toggle descending. The active header carries an arrow and `aria-sort`.
- **Pagination:** 10 rows per page; footer shows "Showing 1–10 of 20 · page size 10", Previous / Next and "Page X of Y".
- **Row actions:** view (eye), edit (pencil) and — for **admin only** — delete (trash, red hover).
- **Loading** shows skeleton rows; empty search results show an empty state with Clear filters; error states offer Retry.

**Import CSV** (secondary header button)

1. Download the **template** (columns: `first_name, last_name, email, phone, department, designation, joining_date, employment_type, status, monthly_salary, gender, dob, address`).
2. Choose a CSV file — the modal reports how many rows are ready.
3. Import validates every row server-side and returns `created`, `skipped`, and an error list with CSV row numbers (header is row 1) and reasons (unknown department, duplicate email, missing field, bad date, etc.). Valid rows are created with generated employee codes, automatic onboarding checklists, and manager notifications. Invalid rows are skipped — nothing partial is saved for them.

**Add / Edit employee** (`/employees/new`, `/employees/:id/edit`)

Sections:

- **Personal details:** first name, last name, email, phone, date of birth, gender, address.
- **Employment:** department, designation, joining date, employment type (Full-time / Part-time / Contract / Intern), status (Active / On Leave / Resigned), **reporting manager** (any non-resigned employee except themselves), probation end date, confirmation date. On edit, the **Monthly salary** and PF/ESI/PT checkboxes are locked (disabled with an explanation) when you are editing your own record (unless you are the sole active company owner — Q9) or when the record belongs to an HR/administrator login and you are not a company owner; the API enforces the same 403 rules. Changing an administrator login email from an admin-linked employee record is admin-only.
- **Exit details** (appears when status = Resigned): exit date (required when Resigned — the form enforces it and the API rejects missing dates), exit reason. They are cleared automatically if status is changed back to non-resigned. Changing status or exit date for an HR/administrator-linked employee requires a company owner (N3), and the last active company owner cannot be resigned through the employee record.
- **Compensation & statutory:** monthly salary (basic, ₹) and checkboxes — Provident Fund (12%, up to ₹3,000), Pension member (EPS, set from the salary until someone changes it), ESI (0.75%, monthly basic up to ₹21,000), Professional tax (West Bengal slab).
- **Portal access:**
  - Creating: optional checkbox **Create a portal login for this employee** → choose role (Employee / HR / Admin — HR and Admin only by a company owner, N2) and a temporary password (min 10 chars, shown as text so it can be shared). The new account must change its password at first sign-in.
  - Editing: shows the linked login's email, role, active status and a **Temporary password** badge if applicable, with a note that passwords/roles are managed under Portal users. Changing the employee's email updates the linked login's email too (conflict-checked); an administrator's login email is admin-only and a company owner's is owner-only; unrelated edits never rewrite the login email.
- Required fields are enforced by the browser and re-validated by the API; server errors appear in an alert at the top of the form. On success you land on the employee detail page with a toast.

**Employee detail** (`/employees/:id`)

- **Profile header:** photo with **Add photo / Change / Remove** (PNG/JPG/WebP ≤ 1 MB), name, designation · department, badges (status, employee code, portal role/access badge, Temporary password if set), **Edit** and (admin) **Delete**.
- **Personal & contact** and **Employment** panels: all personal fields, department, designation, joining date, employment type, reporting manager, probation end, confirmation date, portal login with active badge, and exit date/reason when resigned.
- **Compensation:** monthly salary + PF/ESI/Professional tax enabled/disabled badges.
- **Leave balance:** current-year balances with bars.
- **Attendance:** current-month summary counts; link to open the register.
- **Onboarding:** status badge, task progress bar, target date / completion date, link to the onboarding workspace.
- **Documents:** list of files (title, category, filename, size, uploader, date) with **download** and delete (trash). **Upload document** opens a modal with category (Offer Letter, Appointment Letter, ID Proof, Address Proof, Educational Certificate, Experience Letter, Medical, Other), title (defaults to filename) and a file picker — PDF, PNG, JPG, WebP, DOC/DOCX, TXT or CSV up to 5 MB. Clear inline errors for wrong type/size.
- **Recent leave requests:** last 6 requests with type (incl. half-day note), dates, days, reason, status, reviewer/note.
- **Delete employee (admin):** the confirmation dialog explains that attendance, leave requests, documents, onboarding, draft payslips and the portal login are removed permanently, and that employees with processed/paid payslips or payslips in a locked month cannot be deleted and should be marked **Resigned** instead. The API enforces this with 409 for protected payroll history and 400 when the employee is linked to the admin's own login. HR does not see the delete control (API also rejects HR).

### Onboarding workspace

`/onboarding` lists every non-resigned employee with an onboarding record (new employees get one automatically).

- **Tabs:** All, In progress, Not started, Completed with counts.
- **Table:** employee (photo/initials, code, designation, department), joining date, progress bar with `done/total`, target date, status badge, **Open checklist**.
- **Checklist modal:** employee header with status badge, progress bar, completion timestamp (if completed), then the task list in template order. Each row has a checkbox, title, assignee badge (HR / Finance / IT / Admin / Manager / Employee), due date and "Done …" timestamp when complete. Managers can tick/untick any task. Below the list, **Target completion date** and **Notes** are editable with **Save onboarding details**.
- Ticking the final task flips the status to **Completed** and sends a notification to managers; reopening a task moves it back to **In progress**. Every toggle is audited.
- The employee's own dashboard shows the same checklist for their record; they can only tick tasks whose assignee is `Employee`.

### Holidays

`/holidays` manages the company holiday calendar that drives working-day calculations.

- Year selector (previous/current/next year) filters the table; count appears at the right.
- **Table:** Date, Day (weekday), Holiday name, Type badge (Public Holiday — blue, Company Holiday — green, Optional Holiday — amber), edit/delete actions.
- **Add holiday / Edit holiday modal:** date, type, name; duplicate dates are rejected; edits are audited.
- **Import CSV** modal: columns `date,name,type` (type optional, defaults to Public Holiday; unknown types fall back to Public Holiday). **Download template** gives sample rows. Import reports created/skipped counts and row-level errors (invalid date, missing name, duplicate date).
- **Delete holiday** asks for confirmation and notes that leave counts will treat the date as a working day again.
- Effects of holidays across the app: excluded from all leave day counts (apply preview runs client-side with the holiday set, server is authoritative), half-day validation, approved-leave attendance marking, the team leave calendar (holiday label + stripe), and the dashboard's leave queue descriptions.

### Settings

`/settings`, company owners only.

- **Company details on payslips:** name, address, PF and ESI codes, logo.
- **Office hours and days off:** late time, overtime time, weekly days off, and which Saturdays.
- **Leave:** days a year, most earned days carried forward, part-year leave for new staff, and the first year to count unused leave from.
- **Allowances:** HRA and conveyance as a percentage of basic.
- Each rule has a start date and a list of versions. A planned one can be removed.

### Bank details, payroll files and balance corrections

- **Employee form and page:** bank account, IFSC, PAN, UAN and ESI number. Staff see their own on **Profile**. The import accepts the same columns.
- **Payroll → Bank and return files:** bank payment file, PF return (ECR) and ESI contribution sheet, with the people left out and why.
- **Payslips** show the company details, PAN, UAN, ESI number and the last digits of the paid account.
- **Employee page → Change balance:** HR corrects leave taken before the portal, or grants a comp off.

### Departments

`/departments`

- Table: department (color dot + name), code, description, employee count, edit and delete actions.
- **Add department** modal: name, code (auto-uppercased, e.g. `ENG`), description. Name/code must be unique.
- **Delete** (admin only) is disabled when the department still has employees (hover explains why); the API also returns 409 with the count. HR can add/edit but not delete.
- Department codes known to the CSS palette: ENG, HR, FIN, SAL, OPS, CS; other codes use the neutral avatar/bar color.

### Attendance register

`/attendance` for admin/HR (employees see **My attendance** instead).

- **Month picker** in the header (prev/next + month input). Legend: Present (P), WFH (W), Half Day (H), Leave (L), Absent (A), Not marked (·).
- **Register matrix:** employees (non-resigned) as rows, day columns 1…days-in-month. Weekend columns and dates shaded; today's column underlined; future dates disabled. Employee column and header row stay pinned while scrolling. Subtitle reminds thresholds: **late after 09:45, overtime after 18:30**.
- **Cell colours:** green Present, blue WFH, amber Half Day, plum Leave, red Absent, neutral dot for not marked. Cells with late check-in show an amber underline. Hover tooltips show date, status, in/out times, and late/overtime notes. Screen-reader labels describe the same.
- **Click a cell** (past/today) to open the attendance modal: status, check-in time, check-out time, notes; **Save attendance** upserts the record; **Clear entry** deletes it (with login/audit). Buttons disable while saving; errors are shown inline.
- **My attendance (employee)** — see the Employee section below.

### Leave review

`/leave` for admin/HR.

**View switch** in the header: **Requests** | **Team calendar**, plus **Apply for employee**.

- **Requests view:** status tabs (All, Pending, Approved, Rejected, Cancelled) with counts; the tab is synced to `?status=` (Dashboard and notification links open Pending directly). Table: employee (avatar, code, department), type (with "Half day" note), dates, days, reason, status badge, reviewer + note/date, and **Review** for pending rows.
- **Review modal:** employee summary, leave type (incl. half-day), dates, working days, requested date, reason; optional **Review note** (shared with the employee); **Reject** and **Approve** buttons. Approving marks each working day (weekends and holidays skipped) as `Leave` on attendance — or `Half Day` for a half-day request — and sends the employee a notification. Rejecting notifies the employee without touching attendance. Both clear the request from Pending and are audited.
- **Apply for employee** opens the shared apply modal with an extra **Employee** selector (non-resigned employees). The request is created as Pending on their behalf; HR can then approve or reject it. Users may cancel a pending request via the API cancel endpoint; the UI cancel button appears on the employee's own Leave page.
- **Cancel leave:** approved leave that has not started has a Cancel leave button for the people allowed to approve it (Q7).
- **Company owner approvals:** nobody can review their own leave request — **except the sole active company owner (Q9)**, who sees the Review button on their own request; with multiple active owners an owner's own request shows "Awaiting another owner". A pending request for another HR or administrator employee shows a "Company owner approval required" hint instead of the Review button unless the signed-in user is a company owner (`is_owner`). The API rejects those reviews with 403. The approval list rows include `employee_portal_role` so the UI can decide. Staff serving notice (status Resigned with exit date today or later) can still apply for leave up to and including their exit date (N5); employees whose employment has ended get a 400.
- **Team calendar view:** month picker + Mon–Sun grid. Each day shows up to four leave chips:
  - green = Approved, amber = Pending, with `½` on half-day chips; `+N more` when there are more than four;
  - holiday name + info-coloured top stripe for dates on the holiday calendar;
  - today outlined in accent; out-of-month days muted.
  - Legend explains Approved / Pending / Company holiday. Hover a chip to see employee, leave type, half-day and status.

### Payroll register

`/payroll` for admin/HR (employees see **My Payslips** instead).

- **Header actions:** Month picker; **Export CSV**; **Lock payroll** (when the month has payslips and is unlocked) or **Unlock payroll** (admin only, when locked); **Mark paid (N)** (when processed payslips exist and month is unlocked) — N8: it stays available and pays the permitted processed payslips, skipping your own payslip (unless you are the sole active company owner — Q9) and (unless you are a company owner) HR/administrator payslips; the confirmation dialog lists how many will be skipped and the success toast reports the server's message including skipped count; **Generate payroll** (disabled while locked). Payslip edit/delete buttons are disabled with an explanatory tooltip for your own payslip (unless sole active owner — Q9) and (unless you are a company owner) for HR/administrator payslips; the API enforces the same 403 rules.
- **Totals strip:** Payslips · month (counts of draft/processed/paid + "locked" when locked, or "Not generated"); Gross earnings (Basic + allowances + bonus + arrears) with breakdown; Deductions (PF / PT / TDS visible in the sub-line); Net payable.
- **To deposit:** below the register, the month's PF, ESI and professional tax: what came from staff pay, what the company adds, and the total.
- **Locked banner:** an info alert explains who locked the month and that edits/new payslips/deletions are blocked until an admin unlocks it.
- **Empty state** (month not generated): explains defaults with a Generate button. **Generate payroll** opens a confirmation modal stating what will be created and the statutory defaults, and whether employees are missing payslips. It also lists past working days with no attendance or leave, which will be paid in full. Generation is idempotent and only fills in people employed that month without a payslip. Payslips whose inputs changed later show **Out of date** and offer **Recalculate**.
- **Table:** employee (avatar, code), department, basic, allowances, bonus, deductions (total), net pay, status badge, actions — edit (pencil; view for paid) and delete draft (trash; hidden when locked or non-draft).
- **Edit/View payslip modal** (large):
  - Basic salary (read-only), HRA, Conveyance, Bonus, Arrears (carried-forward), Provident fund, ESI, Professional tax, TDS, Other deductions, Status, Notes, and the company's own PF and ESI shares, which are not taken from pay — with a live **Net pay** preview showing gross − deductions.
  - Status options: Draft → Draft/Processed/Paid; Processed → Processed/Paid; Paid → locked (single option). Paid rows open read-only with a **Print payslip** button.
  - If the month is locked, inputs and Save are disabled with an explanatory alert. Server validates non-negative amounts and net ≥ 0; `processed_at`/`payment_date` are set automatically by status; employees are notified when their payslip becomes Processed or Paid.
- **Mark paid:** confirmation explains that all Processed payslips become Paid with today's payment date; Draft rows are untouched. The API returns how many were updated (and a message if only drafts exist).
- **Lock / Unlock:** confirmation dialogs; lock is available to admin/HR, unlock only admin. Both audited.
- **Export CSV:** row per employee with all breakdown columns, totals and payment date.

### Reports

`/reports` — five tabs, each with a CSV export (and toolbars with month/year pickers where relevant; Active filter appears in Activity).

- **Headcount:** totals strip (Total employees, Active, On leave, Resigned); By department table (employees, active); By status table; By employment type table. Export = department breakdown.
- **Attendance (month):** month picker; per non-resigned employee: Present, WFH, Half day, Leave, Absent, **Late days**, **Overtime** (formatted), **Attendance %** (Present + WFH + ½ Half Day over Present + WFH + Half Day + Absent; `—` when no countable days), Marked days. Export includes all columns.
- **Leave (year):** year selector; approved leave days per type (Casual, Sick, Earned, Comp Off, Unpaid), pending request counts, totals footer. Caption lists annual entitlements. Export per employee + totals.
- **Payroll (month):** month picker; **Cost by department** table (employees, net pay) and the payroll register table with totals footer and statuses. Export includes full breakdown.
- **Activity (audit log):** latest 250 actions newest first; entity filter (All, Employee, Onboarding, Leave, Attendance, Payroll, Document, Holiday, Department, User); columns Time, User, Action badge, Entity (+id), Details; Export CSV. Caption notes the total when more rows exist than are shown.

### Portal users (Admin only)

`/users`

- Table: user name (with "you" tag for yourself) + email, role badge plus an amber **Owner** badge when `is_owner` is set, linked employee (name + code or —), status badge (+ **Temp password** badge when active and `must_change_password`), edit action.
- **Company owner checkbox** (admin role only, visible to company owners): marks another admin as a company owner so they can approve HR/administrator leave and pay changes or manage other owners. Only an owner can grant/remove owner status; you can give up your own while another working owner exists; another working owner's sign-in, role and status are locked (Q10). `create-admin` creates an owner and the seeded admin is an owner. **Q9:** when only one active company owner exists, that owner may approve their own leave and pay (own payslip edit/delete/process/mark-paid and own salary/statutory flags); with a second active owner, self-approval is blocked again. **N1/N2/N3:** only a company owner may change or delete an owner account (password/email/role/active/employee link), grant HR/admin roles, or change an HR/admin account's role or employee link; nobody can change their own employee link; at least one active owner must remain; only an owner may change an HR/admin employee's status/exit date (employee form) and the last owner cannot be resigned there.
- **Add user modal:** name, email, password (min 10; must be changed at first sign-in), role (Employee / HR / Admin — only company owners can grant HR/Admin), linked employee (optional — only employees without an existing portal account are offered), and a **Company owner** checkbox when role is Admin and the signed-in user is a company owner. Guards: unique email, one account per employee.
- **Edit user modal:** name, email, role, new password (optional, min 10 — setting one requires the user to change it at next sign-in and signs out old sessions), linked employee, **Company owner** checkbox (owners only, disabled on yourself while you are the only owner), **Account active** checkbox. Editing yourself: role select, employee link and active checkbox are disabled (server enforces too). Non-owner admins cannot edit owner accounts (N1) or change HR/admin roles/links (N2).
- The API also supports `DELETE /api/users/:id` (not exposed in the UI; deactivation is the UI path). Deleting a user keeps the employee record; its `employee_id` reference becomes NULL on other tables as defined.

## Employee self-service

### Dashboard

- **Today panel:** date; status badge (or "Not marked"), **Late arrival** badge if checked in after 09:45; check-in/check-out times; when checked in and not yet checked out, a live **"Working today · Xh Ym"** counter updates every 30 seconds; **Check in** / **Check out** button; "Attendance is complete for today." when both exist. If an approved leave covers today, the panel says so and check-in is blocked.
- **Leave balance:** current-year balances for Casual, Sick, Earned (used/pending bars + "N of M remaining"), Comp Off and Unpaid (uncapped notes), with pending count in the header; **Apply for leave** link.
- **Your onboarding checklist** (shown until Completed): progress bar + %, target date, 2-column task list — Employee-assigned tasks are tickable, others are disabled with their assignee badge and due date. On completion a toast confirms and the panel disappears. Marking an Employee task done immediately updates progress.
- **Attendance this month:** counts for Present, WFH, Half Day, Leave, Absent; link to My attendance.
- **Latest payslip:** month, net pay, status badge; link to Payslips (or an empty state before the first payroll).
- **Recent leave requests:** three latest with type (half-day noted), dates, days, status badge; link to Leave.

### My attendance

`/attendance` as an employee.

- Header month picker + **Today** panel (same card as dashboard with live timer and late badge).
- **This month at a glance:** counts for Present, WFH, Half Day, Leave, Absent, **Late days**, **Overtime** (sum of OT minutes formatted; hint explains thresholds 09:45 / 18:30).
- **Daily records:** newest first table — Date (+ weekday), Status badge, Check in, Check out, **Flags** (Late badge, `OT Xh Ym`), Notes. Empty state when no records for the chosen month.

### Leave

`/leave` as an employee.

- **Leave balance panel** (same bars; Unpaid has no limit).
- **My leave requests** table: type (+ Half day), dates, days, reason, status badge, reviewer/note, and **Cancel request** for Pending rows.
- **Apply for leave** (header button, empty-state button, or `?apply=1` from the dashboard):
  - Leave type select showing availability per type from balances (e.g. "Casual (12 available)", "Unpaid (no cap)"), start date, end date (disabled when half day is checked), **Half day (0.5 day)** checkbox (auto-sets end date = start date), live day note ("N working days will be counted. Weekends and holidays are excluded." or half-day guidance), and reason (≤ 500 chars).
  - Submitting surfaces server errors inline (no working days, overlap, insufficient balance, half-day rules) and on success closes and refreshes the list.

### Payslips

`/payroll` as an employee.

- Table: month, basic salary, allowances, bonus, deductions, net pay, status badge, **View payslip**.
- **Payslip modal:** company header + status badge; employee details; **Earnings** (Basic salary, HRA, Conveyance, Bonus, Arrears when > 0, Gross earnings) and **Deductions** (PF, ESI, Professional tax, TDS, Other deductions, Total deductions) and the highlighted **Net pay** row; paid/processed dates and notes when present. Footer: **Print payslip** (opens the browser print dialog; print CSS prints only the payslip) and Close.

## Cross-cutting behaviour

### Notifications

The bell shows unread count; the panel lists latest notifications with title, type badge, body and relative time. Read state is tracked per notification. Events that create notifications:

| Event | Recipients | Title / link |
|---|---|---|
| Leave request submitted | All active admins + HR | "New leave request" → `/leave?status=Pending` |
| Leave reviewed | Linked user of the employee (if any) | "Leave approved" / "Leave rejected" → `/leave` |
| Payslip becomes Processed or Paid | Employee's linked user | "Payslip processed" / "Payslip paid" → `/payroll` |
| Bulk mark paid | Each affected employee's linked user | "Payslip paid" → `/payroll` |
| Employee created | Managers | "New employee onboarded" → `/onboarding` |
| Employees imported | Managers | "N employees imported" → `/onboarding` |
| Onboarding completed | Managers | "Onboarding completed" → `/onboarding` |

### Audit trail (Reports → Activity)

Key actions are recorded with actor, action, entity type/id and a human-readable detail string. Highlights: employee create/update/delete/photo, department changes, holiday create/update/delete + holiday import, attendance mark/clear/check-in/check-out, leave apply/review/cancel, payroll generate/updated payslip/delete draft/lock/unlock/mark paid, portal user create/update/delete, password change, document upload/delete, onboarding task completion/reopen and onboarding target/notes update, employee import. The full catalogue lives in [Business rules](./business-rules.md#audit-log-catalogue).

### Print

- **Print payslip** is available in two places: the employee's Payslip modal and paid rows of the manager's payroll modal. Print CSS hides the application behind the open dialog, removes the dialog chrome (header/footer), and prints the payslip content at full width. Use the browser's "Save as PDF" or a printer.

### CSV formats

- **Employees import** header row (case-insensitive; extra columns ignored):
  `first_name, last_name, email, phone, department, designation, joining_date, employment_type, status, exit_date, exit_reason, monthly_salary, gender, dob, address`
  - `department` matches a department name or code (case-insensitive). `joining_date`/`dob` must be `YYYY-MM-DD`. `employment_type` defaults to Full-time; `status` defaults to Active. `department` is required. `monthly_salary` must be ≥ 0. `exit_date`/`exit_reason` are persisted; `status: Resigned` requires `exit_date` (otherwise the row is skipped with an error — N4). The template includes both columns and the import modal text mentions the requirement.
- **Holidays import** header row: `date, name, type` — `date` `YYYY-MM-DD`; `type` one of Public Holiday / Company Holiday / Optional Holiday (defaults to Public Holiday).
- Both templates can be downloaded from their import modals.
- CSV parsing on the client handles quoted fields, escaped quotes (`""`), CRLF/LF and a UTF-8 BOM; exports are written with a BOM for Excel compatibility. Exported text cells starting with `=`, `+`, `-` or `@` (and tab/CR) are prefixed with `'` to block spreadsheet formula injection, while numeric values (including negative amounts) stay numeric.

### Limits and constants

| Limit / constant | Value |
|---|---|
| Request JSON body limit | 100 KB default; 10 MB on authenticated import/document-upload/photo routes |
| Document upload | 5 MB; PDF, PNG, JPG/JPEG, WebP, DOC, DOCX, TXT, CSV |
| Profile photo | 1 MB; PNG, JPG/JPEG, WebP (data URL) |
| Password minimum | 10 characters (new passwords) |
| Login rate limit | 10 failed attempts per email + IP per 15 minutes; 100 failures per IP across accounts per 15 minutes (shared office friendly — N9) |
| Content-Security-Policy | `default-src 'self'`, `img-src 'self' data: blob:`, `frame-ancestors 'none'`, `object-src 'none'` |
| Leave entitlement / year | Casual 12, Sick 10, Earned 15 (Settings); Comp Off by days worked on days off; Unpaid uncapped |
| Leave request dates | within 2 years of the current year; span ≤ 366 calendar days |
| Late arrival threshold | check-in after **09:45** (Settings) |
| Overtime threshold | check-out after **18:30** (Settings) |
| PF default | 12% of basic up to ₹25,000 a month (₹15,000 before October 2026) |
| ESI default | 0.75% of earned basic, rounded up, when enabled and the full month's basic is ≤ ₹21,000; continues to the end of the contribution period after a raise |
| Professional tax default | West Bengal slab for the month: nil to ₹208 |
| Employees per CSV import | 500 rows (holidays: 500 rows) |
| Token lifetime | 12 hours |
