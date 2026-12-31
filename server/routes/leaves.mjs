import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, requireRole, isSoleActiveOwner } from '../auth.mjs';
import { approvalNote, getLeaveBalances, leaveDaysByYear, leaveShortage } from '../leave-utils.mjs';
import {
  countWorkdaysWithHolidays,
  isWorkingDay,
  workingDaysInRange
} from '../calendar.mjs';
import {
  LEAVE_TYPES,
  LEAVE_YEAR_WINDOW,
  MAX_LEAVE_RANGE_DAYS,
  calendarDaysInclusive,
  isDateStr,
  nowStamp,
  str,
  todayStr,
  isEmployedOn
} from '../util.mjs';
import { logAudit } from '../audit.mjs';
import { managerUserIds, notifyUsers, userForEmployee } from '../notify.mjs';

const router = Router();
router.use(authRequired);

const LEAVE_STATUSES = ['Pending', 'Approved', 'Rejected', 'Cancelled'];

/**
 * Nobody decides on their own leave except a sole active company owner (Q9), and HR/administrator
 * leave needs a company owner (Q1). `action` is 'review' or 'cancel'. Returns an error or null.
 */
function leaveDecisionError(user, leave, action) {
  if (user.employeeId != null && user.employeeId === leave.employee_id && !isSoleActiveOwner(user)) {
    return `You cannot ${action} your own ${action === 'review' ? 'leave request' : 'approved leave'}.`;
  }
  const target = db.prepare('SELECT role FROM users WHERE employee_id = ?').get(leave.employee_id);
  if (target && ['admin', 'hr'].includes(target.role) && !user.isOwner) {
    return action === 'review'
      ? 'Leave requests for HR and administrators can only be reviewed by a company owner.'
      : 'Approved leave for HR and administrators can only be cancelled by a company owner.';
  }
  return null;
}

router.get('/', (req, res) => {
  let scopeEmployeeId = null;
  if (req.user.role === 'employee') {
    if (!req.user.employeeId) return res.json({ items: [] });
    scopeEmployeeId = req.user.employeeId;
  } else if (req.query.employeeId) {
    scopeEmployeeId = Number(req.query.employeeId);
  }
  const status = str(req.query.status);

  let sql = `
    SELECT l.*, e.first_name, e.last_name, e.employee_code, e.designation, e.photo IS NOT NULL AS has_photo,
           d.name AS department_name, d.code AS department_code, u.name AS reviewed_by_name,
           (SELECT tu.role FROM users tu WHERE tu.employee_id = l.employee_id LIMIT 1) AS employee_portal_role
    FROM leave_requests l
    JOIN employees e ON e.id = l.employee_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN users u ON u.id = l.reviewed_by
    WHERE 1 = 1`;
  const params = [];
  if (scopeEmployeeId) {
    sql += ' AND l.employee_id = ?';
    params.push(scopeEmployeeId);
  }
  if (status && LEAVE_STATUSES.includes(status)) {
    sql += ' AND l.status = ?';
    params.push(status);
  }
  sql += ' ORDER BY l.created_at DESC, l.id DESC';

  const items = db.prepare(sql).all(...params);
  for (const item of items) item.days_by_year = leaveDaysByYear(item);
  res.json({ items });
});

router.get('/balance', (req, res) => {
  const year = /^\d{4}$/.test(String(req.query.year)) ? String(req.query.year) : todayStr().slice(0, 4);
  let employeeId;
  if (req.user.role === 'employee') {
    employeeId = req.user.employeeId;
  } else {
    employeeId = req.query.employeeId ? Number(req.query.employeeId) : null;
  }
  if (!employeeId) {
    return res.status(400).json({ error: 'Select an employee to view leave balances.' });
  }
  res.json({ year, employeeId, balances: getLeaveBalances(employeeId, year) });
});

