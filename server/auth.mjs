import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { db } from './db.mjs';

// JWT_SECRET is required at runtime and validated when the API starts (see
// server/require-env.mjs). It is read lazily here so that scripts which only import
// password helpers (server/seed.mjs, scripts/create-admin.mjs) work without it.
function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || !secret.trim()) {
    throw new Error('JWT_SECRET is not configured.');
  }
  return secret;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, employeeId: user.employee_id ?? null },
    getJwtSecret(),
    { expiresIn: '12h' }
  );
}

export function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    employeeId: user.employee_id ?? null,
    mustChangePassword: Boolean(user.must_change_password)
  };
}

export function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please sign in to continue.' });

  let payload;
  try {
    payload = jwt.verify(token, getJwtSecret());
  } catch {
    return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
  }

  const row = db
    .prepare('SELECT id, name, email, role, employee_id, active, must_change_password FROM users WHERE id = ?')
    .get(payload.sub);
  if (!row || !row.active) {
    return res.status(401).json({ error: 'Your session is no longer valid. Please sign in again.' });
  }

  req.user = {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    employeeId: row.employee_id ?? null,
    mustChangePassword: Boolean(row.must_change_password)
  };
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to do this.' });
    }
    next();
  };
}

export function isManager(user) {
  return user.role === 'admin' || user.role === 'hr';
}
