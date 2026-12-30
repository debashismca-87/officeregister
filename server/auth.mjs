import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { db } from './db.mjs';
import { alumniRequestAllowed, getEmploymentAccess } from './access.mjs';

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
    { sub: user.id, role: user.role, employeeId: user.employee_id ?? null, tv: user.token_version ?? 0 },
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
    mustChangePassword: Boolean(user.must_change_password),
    isOwner: Boolean(user.is_owner)
  };
}

/**
 * Q9: when there is exactly one active company owner, that owner approves their own leave and
 * own pay (self-approval exception). With two or more active owners, self-approval stays blocked.
 */
export function isSoleActiveOwner(user) {
  if (!user?.isOwner) return false;
  return !hasOtherActiveOwner(user.id);
}

/**
 * Owners who can act right now: account active, first password already changed, and employment not
 * ended. A mistyped or never-used owner account therefore does not count and can still be removed.
 */
function workingOwnerIds() {
  return db
    .prepare('SELECT id, employee_id FROM users WHERE is_owner = 1 AND active = 1 AND must_change_password = 0')
    .all()
    .filter((owner) => getEmploymentAccess(owner.employee_id).state === 'active')
    .map((owner) => owner.id);
}

export function hasOtherActiveOwner(userId) {
  return workingOwnerIds().some((id) => id !== userId);
}

/**
 * Q10: a working owner can only be changed by themselves, so one owner cannot remove the other and
 * then approve their own pay.
 */
export function isProtectedOwner(userId, caller) {
  return userId !== caller.id && workingOwnerIds().includes(userId);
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
    .prepare(
      'SELECT id, name, email, role, employee_id, active, must_change_password, is_owner, token_version FROM users WHERE id = ?'
    )
    .get(payload.sub);
  if (!row || !row.active) {
    return res.status(401).json({ error: 'Your session is no longer valid. Please sign in again.' });
  }
  if ((payload.tv ?? 0) !== (row.token_version ?? 0)) {
    return res.status(401).json({ error: 'Your session is no longer valid. Please sign in again.' });
  }

  req.user = {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    employeeId: row.employee_id ?? null,
    mustChangePassword: Boolean(row.must_change_password),
    isOwner: Boolean(row.is_owner)
  };
  req.user.soleOwner = isSoleActiveOwner(req.user);

  // Employment access policy (owner decision Q2): resigned employees keep full access through
  // their exit date, then get a one-month read-only window for payslips/documents, then none.
  const access = getEmploymentAccess(req.user.employeeId);
  if (access.state === 'ended') {
    return res.status(401).json({ error: 'Your access to the portal has ended.' });
  }
  req.user.employmentAccess = access.state;
  req.user.accessEndsAt = access.accessEndsAt;

  // Forced password change is enforced by the API, not just the client: a temporary-password
  // session may only read its profile and change the password.
  if (req.user.mustChangePassword) {
    const pathOnly = String(req.originalUrl || '').split('?')[0];
    const allowed =
      (req.method === 'GET' && pathOnly === '/api/auth/me') ||
      (req.method === 'POST' && pathOnly === '/api/auth/change-password');
    if (!allowed) {
      return res.status(403).json({ error: 'You must change your temporary password before using the portal.' });
    }
  }

  if (access.state === 'alumni' && !alumniRequestAllowed(req, req.user.employeeId)) {
    return res.status(403).json({
      error: `Your employment has ended. Portal access is limited to payslips and documents until ${access.accessEndsAt}.`
    });
  }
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
