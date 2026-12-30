import crypto from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.mjs';
import {
  authRequired,
  hasOtherActiveOwner,
  hashPassword,
  isProtectedOwner,
  isSoleActiveOwner,
  requireRole
} from '../auth.mjs';
import { ROLES, isValidEmail, str } from '../util.mjs';
import { logAudit } from '../audit.mjs';
import { mailEnabled } from '../mail.mjs';
import { cancelLinks, loginEmailChanged, sendInvitation, sendPasswordChanged } from '../password-links.mjs';

const router = Router();
router.use(authRequired, requireRole('admin'));

const USER_SELECT = `
  SELECT u.id, u.name, u.email, u.role, u.employee_id, u.active, u.must_change_password, u.is_owner, u.created_at,
         e.first_name, e.last_name, e.employee_code
  FROM users u LEFT JOIN employees e ON e.id = u.employee_id
`;

function checkEmployeeLink(employeeId, excludeUserId = null) {
  if (!employeeId) return null;
  const employee = db.prepare('SELECT id FROM employees WHERE id = ?').get(employeeId);
  if (!employee) return 'Selected employee does not exist.';
  const linked = db
    .prepare('SELECT id FROM users WHERE employee_id = ? AND id != ?')
    .get(employeeId, excludeUserId ?? 0);
  if (linked) return 'That employee already has a portal account.';
  return null;
}

router.get('/', (req, res) => {
  const users = db.prepare(`${USER_SELECT} ORDER BY u.id ASC`).all();
  for (const user of users) user.protected_owner = isProtectedOwner(user.id, req.user);
  res.json({ users });
});

router.post('/', (req, res) => {
  const body = req.body ?? {};
  const name = str(body.name);
  const email = str(body.email).toLowerCase();
  // With email set up the password can be left out: the person chooses one from the invitation.
  const typedPassword = typeof body.password === 'string' ? body.password : '';
  const password = typedPassword || (mailEnabled ? crypto.randomBytes(24).toString('base64url') : '');
  const role = str(body.role) || 'employee';
  const employeeId = body.employee_id ? Number(body.employee_id) : null;
  const requestedOwner = body.is_owner === true || body.is_owner === 1 || body.is_owner === '1';

  if (!name) return res.status(400).json({ error: 'Name is required.' });
  if (!email || !isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 10) return res.status(400).json({ error: 'Password must be at least 10 characters.' });
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Choose a valid role.' });
  // N2: only a company owner may grant HR or administrator roles.
  if (['hr', 'admin'].includes(role) && !req.user.isOwner) {
    return res.status(403).json({ error: 'Only a company owner can grant HR or administrator roles.' });
  }
  if (requestedOwner && !req.user.isOwner) {
    return res.status(403).json({ error: 'Only a company owner can grant owner status.' });
  }
  if (requestedOwner && role !== 'admin') {
    return res.status(400).json({ error: 'Only administrators can be company owners.' });
  }

  const dup = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(email);
  if (dup) return res.status(409).json({ error: 'A portal account already uses this email address.' });

  const linkError = checkEmployeeLink(employeeId);
  if (linkError) return res.status(409).json({ error: linkError });

  const result = db
    .prepare(
      'INSERT INTO users (name, email, password_hash, role, employee_id, active, must_change_password, is_owner) VALUES (?, ?, ?, ?, ?, 1, 1, ?)'
    )
    .run(name, email, hashPassword(password), role, employeeId, requestedOwner ? 1 : 0);
  const user = db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(Number(result.lastInsertRowid));
  logAudit(
    req,
    'created portal user',
    'User',
    user.id,
    `${name} · ${role}${requestedOwner ? ' · company owner' : ''}${employeeId ? ` · employee #${employeeId}` : ''}`
  );
  sendInvitation(user);
  res.status(201).json({ user, invited: mailEnabled });
});

