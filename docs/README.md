# Chakraborty Enterprise — Employee Management Portal · Documentation

This folder contains the complete documentation for the Chakraborty Enterprise employee management portal — a full-stack web application covering employees, onboarding, holidays, attendance, leave, payroll, documents, reports and an audit trail, with Admin, HR and Employee roles.

## Documentation map

| Document | What it covers |
|---|---|
| [Getting started](./getting-started.md) | Prerequisites, install, running dev/production, demo accounts, scripts, environment variables, seeding, backups |
| [Architecture](./architecture.md) | System overview, request lifecycle, server and client structure, security model, key data flows, extension points |
| [Database](./database.md) | Every table and column, relationships and cascades, indexes, migrations, seeding, backup/restore, useful queries |
| [Features & user guide](./features.md) | Step-by-step usage for Admin/HR and Employee roles, plus cross-cutting features (notifications, command palette, audit, documents) |
| [API reference](./api-reference.md) | All REST endpoints, permissions, payloads, responses, error shapes, import formats, examples |
| [Business rules](./business-rules.md) | Holidays-aware working days, leave/comp-off/half-day rules, statutory payroll formulas, onboarding rules, notifications/audit catalogues, limits |
| [Deploy with Coolify](./deploy-coolify.md) | Self-hosted Coolify: storage, secret, domain, backups, updates |
| [Email](./email.md) | Resend or SMTP: what is sent, settings, how to check it |
| [Deploy to a cloud server](./deploy.md) | Ubuntu server, HTTPS, automatic start, backups, updates |
| [Accounting rules](./accounting-rules.md) | PF, ESI and professional tax: rules, sources, and what to confirm before filing |
| [Testing & CI](./testing.md) | API integration suite (523 checks), agent-browser UI regression tests (61 checks), CI workflow, manual QA checklist |
| [UI & design](./ui-design.md) | Product UI conventions, design tokens, responsive behavior, print, accessibility, design check status |
| [Troubleshooting](./troubleshooting.md) | Common problems and fixes (ports, Node version, rate limit, locked payroll, migrations, uploads, backups) |

Outside this folder:

- Root [`README.md`](../README.md) — quick overview and quick-start.
- [`.commandcode/design/design-system.md`](../.commandcode/design/design-system.md) — token spec (colors in hex + OKLCH, radius, shadows, buttons, motion, anti-references) and its visual preview `design-system.html`.
- [`tests/api.test.mjs`](../tests/api.test.mjs) — the integration suite.
- [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) — CI pipeline.

## At a glance

| Item | Value |
|---|---|
| Frontend | React 19.3, Vite 8.4, React Router 7.18, Lucide icons, hand-written CSS design system |
| Backend | Node.js (ESM), Express 5.3, `jsonwebtoken` 9 |
| Database | SQLite through Node's built-in `node:sqlite` (`DatabaseSync`) — single file `server/data/officeregister.db` |
| Auth | Email + password (scrypt), JWT Bearer tokens (12h), roles `admin`, `hr`, `employee` |
| Currency | INR (₹) |
| Runtime requirement | Node.js **22.13+** (tested on Node 26) |
| Ports | API/dev server `4000`; Vite dev server `5173`; integration tests `4999` (isolated) |
| Demo logins | `admin@chakraborty.in / Admin@123`, `hr@chakraborty.in / Hr@1234`, `priya.sen@chakraborty.in / Welcome@123` |

## Repository layout

```
officeregister/
├─ package.json               scripts + all dependencies (server + client)
├─ scripts/dev.mjs            starts API + Vite together
├─ scripts/backup.mjs         VACUUM INTO backup to server/data/backups/
├─ tests/api.test.mjs         isolated API integration suite
├─ .github/workflows/ci.yml
├─ docs/                      this documentation set
├─ server/                    Express API, SQLite schema/seed, shared helpers, routes
├─ client/                    React SPA (Vite), pages/components/styles
├─ .commandcode/design/       design system token spec + HTML preview
└─ server/data/               SQLite database + backups (gitignored)
```

## Quick start

```bash
npm install
npm run dev
# open http://localhost:5173 and sign in with a demo account
```

See [Getting started](./getting-started.md) for the full setup, production run and data-management commands.

## Roles in one table

| Area | Admin | HR | Employee |
|---|---|---|---|
| Dashboard | Company-wide + trends + exceptions | Company-wide + trends + exceptions | Personal (attendance, leave, onboarding, payslips) |
| Employees | View/add/edit/import/delete | View/add/edit/import | Own profile only |
| Onboarding | Workspace + all tasks | Workspace + all tasks | Own checklist, Employee-assigned tasks only |
| Departments | Full CRUD | View/add/edit | — |
| Holidays | Manage + import | Manage + import | Read-only (used for leave previews) |
| Attendance | Register + mark/clear | Register + mark/clear | Own check-in/out + records |
| Leave | Review, apply on behalf, team calendar | Review, apply on behalf, team calendar | Apply/cancel own requests |
| Payroll | Generate/edit/mark-paid/lock/**unlock** | Generate/edit/mark-paid/lock | Own payslips |
| Reports / Activity | All tabs | All tabs | — |
| Portal users | Full CRUD | — | — |
