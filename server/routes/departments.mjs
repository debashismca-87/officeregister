import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, requireRole } from '../auth.mjs';
import { str } from '../util.mjs';
import { logAudit } from '../audit.mjs';

const router = Router();
router.use(authRequired);

function readBody(body) {
  return {
    name: str(body.name),
    code: str(body.code).toUpperCase(),
    description: str(body.description)
  };
}

router.get('/', (req, res) => {
  const departments = db
    .prepare(
      `SELECT d.*, (SELECT COUNT(*) FROM employees e WHERE e.department_id = d.id) AS employee_count
       FROM departments d ORDER BY d.name`
    )
    .all();
  res.json({ departments });
});

router.post('/', requireRole('admin', 'hr'), (req, res) => {
  const data = readBody(req.body ?? {});
  if (!data.name) return res.status(400).json({ error: 'Department name is required.' });
  if (!data.code) return res.status(400).json({ error: 'Department code is required.' });

  const dup = db
    .prepare('SELECT id FROM departments WHERE lower(name) = lower(?) OR lower(code) = lower(?)')
    .get(data.name, data.code);
  if (dup) return res.status(409).json({ error: 'A department with that name or code already exists.' });

  const result = db
    .prepare('INSERT INTO departments (name, code, description) VALUES (?, ?, ?)')
    .run(data.name, data.code, data.description);
  const department = db
    .prepare(
      'SELECT d.*, 0 AS employee_count FROM departments d WHERE d.id = ?'
    )
    .get(Number(result.lastInsertRowid));
  logAudit(req, 'created department', 'Department', department.id, `${data.name} (${data.code})`);
  res.status(201).json({ department });
});

router.put('/:id', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM departments WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Department not found.' });

  const data = readBody(req.body ?? {});
  if (!data.name) return res.status(400).json({ error: 'Department name is required.' });
  if (!data.code) return res.status(400).json({ error: 'Department code is required.' });

  const dup = db
    .prepare(
      'SELECT id FROM departments WHERE (lower(name) = lower(?) OR lower(code) = lower(?)) AND id != ?'
    )
    .get(data.name, data.code, id);
  if (dup) return res.status(409).json({ error: 'A department with that name or code already exists.' });

  db.prepare('UPDATE departments SET name = ?, code = ?, description = ? WHERE id = ?').run(
    data.name,
    data.code,
    data.description,
    id
  );
  const department = db
    .prepare(
      `SELECT d.*, (SELECT COUNT(*) FROM employees e WHERE e.department_id = d.id) AS employee_count
       FROM departments d WHERE d.id = ?`
    )
    .get(id);
  logAudit(req, 'updated department', 'Department', id, `${data.name} (${data.code})`);
  res.json({ department });
});

router.delete('/:id', requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM departments WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Department not found.' });

  const count = db.prepare('SELECT COUNT(*) AS c FROM employees WHERE department_id = ?').get(id).c;
  if (count > 0) {
    return res
      .status(409)
      .json({ error: `This department still has ${count} employee${count === 1 ? '' : 's'}. Reassign them before deleting.` });
  }

  db.prepare('DELETE FROM departments WHERE id = ?').run(id);
  logAudit(req, 'deleted department', 'Department', id, `${existing.name} (${existing.code})`);
  res.json({ message: 'Department deleted.' });
});

export default router;
