import { db } from './db.mjs';
import { workingDaysInRange } from './calendar.mjs';
import { calendarDaysInclusive, monthBounds, round2, todayStr } from './util.mjs';

/**
 * Days and basic pay for everyone employed at some point in the month (owner decisions Q3, Q4):
 *  - pay is by calendar days, from the joining date to the exit date, both included;
 *  - approved Unpaid leave and Absent marks on working days are not paid (half day = 0.5);
 *  - a later attendance correction wins over the leave it replaces;
 *  - unmarked past working days are paid, but reported so HR can check them first.
 * Returns a Map of employee id to the calculation.
 */
export function payrollForMonth(month, employeeId = null) {
  const { start, end } = monthBounds(month);
  const monthDays = calendarDaysInclusive(start, end);
  const only = (column) => (employeeId === null ? '' : ` AND ${column} = ${Number(employeeId)}`);

  const employees = db
    .prepare(
      `SELECT id, first_name, last_name, employee_code, monthly_salary, pf_enabled, eps_enabled, esi_enabled, pt_enabled,
              joining_date, status, exit_date
       FROM employees
       WHERE joining_date <= ? AND (status != 'Resigned' OR exit_date >= ?)${only('id')} ORDER BY id`
    )
    .all(end, start);
  const attendance = new Map(
    db
      .prepare(`SELECT employee_id, date, status FROM attendance WHERE date BETWEEN ? AND ?${only('employee_id')}`)
      .all(start, end)
      .map((r) => [`${r.employee_id}|${r.date}`, r.status])
  );
  const leaves = new Map();
  for (const leave of db
    .prepare(
      `SELECT employee_id, leave_type, start_date, end_date, half_day FROM leave_requests
       WHERE status = 'Approved' AND start_date <= ? AND end_date >= ?${only('employee_id')}`
    )
    .all(end, start)) {
    if (!leaves.has(leave.employee_id)) leaves.set(leave.employee_id, []);
    leaves.get(leave.employee_id).push(leave);
  }

  const workingDays = workingDaysInRange(start, end);
  const today = todayStr();
  const result = new Map();
  for (const emp of employees) {
    const from = emp.joining_date > start ? emp.joining_date : start;
    const to = emp.status === 'Resigned' && emp.exit_date < end ? emp.exit_date : end;
    if (from > to) continue;
    const employedDays = calendarDaysInclusive(from, to);

    let unpaidDays = 0;
    let unmarkedDays = 0;
    for (const date of workingDays) {
      if (date < from || date > to) continue;
      const mark = attendance.get(`${emp.id}|${date}`);
      const leave = (leaves.get(emp.id) ?? []).find((l) => l.start_date <= date && l.end_date >= date);
      if (mark === 'Absent') {
        unpaidDays += 1;
      } else if (leave?.leave_type === 'Unpaid') {
        if (!mark || mark === 'Leave') unpaidDays += leave.half_day ? 0.5 : 1;
        else if (mark === 'Half Day') unpaidDays += 0.5;
      } else if (!mark && !leave && date < today) {
        unmarkedDays += 1;
      }
    }

    const salary = Number(emp.monthly_salary);
    const payFor = (days) => (days === monthDays ? salary : Math.round((salary * days) / monthDays));
    const basic = payFor(employedDays - unpaidDays);
    result.set(emp.id, {
      employee: emp,
      monthly_salary: salary,
      month_days: monthDays,
      employed_days: employedDays,
      unpaid_days: unpaidDays,
      unpaid_amount: round2(payFor(employedDays) - basic),
      basic_salary: basic,
      unmarked_days: unmarkedDays
    });
  }
  return result;
}

/** True when an unpaid payslip no longer matches the employee's salary, dates, leave or attendance. */
export function isPayslipStale(row, pay) {
  if (row.status === 'Paid' || row.monthly_salary === null) return false;
  return (
    !pay ||
    ['monthly_salary', 'employed_days', 'unpaid_days', 'basic_salary'].some(
      (field) => Number(row[field]) !== Number(pay[field])
    )
  );
}
