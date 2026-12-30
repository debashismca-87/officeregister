import { db } from './db.mjs';
import { countWorkdaysWithHolidays } from './calendar.mjs';
import { LEAVE_ENTITLEMENTS, LEAVE_TYPES } from './util.mjs';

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
