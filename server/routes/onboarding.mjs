import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, requireRole } from '../auth.mjs';
import { isDateStr, nowStamp, str } from '../util.mjs';
import { logAudit } from '../audit.mjs';
import { managerUserIds, notifyUsers } from '../notify.mjs';
import { getOnboardingWithTasks, recomputeOnboardingStatus } from '../onboarding-utils.mjs';

const router = Router();
router.use(authRequired);

router.get('/', requireRole('admin', 'hr'), (req, res) => {
  const items = db
    .prepare(
      `SELECT o.*, e.first_name, e.last_name, e.employee_code, e.designation, e.joining_date, e.photo IS NOT NULL AS has_photo, e.status AS employee_status,
              d.name AS department_name, d.code AS department_code,
              (SELECT COUNT(*) FROM onboarding_tasks t WHERE t.onboarding_id = o.id) AS total,
              (SELECT COUNT(*) FROM onboarding_tasks t WHERE t.onboarding_id = o.id AND t.done = 1) AS done
       FROM onboardings o
       JOIN employees e ON e.id = o.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       WHERE e.status != 'Resigned'
       ORDER BY o.status = 'Completed', e.joining_date DESC, e.id DESC`
    )
    .all();
  res.json({ items });
});

router.get('/mine', (req, res) => {
  if (!req.user.employeeId) return res.json({ onboarding: null, tasks: [] });
  res.json(getOnboardingWithTasks(req.user.employeeId));
});

router.get('/:employeeId', (req, res) => {
  const employeeId = Number(req.params.employeeId);
  if (req.user.role === 'employee' && req.user.employeeId !== employeeId) {
    return res.status(403).json({ error: 'You can only view your own onboarding checklist.' });
  }
  const data = getOnboardingWithTasks(employeeId);
  if (!data.onboarding) return res.status(404).json({ error: 'No onboarding record exists for this employee.' });
  res.json(data);
});

router.patch('/tasks/:id', (req, res) => {
  const taskId = Number(req.params.id);
  const task = db.prepare('SELECT * FROM onboarding_tasks WHERE id = ?').get(taskId);
  if (!task) return res.status(404).json({ error: 'Onboarding task not found.' });

  const onboarding = db.prepare('SELECT * FROM onboardings WHERE id = ?').get(task.onboarding_id);
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(onboarding.employee_id);

  if (req.user.role === 'employee') {
    if (req.user.employeeId !== onboarding.employee_id) {
      return res.status(403).json({ error: 'You can only update your own onboarding checklist.' });
    }
    if (task.assignee !== 'Employee') {
      return res.status(403).json({ error: 'Only HR or the assigned team can complete this task.' });
    }
  }

  const done = req.body?.done ? 1 : 0;
  db.prepare('UPDATE onboarding_tasks SET done = ?, done_at = ? WHERE id = ?').run(
    done,
    done ? nowStamp() : null,
    taskId
  );
  const summary = recomputeOnboardingStatus(task.onboarding_id);

  logAudit(
    req,
    done ? 'completed onboarding task' : 'reopened onboarding task',
    'Onboarding',
    employee.id,
    `${task.title} — ${employee.first_name} ${employee.last_name}`
  );

  if (summary.status === 'Completed' && onboarding.status !== 'Completed') {
    notifyUsers(managerUserIds(), {
      title: 'Onboarding completed',
      body: `${employee.first_name} ${employee.last_name} finished all onboarding tasks.`,
      type: 'onboarding',
      link: '/onboarding'
    });
  }

  const updatedTask = db.prepare('SELECT * FROM onboarding_tasks WHERE id = ?').get(taskId);
  res.json({
    task: updatedTask,
    onboarding: {
      id: onboarding.id,
      status: summary.status,
      done: summary.done,
      total: summary.total,
      completed_at: summary.completed_at
    }
  });
});

router.patch('/:employeeId', requireRole('admin', 'hr'), (req, res) => {
  const employeeId = Number(req.params.employeeId);
  const onboarding = db.prepare('SELECT * FROM onboardings WHERE employee_id = ?').get(employeeId);
  if (!onboarding) return res.status(404).json({ error: 'No onboarding record exists for this employee.' });

  const body = req.body ?? {};
  const targetDate =
    body.target_date !== undefined
      ? body.target_date
        ? str(body.target_date)
        : null
      : onboarding.target_date;
  if (targetDate && !isDateStr(targetDate)) {
    return res.status(400).json({ error: 'Target date is not a valid date.' });
  }
  const notes = body.notes !== undefined ? str(body.notes).slice(0, 500) : onboarding.notes;

  db.prepare('UPDATE onboardings SET target_date = ?, notes = ? WHERE employee_id = ?').run(
    targetDate,
    notes,
    employeeId
  );
  logAudit(req, 'updated onboarding', 'Onboarding', employeeId, `Target date: ${targetDate || 'not set'}`);
  res.json(getOnboardingWithTasks(employeeId));
});

export default router;
