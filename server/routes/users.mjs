import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, hashPassword, requireRole } from '../auth.mjs';
import { ROLES, isValidEmail, str } from '../util.mjs';
import { logAudit } from '../audit.mjs';

const router = Router();
router.use(authRequired, requireRole('admin'));

const USER_SELECT = `
  SELECT u.id, u.name, u.email, u.role, u.employee_id, u.active, u.must_change_password, u.created_at,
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
  res.json({ users });
});

router.post('/', (req, res) => {
  const body = req.body ?? {};
  const name = str(body.name);
  const email = str(body.email).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const role = str(body.role) || 'employee';
  const employeeId = body.employee_id ? Number(body.employee_id) : null;

  if (!name) return res.status(400).json({ error: 'Name is required.' });
  if (!email || !isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Choose a valid role.' });

  const dup = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(email);
  if (dup) return res.status(409).json({ error: 'A portal account already uses this email address.' });

  const linkError = checkEmployeeLink(employeeId);
  if (linkError) return res.status(409).json({ error: linkError });

  const result = db
    .prepare(
      'INSERT INTO users (name, email, password_hash, role, employee_id, active, must_change_password) VALUES (?, ?, ?, ?, ?, 1, 1)'
    )
    .run(name, email, hashPassword(password), role, employeeId);
  const user = db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(Number(result.lastInsertRowid));
  logAudit(req, 'created portal user', 'User', user.id, `${name} · ${role}${employeeId ? ` · employee #${employeeId}` : ''}`);
  res.status(201).json({ user });
});

router.patch('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Portal account not found.' });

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

  if (id === req.user.id) {
    if (next.active === 0) return res.status(400).json({ error: 'You cannot deactivate your own account.' });
    if (next.role !== 'admin') return res.status(400).json({ error: 'You cannot remove your own admin role.' });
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
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    passwordHash = hashPassword(password);
    mustChange = 1;
    passwordReset = true;
  }

  db.prepare(
    'UPDATE users SET name = ?, email = ?, role = ?, active = ?, employee_id = ?, password_hash = ?, must_change_password = ? WHERE id = ?'
  ).run(next.name, next.email, next.role, next.active, next.employee_id, passwordHash, mustChange, id);

  const changes = [];
  if (existing.role !== next.role) changes.push(`role ${existing.role} → ${next.role}`);
  if (existing.active !== next.active) changes.push(next.active ? 'activated' : 'deactivated');
  if (passwordReset) changes.push('password reset (must change at next sign-in)');
  logAudit(req, 'updated portal user', 'User', id, `${next.name}${changes.length ? ` — ${changes.join(', ')}` : ''}`);

  const user = db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(id);
  res.json({ user });
});

router.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account.' });
  const existing = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Portal account not found.' });
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  logAudit(req, 'deleted portal user', 'User', id, `${existing.name} (${existing.email})`);
  res.json({ message: 'Portal account deleted.' });
});

export default router;
