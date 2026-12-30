import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, requireRole } from '../auth.mjs';
import {
  ATTENDANCE_STATUSES,
  LATE_AFTER,
  OVERTIME_AFTER,
  enrichAttendanceRecord,
  isDateStr,
  isMonthStr,
  isTimeStr,
  monthBounds,
  monthOf,
  str,
  timeNow,
  todayStr,
  isEmployedOn
} from '../util.mjs';
import { logAudit } from '../audit.mjs';

const router = Router();
router.use(authRequired);

const STATUS_KEYS = ['Present', 'WFH', 'Half Day', 'Leave', 'Absent'];
const OVERTIME_CUTOFF_MINUTES = 18 * 60 + 30;

function resolveScope(req, res) {
  if (req.user.role === 'employee') {
    if (!req.user.employeeId) {
      res.status(400).json({ error: 'Your portal account is not linked to an employee profile.' });
      return { blocked: true };
    }
    return { employeeId: req.user.employeeId };
  }
  const employeeId = req.query.employeeId ? Number(req.query.employeeId) : null;
  return { employeeId };
}

function monthFromQuery(req) {
  return isMonthStr(req.query.month) ? req.query.month : monthOf(todayStr());
}

router.get('/', (req, res) => {
  const scope = resolveScope(req, res);
  if (scope.blocked) return;
  const month = monthFromQuery(req);
  const { start, end } = monthBounds(month);

  let sql = `SELECT a.*, e.first_name, e.last_name, e.employee_code
    FROM attendance a JOIN employees e ON e.id = a.employee_id
    WHERE a.date BETWEEN ? AND ?`;
  const params = [start, end];
  if (scope.employeeId) {
    sql += ' AND a.employee_id = ?';
    params.push(scope.employeeId);
  }
  sql += ' ORDER BY a.employee_id, a.date';

  const records = db.prepare(sql).all(...params).map(enrichAttendanceRecord);
  res.json({ month, start, end, records });
});

router.get('/summary', (req, res) => {
  const scope = resolveScope(req, res);
  if (scope.blocked) return;
  const month = monthFromQuery(req);
  const { start, end } = monthBounds(month);

  let sql = `SELECT a.employee_id,
      SUM(CASE WHEN a.status = 'Present' THEN 1 ELSE 0 END) AS present,
      SUM(CASE WHEN a.status = 'WFH' THEN 1 ELSE 0 END) AS wfh,
      SUM(CASE WHEN a.status = 'Half Day' THEN 1 ELSE 0 END) AS half_day,
      SUM(CASE WHEN a.status = 'Leave' THEN 1 ELSE 0 END) AS leave,
      SUM(CASE WHEN a.status = 'Absent' THEN 1 ELSE 0 END) AS absent,
      SUM(CASE WHEN a.check_in IS NOT NULL AND a.check_in > '${LATE_AFTER}' THEN 1 ELSE 0 END) AS late_count,
      SUM(CASE WHEN a.check_out IS NOT NULL AND a.check_out > '${OVERTIME_AFTER}'
          THEN (CAST(substr(a.check_out, 1, 2) AS INTEGER) * 60 + CAST(substr(a.check_out, 4, 2) AS INTEGER)) - ${OVERTIME_CUTOFF_MINUTES}
          ELSE 0 END) AS overtime_minutes,
      COUNT(*) AS marked
    FROM attendance a WHERE a.date BETWEEN ? AND ?`;
  const params = [start, end];
  if (scope.employeeId) {
    sql += ' AND a.employee_id = ?';
    params.push(scope.employeeId);
  }
  sql += ' GROUP BY a.employee_id';

  const rows = db
    .prepare(sql)
    .all(...params)
    .map((r) => ({
      employee_id: r.employee_id,
      present: Number(r.present),
      wfh: Number(r.wfh),
      half_day: Number(r.half_day),
      leave: Number(r.leave),
      absent: Number(r.absent),
      late_count: Number(r.late_count),
      overtime_minutes: Number(r.overtime_minutes),
      marked: Number(r.marked)
    }));

  res.json({ month, summary: rows, statuses: STATUS_KEYS });
});

router.get('/today', (req, res) => {
  if (!req.user.employeeId) {
    return res.status(400).json({ error: 'Your portal account is not linked to an employee profile.' });
  }
  const date = todayStr();
  const record =
    db
      .prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?')
      .get(req.user.employeeId, date) ?? null;
  res.json({ date, record: enrichAttendanceRecord(record) });
});

