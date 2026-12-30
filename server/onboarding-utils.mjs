import { db } from './db.mjs';
import { addDays, nowStamp, todayStr } from './util.mjs';

export const ONBOARDING_TEMPLATE = [
  { title: 'Share signed offer and appointment letter', assignee: 'HR', offset: 0 },
  { title: 'Collect bank details and PAN for payroll', assignee: 'Finance', offset: 1 },
  { title: 'Set up laptop, email and portal accounts', assignee: 'IT', offset: 0 },
  { title: 'Prepare ID card and office access pass', assignee: 'Admin', offset: 0 },
  { title: 'Induction, team introduction and HR policy briefing', assignee: 'HR', offset: 0 },
  { title: 'Upload ID proof and educational certificates', assignee: 'Employee', offset: 1 },
  { title: 'Sign code of conduct and HR policy acknowledgement', assignee: 'Employee', offset: 2 },
  { title: 'PF and ESI enrolment forms', assignee: 'Finance', offset: 4 },
  { title: 'Assign reporting manager and probation goals', assignee: 'Manager', offset: 6 },
  { title: 'First-week check-in and onboarding feedback', assignee: 'HR', offset: 14 }
];

export function createOnboardingForEmployee(employeeId, joiningDate) {
  const existing = db.prepare('SELECT id FROM onboardings WHERE employee_id = ?').get(employeeId);
  if (existing) return existing.id;

  const base = joiningDate && joiningDate > todayStr() ? joiningDate : todayStr();
  const targetDate = addDays(base, 14);
  const result = db
    .prepare("INSERT INTO onboardings (employee_id, status, target_date) VALUES (?, 'Not started', ?)")
    .run(employeeId, targetDate);
  const onboardingId = Number(result.lastInsertRowid);

  const insertTask = db.prepare(
    'INSERT INTO onboarding_tasks (onboarding_id, title, assignee, due_date, position) VALUES (?, ?, ?, ?, ?)'
  );
  ONBOARDING_TEMPLATE.forEach((task, index) => {
    insertTask.run(onboardingId, task.title, task.assignee, addDays(base, task.offset), index);
  });
  return onboardingId;
}

export function recomputeOnboardingStatus(onboardingId) {
  const tasks = db
    .prepare('SELECT done FROM onboarding_tasks WHERE onboarding_id = ?')
    .all(onboardingId);
  const total = tasks.length;
  const done = tasks.filter((t) => t.done).length;
  let status = 'Not started';
  let completedAt = null;
  if (total > 0 && done === total) {
    status = 'Completed';
    completedAt = nowStamp();
  } else if (done > 0) {
    status = 'In progress';
  }

  const current = db.prepare('SELECT status, completed_at FROM onboardings WHERE id = ?').get(onboardingId);
  const nextCompletedAt = status === 'Completed' ? current.completed_at || completedAt : null;
  db.prepare('UPDATE onboardings SET status = ?, completed_at = ? WHERE id = ?').run(
    status,
    nextCompletedAt,
    onboardingId
  );
  return { status, done, total, completed_at: nextCompletedAt };
}

export function getOnboardingWithTasks(employeeId) {
  const onboarding = db
    .prepare(
      `SELECT o.*, e.first_name, e.last_name, e.employee_code, e.designation, e.joining_date, e.photo IS NOT NULL AS has_photo,
              d.name AS department_name, d.code AS department_code
       FROM onboardings o JOIN employees e ON e.id = o.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       WHERE o.employee_id = ?`
    )
    .get(employeeId);
  if (!onboarding) return { onboarding: null, tasks: [] };
  const tasks = db
    .prepare('SELECT * FROM onboarding_tasks WHERE onboarding_id = ? ORDER BY position, id')
    .all(onboarding.id);
  const done = tasks.filter((t) => t.done).length;
  return { onboarding: { ...onboarding, done, total: tasks.length }, tasks };
}
