import { Router } from 'express';
import { db } from '../db.mjs';
import {
  authRequired,
  hashPassword,
  publicUser,
  signToken,
  verifyPassword
} from '../auth.mjs';
import { logAudit } from '../audit.mjs';
import { str } from '../util.mjs';

const router = Router();

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const loginAttempts = new Map();

function attemptKey(req, email) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return `${ip}|${email}`;
}

function pruneAttempts(now) {
  if (loginAttempts.size < 500) return;
  for (const [key, value] of loginAttempts) {
    if (value.resetAt <= now) loginAttempts.delete(key);
  }
}

router.post('/login', (req, res) => {
  const body = req.body ?? {};
  const email = str(body.email).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) {
    return res.status(400).json({ error: 'Enter your email and password.' });
  }

  const now = Date.now();
  pruneAttempts(now);
  const key = attemptKey(req, email);
  const entry = loginAttempts.get(key);
  if (entry && entry.resetAt > now && entry.count >= LOGIN_MAX_FAILURES) {
    return res
      .status(429)
      .json({ error: 'Too many failed sign-in attempts. Wait a few minutes and try again.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    const next =
      entry && entry.resetAt > now
        ? { count: entry.count + 1, resetAt: entry.resetAt }
        : { count: 1, resetAt: now + LOGIN_WINDOW_MS };
    loginAttempts.set(key, next);
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  }
  if (!user.active) {
    return res.status(403).json({ error: 'This account has been deactivated. Contact an administrator.' });
  }

  loginAttempts.delete(key);
  res.json({ token: signToken(user), user: publicUser(user) });
});

router.get('/me', authRequired, (req, res) => {
  let employee = null;
  if (req.user.employeeId) {
    employee =
      db
        .prepare(
          `SELECT e.id, e.employee_code, e.first_name, e.last_name, e.designation, e.status,
                  e.email AS employee_email, e.phone, e.photo, d.name AS department_name,
                  d.code AS department_code
           FROM employees e LEFT JOIN departments d ON d.id = e.department_id
           WHERE e.id = ?`
        )
        .get(req.user.employeeId) ?? null;
  }
  res.json({ user: req.user, employee });
});

router.post('/change-password', authRequired, (req, res) => {
  const body = req.body ?? {};
  const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
  const newPassword = typeof body.new_password === 'string' ? body.new_password : '';

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Enter your current password and a new password.' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user || !verifyPassword(currentPassword, user.password_hash)) {
    return res.status(400).json({ error: 'Your current password is incorrect.' });
  }

  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(
    hashPassword(newPassword),
    req.user.id
  );
  logAudit(req, 'changed password', 'User', req.user.id, 'Password updated');
  res.json({ message: 'Password updated.' });
});

export default router;