router.post('/check-in', (req, res) => {
  const employeeId = req.user.employeeId;
  if (!employeeId) {
    return res.status(400).json({ error: 'Your portal account is not linked to an employee profile.' });
  }
  const today = todayStr();

  const employee = db.prepare('SELECT status, exit_date FROM employees WHERE id = ?').get(employeeId);
  if (!employee) return res.status(400).json({ error: 'Your employee profile could not be found.' });
  if (!isEmployedOn(employee, today)) {
    return res.status(400).json({ error: 'Your employment has ended. Check-in is only available up to and including your exit date.' });
  }

  const onLeave = db
    .prepare(
      "SELECT half_day FROM leave_requests WHERE employee_id = ? AND status = 'Approved' AND start_date <= ? AND end_date >= ? ORDER BY half_day LIMIT 1"
    )
    .get(employeeId, today, today);
  if (onLeave && !onLeave.half_day) {
    return res.status(400).json({ error: 'You are on approved leave today.' });
  }

  const existing = db
    .prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?')
    .get(employeeId, today);
  if (existing?.check_in) {
    return res.status(409).json({ error: 'You have already checked in today.' });
  }

  const now = timeNow();
  db.prepare(
    `INSERT INTO attendance (employee_id, date, status, check_in)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (employee_id, date) DO UPDATE SET
       status = CASE WHEN attendance.status IN ('WFH', 'Half Day') THEN attendance.status ELSE excluded.status END,
       check_in = excluded.check_in`
  ).run(employeeId, today, onLeave ? 'Half Day' : 'Present', now);

  const record = db
    .prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?')
    .get(employeeId, today);
  logAudit(req, 'checked in', 'Attendance', employeeId, `${today} at ${now}`);
  res.json({ date: today, record: enrichAttendanceRecord(record) });
});

router.post('/check-out', (req, res) => {
  const employeeId = req.user.employeeId;
  if (!employeeId) {
    return res.status(400).json({ error: 'Your portal account is not linked to an employee profile.' });
  }
  const today = todayStr();
  const existing = db
    .prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?')
    .get(employeeId, today);

  if (!existing || !existing.check_in) {
    return res.status(400).json({ error: 'Check in before checking out.' });
  }
  if (existing.check_out) {
    return res.status(409).json({ error: 'You have already checked out today.' });
  }

  const now = timeNow();
  db.prepare('UPDATE attendance SET check_out = ? WHERE id = ?').run(now, existing.id);
  const record = db.prepare('SELECT * FROM attendance WHERE id = ?').get(existing.id);
  logAudit(req, 'checked out', 'Attendance', employeeId, `${today} at ${now}`);
  res.json({ date: today, record: enrichAttendanceRecord(record) });
});

router.post('/mark', requireRole('admin', 'hr'), (req, res) => {
  const body = req.body ?? {};
  const employeeId = Number(body.employee_id);
  const date = str(body.date);
  const status = str(body.status);
  const checkIn = body.check_in ? str(body.check_in) : null;
  const checkOut = body.check_out ? str(body.check_out) : null;
  const notes = str(body.notes);

  if (!employeeId) return res.status(400).json({ error: 'Employee is required.' });
  const employee = db.prepare('SELECT id, first_name, last_name, status, joining_date, exit_date FROM employees WHERE id = ?').get(employeeId);
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });
  if (!isDateStr(date)) return res.status(400).json({ error: 'Date is not valid.' });
  if (!ATTENDANCE_STATUSES.includes(status)) return res.status(400).json({ error: 'Attendance status is invalid.' });
  if (checkIn && !isTimeStr(checkIn)) return res.status(400).json({ error: 'Check-in time must be in HH:MM format.' });
  if (checkOut && !isTimeStr(checkOut)) return res.status(400).json({ error: 'Check-out time must be in HH:MM format.' });
  if (date > todayStr()) {
    return res.status(400).json({ error: 'Attendance cannot be marked for a future date. Use leave for planned absence.' });
  }
  if (date < employee.joining_date) {
    return res.status(400).json({ error: `This employee joined on ${employee.joining_date}, after that date.` });
  }
  if (!isEmployedOn(employee, date)) {
    return res.status(400).json({ error: `This employee left on ${employee.exit_date}, before that date.` });
  }
  if (checkIn && checkOut && checkOut < checkIn) {
    return res.status(400).json({ error: 'Check-out time cannot be before the check-in time.' });
  }

  db.prepare(
    `INSERT INTO attendance (employee_id, date, status, check_in, check_out, notes)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (employee_id, date) DO UPDATE SET
       status = excluded.status,
       check_in = excluded.check_in,
       check_out = excluded.check_out,
       notes = excluded.notes`
  ).run(employeeId, date, status, checkIn, checkOut, notes);

  const record = db
    .prepare(
      `SELECT a.*, e.first_name, e.last_name, e.employee_code
       FROM attendance a JOIN employees e ON e.id = a.employee_id
       WHERE a.employee_id = ? AND a.date = ?`
    )
    .get(employeeId, date);
  logAudit(
    req,
    'marked attendance',
    'Attendance',
    employeeId,
    `${employee.first_name} ${employee.last_name} · ${date} · ${status}${checkIn ? ` · in ${checkIn}` : ''}${checkOut ? ` · out ${checkOut}` : ''}`
  );
  res.json({ record: enrichAttendanceRecord(record) });
});

router.delete('/:id', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db
    .prepare(
      `SELECT a.*, e.first_name, e.last_name FROM attendance a JOIN employees e ON e.id = a.employee_id WHERE a.id = ?`
    )
    .get(id);
  if (!existing) return res.status(404).json({ error: 'Attendance record not found.' });
  db.prepare('DELETE FROM attendance WHERE id = ?').run(id);
  logAudit(
    req,
    'cleared attendance',
    'Attendance',
    existing.employee_id,
    `${existing.first_name} ${existing.last_name} · ${existing.date} (${existing.status})`
  );
  res.json({ message: 'Attendance entry cleared.' });
});

export default router;
