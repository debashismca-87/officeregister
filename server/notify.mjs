import { db } from './db.mjs';

export function notifyUsers(userIds, { title, body = '', type = 'system', link = '' }) {
  try {
    const insert = db.prepare(
      'INSERT INTO notifications (user_id, title, body, type, link) VALUES (?, ?, ?, ?, ?)'
    );
    for (const id of new Set(userIds.filter(Boolean))) {
      insert.run(id, title, body, type, link);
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
