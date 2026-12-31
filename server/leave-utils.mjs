import { db } from './db.mjs';
import { countWorkdaysWithHolidays, isWorkingDay } from './calendar.mjs';
import { leaveRules, leaveStartYear } from './settings.mjs';
import { LEAVE_TYPES, LEAVE_YEAR_WINDOW, dateRange, todayStr } from './util.mjs';

/**
 * Q8: the leave days that fall in each calendar year, as { year: days }. The parts always add up
 * to the request's stored day count, even if holidays were added after it was made.
 */
export function leaveDaysByYear({ start_date: start, end_date: end, days }) {
  const first = Number(start.slice(0, 4));
  const last = Number(end.slice(0, 4));
  const split = {};
  let left = Number(days);
  for (let year = first; year < last; year += 1) {
    const from = year === first ? start : `${year}-01-01`;
    split[year] = Math.min(left, countWorkdaysWithHolidays(from, `${year}-12-31`));
    left -= split[year];
  }
  split[last] = left;
  return split;
}

/** The note written on attendance when leave is approved; only rows that still carry it are cleared. */
export const approvalNote = (leave) =>
  `Approved ${leave.leave_type.toLowerCase()} leave${leave.half_day ? ' (half day)' : ''}`;

/**
 * Call after the working days between `from` and `to` may have changed: a holiday was added, moved or
 * removed, or the weekly days off changed. Pending and approved leave across those dates gets its
 * days counted again, and approved leave gains or loses attendance marks. Returns how many leave
 * requests changed.
 */
export function syncLeaveFrom(from, to = '9999-12-31') {
  const leaves = db
    .prepare(
      "SELECT * FROM leave_requests WHERE status IN ('Pending', 'Approved') AND start_date <= ? AND end_date >= ?"
    )
    .all(to, from);
  // The day count can stay the same while the days move, so the attendance marks are checked on their own.
  let changed = 0;
  for (const leave of leaves) {
    const days = leave.half_day
      ? isWorkingDay(leave.start_date) ? 0.5 : 0
      : countWorkdaysWithHolidays(leave.start_date, leave.end_date);
    let changes = 0;
    if (days !== Number(leave.days)) {
      changes += db.prepare('UPDATE leave_requests SET days = ? WHERE id = ?').run(days, leave.id).changes;
    }
    if (leave.status === 'Approved') {
      const first = leave.start_date > from ? leave.start_date : from;
      const last = leave.end_date < to ? leave.end_date : to;
      for (const date of dateRange(first, last)) changes += syncMark(leave, date, isWorkingDay(date));
    }
    if (changes > 0) changed += 1;
  }
  return changed;
}

/** Adds or clears the attendance mark of approved leave on one date. Returns the rows changed. */
function syncMark(leave, date, working) {
  const status = leave.half_day ? 'Half Day' : 'Leave';
  if (working) {
    return db
      .prepare(
        'INSERT INTO attendance (employee_id, date, status, notes) VALUES (?, ?, ?, ?) ON CONFLICT (employee_id, date) DO NOTHING'
      )
      .run(leave.employee_id, date, status, approvalNote(leave)).changes;
  }
  return db
    .prepare(
      'DELETE FROM attendance WHERE employee_id = ? AND date = ? AND status = ? AND notes = ? AND check_in IS NULL'
    )
    .run(leave.employee_id, date, status, approvalNote(leave)).changes;
}

// ---------- Balances ----------

const inHalves = (days) => Math.round(days * 2) / 2;

