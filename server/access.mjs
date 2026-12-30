import { db } from './db.mjs';
import { todayStr } from './util.mjs';

/** Adds calendar months to a YYYY-MM-DD date, clamping the day to the target month's length. */
export function addMonthsClamped(dateStr, months) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const target = new Date(y, m - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const day = Math.min(d, lastDay);
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Employment access state for a portal user linked to an employee (owner decision Q2 + N4):
 *  - active  : full portal access. Resigned employees keep this through their exit date.
 *  - alumni  : employment ended; read-only access for payslips and formal documents only,
 *              for one calendar month after the exit date. Legacy Resigned rows without an
 *              exit date use a fixed stored date from the record (last-updated date, then
 *              joining date) — never today — so the window cannot renew indefinitely.
 *  - ended   : no portal access at all (login refused, existing sessions rejected).
 */
export function getEmploymentAccess(employeeId) {
  if (!employeeId) return { state: 'active', accessEndsAt: null };
  const employee = db
    .prepare('SELECT status, exit_date, updated_at, joining_date FROM employees WHERE id = ?')
    .get(employeeId);
  if (!employee) return { state: 'active', accessEndsAt: null };
  if (employee.status !== 'Resigned') return { state: 'active', accessEndsAt: null };

  const today = todayStr();
  let exitDate = employee.exit_date;
  if (!exitDate) {
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    const storedUpdated = String(employee.updated_at || '').slice(0, 10);
    const storedJoining = String(employee.joining_date || '').slice(0, 10);
    if (dateRe.test(storedUpdated)) exitDate = storedUpdated;
    else if (dateRe.test(storedJoining)) exitDate = storedJoining;
    else return { state: 'ended', accessEndsAt: null };
  }
  if (today <= exitDate) {
    return { state: 'active', accessEndsAt: null };
  }
  const graceUntil = addMonthsClamped(exitDate, 1);
  if (today <= graceUntil) {
    return { state: 'alumni', accessEndsAt: graceUntil };
  }
  return { state: 'ended', accessEndsAt: graceUntil };
}

/**
 * Read-only allowlist for alumni (state 'alumni'): own payslips, own profile/documents and
 * password change. Everything else is blocked.
 */
export function alumniRequestAllowed(req, employeeId) {
  if (!employeeId) return false;
  const method = req.method;
  const pathOnly = String(req.originalUrl || '').split('?')[0];

  if (method === 'GET' && pathOnly === '/api/auth/me') return true;
  if (method === 'POST' && pathOnly === '/api/auth/change-password') return true;
  if (method === 'GET' && pathOnly === '/api/payroll/mine') return true;

  const ownEmployee = pathOnly.match(/^\/api\/employees\/(\d+)(\/documents)?$/);
  if (method === 'GET' && ownEmployee && Number(ownEmployee[1]) === employeeId) return true;

  const ownDocument = pathOnly.match(/^\/api\/documents\/(\d+)\/download$/);
  if (method === 'GET' && ownDocument) {
    const doc = db.prepare('SELECT employee_id FROM employee_documents WHERE id = ?').get(Number(ownDocument[1]));
    if (doc && doc.employee_id === employeeId) return true;
  }
  return false;
}