router.post('/', (req, res) => {
  const body = req.body ?? {};
  const actingManager = req.user.role !== 'employee';
  let employeeId = req.user.employeeId;

  if (actingManager && body.employee_id) {
    employeeId = Number(body.employee_id);
  }
  if (actingManager && !employeeId) {
    return res.status(400).json({ error: 'Select the employee this leave request is for.' });
  }
  if (!employeeId) {
    return res
      .status(400)
      .json({ error: 'Your portal account is not linked to an employee profile, so leave cannot be applied for.' });
  }

  const employee = db
    .prepare('SELECT id, first_name, last_name, status, exit_date FROM employees WHERE id = ?')
    .get(employeeId);
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });
  if (!isEmployedOn(employee)) {
    return res.status(400).json({ error: 'Leave cannot be applied for an employee whose employment has ended.' });
  }

  const leaveType = str(body.leave_type);
  const startDate = str(body.start_date);
  const endDate = str(body.end_date);
  const reason = str(body.reason);
  const halfDay = body.half_day ? 1 : 0;

  if (!LEAVE_TYPES.includes(leaveType)) return res.status(400).json({ error: 'Choose a valid leave type.' });
  if (!isDateStr(startDate) || !isDateStr(endDate)) {
    return res.status(400).json({ error: 'Enter valid start and end dates.' });
  }
  if (employee.status === 'Resigned' && endDate > employee.exit_date) {
    return res.status(400).json({ error: `Leave cannot continue after the exit date (${employee.exit_date}).` });
  }
  if (startDate > endDate) return res.status(400).json({ error: 'End date cannot be before start date.' });
  if (!reason) return res.status(400).json({ error: 'Add a short reason for the leave.' });
  if (reason.length > 500) return res.status(400).json({ error: 'Reason must be under 500 characters.' });

  // Input limits are enforced BEFORE any day counting: counting iterates day by day, so a
  // far-future range (e.g. 2030-01-01 to 9999-12-31) would otherwise freeze the event loop.
  const currentYearNumber = Number(todayStr().slice(0, 4));
  const startYearNumber = Number(startDate.slice(0, 4));
  const endYearNumber = Number(endDate.slice(0, 4));
  if (
    Math.abs(startYearNumber - currentYearNumber) > LEAVE_YEAR_WINDOW ||
    Math.abs(endYearNumber - currentYearNumber) > LEAVE_YEAR_WINDOW
  ) {
    return res.status(400).json({
      error: `Leave dates must be within ${LEAVE_YEAR_WINDOW} years of the current year (${currentYearNumber}).`
    });
  }
  if (calendarDaysInclusive(startDate, endDate) > MAX_LEAVE_RANGE_DAYS) {
    return res.status(400).json({
      error: `A leave request cannot span more than ${MAX_LEAVE_RANGE_DAYS} calendar days.`
    });
  }

  let days;
  if (halfDay) {
    if (startDate !== endDate) {
      return res.status(400).json({ error: 'Half-day leave must start and end on the same date.' });
    }
    if (!isWorkingDay(startDate)) {
      return res.status(400).json({ error: 'Half-day leave cannot be taken on a weekend or holiday.' });
    }
    days = 0.5;
  } else {
    days = countWorkdaysWithHolidays(startDate, endDate);
    if (days <= 0) {
      return res.status(400).json({
        error: 'The selected dates contain no working days. Weekends and company holidays are not counted.'
      });
    }
  }

  const overlap = db
    .prepare(
      `SELECT id FROM leave_requests
       WHERE employee_id = ? AND status IN ('Pending', 'Approved')
         AND start_date <= ? AND end_date >= ?`
    )
    .get(employeeId, endDate, startDate);
  if (overlap) {
    return res
      .status(409)
      .json({ error: 'This employee already has a pending or approved leave request overlapping these dates.' });
  }

  // Q8: each year's days count against that year's balance.
  const split = leaveDaysByYear({ start_date: startDate, end_date: endDate, days });
  const shortage = leaveShortage(employeeId, leaveType, split);
  if (shortage) {
    const { year, available, needed } = shortage;
    const count = (n) => `${n} day${n === 0.5 || n === 1 ? '' : 's'}`;
    const name = leaveType.toLowerCase();
    const hint = leaveType === 'Comp Off' ? ' A comp off is earned by working on a day off or holiday; HR can add one.' : '';
    return res.status(400).json({
      error:
        needed > 0
          ? `Not enough ${name} leave${Object.keys(split).length > 1 ? ` in ${year}` : ''}. ${count(available)} available, ${count(needed)} requested.${hint}`
          : `Not enough ${name} leave: these days were carried forward and are already used in ${year}.`
    });
  }

  const result = db
    .prepare(
      `INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days, reason, half_day, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(employeeId, leaveType, startDate, endDate, days, reason, halfDay, nowStamp());

  const item = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(Number(result.lastInsertRowid));
  const dateLabel = startDate === endDate ? startDate : `${startDate} to ${endDate}`;
  logAudit(
    req,
    'applied leave',
    'Leave',
    item.id,
    `${employee.first_name} ${employee.last_name} · ${leaveType}${halfDay ? ' (half day)' : ''} · ${dateLabel} · ${days} day(s)`
  );
  notifyUsers(managerUserIds(), {
    title: 'New leave request',
    body: `${employee.first_name} ${employee.last_name} applied for ${leaveType.toLowerCase()} leave${halfDay ? ' (half day)' : ''} on ${dateLabel}.`,
    type: 'leave',
    link: '/leave?status=Pending'
  });

  res.status(201).json({ item });
});

// ---------- Corrections to a balance: leave taken before the portal, or a comp off HR grants ----------

function adjustmentError(user, employeeId) {
  if (user.employeeId != null && user.employeeId === employeeId && !isSoleActiveOwner(user)) {
    return 'You cannot change your own leave balance.';
  }
  const target = db.prepare('SELECT role FROM users WHERE employee_id = ?').get(employeeId);
  if (target && ['admin', 'hr'].includes(target.role) && !user.isOwner) {
    return 'Leave balances of HR and administrators can only be changed by a company owner.';
  }
  return null;
}

router.get('/adjustments', requireRole('admin', 'hr'), (req, res) => {
  const items = db
    .prepare('SELECT * FROM leave_adjustments WHERE employee_id = ? ORDER BY year DESC, id DESC')
    .all(Number(req.query.employeeId) || 0);
  res.json({ items });
});

router.post('/adjustments', requireRole('admin', 'hr'), (req, res) => {
  const body = req.body ?? {};
  const employee = db.prepare('SELECT id, first_name, last_name FROM employees WHERE id = ?').get(Number(body.employee_id) || 0);
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });
  const denied = adjustmentError(req.user, employee.id);
  if (denied) return res.status(403).json({ error: denied });

  const type = str(body.leave_type);
  const year = Number(body.year);
  const days = Number(body.days);
  const reason = str(body.reason).slice(0, 300);
  if (!LEAVE_TYPES.includes(type) || type === 'Unpaid') return res.status(400).json({ error: 'Choose a leave type with a balance.' });
  if (!Number.isInteger(year) || Math.abs(year - Number(todayStr().slice(0, 4))) > 1) {
    return res.status(400).json({ error: 'Choose last year, this year or next year.' });
  }
  if (!Number.isFinite(days) || days === 0 || Math.abs(days) > 365 || (days * 2) % 1 !== 0) {
    return res.status(400).json({ error: 'Enter the days to add, or a minus number to take away, in whole or half days.' });
  }
  if (!reason) return res.status(400).json({ error: 'Add a short reason.' });

  const result = db
    .prepare(
      `INSERT INTO leave_adjustments (employee_id, year, leave_type, days, reason, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(employee.id, year, type, days, reason, req.user.name, nowStamp());
  const label = `${days > 0 ? '+' : ''}${days} ${type} · ${year}`;
  logAudit(req, 'changed leave balance', 'Leave', Number(result.lastInsertRowid), `${employee.first_name} ${employee.last_name} · ${label} · ${reason}`);
  notifyUsers([userForEmployee(employee.id)], {
    title: 'Leave balance changed',
    body: `${label}. ${reason}`,
    type: 'leave',
    link: '/leave'
  });
  res.status(201).json({ balances: getLeaveBalances(employee.id, todayStr().slice(0, 4)) });
});

