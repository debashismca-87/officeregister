import { db } from './db.mjs';
import { LEAVE_ENTITLEMENTS, LEAVE_TYPES } from './util.mjs';

export function getLeaveBalances(employeeId, year) {
  const approved = db
    .prepare(
      "SELECT leave_type, COALESCE(SUM(days), 0) AS days FROM leave_requests WHERE employee_id = ? AND status = 'Approved' AND substr(start_date, 1, 4) = ? GROUP BY leave_type"
    )
    .all(employeeId, String(year));
  const pending = db
    .prepare(
      "SELECT leave_type, COALESCE(SUM(days), 0) AS days FROM leave_requests WHERE employee_id = ? AND status = 'Pending' AND substr(start_date, 1, 4) = ? GROUP BY leave_type"
    )
    .all(employeeId, String(year));

  const usedMap = Object.fromEntries(approved.map((r) => [r.leave_type, Number(r.days)]));
  const pendingMap = Object.fromEntries(pending.map((r) => [r.leave_type, Number(r.days)]));

  return LEAVE_TYPES.map((type) => {
    const entitlement = LEAVE_ENTITLEMENTS[type];
    const used = usedMap[type] ?? 0;
    const pendingDays = pendingMap[type] ?? 0;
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
