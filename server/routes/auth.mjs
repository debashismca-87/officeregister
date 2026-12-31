import { Router } from 'express';
import { db } from '../db.mjs';
import {
  authRequired,
  hashPassword,
  publicUser,
  signToken,
  verifyPassword,
  isSoleActiveOwner
} from '../auth.mjs';
import { logAudit } from '../audit.mjs';
import { payRates, versions } from '../settings.mjs';
import { getEmploymentAccess } from '../access.mjs';
import { mailEnabled } from '../mail.mjs';
import { cancelLinks, sendPasswordChanged, sendPasswordReset, userForLink } from '../password-links.mjs';
import { monthOf, str, todayStr } from '../util.mjs';

const router = Router();

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const LOGIN_IP_MAX_FAILURES = 100;
const loginAttempts = new Map();
const ipAttempts = new Map();
const RESET_MAX_PER_EMAIL = 3;
const RESET_MAX_PER_IP = 20;
const resetAttempts = new Map();

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function attemptKey(req, email) {
  return `${clientIp(req)}|${email}`;
}

function bumpAttempts(map, key, now) {
  const entry = map.get(key);
  return entry && entry.resetAt > now
    ? { count: entry.count + 1, resetAt: entry.resetAt }
    : { count: 1, resetAt: now + LOGIN_WINDOW_MS };
}

function pruneAttempts(now) {
  for (const map of [loginAttempts, ipAttempts, resetAttempts]) {
    if (map.size < 500) continue;
    for (const [key, value] of map) {
      if (value.resetAt <= now) map.delete(key);
    }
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

  // Per-IP ceiling across all accounts so one address cannot spray many emails.
  const ip = clientIp(req);
  const ipEntry = ipAttempts.get(ip);
  if (ipEntry && ipEntry.resetAt > now && ipEntry.count >= LOGIN_IP_MAX_FAILURES) {
    return res
      .status(429)
      .json({ error: 'Too many failed sign-in attempts from this network. Wait a few minutes and try again.' });
  }

  const key = attemptKey(req, email);
  const entry = loginAttempts.get(key);
  if (entry && entry.resetAt > now && entry.count >= LOGIN_MAX_FAILURES) {
    return res
      .status(429)
      .json({ error: 'Too many failed sign-in attempts. Wait a few minutes and try again.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    loginAttempts.set(key, bumpAttempts(loginAttempts, key, now));
    ipAttempts.set(ip, bumpAttempts(ipAttempts, ip, now));
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  }
  if (!user.active) {
    return res.status(403).json({ error: 'This account has been deactivated. Contact an administrator.' });
  }

  loginAttempts.delete(key);

  const access = getEmploymentAccess(user.employee_id);
  if (access.state === 'ended') {
    return res.status(403).json({ error: 'Your access to the portal has ended.' });
  }

  res.json({
    token: signToken(user),
    user: {
      ...publicUser(user),
      soleOwner: isSoleActiveOwner({ isOwner: Boolean(user.is_owner) }),
      employmentAccess: access.state,
      accessEndsAt: access.accessEndsAt
    }
  });
});

/** What the sign-in page needs to know before anyone signs in. */
router.get('/options', (req, res) => {
  res.json({ email: mailEnabled });
});

router.post('/forgot-password', (req, res) => {
  if (!mailEnabled) {
    return res.status(503).json({ error: 'The portal cannot send email. Ask your administrator to reset your password.' });
  }
  const email = str(req.body?.email).toLowerCase();
  if (!email) return res.status(400).json({ error: 'Enter your work email.' });

  const now = Date.now();
  pruneAttempts(now);
  const count = (key) => {
    const entry = bumpAttempts(resetAttempts, key, now);
    resetAttempts.set(key, entry);
    return entry.count;
  };
  if (count(`ip|${clientIp(req)}`) > RESET_MAX_PER_IP) {
    return res.status(429).json({ error: 'Too many requests from this network. Wait a few minutes and try again.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ? AND active = 1').get(email);
  if (
    count(`email|${email}`) <= RESET_MAX_PER_EMAIL &&
    user &&
    getEmploymentAccess(user.employee_id).state !== 'ended'
  ) {
    sendPasswordReset(user);
  }
  // The same answer either way, so nobody can find out who has an account.
  res.json({ message: 'If that email has a portal account, a link is on its way. It works for one hour.' });
});

router.post('/reset-password', (req, res) => {
  const body = req.body ?? {};
  const password = typeof body.password === 'string' ? body.password : '';
  const user = userForLink(str(body.token));
  if (!user) {
    return res.status(400).json({ error: 'This link has expired or was already used. Ask for a new one.' });
  }
  if (password.length < 10) return res.status(400).json({ error: 'Password must be at least 10 characters.' });

  db.prepare(
    'UPDATE users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1 WHERE id = ?'
  ).run(hashPassword(password), user.id);
  cancelLinks(user.id);
  loginAttempts.delete(attemptKey(req, user.email.toLowerCase()));
  logAudit({ user }, 'set password by email link', 'User', user.id, 'Password updated');
  sendPasswordChanged(user);
  res.json({ message: 'Password saved. Sign in with it now.' });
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
  // Working hours and days off by date, so the pages judge a day the way the server does.
  const rules = { work: versions('work').map(({ from, value }) => ({ from, ...value })) };
  if (req.user.role !== 'employee') rules.pay = payRates(monthOf(todayStr()));
  res.json({ user: req.user, employee, rules });
});

router.post('/change-password', authRequired, (req, res) => {
  const body = req.body ?? {};
  const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
  const newPassword = typeof body.new_password === 'string' ? body.new_password : '';

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Enter your current password and a new password.' });
  }
  if (newPassword.length < 10) {
    return res.status(400).json({ error: 'New password must be at least 10 characters.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user || !verifyPassword(currentPassword, user.password_hash)) {
    return res.status(400).json({ error: 'Your current password is incorrect.' });
  }

  db.prepare(
    'UPDATE users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1 WHERE id = ?'
  ).run(hashPassword(newPassword), req.user.id);
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  cancelLinks(req.user.id);
  logAudit(req, 'changed password', 'User', req.user.id, 'Password updated');
  sendPasswordChanged(updated);
  res.json({ message: 'Password updated.', token: signToken(updated) });
});

export default router;
