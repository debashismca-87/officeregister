import { db } from './db.mjs';
import { countWorkdaysWithHolidays, isWorkingDay } from './calendar.mjs';
import { LEAVE_ENTITLEMENTS, LEAVE_TYPES, isWeekend } from './util.mjs';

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
 * Call after a holiday on `date` was added, moved or removed. Pending and approved leave across
 * that date gets its days counted again, and approved leave gains or loses its attendance mark.
 * Returns how many leave requests changed.
 */
export function syncLeaveWithHoliday(date) {
  const working = isWorkingDay(date);
  const leaves = db
    .prepare(
      "SELECT * FROM leave_requests WHERE status IN ('Pending', 'Approved') AND start_date <= ? AND end_date >= ?"
    )
    .all(date, date);
  // Moving a holiday can leave the day count as it was, so the attendance mark is checked on its own.
  let changed = 0;
  for (const leave of leaves) {
    const days = leave.half_day ? (working ? 0.5 : 0) : countWorkdaysWithHolidays(leave.start_date, leave.end_date);
    let changes = 0;
    if (days !== Number(leave.days)) {
      changes += db.prepare('UPDATE leave_requests SET days = ? WHERE id = ?').run(days, leave.id).changes;
    }
    if (leave.status === 'Approved' && !isWeekend(date)) changes += syncMark(leave, date, working);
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

export function getLeaveBalances(employeeId, year) {
  const totals = { Approved: {}, Pending: {} };
  for (const leave of db
    .prepare(
      `SELECT leave_type, start_date, end_date, days, status FROM leave_requests
       WHERE employee_id = ? AND status IN ('Approved', 'Pending') AND start_date <= ? AND end_date >= ?`
    )
    .all(employeeId, `${year}-12-31`, `${year}-01-01`)) {
    const byType = totals[leave.status];
    byType[leave.leave_type] = (byType[leave.leave_type] ?? 0) + (leaveDaysByYear(leave)[year] ?? 0);
  }

  return LEAVE_TYPES.map((type) => {
    const entitlement = LEAVE_ENTITLEMENTS[type];
    const used = totals.Approved[type] ?? 0;
    const pendingDays = totals.Pending[type] ?? 0;
    return {
      type,
      entitlement,
      used,
      pending: pendingDays,
      remaining: entitlement === null ? null : Math.max(0, entitlement - used),
      available: entitlement === null ? null : Math.max(0, entitlement - used - pendingDays)
    };
  });
}