router.patch('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Portal account not found.' });

  // N1: only a company owner may change a company owner's account (password, email, role,
  // active flag, employee link, name).
  if (existing.is_owner && !req.user.isOwner) {
    return res.status(403).json({ error: "Only a company owner can change a company owner's account." });
  }

  const body = req.body ?? {};
  const next = {
    name: body.name !== undefined ? str(body.name) : existing.name,
    email: body.email !== undefined ? str(body.email).toLowerCase() : existing.email,
    role: body.role !== undefined ? str(body.role) : existing.role,
    active: body.active !== undefined ? (body.active ? 1 : 0) : existing.active,
    employee_id: body.employee_id !== undefined ? (body.employee_id ? Number(body.employee_id) : null) : existing.employee_id
  };

  if (!next.name) return res.status(400).json({ error: 'Name is required.' });
  if (!next.email || !isValidEmail(next.email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (!ROLES.includes(next.role)) return res.status(400).json({ error: 'Choose a valid role.' });

  const roleChanged = next.role !== existing.role;
  const employeeLinkChanged = (next.employee_id ?? null) !== (existing.employee_id ?? null);

  // N2: nobody may change their own employee link, except a sole active owner, who has nobody
  // else to do it (R2) and already approves their own leave and pay (Q9). Only a company owner may change the role or
  // employee link of an HR/administrator account, or grant an HR/administrator role.
  if (id === req.user.id && employeeLinkChanged && !isSoleActiveOwner(req.user)) {
    return res.status(400).json({ error: 'You cannot change your own employee link.' });
  }
  if (
    (roleChanged || employeeLinkChanged) &&
    (['hr', 'admin'].includes(existing.role) || ['hr', 'admin'].includes(next.role)) &&
    !req.user.isOwner
  ) {
    return res.status(403).json({
      error: 'Only a company owner can change the role or employee link of HR and administrator accounts.'
    });
  }

  let nextIsOwner = existing.is_owner;
  if (body.is_owner !== undefined) {
    if (!req.user.isOwner) {
      return res.status(403).json({ error: 'Only a company owner can change owner status.' });
    }
    nextIsOwner = body.is_owner ? 1 : 0;
    if (nextIsOwner && next.role !== 'admin') {
      return res.status(400).json({ error: 'Only administrators can be company owners.' });
    }
  }
  if (next.role !== 'admin') nextIsOwner = 0;

  if (id === req.user.id) {
    if (next.active === 0) return res.status(400).json({ error: 'You cannot deactivate your own account.' });
    if (next.role !== 'admin') return res.status(400).json({ error: 'You cannot remove your own admin role.' });
  }

  // Q10: another owner's sign-in, role and status are theirs alone to change. Linking them to
  // someone who has resigned would also end their access.
  if (isProtectedOwner(id, req.user)) {
    const linksToLeaver =
      employeeLinkChanged &&
      next.employee_id !== null &&
      db.prepare('SELECT status FROM employees WHERE id = ?').get(next.employee_id)?.status === 'Resigned';
    if (
      roleChanged ||
      linksToLeaver ||
      nextIsOwner !== existing.is_owner ||
      (existing.active && !next.active) ||
      next.email !== existing.email.toLowerCase() ||
      (body.password !== undefined && body.password !== '')
    ) {
      return res.status(403).json({
        error: "You cannot change another company owner's sign-in, role or status. They must do it themselves."
      });
    }
  }

  // Always keep at least one active company owner.
  const removesActiveOwner =
    existing.is_owner && existing.active && (nextIsOwner === 0 || next.role !== 'admin' || next.active === 0);
  if (removesActiveOwner && !hasOtherActiveOwner(id)) {
    return res.status(400).json({ error: 'At least one active company owner is required.' });
  }

  const dup = db
    .prepare('SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?')
    .get(next.email, id);
  if (dup) return res.status(409).json({ error: 'Another portal account already uses this email address.' });

  const linkError = checkEmployeeLink(next.employee_id, id);
  if (linkError) return res.status(409).json({ error: linkError });

  let passwordHash = existing.password_hash;
  let mustChange = existing.must_change_password;
  let passwordReset = false;
  if (body.password !== undefined && body.password !== '') {
    const password = String(body.password);
    if (password.length < 10) return res.status(400).json({ error: 'Password must be at least 10 characters.' });
    passwordHash = hashPassword(password);
    mustChange = 1;
    passwordReset = true;
  }

  db.prepare(
    'UPDATE users SET name = ?, email = ?, role = ?, active = ?, employee_id = ?, password_hash = ?, must_change_password = ?, is_owner = ?, token_version = token_version + ? WHERE id = ?'
  ).run(
    next.name,
    next.email,
    next.role,
    next.active,
    next.employee_id,
    passwordHash,
    mustChange,
    nextIsOwner,
    passwordReset ? 1 : 0,
    id
  );

  if (next.email !== existing.email.toLowerCase()) loginEmailChanged(existing, next.email);
  if (passwordReset) {
    cancelLinks(id);
    sendPasswordChanged({ name: next.name, email: next.email });
  }

  const changes = [];
  if (next.email !== existing.email.toLowerCase()) changes.push(`email ${existing.email} → ${next.email}`);
  if (existing.role !== next.role) changes.push(`role ${existing.role} → ${next.role}`);
  if (existing.active !== next.active) changes.push(next.active ? 'activated' : 'deactivated');
  if (existing.is_owner !== nextIsOwner) {
    changes.push(nextIsOwner ? 'granted company owner' : 'removed company owner status');
  }
  if (employeeLinkChanged) {
    changes.push(next.employee_id ? `linked to employee #${next.employee_id}` : 'unlinked from employee');
  }
  if (passwordReset) changes.push('password reset (must change at next sign-in)');
  logAudit(req, 'updated portal user', 'User', id, `${next.name}${changes.length ? ` — ${changes.join(', ')}` : ''}`);

  const user = db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(id);
  res.json({ user });
});

router.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account.' });
  const existing = db.prepare('SELECT id, name, email, role, is_owner, active FROM users WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Portal account not found.' });

  // N1/Q10: owners who still work here step down themselves. The caller is always another active
  // owner at this point, so at least one remains.
  if (existing.is_owner && !req.user.isOwner) {
    return res.status(403).json({ error: "Only a company owner can delete a company owner's account." });
  }
  // R1: the pay rules depend on the linked login's role, so removing an HR/administrator login
  // would lift their owner-only protection.
  if (['hr', 'admin'].includes(existing.role) && !req.user.isOwner) {
    return res.status(403).json({ error: 'Only a company owner can delete HR and administrator accounts.' });
  }
  if (isProtectedOwner(id, req.user)) {
    return res.status(403).json({
      error: "You cannot delete another company owner's account. They must give up owner status first."
    });
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  logAudit(req, 'deleted portal user', 'User', id, `${existing.name} (${existing.email})`);
  res.json({ message: 'Portal account deleted.' });
});

export default router;
