# Chakraborty Enterprise Portal — Design System

**Register:** Product (authenticated operations tool / internal dashboard). Familiarity, density and speed over decoration.

**Source of truth:** `client/src/styles.css` (`:root` tokens at the top). This file documents tokens that already exist in code. Values not yet tokenized are listed in **Not yet tokenized** at the end and are not treated as tokens.

---

## Color system

Light content surfaces with a dark pine sidebar. One accent hue (pine green) for primary actions, active nav and focus. Status colors are semantic only (labels, badges, chart segments, cell tints). No dark mode is implemented.

### Core surfaces and text

| Token | Hex | OKLCH | Role |
|---|---|---|---|
| `--bg` | `#f2f5f2` | `oklch(96.7% 0.005 145.5)` | App page background (green-tinted neutral) |
| `--surface` | `#ffffff` | `oklch(100.0% 0.000 89.9)` | Panels, tables, inputs, modals |
| `--surface-muted` | `#f7f9f7` | `oklch(98.0% 0.003 145.5)` | Table headers, modal footers, subtle fills |
| `--ink` | `#17211c` | `oklch(23.6% 0.017 163.1)` | Primary text, values, headings |
| `--ink-2` | `#3c4742` | `oklch(38.6% 0.017 166.3)` | Secondary text, form labels |
| `--muted` | `#5b6760` | `oklch(50.1% 0.018 160.1)` | Meta text, captions, icons |
| `--line` | `#dde4df` | `oklch(91.2% 0.010 155.1)` | Panel/table dividers |
| `--line-strong` | `#c6d0ca` | `oklch(84.8% 0.014 159.9)` | Input borders, emphasized dividers |

### Sidebar (dark pine)

| Token | Hex | OKLCH | Role |
|---|---|---|---|
| `--sidebar` | `#12211a` | `oklch(23.2% 0.025 163.5)` | Sidebar and login brand panel |
| `--sidebar-hover` | `#1b3025` | `oklch(28.8% 0.034 160.4)` | Nav hover, sign-out hover |
| `--sidebar-active` | `#234433` | `oklch(35.6% 0.049 160.0)` | Active nav item |
| `--sidebar-text` | `#c9d4cd` | `oklch(86.0% 0.015 158.2)` | Sidebar body text |
| `--sidebar-muted` | `#8da297` | `oklch(69.3% 0.028 162.8)` | Sidebar captions, secondary text |

### Accent

| Token | Hex | OKLCH | Role |
|---|---|---|---|
| `--accent` | `#1f6e57` | `oklch(48.4% 0.084 169.5)` | Primary buttons, focus rings, active tabs, bars |
| `--accent-hover` | `#175945` | `oklch(41.7% 0.074 168.6)` | Primary button hover |
| `--accent-soft` | `#e4f0ea` | `oklch(94.4% 0.015 164.7)` | Input focus ring, payslip total row |
| `--accent-ink` | `#123f30` | `oklch(33.2% 0.056 167.5)` | Active tab text, emphasized accent text |

### Semantic state colors

Each has a strong text color and a soft tint used for badges and tinted cells.

| Role | Strong token | Hex | OKLCH | Soft token | Hex | OKLCH |
|---|---|---|---|---|---|---|
| Success | `--success` | `#1c6f47` | `oklch(48.2% 0.101 157.5)` | `--success-soft` | `#e2f1e9` | `oklch(94.5% 0.019 162.9)` |
| Warning | `--warning` | `#8f5a05` | `oklch(51.5% 0.110 69.6)` | `--warning-soft` | `#faf0da` | `oklch(95.7% 0.031 86.5)` |
| Danger | `--danger` | `#a83a31` | `oklch(50.4% 0.146 28.1)` | `--danger-soft` | `#f8e5e3` | `oklch(93.7% 0.021 24.8)` |
| Info | `--info` | `#2f5f86` | `oklch(47.0% 0.082 245.4)` | `--info-soft` | `#e4eef6` | `oklch(94.4% 0.015 241.8)` |
| Violet (Leave) | `--violet` | `#7c3f6f` | `oklch(46.1% 0.106 335.7)` | `--violet-soft` | `#f3e6f0` | `oklch(93.8% 0.019 333.5)` |

