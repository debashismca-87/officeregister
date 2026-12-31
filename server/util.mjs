export const LEAVE_TYPES = ['Casual', 'Sick', 'Earned', 'Comp Off', 'Unpaid'];
export const ATTENDANCE_STATUSES = ['Present', 'Absent', 'Half Day', 'Leave', 'WFH'];
export const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Contract', 'Intern'];
export const EMPLOYEE_STATUSES = ['Active', 'On Leave', 'Resigned'];
export const ROLES = ['admin', 'hr', 'employee'];
export const DOCUMENT_CATEGORIES = [
  'Offer Letter',
  'Appointment Letter',
  'ID Proof',
  'Address Proof',
  'Educational Certificate',
  'Experience Letter',
  'Medical',
  'Other'
];
export const HOLIDAY_TYPES = ['Public Holiday', 'Company Holiday', 'Optional Holiday'];

// Leave request input limits (see docs/business-rules.md).
export const MAX_LEAVE_RANGE_DAYS = 366;
export const LEAVE_YEAR_WINDOW = 2;

const pad2 = (n) => String(n).padStart(2, '0');

export function toDateStr(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayStr() {
  return toDateStr(new Date());
}

/**
 * N5: a person is employed up to and including their exit date. Resigned employees with an exit
 * date today or in the future are still employed (e.g. serving notice); non-resigned are always.
 */
export function isEmployedOn(employee, date = todayStr()) {
  if (!employee) return false;
  if (employee.status !== 'Resigned') return true;
  return Boolean(employee.exit_date) && date <= employee.exit_date;
}

export function timeNow() {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function nowStamp() {
  const d = new Date();
  return `${toDateStr(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function parseDate(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isDateStr(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function isMonthStr(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

export function isTimeStr(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

export function addDays(dateStr, n) {
  const d = parseDate(dateStr);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

export function dateRange(start, end) {
  const out = [];
  if (start > end) return out;
  let cur = start;
  while (cur <= end) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

/** Inclusive calendar-day count between two valid YYYY-MM-DD dates, in O(1) with no looping. */
export function calendarDaysInclusive(start, end) {
  const [y1, m1, d1] = String(start).split('-').map(Number);
  const [y2, m2, d2] = String(end).split('-').map(Number);
  const utcStart = Date.UTC(y1, m1 - 1, d1);
  const utcEnd = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((utcEnd - utcStart) / 86400000) + 1;
}

export function monthOf(dateStr) {
  return String(dateStr).slice(0, 7);
}

export function monthBounds(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { start: `${month}-01`, end: `${month}-${pad2(last)}`, daysInMonth: last };
}

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function toNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function str(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
