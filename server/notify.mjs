import { db } from './db.mjs';
import { getEmploymentAccess } from './access.mjs';
import { appUrl, mailEnabled, sendMail } from './mail.mjs';
import { nowStamp } from './util.mjs';

export function notifyUsers(userIds, { title, body = '', type = 'system', link = '' }) {
  try {
    const insert = db.prepare(
      'INSERT INTO notifications (user_id, title, body, type, link, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    // Local time, like every other stamp: the SQLite default is UTC (4.4).
    const stamp = nowStamp();
    const ids = new Set(userIds.filter(Boolean));
    for (const id of ids) insert.run(id, title, body, type, link, stamp);
    if (mailEnabled) emailUsers(ids, { title, body, link });
  } catch (err) {
    console.error('Notification failed:', err);
  }
}

/** The same notification by email, to people who can still sign in. */
function emailUsers(ids, { title, body, link }) {
  const find = db.prepare('SELECT name, email, employee_id FROM users WHERE id = ? AND active = 1');
  for (const id of ids) {
    const user = find.get(id);
    if (!user || getEmploymentAccess(user.employee_id).state === 'ended') continue;
    sendMail({
      to: user.email,
      name: user.name,
      subject: title,
      lines: [body || title],
      button: 'Open the portal',
      link: `${appUrl}${link}`
    });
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