**Usage mapping**

- Attendance: Present → success, WFH → info, Half Day → warning, Leave → violet, Absent → danger, not marked → neutral.
- Employee status: Active → success, On Leave → warning, Resigned → neutral.
- Leave workflow: Pending → warning, Approved → success, Rejected → danger, Cancelled → neutral.
- Payroll: Draft → neutral, Processed → info, Paid → success.
- Chart segments use the same semantic roles (`seg-present`, `seg-wfh`, `seg-half`, `seg-leave`, `seg-absent`).
- Department identification hues (Engineering blue, HR rose, Finance green, Sales amber, Operations violet, Customer Support teal) are hardcoded per-department classes (`av-*`, `dept-*`), not tokens yet.

---

## Typography

**Family token:** `--font: system-ui, -apple-system, "Segoe UI", "Segoe UI Variable Text", "Helvetica Neue", Arial, sans-serif` — system stack only, no display or web-font dependency.

- Weight vocabulary: `500` secondary UI, `600` labels/buttons/table emphasis, `650` headings and metrics, `700` monogram/dense cell letters.
- Numbers use `font-variant-numeric: tabular-nums` in tables, metrics, balances, payslips and times.
- Base body: 14px / line-height 1.5.

Sizes currently used in component CSS (see **Not yet tokenized**): 22px page title, 21px profile title, 20px mobile title, 16px modal title, 15px panel title, 14px body, 13.5px table/forms/nav, 13px buttons/labels, 12.5px hints/meta, 12px badges/table headers/day numbers, 11.5px avatar initials/timestamps, 11px trend sub-labels.

---

## Spacing, radius, shadow, focus

**Radius tokens**

| Token | Value | Role |
|---|---|---|
| `--radius` | `8px` | Panels, tables, modal tiles, grouped blocks |
| `--radius-sm` | `6px` | Buttons, inputs, nav items, badges-adjacent controls |

Avatars are circles; badges use 5px; toast/modal cards use 8px/10px.

**Shadow tokens**

| Token | Value | Role |
|---|---|---|
| `--shadow` | `0 1px 2px rgba(16, 32, 24, 0.05)` | Resting panels and tables |
| `--shadow-2` | `0 14px 36px -14px rgba(10, 24, 17, 0.35)` | Mobile drawer |

Modals and toasts use dedicated, stronger elevation with no border-radius-inheriting defaults.

**Focus:** global `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`. Sidebar and login brand flip the outline to `#ffffff`. Inputs replace the outline with `border-color: var(--accent)` plus `box-shadow: 0 0 0 3px var(--accent-soft)`. Matrix cells use an inset 2px accent outline.

**Spacing:** 4px base unit in practice; values used across CSS: 2, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48px. Not tokenized yet.

---

## Button system

All buttons use `--radius-sm`, height 36px (sm 30px, icon 32px, tall 40px), weight 600, flex-centered icon + label, no box-shadow, disabled opacity 0.5.

| Variant | Class | Surface | Text | Border |
|---|---|---|---|---|
| Primary | `.btn-primary` | `--accent` (hover `--accent-hover`) | white | transparent |
| Secondary | `.btn-secondary` | `--surface` | `--ink` | `--line-strong` |
| Ghost | `.btn-ghost` | transparent | `--ink-2` | transparent |
| Ghost danger | `.btn-ghost-danger` | transparent; hover `--danger-soft` | `--muted`; hover `--danger` | transparent |
| Danger | `.btn-danger` | `--danger` | white | transparent |
| Danger outline | `.btn-danger-outline` | `--surface`; hover `--danger-soft` | `--danger` | soft red border |
| Link-style text | `.btn-link` | none | `--accent` | none |

Icon buttons are 32×32 square; icon-only actions always carry `aria-label` and `title`.

---

## Motion

- Functional transitions only, 100–200ms, `ease`/`ease-out`: hover/background/border color changes, modal/drawer entrance, toast slide-in (180ms), spinner rotation (700ms linear).
- Mobile sidebar slide: 200ms transform; overlay fades with the drawer.
- No page-load choreography, no scroll reveals, no bounce/elastic easing.
- `prefers-reduced-motion: reduce` collapses animation and transition durations to near-zero for all elements.

