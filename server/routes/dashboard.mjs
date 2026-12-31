import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired } from '../auth.mjs';
import { isWorkingDay } from '../calendar.mjs';
import { enrichAttendanceRecord, isLateOn, isWeeklyOff } from '../settings.mjs';
import { getLeaveBalances } from '../leave-utils.mjs';
import { getOnboardingWithTasks } from '../onboarding-utils.mjs';
import {
  addDays,
  monthBounds,
  monthOf,
  round2,
  shiftMonth,
  todayStr
} from '../util.mjs';

const router = Router();
router.use(authRequired);

function managerDashboard(res) {
  const today = todayStr();
  const month = monthOf(today);
  const { start, end } = monthBounds(month);

  const activeEmployees = db
    .prepare("SELECT COUNT(*) AS c FROM employees WHERE status != 'Resigned' OR exit_date >= ?")
    .get(today).c;
  const departments = db.prepare('SELECT COUNT(*) AS c FROM departments').get().c;

  const departmentDistribution = db
    .prepare(
      `SELECT d.name, d.code, COUNT(e.id) AS count
       FROM departments d
       LEFT JOIN employees e ON e.department_id = d.id AND (e.status != 'Resigned' OR e.exit_date >= ?)
       GROUP BY d.id ORDER BY count DESC, d.name`
    )
    .all(today);

  const attendanceToday = { Present: 0, WFH: 0, 'Half Day': 0, Leave: 0, Absent: 0 };
  const todayRows = db
    .prepare(
      `SELECT a.status, COUNT(*) AS c
       FROM attendance a JOIN employees e ON e.id = a.employee_id
       WHERE a.date = ? AND (e.status != 'Resigned' OR e.exit_date >= a.date) GROUP BY a.status`
    )
    .all(today);
  for (const row of todayRows) attendanceToday[row.status] = Number(row.c);
  const markedToday = Object.values(attendanceToday).reduce((sum, n) => sum + n, 0);
  attendanceToday.notMarked = Math.max(0, activeEmployees - markedToday);

  const onLeaveToday = db
    .prepare(
      `SELECT COUNT(DISTINCT employee_id) AS c FROM leave_requests
       WHERE status = 'Approved' AND start_date <= ? AND end_date >= ?`
    )
    .get(today, today).c;

  const pendingLeavesCount = db
    .prepare("SELECT COUNT(*) AS c FROM leave_requests WHERE status = 'Pending'")
    .get().c;
  const pendingLeaves = db
    .prepare(
      `SELECT l.*, e.first_name, e.last_name, e.employee_code, d.name AS department_name, d.code AS department_code
       FROM leave_requests l JOIN employees e ON e.id = l.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       WHERE l.status = 'Pending' ORDER BY l.created_at DESC, l.id DESC LIMIT 5`
    )
    .all();

  const recentJoiners = db
    .prepare(
      `SELECT e.id, e.first_name, e.last_name, e.employee_code, e.designation, e.joining_date,
              d.name AS department_name, d.code AS department_code
       FROM employees e LEFT JOIN departments d ON d.id = e.department_id
       WHERE (e.status != 'Resigned' OR e.exit_date >= ?) ORDER BY e.joining_date DESC, e.id DESC LIMIT 5`
    )
    .all(today);

  const trendDays = [];
  let cursor = today;
  while (trendDays.length < 7) {
    if (!isWeeklyOff(cursor)) trendDays.unshift(cursor);
    cursor = addDays(cursor, -1);
  }
  const trendRows = db
    .prepare(
      `SELECT a.date, a.status, COUNT(*) AS c
       FROM attendance a JOIN employees e ON e.id = a.employee_id
       WHERE a.date BETWEEN ? AND ? AND (e.status != 'Resigned' OR e.exit_date >= a.date)
       GROUP BY a.date, a.status`
    )
    .all(trendDays[0], trendDays[trendDays.length - 1]);
  const trendMap = new Map(
    trendDays.map((date) => [
      date,
      { date, Present: 0, WFH: 0, 'Half Day': 0, Leave: 0, Absent: 0, marked: 0 }
    ])
  );
  for (const row of trendRows) {
    const day = trendMap.get(row.date);
    if (day) {
      const count = Number(row.c);
      day[row.status] = count;
      day.marked += count;
    }
  }
  const attendanceTrend = trendDays.map((date) => trendMap.get(date));

  const payrollRow = db
    .prepare(
      `SELECT COUNT(*) AS generated,
              COALESCE(SUM(net_pay), 0) AS net_total,
              COALESCE(SUM(basic_salary), 0) AS basic_total,
              COALESCE(SUM(allowances), 0) AS allowances_total,
              COALESCE(SUM(deductions), 0) AS deductions_total,
              SUM(CASE WHEN status = 'Paid' THEN 1 ELSE 0 END) AS paid,
              SUM(CASE WHEN status = 'Processed' THEN 1 ELSE 0 END) AS processed,
              SUM(CASE WHEN status = 'Draft' THEN 1 ELSE 0 END) AS draft
       FROM payroll WHERE month = ?`
    )
    .get(month);

  // 12-month headcount and payroll cost trends
  const months = Array.from({ length: 12 }, (_, index) => shiftMonth(month, index - 11));
  const headcountStmt = db.prepare(
    "SELECT COUNT(*) AS c FROM employees WHERE joining_date <= ? AND (status != 'Resigned' OR (exit_date IS NOT NULL AND exit_date > ?))"
  );
  const headcountTrend = months.map((m) => {
    const monthEnd = monthBounds(m).end;
    return { month: m, count: Number(headcountStmt.get(monthEnd, monthEnd).c) };
  });
  const payrollTrendRows = db
    .prepare('SELECT month, COALESCE(SUM(net_pay), 0) AS net, COUNT(*) AS count FROM payroll WHERE month BETWEEN ? AND ? GROUP BY month')
    .all(months[0], months[months.length - 1]);
  const payrollTrendMap = new Map(payrollTrendRows.map((r) => [r.month, r]));
  const payrollTrend = months.map((m) => ({
    month: m,
    net: round2(payrollTrendMap.get(m)?.net ?? 0),
    count: Number(payrollTrendMap.get(m)?.count ?? 0)
  }));

  // Attendance rate for the current month (excludes leave; counts WFH, half day = 0.5)
  const rateRow = db
    .prepare(
      `SELECT
         SUM(CASE WHEN a.status IN ('Present', 'WFH') THEN 1 WHEN a.status = 'Half Day' THEN 0.5 ELSE 0 END) AS credit,
         SUM(CASE WHEN a.status IN ('Present', 'WFH', 'Half Day', 'Absent') THEN 1 ELSE 0 END) AS base
       FROM attendance a JOIN employees e ON e.id = a.employee_id
       WHERE a.date BETWEEN ? AND ? AND (e.status != 'Resigned' OR e.exit_date >= a.date)`
    )
    .get(start, end);
  const attendanceRate =
    rateRow.base > 0 ? Math.round((Number(rateRow.credit) / Number(rateRow.base)) * 100) : null;

  // Today's attendance exceptions
  const activeToday = db
    .prepare(
      `SELECT e.id, e.first_name, e.last_name, d.code AS department_code
       FROM employees e LEFT JOIN departments d ON d.id = e.department_id
       WHERE (e.status != 'Resigned' OR e.exit_date >= ?) ORDER BY e.first_name, e.last_name`
    )
    .all(today);
  const todayRecords = db
    .prepare('SELECT employee_id, status, check_in FROM attendance WHERE date = ?')
    .all(today);
  const recordMap = new Map(todayRecords.map((r) => [r.employee_id, r]));
  const exceptionCounts = { notMarked: 0, absent: 0, onLeave: 0, late: 0 };
  const priority = { 'Not marked': 0, Absent: 1, 'On leave': 2, Late: 3 };
  const exceptions = [];
  // Nobody is expected in on a weekend or holiday, so a missing mark is not an exception.
  const workingToday = isWorkingDay(today);
  for (const emp of activeToday) {
    const rec = recordMap.get(emp.id);
    let type = null;
    if (!rec) {
      if (!workingToday) continue;
      type = 'Not marked';
      exceptionCounts.notMarked += 1;
    } else if (rec.status === 'Absent') {
      type = 'Absent';
      exceptionCounts.absent += 1;
    } else if (rec.status === 'Leave') {
      type = 'On leave';
      exceptionCounts.onLeave += 1;
    } else if (isLateOn(today, rec.check_in)) {
      type = 'Late';
      exceptionCounts.late += 1;
    }
    if (type) {
      exceptions.push({
        employee_id: emp.id,
        first_name: emp.first_name,
        last_name: emp.last_name,
        department_code: emp.department_code,
        type,
        check_in: rec?.check_in ?? null
      });
    }
  }
  exceptions.sort((a, b) => priority[a.type] - priority[b.type] || a.first_name.localeCompare(b.first_name));

  res.json({
    role: 'manager',
    today,
    workingDay: workingToday,
    month,
    period: { start, end },
    overview: {
      activeEmployees,
      departments,
      workingToday: attendanceToday.Present + attendanceToday.WFH + attendanceToday['Half Day'],
      attendanceToday,
      onLeaveToday,
      pendingLeaves: pendingLeavesCount,
      attendanceRate
    },
    departmentDistribution,
    attendanceTrend,
    headcountTrend,
    payrollTrend,
    pendingLeaves,
    recentJoiners,
    exceptions: exceptions.slice(0, 12),
    exceptionCounts,
    payroll: {
      month,
      generated: Number(payrollRow.generated),
      paid: Number(payrollRow.paid ?? 0),
      processed: Number(payrollRow.processed ?? 0),
      draft: Number(payrollRow.draft ?? 0),
      netTotal: round2(payrollRow.net_total),
      basicTotal: round2(payrollRow.basic_total),
      allowancesTotal: round2(payrollRow.allowances_total),
      deductionsTotal: round2(payrollRow.deductions_total)
    }
  });
}

