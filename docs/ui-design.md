# UI & Design

The interface follows a **product register**: an internal tool used daily by HR and employees. It prioritizes familiarity, density, clarity and speed over decoration.

For the full token specification and visual preview, see:

- [`.commandcode/design/design-system.md`](../.commandcode/design/design-system.md) — register, color palette (hex + OKLCH), typography, radius/shadow/focus tokens, button system, motion, extensions, anti-references, and the “not yet tokenized” list.
- [`.commandcode/design/design-system.html`](../.commandcode/design/design-system.html) — swatches and specimens wired to the real `client/src/styles.css` tokens.

## Visual identity

- **Palette:** warm green-tinted neutral page (`--bg #f2f5f2`), white surfaces, dark pine sidebar (`#12211a`), single pine accent (`#1f6e57`) for primary actions/active nav/focus, semantic status colors (success green, warning amber, danger red, info blue, violet-plum for Leave), department identification hues (Engineering blue, HR rose, Finance green, Sales amber, Operations plum, Customer Support teal).
- **Typography:** system stack only (`--font: system-ui, -apple-system, "Segoe UI", …`); body 14px, page titles 22px/650, panel titles 15px/650; tabular numerals for money, metrics, balances, timestamps; no display fonts or web-font dependency.
- **Shape & depth:** 8px radius panels/tables, 6px controls, 32px circular avatars, single subtle panel shadow (`--shadow`), stronger elevation reserved for modals/drawer/toasts. No glassmorphism, no gradients (except skeleton shimmer), no nested cards, no pill-everything.
- **Focus:** global 2px accent `:focus-visible` outline with 2px offset; inputs use a soft 3px accent ring; sidebar/login brand swap to a white outline; attendance matrix cells use an inset accent outline.

## Layout system

- **App shell:** fixed 248px sidebar (brand, nav, user block, sign-out) + fluid content column (max-width 1440px). Below 960px the sidebar becomes an off-canvas drawer (slide 200ms) opened from the mobile top bar (menu button, brand, notification bell, avatar link).
- **Page pattern:** `PageHeader` (h1 + subtitle + actions wrapping on narrow widths) → filter/toolbar → content panels/tables.
- **Grid:** 12-column `.dash-grid` with `.col-3/4/5/6/7/8/12`; collapses to full-width at 1200px. Metric strip `.overview-strip` is a single bordered panel divided by hairlines (4 columns → 2 at ≤1200 → 1 at ≤640), not floating stat cards.
- **Tables:** inside `.table-wrap` (border, radius, horizontal scroll); 12px muted headers, 13.5px rows, row hover, right-aligned tabular numbers, last-column action icons with `aria-label` + `title`. Panel-embedded tables use `.panel-body.flush` + `.table-scroll`.
- **Modal dialogs:** native `<dialog>` + `showModal()` (top layer, built-in focus trap and Escape), `.modal-card` header/body/footer with sticky footer; sizes sm 440 / md 560 / lg 760px; body scrolls; max-height `calc(100vh - 32px)`. On ≤640px width becomes `calc(100% - 16px)`. Forms inside modals use `<form id>` in the body and a `type="submit" form="id"` button in the footer.
- **Responsive breakpoints:** `1200px` (grid + metric strip collapse), `960px` (drawer + mobile bar), `820px` (login brand collapses to a header row), `640px` (single-column forms, 16px inputs to prevent iOS zoom, tighter table/cell padding, smaller calendar cells/labels, full-width toasts). Tested at 1440×900 and 390×844 with no horizontal page overflow.

## Component inventory (`client/src/`)

| Component | Notes |
|---|---|
| `ui.jsx` — `PageHeader`, `Badge`/`StatusBadge` | Status tones centralised in `format.js#toneFor` (attendance, employee status, leave, payroll, onboarding, roles, exception types) |
| `Avatar` | Initials in a department-tinted circle, or a round photo (`avatar-photo`) when a photo exists |
| `Field` | Visible label + control + hint/error; labels are never placeholders |
| `Modal` / `ConfirmDialog` | Native dialog wrapper; backdrop click and cancel close; busy state disables dismissal; `ConfirmDialog` tones danger/primary |
| `LoadingBlock`, `ErrorBlock`, `EmptyState`, `Alert`, `SkeletonTable` | Loading/error/empty/alert states; skeleton shimmer rows for table first loads |
| `Auth`, `api` | AuthContext (`user`/`employee`/`login`/`logout`/`refresh`), JSON fetch wrapper + binary download |
| `Layout.jsx` | Sidebar + drawer, role-based nav, skip link, user block, `NotificationBell`, `CommandPalette` |
| `NotificationBell.jsx` | Bell with unread count badge; modal list with unread dot, type badge, relative timestamp, link navigation, mark all read |
| `CommandPalette.jsx` | Ctrl/Cmd+K modal: search input, listbox with active-row highlight, arrow/Enter/Esc keyboard support, pages + quick actions + employees (managers) |
| `Charts.jsx` | `DepartmentBars` (horizontal bars per dept color), `AttendanceTrend` (7-day stacked bars + legend + tooltips), `MonthlyBars` (12-month bars) |
| `CheckInCard.jsx` | Today panel: status/late badges, in/out times, live elapsed timer (30s tick), check-in/out action, approved-leave state |
| `LeaveBalances.jsx` | Balance rows with used (accent) + pending (light accent) bar; uncapped types show an informational hint |
| `ApplyLeaveModal.jsx` | Shared apply form: optional Employee selector (on-behalf), leave types from balances or defaults, half-day toggle, holiday-aware day preview, server errors inline |
| `LeaveCalendar.jsx` | Mon–Sun month grid with approved/pending leave chips, half-day ½, holiday labels + stripe, today ring, legend |
| `MonthPicker.jsx` | Prev/next + month input used by Attendance, Leave calendar, Payroll, Reports |
| Pages | Login, Dashboard (manager/employee), Employees, EmployeeForm, EmployeeDetail, Onboarding, Departments, Attendance, Leave, Holidays, Payroll, Reports, Users, Profile |

