export function toLocalDate(dateStr) {
  if (!dateStr) return null;
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function toDateStr(d) {
  const pad2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayStr() {
  return toDateStr(new Date());
}

/** A person is employed up to and including their exit date (same rule as the server). */
export function isEmployedOn(employee, date = todayStr()) {
  return employee.status !== 'Resigned' || Boolean(employee.exit_date && employee.exit_date >= date);
}

export function currentMonth() {
  return todayStr().slice(0, 7);
}

export function currentYear() {
  return todayStr().slice(0, 4);
}

export function addDaysStr(dateStr, n) {
  const d = toLocalDate(dateStr);
  if (!d) return dateStr;
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

export function shiftMonthStr(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthListLast12(month) {
  return Array.from({ length: 12 }, (_, index) => shiftMonthStr(month, index - 11));
}

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
});

export function formatCurrency(n) {
  return inr.format(Number(n) || 0);
}

export function formatDate(dateStr) {
  const d = toLocalDate(dateStr);
  if (!d) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateNoYear(dateStr) {
  const d = toLocalDate(dateStr);
  if (!d) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export function formatLongDate(dateStr) {
  const d = toLocalDate(dateStr);
  if (!d) return '';
  return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function formatMonth(monthStr) {
  const d = toLocalDate(`${monthStr}-01`);
  if (!d) return '—';
  return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

export function formatShortMonth(monthStr) {
  const d = toLocalDate(`${monthStr}-01`);
  if (!d) return '—';
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

export function shortMonthName(monthStr) {
  const d = toLocalDate(`${monthStr}-01`);
  if (!d) return '';
  return d.toLocaleDateString('en-IN', { month: 'short' });
}

export function formatWeekday(dateStr) {
  const d = toLocalDate(dateStr);
  if (!d) return '';
  return d.toLocaleDateString('en-IN', { weekday: 'short' });
}

export function formatLongWeekday(dateStr) {
  const d = toLocalDate(dateStr);
  if (!d) return '';
  return d.toLocaleDateString('en-IN', { weekday: 'long' });
}

export function formatDayNumber(dateStr) {
  return String(Number(String(dateStr).slice(8, 10)));
}

export function formatDateRange(start, end) {
  if (!start) return '—';
  if (!end || start === end) return formatDate(start);
  if (start.slice(0, 4) === end.slice(0, 4)) {
    return `${formatDateNoYear(start)} – ${formatDate(end)}`;
  }
  return `${formatDate(start)} – ${formatDate(end)}`;
}

export function formatStamp(stamp) {
  if (!stamp) return '—';
  const [datePart, timePart = ''] = String(stamp).split(' ');
  const dateLabel = formatDate(datePart);
  return timePart ? `${dateLabel} · ${timePart.slice(0, 5)}` : dateLabel;
}

export function formatRelativeStamp(stamp) {
  if (!stamp) return '';
  const date = new Date(String(stamp).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(stamp);
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return formatDate(String(stamp).slice(0, 10));
}

export function initials(first, last) {
  return `${(first || '').trim().charAt(0)}${(last || '').trim().charAt(0)}`.toUpperCase();
}

export function roleLabel(role) {
  return { admin: 'Admin', hr: 'HR', employee: 'Employee' }[role] || role;
}

const TONES = {
  Present: 'green',
  WFH: 'blue',
  'Half Day': 'amber',
  Leave: 'violet',
  Absent: 'red',
  Active: 'green',
  'On Leave': 'amber',
  Resigned: 'neutral',
  Inactive: 'neutral',
  Pending: 'amber',
  Approved: 'green',
  Rejected: 'red',
  Cancelled: 'neutral',
  Draft: 'neutral',
  Processed: 'blue',
  Paid: 'green',
  'Not started': 'neutral',
  'In progress': 'blue',
  Completed: 'green',
  'Not marked': 'amber',
  Late: 'amber',
  'On leave': 'violet',
  admin: 'violet',
  hr: 'blue',
  employee: 'neutral'
};

export function toneFor(status) {
  return TONES[status] || 'neutral';
}

// Working hours and weekly days off, newest first, as the server sends them at sign-in. A company owner
// can change them, and each version applies from its own date.
let workRules = [{ from: '', late_after: '09:45', overtime_after: '18:30', weekly_off: [0, 6], saturdays: null }];

export function setWorkRules(rules) {
  if (rules?.length) workRules = rules;
}

export function workRuleOn(dateStr) {
  return workRules.find((rule) => rule.from <= dateStr) || workRules[workRules.length - 1];
}

/** Same rule as isWeeklyOff in server/settings.mjs. */
export function isWeeklyOff(dateStr) {
  const day = toLocalDate(dateStr)?.getDay();
  const { weekly_off: days, saturdays } = workRuleOn(dateStr);
  if (!days.includes(day)) return false;
  return day !== 6 || !saturdays || saturdays.includes(Math.ceil(Number(dateStr.slice(8, 10)) / 7));
}

export function isWorkingDayStr(dateStr, holidays = null) {
  if (isWeeklyOff(dateStr)) return false;
  if (!holidays) return true;
  if (holidays instanceof Set) return !holidays.has(dateStr);
  if (Array.isArray(holidays)) return !holidays.includes(dateStr);
  return true;
}

export function countWorkdays(start, end, holidays = null) {
  if (!start || !end || start > end) return 0;
  let count = 0;
  const d = toLocalDate(start);
  const last = toLocalDate(end);
  while (d <= last) {
    const dateStr = toDateStr(d);
    if (isWorkingDayStr(dateStr, holidays)) count += 1;
    d.setDate(d.getDate() + 1);
  }
  return count;
}

export function daysInMonth(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function timeToMinutes(timeStr) {
  if (!timeStr) return null;
  const [h, m] = String(timeStr).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

export function minutesSinceTime(timeStr, nowDate = new Date()) {
  const start = timeToMinutes(timeStr);
  if (start === null) return 0;
  const now = nowDate.getHours() * 60 + nowDate.getMinutes();
  return Math.max(0, now - start);
}

export function formatElapsed(minutes) {
  const mins = Math.max(0, Math.floor(minutes));
  if (mins < 1) return 'less than a minute';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function formatMinutes(minutes) {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  if (mins === 0) return '—';
  return formatElapsed(mins);
}

export function formatFileSize(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const input = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((value) => value.trim() !== '')) rows.push(row);
  return rows;
}

export function csvToObjects(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const headers = rows[0].map((header) =>
    String(header).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  );
  return rows.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((header, index) => {
      obj[header] = cells[index] !== undefined ? String(cells[index]).trim() : '';
    });
    return obj;
  });
}

/**
 * Formats one CSV cell. Text cells starting with spreadsheet formula characters (= + - @ or
 * tab/CR) are prefixed with an apostrophe so Excel/Sheets treat them as text; actual numbers
 * (including negative numbers) stay numeric.
 */
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function downloadCsv(filename, headers, rows) {
  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