router.delete('/adjustments/:id', requireRole('admin', 'hr'), (req, res) => {
  const row = db
    .prepare(
      `SELECT a.*, e.first_name, e.last_name FROM leave_adjustments a
       JOIN employees e ON e.id = a.employee_id WHERE a.id = ?`
    )
    .get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Balance change not found.' });
  const denied = adjustmentError(req.user, row.employee_id);
  if (denied) return res.status(403).json({ error: denied });
  db.prepare('DELETE FROM leave_adjustments WHERE id = ?').run(row.id);
  logAudit(req, 'removed leave balance change', 'Leave', row.id, `${row.first_name} ${row.last_name} · ${row.days} ${row.leave_type} · ${row.year}`);
  res.json({ message: 'Balance change removed.' });
});

router.patch('/:id/review', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const body = req.body ?? {};
  const status = str(body.status);
  const reviewNote = str(body.review_note).slice(0, 500);

  if (!['Approved', 'Rejected'].includes(status)) {
    return res.status(400).json({ error: 'Review decision must be Approved or Rejected.' });
  }

  const leave = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!leave) return res.status(404).json({ error: 'Leave request not found.' });

  const denied = leaveDecisionError(req.user, leave, 'review');
  if (denied) return res.status(403).json({ error: denied });

  if (leave.status !== 'Pending') {
    return res.status(409).json({ error: 'This request has already been reviewed.' });
  }

  const employee = db
    .prepare('SELECT first_name, last_name, status, exit_date FROM employees WHERE id = ?')
    .get(leave.employee_id);

  if (status === 'Approved') {
    if (employee.status === 'Resigned' && leave.end_date > employee.exit_date) {
      return res.status(400).json({
        error: `This leave runs past the employee's exit date (${employee.exit_date}). Reject it, or ask for new dates.`
      });
    }
    if (Number(leave.days) <= 0) {
      return res.status(400).json({ error: 'These dates are now company holidays, so no leave is needed. Reject the request.' });
    }
    for (const [year, needed] of Object.entries(leaveDaysByYear(leave))) {
      const { entitlement, used } = getLeaveBalances(leave.employee_id, year).find((b) => b.type === leave.leave_type);
      if (entitlement !== null && used + needed > entitlement) {
        return res.status(400).json({
          error: `Approving this request would exceed the employee's ${leave.leave_type.toLowerCase()} leave balance for ${year}.${leave.leave_type === 'Comp Off' ? ' Add the comp off they earned on their employee page first.' : ''}`
        });
      }
    }
  }

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE leave_requests
       SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?
       WHERE id = ?`
    ).run(status, req.user.id, nowStamp(), reviewNote, id);

    if (status === 'Approved') {
      const upsert = db.prepare(
        // Any check-in and check-out times already recorded for the day are kept.
        `INSERT INTO attendance (employee_id, date, status, notes) VALUES (?, ?, ?, ?)
         ON CONFLICT (employee_id, date) DO UPDATE SET status = excluded.status, notes = excluded.notes`
      );
      const dates = leave.half_day
        ? isWorkingDay(leave.start_date)
          ? [leave.start_date]
          : []
        : workingDaysInRange(leave.start_date, leave.end_date);
      const attStatus = leave.half_day ? 'Half Day' : 'Leave';
      const note = approvalNote(leave);
      for (const dateStr of dates) {
        upsert.run(leave.employee_id, dateStr, attStatus, note);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const dateLabel =
    leave.start_date === leave.end_date ? leave.start_date : `${leave.start_date} to ${leave.end_date}`;
  logAudit(
    req,
    `${status === 'Approved' ? 'approved' : 'rejected'} leave`,
    'Leave',
    leave.id,
    `${employee.first_name} ${employee.last_name} · ${leave.leave_type}${leave.half_day ? ' (half day)' : ''} · ${dateLabel}${reviewNote ? ` · ${reviewNote}` : ''}`
  );

  const employeeUserId = userForEmployee(leave.employee_id);
  if (employeeUserId) {
    notifyUsers([employeeUserId], {
      title: `Leave ${status.toLowerCase()}`,
      body: `Your ${leave.leave_type.toLowerCase()} leave${leave.half_day ? ' (half day)' : ''} for ${dateLabel} was ${status.toLowerCase()}.${reviewNote ? ` Note: ${reviewNote}` : ''}`,
      type: 'leave',
      link: '/leave'
    });
  }

  const updated = db
    .prepare(
      `SELECT l.*, e.first_name, e.last_name, e.employee_code, d.name AS department_name,
              d.code AS department_code, u.name AS reviewed_by_name
       FROM leave_requests l JOIN employees e ON e.id = l.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN users u ON u.id = l.reviewed_by WHERE l.id = ?`
    )
    .get(id);
  res.json({ item: updated });
});

router.patch('/:id/cancel', (req, res) => {
  const id = Number(req.params.id);
  const leave = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!leave) return res.status(404).json({ error: 'Leave request not found.' });

  if (req.user.role === 'employee' && req.user.employeeId !== leave.employee_id) {
    return res.status(403).json({ error: 'You can only cancel your own leave requests.' });
  }
  const wasApproved = leave.status === 'Approved';
  if (!wasApproved && leave.status !== 'Pending') {
    return res.status(409).json({ error: 'Only pending or approved requests can be cancelled.' });
  }
  // Q7: approved leave can be cancelled by HR or an administrator, before it starts.
  if (wasApproved) {
    if (req.user.role === 'employee') {
      return res.status(409).json({ error: 'Approved leave can only be cancelled by HR. Ask HR to cancel it.' });
    }
    const denied = leaveDecisionError(req.user, leave, 'cancel');
    if (denied) return res.status(403).json({ error: denied });
    if (leave.start_date <= todayStr()) {
      return res.status(409).json({ error: 'Leave that has already started cannot be cancelled.' });
    }
  }

  db.exec('BEGIN');
  try {
    db.prepare("UPDATE leave_requests SET status = 'Cancelled' WHERE id = ?").run(id);
    if (wasApproved) {
      db.prepare(
        `DELETE FROM attendance
         WHERE employee_id = ? AND date BETWEEN ? AND ? AND status = ? AND notes = ? AND check_in IS NULL`
      ).run(leave.employee_id, leave.start_date, leave.end_date, leave.half_day ? 'Half Day' : 'Leave', approvalNote(leave));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const dateLabel =
    leave.start_date === leave.end_date ? leave.start_date : `${leave.start_date} to ${leave.end_date}`;
  logAudit(req, wasApproved ? 'cancelled approved leave' : 'cancelled leave', 'Leave', id, `${leave.leave_type} leave · ${dateLabel}`);

  let warning = null;
  if (wasApproved) {
    const userId = userForEmployee(leave.employee_id);
    if (userId && userId !== req.user.id) {
      notifyUsers([userId], {
        title: 'Leave cancelled',
        body: `Your approved ${leave.leave_type.toLowerCase()} leave for ${dateLabel} was cancelled.`,
        type: 'leave',
        link: '/leave'
      });
    }
    // A paid or locked payslip keeps its deduction, so someone has to pay it back.
    if (leave.leave_type === 'Unpaid') {
      const months = db
        .prepare(
          `SELECT p.month FROM payroll p
           WHERE p.employee_id = ? AND p.month BETWEEN ? AND ? AND p.unpaid_days > 0
             AND (p.status = 'Paid' OR EXISTS (SELECT 1 FROM payroll_locks l WHERE l.month = p.month AND l.locked = 1))
           ORDER BY p.month`
        )
        .all(leave.employee_id, leave.start_date.slice(0, 7), leave.end_date.slice(0, 7))
        .map((row) => row.month);
      if (months.length > 0) {
        warning = `Pay was already deducted in the paid or locked payslip for ${months.join(' and ')}. Pay it back as arrears.`;
      }
    }
  }

  const item = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  res.json({ item, warning });
});

export default router;
