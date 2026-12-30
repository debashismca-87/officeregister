import { db } from './db.mjs';
import { nowStamp } from './util.mjs';

export function notifyUsers(userIds, { title, body = '', type = 'system', link = '' }) {
  try {
    const insert = db.prepare(
      'INSERT INTO notifications (user_id, title, body, type, link, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    // Local time, like every other stamp: the SQLite default is UTC (4.4).
    const stamp = nowStamp();
    for (const id of new Set(userIds.filter(Boolean))) {
      insert.run(id, title, body, type, link, stamp);
    }
  } catch (err) {
    console.error('Notification failed:', err);
  }
}

export function managerUserIds() {
  return db
    .prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin', 'hr')")
    .all()
    .map((r) => r.id);
}

export function userForEmployee(employeeId) {
  return db.prepare('SELECT id FROM users WHERE employee_id = ?').get(employeeId)?.id ?? null;
}
