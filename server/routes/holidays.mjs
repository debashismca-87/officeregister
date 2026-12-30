import express, { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, requireRole } from '../auth.mjs';
import { HOLIDAY_TYPES, isDateStr, str } from '../util.mjs';
import { logAudit } from '../audit.mjs';
import { syncLeaveWithHoliday } from '../leave-utils.mjs';

const router = Router();
router.use(authRequired);

/** Saves a holiday change and updates the leave across the dates it touches, all or nothing. */
function changeHolidays(dates, save) {
  db.exec('BEGIN');
  try {
    const result = save();
    let leaveUpdated = 0;
    for (const date of new Set(dates)) leaveUpdated += syncLeaveWithHoliday(date);
    db.exec('COMMIT');
    return { result, leaveUpdated };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

router.get('/', (req, res) => {
  const holidays = db.prepare('SELECT * FROM holidays ORDER BY date ASC').all();
  res.json({ holidays });
});

router.post('/', requireRole('admin', 'hr'), (req, res) => {
  const body = req.body ?? {};
  const date = str(body.date);
  const name = str(body.name).slice(0, 120);
  const type = HOLIDAY_TYPES.includes(str(body.type)) ? str(body.type) : 'Public Holiday';

  if (!isDateStr(date)) return res.status(400).json({ error: 'Pick a valid holiday date.' });
  if (!name) return res.status(400).json({ error: 'Holiday name is required.' });

  const dup = db.prepare('SELECT id FROM holidays WHERE date = ?').get(date);
  if (dup) return res.status(409).json({ error: 'A holiday already exists on that date.' });

  const { result, leaveUpdated } = changeHolidays([date], () =>
    db.prepare('INSERT INTO holidays (date, name, type) VALUES (?, ?, ?)').run(date, name, type)
  );
  const holiday = db.prepare('SELECT * FROM holidays WHERE id = ?').get(Number(result.lastInsertRowid));
  logAudit(req, 'created holiday', 'Holiday', holiday.id, `${name} on ${date}`);
  res.status(201).json({ holiday, leave_updated: leaveUpdated });
});

router.put('/:id', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM holidays WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Holiday not found.' });

  const body = req.body ?? {};
  const date = str(body.date);
  const name = str(body.name).slice(0, 120);
  const type = HOLIDAY_TYPES.includes(str(body.type)) ? str(body.type) : 'Public Holiday';
  if (!isDateStr(date)) return res.status(400).json({ error: 'Pick a valid holiday date.' });
  if (!name) return res.status(400).json({ error: 'Holiday name is required.' });

  const dup = db.prepare('SELECT id FROM holidays WHERE date = ? AND id != ?').get(date, id);
  if (dup) return res.status(409).json({ error: 'Another holiday already exists on that date.' });

  const { leaveUpdated } = changeHolidays([existing.date, date], () =>
    db.prepare('UPDATE holidays SET date = ?, name = ?, type = ? WHERE id = ?').run(date, name, type, id)
  );
  const holiday = db.prepare('SELECT * FROM holidays WHERE id = ?').get(id);
  logAudit(req, 'updated holiday', 'Holiday', id, `${name} on ${date}`);
  res.json({ holiday, leave_updated: leaveUpdated });
});

router.delete('/:id', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM holidays WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Holiday not found.' });
  const { leaveUpdated } = changeHolidays([existing.date], () =>
    db.prepare('DELETE FROM holidays WHERE id = ?').run(id)
  );
  logAudit(req, 'deleted holiday', 'Holiday', id, `${existing.name} on ${existing.date}`);
  res.json({ message: 'Holiday deleted.', leave_updated: leaveUpdated });
});

router.post('/import', requireRole('admin', 'hr'), express.json({ limit: '10mb' }), (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rows.length === 0) return res.status(400).json({ error: 'The CSV file has no data rows.' });
  if (rows.length > 500) return res.status(400).json({ error: 'Import at most 500 holidays per file.' });

  const existing = new Set(db.prepare('SELECT date FROM holidays').all().map((r) => r.date));
  const errors = [];
  const valid = [];
  rows.forEach((raw, index) => {
    const rowNumber = index + 2;
    if (!raw || typeof raw !== 'object') {
      errors.push({ row: rowNumber, message: 'Row is empty or unreadable.' });
      return;
    }
    const date = str(raw.date || raw.holiday_date);
    const name = str(raw.name || raw.holiday || raw.title).slice(0, 120);
    const type = HOLIDAY_TYPES.includes(str(raw.type)) ? str(raw.type) : 'Public Holiday';
    if (!isDateStr(date)) {
      errors.push({ row: rowNumber, message: `"${date || 'blank'}" is not a valid date (use YYYY-MM-DD).` });
      return;
    }
    if (!name) {
      errors.push({ row: rowNumber, message: 'Holiday name is required.' });
      return;
    }
    if (existing.has(date)) {
      errors.push({ row: rowNumber, message: `A holiday already exists on ${date}.` });
      return;
    }
    existing.add(date);
    valid.push({ date, name, type });
  });

  const insert = db.prepare('INSERT INTO holidays (date, name, type) VALUES (?, ?, ?)');
  const { leaveUpdated } = changeHolidays(valid.map((holiday) => holiday.date), () => {
    for (const holiday of valid) insert.run(holiday.date, holiday.name, holiday.type);
  });
  if (valid.length > 0) {
    logAudit(req, 'imported holidays', 'Holiday', '', `${valid.length} holiday(s) imported from CSV`);
  }
  res.json({ created: valid.length, skipped: errors.length, errors, total: rows.length, leave_updated: leaveUpdated });
});

export default router;