Durations/easings are inline values today, not tokens (see below).

---

## Anti-references

This interface must not become: a marketing landing page inside the app; purple/blue gradients or glass panels; neon accents; uniform card grids or nested cards; pill-everything controls; emoji in UI copy; uppercase eyebrow labels over headings; heavy theatrical shadows; scattershot accent color; charts with misleading or unexplained colors; modals for long forms that belong on a route; hover-only controls; stock charts without labels or a legend.

---

## Extensions — operations workflows (v2)

All of these reuse the existing tokens, radii, shadows, spacing rhythm and state colors; no new custom properties were introduced.

- **Notification bell** (sidebar header and mobile bar): 34px icon button, danger count badge, dialog panel with unread dot + accent-tinted row background (`#f4faf7`), title row with semantic type badge, relative timestamp.
- **Command palette** (`Ctrl + K`): dialog with a 42px search field, listbox of page/action/employee results, accent-soft active row, keyboard up/down/enter.
- **Skeleton table**: 10px rounded bars with a 200% shimmer gradient (`#e9eeeb → #f4f7f5`) replacing spinners on table first loads.
- **Sort headers and pager**: 12px 600-weight `sort-btn` buttons inside table headers with `aria-sort`, accent-ink when active; pager row below tables with secondary small buttons and "Page X of Y".
- **Segmented control**: bordered inline group for Requests / Team calendar; active segment uses accent fill with white text.
- **Onboarding checklist**: progress bar (8px track, accent fill, success fill when complete), task rows with checkboxes (accent-color), assignee badges, due/done timestamps, strikethrough for done titles. Employee-facing 2-column grid at desktop, 1 column under 640px.
- **Team leave calendar**: 7-column Mon–Sun grid; cells 96px minimum height; chips use success-soft/warning-soft for approved/pending, ½ suffix for half-day; holiday stripe uses info; today ring is an inset 2px accent border; holiday names use info text.
- **12-month charts**: 12 equal columns, 170px chart area, 34px max bar width, accent fill on `#eef2ef` tracks, 10.5px muted labels with year suffix on the first month and each January.
- **Payslip print**: `@media print` hides the app chrome via `visibility`, promotes the open dialog to a full-width page, strips modal header/footer and shadows; payslip rows use `slip-row-sub` totals and the existing accent-soft net row.
- **Alerts**: added warning variant (`alert-warning`: warning-soft background, darker amber text) for mandatory password change and locked payroll notices.

## Not yet tokenized

These are real, intentional values in `client/src/styles.css` but are currently written as literals rather than custom properties:

- **Type scale:** all font sizes (22/21/20/16/15/14/13.5/13/12.5/12/11.5/11px) and the 650 weight are literal declarations.
- **Spacing scale:** margins/paddings/gaps use literal pixel values on a 4px-ish rhythm.
- **Motion:** transition durations (0.1–0.2s), spinner 0.7s, toast keyframe 0.18s are inline.
- **Department palette:** `av-ENG`…`av-CS` and `dept-ENG`…`dept-CS` literal hues.
- **Chart colors:** `seg-present` (`#2a7a5f`), `seg-wfh` (`#4b82a8`), `seg-half` (`#c18a2e`), `seg-leave` (`#8a4f80`), `seg-absent` (`#b95046`) are literal and intentionally close to the semantic tokens.
- **Neutral tints:** badge-neutral `#edf1ee`, empty-icon `#eef2ef`, hover row `#f7faf8`, avatar default `#e8ede9`, skeleton/empty headings, modal strong shadow, login/onboarding-specific colors.
- **v2 neutrals:** skeleton gradient `#e9eeeb → #f4f7f5`, calendar weekend/out-month `#f7f9f7`/`--surface-muted`, month-bar track `#eef2ef`, unread notification row `#f4faf7`, progress track `#e8ede9`, warning alert text `#6d4502`, badge-on-sidebar border colors.
- **Login page** uses the sidebar tokens plus a few literal overlay values (`rgba(255,255,255,…)`).

A later design pass should promote these into `:root` tokens before documenting them here.