/** Everything that decides one person's balances, read once. */
function leaveAccount(employeeId) {
  const taken = { Approved: {}, Pending: {} };
  for (const leave of db
    .prepare(
      `SELECT leave_type, start_date, end_date, days, status FROM leave_requests
       WHERE employee_id = ? AND status IN ('Approved', 'Pending')`
    )
    .all(employeeId)) {
    addDaysTaken(taken[leave.status], leave.leave_type, leaveDaysByYear(leave));
  }

  const adjusted = {};
  for (const row of db
    .prepare('SELECT leave_type, year, SUM(days) AS days FROM leave_adjustments WHERE employee_id = ? GROUP BY leave_type, year')
    .all(employeeId)) {
    adjusted[`${row.leave_type}|${row.year}`] = Number(row.days);
  }

  // A comp off day is earned by being marked at work on a weekly day off or a holiday.
  const worked = {};
  for (const mark of db
    .prepare("SELECT date, status FROM attendance WHERE employee_id = ? AND status IN ('Present', 'WFH', 'Half Day') AND date <= ?")
    .all(employeeId, todayStr())) {
    if (isWorkingDay(mark.date)) continue;
    const year = Number(mark.date.slice(0, 4));
    worked[year] = (worked[year] ?? 0) + (mark.status === 'Half Day' ? 0.5 : 1);
  }

  const joined = db.prepare('SELECT joining_date FROM employees WHERE id = ?').get(employeeId)?.joining_date ?? '';
  const years = [...Object.keys(worked), ...Object.keys(adjusted).map((key) => key.split('|')[1]), ...Object.values(taken).flatMap((byType) => Object.keys(byType['Comp Off'] ?? {}))];
  return { taken, adjusted, worked, joined, firstCompOffYear: Math.min(9999, ...years.map(Number)) };
}

function addDaysTaken(byType, type, split) {
  byType[type] ??= {};
  for (const [year, days] of Object.entries(split)) byType[type][year] = (byType[type][year] ?? 0) + days;
}

/** The days a year gives before anything is carried in: less for someone who joins during it. */
function yearlyDays(type, year, joined) {
  const rules = leaveRules(year);
  const joinYear = Number(joined.slice(0, 4));
  if (joinYear > year) return 0;
  if (joinYear < year || !rules.prorate) return rules[type];
  // The joining month counts for someone who joins by the 15th.
  const months = 13 - Number(joined.slice(5, 7)) - (Number(joined.slice(8, 10)) > 15 ? 1 : 0);
  return inHalves((rules[type] * months) / 12);
}

/** One type's balance for one year. `entitlement` is null when the type has no limit. */
function balanceFor(account, type, year) {
  const used = account.taken.Approved[type]?.[year] ?? 0;
  const pending = account.taken.Pending[type]?.[year] ?? 0;
  if (type === 'Unpaid') return { type, entitlement: null, used, pending, remaining: null, available: null };

  const compOff = type === 'Comp Off';
  let carried = 0;
  if (compOff ? year > account.firstCompOffYear : type === 'Earned' && year > leaveStartYear()) {
    const left = balanceFor(account, type, year - 1).available;
    carried = compOff ? left : Math.min(left, leaveRules(year).carry_max);
  }
  const yearly = compOff ? account.worked[year] ?? 0 : yearlyDays(type, year, account.joined);
  const adjustment = account.adjusted[`${type}|${year}`] ?? 0;
  const entitlement = Math.max(0, yearly + carried + adjustment);
  return {
    type,
    entitlement,
    yearly,
    carried,
    adjusted: adjustment,
    used,
    pending,
    remaining: Math.max(0, entitlement - used),
    available: Math.max(0, entitlement - used - pending)
  };
}

export function getLeaveBalances(employeeId, year) {
  const account = leaveAccount(employeeId);
  return LEAVE_TYPES.map((type) => balanceFor(account, type, Number(year)));
}

/**
 * Whether a new request fits. Checks the years it falls in, and later years too, because leave taken
 * from this year is no longer there to carry forward. `split` is from leaveDaysByYear. Returns null, or
 * the first year that would be short, as { year, available, needed }; `needed` is 0 for a later year.
 */
export function leaveShortage(employeeId, type, split) {
  if (type === 'Unpaid') return null;
  const account = leaveAccount(employeeId);
  const first = Math.min(...Object.keys(split).map(Number));
  const last = Number(todayStr().slice(0, 4)) + LEAVE_YEAR_WINDOW;
  const years = Array.from({ length: Math.max(1, last - first + 1) }, (_, index) => first + index);
  const short = (year) => {
    const { entitlement, used, pending } = balanceFor(account, type, year);
    return Math.max(0, used + pending - entitlement);
  };
  const before = years.map(short);
  addDaysTaken(account.taken.Pending, type, split);
  // A year that was already short, for example after HR lowered it, does not block other requests.
  const index = years.findIndex((year, i) => short(year) > before[i]);
  if (index === -1) return null;
  const year = years[index];
  const needed = split[year] ?? 0;
  const { entitlement, used, pending } = balanceFor(account, type, year);
  return { year, needed, available: Math.max(0, entitlement - used - (pending - needed)) };
}