## State coverage

Every data surface implements: loading (skeleton for tables, spinner block for others), error with retry, empty state with guidance/action, and populated. Interactive components cover hover, `focus-visible`, active, disabled, loading (busy labels like “Saving…”), inline validation, and success feedback via toast. Server-error messages are shown in alerts inside forms/modals.

- **Empty states** explain what belongs there and offer the next action (e.g., “No attendance recorded yet…”, “Generate payroll…”, “Upload document…”).
- **Inline hints** explain rules where they matter: working-day calculation, half-day constraints, statutory thresholds, late/overtime thresholds, document limits and form requirements.
- **Warnings** use `alert-warning` (temporary password, locked payroll; locked-month also appears as `alert-info` in payroll).

## Motion

Functional only, 100–200ms ease/ease-out: hover/background/border transitions, modal fade/scale via browser default dialog animation (no custom entrance choreography), toast slide-in 180ms, spinner 700ms linear, skeleton shimmer 1.4s, mobile drawer slide 200ms, progress-bar width 200ms. No scroll reveals, no bounce/elastic easing, no parallax. `prefers-reduced-motion: reduce` collapses all animation/transition durations to ~0.

## Accessibility

- Semantic elements: `<button>` for actions, `<a>` for navigation, `<nav>`/`<main>`/`<header>`/`<aside>`, headings hierarchy per page, `<table>` with `<th scope>`/`<th scope="row">`, `<label>` bound to every input/select/textarea (visible labels; hints/errors via `aria-describedby`-style proximity and `role="alert"` for errors).
- Skip link to `#main-content`.
- Dialogs are native `<dialog>` (focus trap, Escape, focus restoration) with `aria-labelledby` titles; icon-only buttons carry `aria-label` and `title`.
- Global `:focus-visible` ring with offset; inputs use a visible focus ring (no outline suppression without replacement).
- `aria-sort` on sortable column headers; `aria-pressed` on segmented controls; `aria-selected` on tabs; `role="tablist"`/`role="tab"` for tabs; `role="status"`/`role="alert"` on live regions (filter counts, loading, errors, toasts stack with `aria-live="polite"`); `role="img"` + descriptive `aria-label` on charts; matrix cells carry per-cell accessible labels including status, late and overtime.
- Colour is never the only signal: badges carry a dot + text; attendance matrix cells carry letters (P/W/H/L/A) plus tooltips and accessible labels; charts include legends and text summaries in titles/labels.
- Touch targets: 30–40px controls with 44px-friendly spacing on mobile; mobile inputs are 16px font-size to prevent iOS zoom; bottom-right toasts.
- Content stays readable at 200% zoom (fluid grid, no fixed text container heights).

## Print

Print styles in `styles.css` (`@media print`): everything hidden via `visibility`, the open dialog and its content made visible, dialog promoted to full-width/absolute with no backdrop, modal header/footer hidden, shadows/borders removed, overflow visible. Payslip modals (employee payslip view and paid rows in the manager payroll modal) expose **Print payslip**; browsers can save as PDF.

## Copy conventions

Sentence case, action-named buttons (“Save attendance”, “Generate payroll”, “Mark paid”, “Apply for leave”), no exclamation marks, no emoji, no filler marketing text. Errors say what happened and what to do next. Dates display as `DD Mon YYYY`, currency as `₹` with Indian digit grouping, times as 24-hour `HH:MM`.

## Design check status

| Result | Count | Notes |
|---|---|---|
| FAIL | 0 | Contrast FAILs from early versions fixed (`--muted` darkened to `#5b6760`; unmarked cell / empty icon colors) |
| WARN (contrast) | 4 | Sidebar-muted text classes measured against the page background by the static checker; real parent is the dark sidebar (~6.1:1) |
| WARN (reflex) | 1 | Circular elements (avatar, spinner ring, status/notification dots) flagged by the pill-radius heuristic — intentional circles |

The checker only reads `styles.css` (not JSX), so JSX-level styling is not measured. Run it manually with the command in [Testing → Design check](./testing.md#design-check-development-aid).

## Where things live

| Concern | File |
|---|---|
| All app CSS, tokens, components, responsive, print | `client/src/styles.css` |
| Token spec + preview | `.commandcode/design/design-system.md`, `design-system.html` |
| Tone map, date/currency/CSV/workday helpers | `client/src/format.js` |
| Shared UI primitives | `client/src/ui.jsx` |
| App shell, nav, palette, bell | `client/src/components/Layout.jsx`, `CommandPalette.jsx`, `NotificationBell.jsx` |
| Feature pages | `client/src/pages/*.jsx` |
