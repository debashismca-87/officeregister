import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, requireRole } from '../auth.mjs';
import {
  ATTENDANCE_STATUSES,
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
import { enrichAttendanceRecord } from '../settings.mjs';

const router = Router();
router.use(authRequired);

const SUMMARY_KEYS = { Present: 'present', WFH: 'wfh', 'Half Day': 'half_day', Leave: 'leave', Absent: 'absent' };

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

  let sql = 'SELECT employee_id, date, status, check_in, check_out FROM attendance WHERE date BETWEEN ? AND ?';
  const params = [start, end];
  if (scope.employeeId) {
    sql += ' AND employee_id = ?';
    params.push(scope.employeeId);
  }

  // Counted here and not in SQL: the late and overtime times can change part-way through a month.
  const byEmployee = new Map();
  for (const record of db.prepare(`${sql} ORDER BY employee_id`).all(...params).map(enrichAttendanceRecord)) {
    if (!byEmployee.has(record.employee_id)) {
      byEmployee.set(record.employee_id, {
        employee_id: record.employee_id,
        present: 0, wfh: 0, half_day: 0, leave: 0, absent: 0, late_count: 0, overtime_minutes: 0, marked: 0
      });
    }
    const row = byEmployee.get(record.employee_id);
    row[SUMMARY_KEYS[record.status]] += 1;
    row.late_count += record.late ? 1 : 0;
    row.overtime_minutes += record.overtime_minutes;
    row.marked += 1;
  }

  res.json({ month, summary: [...byEmployee.values()], statuses: Object.keys(SUMMARY_KEYS) });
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