function employeeDashboard(req, res) {
  const today = todayStr();
  const month = monthOf(today);
  const { start, end } = monthBounds(month);
  const employeeId = req.user.employeeId;

  if (!employeeId) {
    return res.json({ role: 'employee', today, month, personal: null });
  }

  const employee = db
    .prepare(
      `SELECT e.id, e.employee_code, e.first_name, e.last_name, e.designation, e.status,
              e.email, e.joining_date, e.employment_type, e.photo, d.name AS department_name,
              d.code AS department_code
       FROM employees e LEFT JOIN departments d ON d.id = e.department_id
       WHERE e.id = ?`
    )
    .get(employeeId);
  if (!employee) {
    return res.json({ role: 'employee', today, month, personal: null });
  }

  const todayRecordRaw =
    db.prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?').get(employeeId, today) ?? null;
  const todayRecord = enrichAttendanceRecord(todayRecordRaw);

  const monthAttendance = { Present: 0, WFH: 0, 'Half Day': 0, Leave: 0, Absent: 0 };
  const monthRows = db
    .prepare(
      'SELECT status, COUNT(*) AS c FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ? GROUP BY status'
    )
    .all(employeeId, start, end);
  for (const row of monthRows) monthAttendance[row.status] = Number(row.c);

  const balances = getLeaveBalances(employeeId, today.slice(0, 4));

  const pendingLeaves = db
    .prepare("SELECT COUNT(*) AS c FROM leave_requests WHERE employee_id = ? AND status = 'Pending'")
    .get(employeeId).c;

  const upcomingLeave =
    db
      .prepare(
        `SELECT * FROM leave_requests
         WHERE employee_id = ? AND status = 'Approved' AND end_date >= ?
         ORDER BY start_date ASC LIMIT 1`
      )
      .get(employeeId, today) ?? null;

  const recentLeaves = db
    .prepare('SELECT * FROM leave_requests WHERE employee_id = ? ORDER BY created_at DESC, id DESC LIMIT 3')
    .all(employeeId);

  const payslips = db
    .prepare("SELECT * FROM payroll WHERE employee_id = ? AND status != 'Draft' ORDER BY month DESC LIMIT 3")
    .all(employeeId);

  const onboardingData = getOnboardingWithTasks(employeeId);

  res.json({
    role: 'employee',
    today,
    month,
    personal: {
      employee,
      todayRecord,
      monthAttendance,
      balances,
      pendingLeaves,
      upcomingLeave,
      recentLeaves,
      latestPayroll: payslips[0] ?? null,
      payslips,
      onboarding: onboardingData.onboarding,
      onboardingTasks: onboardingData.tasks
    }
  });
}

router.get('/', (req, res) => {
  if (req.user.role === 'employee') return employeeDashboard(req, res);
  return managerDashboard(res);
});

export default router;
