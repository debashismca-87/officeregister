import crypto from 'node:crypto';
import express, { Router } from 'express';
import { PAY_DETAIL_FIELDS, db, nextEmployeeCode } from '../db.mjs';
import {
  authRequired,
  hasOtherActiveOwner,
  hashPassword,
  isProtectedOwner,
  isSoleActiveOwner,
  requireRole
} from '../auth.mjs';
import {
  EMPLOYEE_STATUSES,
  EMPLOYMENT_TYPES,
  ROLES,
  isDateStr,
  isValidEmail,
  nowStamp,
  str,
  toNumber
} from '../util.mjs';
import { logAudit } from '../audit.mjs';
import { pensionEligible } from '../statutory.mjs';
import { mailEnabled } from '../mail.mjs';
import { loginEmailChanged, sendInvitation } from '../password-links.mjs';
import { managerUserIds, notifyUsers } from '../notify.mjs';
import { checkPayDetails, readPayDetails } from '../pay-details.mjs';
import { createOnboardingForEmployee } from '../onboarding-utils.mjs';

const router = Router();
router.use(authRequired);

const EMPLOYEE_SELECT = `
  SELECT e.*, d.name AS department_name, d.code AS department_code,
    (SELECT u.role FROM users u WHERE u.employee_id = e.id LIMIT 1) AS portal_role,
    m.first_name || ' ' || m.last_name AS reporting_manager_name
  FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN employees m ON m.id = e.reporting_manager_id
`;

// Photos can be 1 MB each, so lists leave them out. Bank and tax numbers are only on the person's own page.
const LIST_COLUMNS = db
  .prepare('PRAGMA table_info(employees)')
  .all()
  .filter((column) => column.name !== 'photo' && !PAY_DETAIL_FIELDS.includes(column.name))
  .map((column) => `e.${column.name}`)
  .join(', ');
const EMPLOYEE_LIST_SELECT = EMPLOYEE_SELECT.replace('e.*', `${LIST_COLUMNS}, e.photo IS NOT NULL AS has_photo`);

/** Reads a yes/no value from JSON or CSV: 1 or 0, the fallback when blank, null when unrecognised. */
const toFlag = (value, fallback = 1) => {
  if (value === undefined || value === null) return fallback;
  const text = String(value).trim().toLowerCase();
  if (text === '') return fallback;
  if (['1', 'true', 'yes', 'y'].includes(text)) return 1;
  if (['0', 'false', 'no', 'n'].includes(text)) return 0;
  return null;
};

function validateEmployee(body, existing = null) {
  const data = {
    first_name: str(body.first_name),
    last_name: str(body.last_name),
    email: str(body.email).toLowerCase(),
    phone: str(body.phone),
    dob: body.dob ? str(body.dob) : null,
    gender: str(body.gender),
    address: str(body.address),
    department_id: body.department_id ? Number(body.department_id) : null,
    designation: str(body.designation),
    joining_date: str(body.joining_date),
    employment_type: str(body.employment_type) || 'Full-time',
    status: str(body.status) || 'Active',
    monthly_salary: body.monthly_salary === '' || body.monthly_salary === undefined ? NaN : Number(body.monthly_salary),
    reporting_manager_id: body.reporting_manager_id ? Number(body.reporting_manager_id) : null,
    probation_end_date: body.probation_end_date ? str(body.probation_end_date) : null,
    confirmation_date: body.confirmation_date ? str(body.confirmation_date) : null,
    exit_date: body.exit_date ? str(body.exit_date) : null,
    exit_reason: str(body.exit_reason).slice(0, 500),
    pf_enabled: toFlag(body.pf_enabled, 1),
    esi_enabled: toFlag(body.esi_enabled, 0),
    pt_enabled: toFlag(body.pt_enabled, 1)
  };

  // Left out: keep the current setting, or work it out from the salary for a new employee.
  data.eps_enabled = toFlag(body.eps_enabled, existing ? existing.eps_enabled : Number(pensionEligible(data.monthly_salary)));

  Object.assign(data, readPayDetails(body, existing));

  const errors = checkPayDetails(data);
  if (!data.first_name) errors.push('First name is required.');
  if (!data.last_name) errors.push('Last name is required.');
  if (!data.email) errors.push('Email is required.');
  else if (!isValidEmail(data.email)) errors.push('Enter a valid email address.');
  if (!data.department_id) errors.push('Department is required.');
  if (!data.designation) errors.push('Designation is required.');
  if (!data.joining_date) errors.push('Joining date is required.');
  else if (!isDateStr(data.joining_date)) errors.push('Joining date is not a valid date.');
  if (data.dob && !isDateStr(data.dob)) errors.push('Date of birth is not a valid date.');
  if (data.probation_end_date && !isDateStr(data.probation_end_date)) errors.push('Probation end date is not valid.');
  if (data.confirmation_date && !isDateStr(data.confirmation_date)) errors.push('Confirmation date is not valid.');
  if (data.exit_date && !isDateStr(data.exit_date)) errors.push('Exit date is not valid.');
  if (!EMPLOYMENT_TYPES.includes(data.employment_type)) errors.push('Employment type is invalid.');
  if (!EMPLOYEE_STATUSES.includes(data.status)) errors.push('Employee status is invalid.');
  if (data.status === 'Resigned' && !data.exit_date) {
    errors.push('An exit date is required when marking an employee as Resigned.');
  }
  if (data.status !== 'Resigned' && data.exit_date) {
    errors.push('An exit date can only be set when the status is Resigned.');
  }
  if (isDateStr(data.exit_date) && isDateStr(data.joining_date) && data.exit_date < data.joining_date) {
    errors.push('Exit date cannot be before the joining date.');
  }
  for (const [field, label] of [
    ['pf_enabled', 'PF'],
    ['eps_enabled', 'Pension (EPS)'],
    ['esi_enabled', 'ESI'],
    ['pt_enabled', 'Professional tax']
  ]) {
    if (data[field] === null) errors.push(`${label} setting must be yes or no.`);
  }
  if (!Number.isFinite(data.monthly_salary) || data.monthly_salary < 0) {
    errors.push('Monthly salary must be a number of 0 or more.');
  }

  return { data, errors };
}

const UNIQUE_NUMBERS = [['pan', 'PAN'], ['uan', 'UAN'], ['esi_number', 'ESI number']];

/** Whether an employee is somewhere below `managerId` in the reporting line. */
function reportsTo(employeeId, managerId) {
  // UNION (not UNION ALL) also ends the walk if older data already contains a loop.
  return Boolean(
    db
      .prepare(
        `WITH RECURSIVE line(id) AS (
           SELECT reporting_manager_id FROM employees WHERE id = ?
           UNION SELECT e.reporting_manager_id FROM employees e JOIN line ON e.id = line.id
         ) SELECT 1 AS x FROM line WHERE id = ?`
      )
      .get(employeeId, managerId)
  );
}

function extraChecks(data, selfId = null) {
  const errors = [];
  if (data.department_id) {
    const dept = db.prepare('SELECT id FROM departments WHERE id = ?').get(data.department_id);
    if (!dept) errors.push('Selected department does not exist.');
  }
  for (const [field, label] of UNIQUE_NUMBERS) {
    if (data[field] && db.prepare(`SELECT 1 AS x FROM employees WHERE ${field} = ? AND id != ?`).get(data[field], selfId ?? 0)) {
      errors.push(`Another employee already has this ${label}.`);
    }
  }
  if (data.reporting_manager_id) {
    if (selfId && data.reporting_manager_id === selfId) {
      errors.push('An employee cannot be their own reporting manager.');
    } else {
      const manager = db.prepare('SELECT id FROM employees WHERE id = ?').get(data.reporting_manager_id);
      if (!manager) errors.push('Selected reporting manager does not exist.');
      else if (selfId && reportsTo(data.reporting_manager_id, selfId)) {
        errors.push('That person already reports to this employee, directly or through others.');
      }
    }
  }
  return errors;
}

function onboardingSummary(employeeId) {
  return (
    db
      .prepare(
        `SELECT o.id, o.status, o.target_date, o.completed_at,
           (SELECT COUNT(*) FROM onboarding_tasks t WHERE t.onboarding_id = o.id) AS total,
           (SELECT COUNT(*) FROM onboarding_tasks t WHERE t.onboarding_id = o.id AND t.done = 1) AS done
         FROM onboardings o WHERE o.employee_id = ?`
      )
      .get(employeeId) ?? null
  );
}

router.get('/', requireRole('admin', 'hr'), (req, res) => {
  const q = str(req.query.q);
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
  const status = str(req.query.status);

  let sql = `${EMPLOYEE_LIST_SELECT} WHERE 1 = 1`;
  const params = [];

  if (q) {
    sql +=
      " AND (e.first_name LIKE ? OR e.last_name LIKE ? OR (e.first_name || ' ' || e.last_name) LIKE ? OR e.email LIKE ? OR e.employee_code LIKE ? OR e.designation LIKE ?)";
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like);
  }
  if (departmentId) {
    sql += ' AND e.department_id = ?';
    params.push(departmentId);
  }
  if (status && EMPLOYEE_STATUSES.includes(status)) {
    sql += ' AND e.status = ?';
    params.push(status);
  }

  const sortMap = {
    name: "(e.first_name || ' ' || e.last_name)",
    joining: 'e.joining_date',
    salary: 'e.monthly_salary',
    department: 'd.name',
    status: 'e.status',
    code: 'e.employee_code'
  };
  const sortBy = sortMap[str(req.query.sortBy)] || 'e.id';
  const sortDir = str(req.query.sortDir).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  sql += ` ORDER BY ${sortBy} ${sortDir}, e.id ASC`;

  const allItems = db.prepare(sql).all(...params);
  const total = allItems.length;

  const wantsPaging = req.query.page !== undefined || req.query.pageSize !== undefined;
  if (!wantsPaging) {
    return res.json({ items: allItems, total });
  }

  const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 10));
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, parseInt(req.query.page, 10) || 1));
  const items = allItems.slice((page - 1) * pageSize, page * pageSize);
  res.json({ items, total, page, pageSize, totalPages });
});

router.post('/import', requireRole('admin', 'hr'), express.json({ limit: '10mb' }), (req, res) => {
  const body = req.body ?? {};
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0) return res.status(400).json({ error: 'The CSV file has no data rows.' });
  if (rows.length > 500) return res.status(400).json({ error: 'Import at most 500 employees per file.' });

  const departments = db.prepare('SELECT id, name, code FROM departments').all();
  const deptLookup = new Map();
  for (const dept of departments) {
    deptLookup.set(dept.code.toLowerCase(), dept.id);
    deptLookup.set(dept.name.toLowerCase(), dept.id);
  }
  const existingEmails = new Set(
    db.prepare('SELECT lower(email) AS email FROM employees').all().map((r) => r.email)
  );
  const taken = Object.fromEntries(
    UNIQUE_NUMBERS.map(([field]) => [
      field,
      new Set(db.prepare(`SELECT ${field} AS value FROM employees WHERE ${field} != ''`).all().map((r) => r.value))
    ])
  );
  const errors = [];
  const valid = [];

  rows.forEach((raw, index) => {
    const rowNumber = index + 2;
    if (!raw || typeof raw !== 'object') {
      errors.push({ row: rowNumber, email: '', message: 'Row is empty or unreadable.' });
      return;
    }
    const deptText = str(raw.department || raw.department_name || raw.department_code);
    let departmentId = deptText ? deptLookup.get(deptText.toLowerCase()) : null;
    if (!departmentId && deptText && /^\d+$/.test(deptText)) {
      departmentId = departments.some((d) => d.id === Number(deptText)) ? Number(deptText) : null;
    }
    if (deptText && !departmentId) {
      errors.push({
        row: rowNumber,
        email: str(raw.email),
        message: `Unknown department "${deptText}". Use a department name or code from the template.`
      });
      return;
    }

    const payload = {
      ...raw,
      department_id: departmentId || '',
      status: str(raw.status) || 'Active',
      employment_type: str(raw.employment_type) || 'Full-time'
    };
    const { data, errors: rowErrors } = validateEmployee(payload);
    if (rowErrors.length) {
      errors.push({ row: rowNumber, email: data.email, message: rowErrors[0] });
      return;
    }
    if (existingEmails.has(data.email)) {
      errors.push({ row: rowNumber, email: data.email, message: 'An employee with this email already exists.' });
      return;
    }
    const repeated = UNIQUE_NUMBERS.find(([field]) => data[field] && taken[field].has(data[field]));
    if (repeated) {
      errors.push({ row: rowNumber, email: data.email, message: `Another employee already has this ${repeated[1]}.` });
      return;
    }
    for (const [field] of UNIQUE_NUMBERS) if (data[field]) taken[field].add(data[field]);
    existingEmails.add(data.email);
    valid.push(data);
  });

  let created = 0;
  const insertEmployee = db.prepare(
    `INSERT INTO employees
      (employee_code, first_name, last_name, email, phone, dob, gender, address, department_id,
       designation, joining_date, employment_type, status, monthly_salary,
       exit_date, exit_reason, pf_enabled, esi_enabled, pt_enabled, eps_enabled, ${PAY_DETAIL_FIELDS.join(', ')})
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  if (valid.length > 0) {
    db.exec('BEGIN');
    try {
      for (const data of valid) {
        const code = nextEmployeeCode();
        const result = insertEmployee.run(
          code,
          data.first_name,
          data.last_name,
          data.email,
          data.phone,
          data.dob,
          data.gender,
          data.address,
          data.department_id,
          data.designation,
          data.joining_date,
          data.employment_type,
          data.status,
          data.monthly_salary,
          data.exit_date,
          data.exit_reason,
          data.pf_enabled,
          data.esi_enabled,
          data.pt_enabled,
          data.eps_enabled,
          ...PAY_DETAIL_FIELDS.map((field) => data[field])
        );
        createOnboardingForEmployee(Number(result.lastInsertRowid), data.joining_date);
        created += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  if (created > 0) {
    logAudit(req, 'imported employees', 'Employee', '', `${created} employee(s) imported from CSV`);
    notifyUsers(managerUserIds(), {
      title: `${created} employee${created === 1 ? '' : 's'} imported`,
      body: 'Onboarding checklists were created for each new employee.',
      type: 'onboarding',
      link: '/onboarding'
    });
  }

  res.json({ created, skipped: errors.length, errors, total: rows.length });
});

router.get('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (req.user.role === 'employee' && req.user.employeeId !== id) {
    return res.status(403).json({ error: 'You can only view your own profile.' });
  }

  const employee = db.prepare(`${EMPLOYEE_SELECT} WHERE e.id = ?`).get(id);
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });

  const login =
    db
      .prepare('SELECT id, email, role, active, must_change_password FROM users WHERE employee_id = ?')
      .get(id) ?? null;

  res.json({ employee, login, onboarding: onboardingSummary(id) });
});

router.post('/', requireRole('admin', 'hr'), (req, res) => {
  const body = req.body ?? {};
  const { data, errors } = validateEmployee(body);
  errors.push(...extraChecks(data));
  if (errors.length) return res.status(400).json({ error: errors[0], errors });

  const dupEmp = db.prepare('SELECT id FROM employees WHERE lower(email) = lower(?)').get(data.email);
  if (dupEmp) return res.status(409).json({ error: 'An employee with this email already exists.' });

  const createLogin = Boolean(body.create_login);
  let loginRole = 'employee';
  let loginPassword = '';
  if (createLogin) {
    loginRole = ROLES.includes(body.login_role) ? body.login_role : 'employee';
    if (loginRole === 'admin' && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only an administrator can grant admin access.' });
    }
    // N2: only a company owner may grant HR or administrator portal roles.
    if (['hr', 'admin'].includes(loginRole) && !req.user.isOwner) {
      return res.status(403).json({ error: 'Only a company owner can grant HR or administrator portal access.' });
    }
    // With email set up the password can be left out: the person chooses one from the invitation.
    loginPassword = typeof body.login_password === 'string' ? body.login_password : '';
    if (!loginPassword && mailEnabled) loginPassword = crypto.randomBytes(24).toString('base64url');
    if (loginPassword.length < 10) {
      return res.status(400).json({ error: 'Portal password must be at least 10 characters.' });
    }
    const dupUser = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(data.email);
    if (dupUser) {
      return res.status(409).json({ error: 'A portal account already uses this email address.' });
    }
  }

  const code = nextEmployeeCode();

  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `INSERT INTO employees
          (employee_code, first_name, last_name, email, phone, dob, gender, address, department_id,
           designation, joining_date, employment_type, status, monthly_salary, reporting_manager_id,
           probation_end_date, confirmation_date, exit_date, exit_reason, pf_enabled, esi_enabled, pt_enabled,
           eps_enabled, ${PAY_DETAIL_FIELDS.join(', ')})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        code,
        data.first_name,
        data.last_name,
        data.email,
        data.phone,
        data.dob,
        data.gender,
        data.address,
        data.department_id,
        data.designation,
        data.joining_date,
        data.employment_type,
        data.status,
        data.monthly_salary,
        data.reporting_manager_id,
        data.probation_end_date,
        data.confirmation_date,
        data.exit_date,
        data.exit_reason,
        data.pf_enabled,
        data.esi_enabled,
        data.pt_enabled,
        data.eps_enabled,
        ...PAY_DETAIL_FIELDS.map((field) => data[field])
      );
    const id = Number(result.lastInsertRowid);

    if (createLogin) {
      db.prepare(
        'INSERT INTO users (name, email, password_hash, role, employee_id, active, must_change_password) VALUES (?, ?, ?, ?, ?, 1, 1)'
      ).run(
        `${data.first_name} ${data.last_name}`,
        data.email,
        hashPassword(loginPassword),
        loginRole,
        id
      );
    }

    createOnboardingForEmployee(id, data.joining_date);
    db.exec('COMMIT');

    const employee = db.prepare(`${EMPLOYEE_SELECT} WHERE e.id = ?`).get(id);
    const login = db.prepare('SELECT id, name, email, role, active FROM users WHERE employee_id = ?').get(id) ?? null;
    if (login) sendInvitation(login);
    logAudit(req, 'created employee', 'Employee', id, `${code} — ${data.first_name} ${data.last_name}, ${data.designation}`);
    notifyUsers(managerUserIds(), {
      title: 'New employee onboarded',
      body: `${data.first_name} ${data.last_name} (${code}) joined as ${data.designation}. An onboarding checklist was created.`,
      type: 'onboarding',
      link: '/onboarding'
    });
    res.status(201).json({ employee, login, invited: Boolean(login) && mailEnabled, onboarding: onboardingSummary(id) });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

router.put('/:id', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM employees WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Employee not found.' });

  const { data, errors } = validateEmployee(req.body ?? {}, existing);
  errors.push(...extraChecks(data, id));
  if (errors.length) return res.status(400).json({ error: errors[0], errors });

  const dupEmp = db
    .prepare('SELECT id FROM employees WHERE lower(email) = lower(?) AND id != ?')
    .get(data.email, id);
  if (dupEmp) return res.status(409).json({ error: 'Another employee already uses this email address.' });

  const linked = db.prepare('SELECT id, name, email, role, is_owner, active FROM users WHERE employee_id = ?').get(id);

  // Owner decision Q1: nobody changes their own salary/statutory flags; pay changes for
  // HR/administrator employees require a company owner.
  const detailsChanged = PAY_DETAIL_FIELDS.filter((field) => existing[field] !== data[field]);
  const payFieldsChanged =
    detailsChanged.length > 0 ||
    Number(existing.monthly_salary) !== Number(data.monthly_salary) ||
    Number(existing.pf_enabled) !== Number(data.pf_enabled) ||
    Number(existing.esi_enabled) !== Number(data.esi_enabled) ||
    Number(existing.pt_enabled) !== Number(data.pt_enabled) ||
    Number(existing.eps_enabled) !== Number(data.eps_enabled);
  if (payFieldsChanged) {
    if (req.user.employeeId != null && req.user.employeeId === id && !isSoleActiveOwner(req.user)) {
      return res.status(403).json({ error: 'You cannot change your own salary, bank or statutory details.' });
    }
    if (linked && ['admin', 'hr'].includes(linked.role) && !req.user.isOwner) {
      return res.status(403).json({
        error: 'Salary, bank and statutory changes for HR and administrators can only be made by a company owner.'
      });
    }
  }

  // N3: only a company owner may change the status or exit date of an HR/administrator employee,
  // and the last active company owner must never be resigned through the employee record.
  const statusOrExitChanged =
    data.status !== existing.status || (existing.exit_date || '') !== (data.exit_date || '');
  if (statusOrExitChanged && linked && ['admin', 'hr'].includes(linked.role) && !req.user.isOwner) {
    return res.status(403).json({
      error: 'Only a company owner can change the status or exit date of an HR or administrator employee.'
    });
  }
  if (linked && data.status === 'Resigned' && statusOrExitChanged) {
    if (isProtectedOwner(linked.id, req.user)) {
      return res.status(403).json({ error: 'Only the company owner themselves can record their own exit.' });
    }
    if (linked.is_owner && linked.active && !hasOtherActiveOwner(linked.id)) {
      return res.status(400).json({ error: 'At least one active company owner is required.' });
    }
  }

  // The linked login email is only synced when the employee's own email changes. (Comparing the
  // login email to the employee email would rewrite logins that intentionally differ, e.g. hr@….)
  const employeeEmailChanged = existing.email.toLowerCase() !== data.email.toLowerCase();

  if (linked && employeeEmailChanged) {
    // N1: only a company owner may change a company owner's login email (even via an admin caller).
    if (linked.is_owner && !req.user.isOwner) {
      return res.status(403).json({ error: "Only a company owner can change a company owner's login email." });
    }
    if (isProtectedOwner(linked.id, req.user)) {
      return res.status(403).json({ error: "You cannot change another company owner's login email." });
    }
    // Whoever receives a login's email can reset its password, so HR cannot redirect a colleague's.
    if (['hr', 'admin'].includes(linked.role) && req.user.role !== 'admin' && linked.id !== req.user.id) {
      return res.status(403).json({ error: 'Only an administrator can change the login email of HR and administrator accounts.' });
    }
    const clash = db
      .prepare('SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?')
      .get(data.email, linked.id);
    if (clash) {
      return res.status(409).json({ error: 'Another portal account already uses this email address.' });
    }
  }

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE employees SET
        first_name = ?, last_name = ?, email = ?, phone = ?, dob = ?, gender = ?, address = ?,
        department_id = ?, designation = ?, joining_date = ?, employment_type = ?, status = ?,
        monthly_salary = ?, reporting_manager_id = ?, probation_end_date = ?, confirmation_date = ?,
        exit_date = ?, exit_reason = ?, pf_enabled = ?, esi_enabled = ?, pt_enabled = ?,
        eps_enabled = ?, ${PAY_DETAIL_FIELDS.map((field) => `${field} = ?`).join(', ')}, updated_at = ?
       WHERE id = ?`
    ).run(
      data.first_name,
      data.last_name,
      data.email,
      data.phone,
      data.dob,
      data.gender,
      data.address,
      data.department_id,
      data.designation,
      data.joining_date,
      data.employment_type,
      data.status,
      data.monthly_salary,
      data.reporting_manager_id,
      data.probation_end_date,
      data.confirmation_date,
      data.exit_date,
      data.exit_reason,
      data.pf_enabled,
      data.esi_enabled,
      data.pt_enabled,
      data.eps_enabled,
      ...PAY_DETAIL_FIELDS.map((field) => data[field]),
      nowStamp(),
      id
    );

    if (linked && employeeEmailChanged) {
      db.prepare('UPDATE users SET email = ? WHERE id = ?').run(data.email, linked.id);
    }
    if (linked && (existing.first_name !== data.first_name || existing.last_name !== data.last_name)) {
      db.prepare('UPDATE users SET name = ? WHERE id = ?').run(`${data.first_name} ${data.last_name}`, linked.id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  if (linked && employeeEmailChanged) loginEmailChanged(linked, data.email);

  const changes = [];
  if (employeeEmailChanged) changes.push('email changed');
  if (existing.status !== data.status) changes.push(`status ${existing.status} → ${data.status}`);
  if (Number(existing.monthly_salary) !== Number(data.monthly_salary)) changes.push('salary updated');
  if (existing.department_id !== data.department_id) changes.push('department changed');
  const accountChanged = detailsChanged.includes('bank_account') || detailsChanged.includes('bank_ifsc');
  if (accountChanged) {
    const ending = (account) => (account ? `ending ${account.slice(-4)}` : 'none');
    changes.push(`bank account ${ending(existing.bank_account)} → ${ending(data.bank_account)}`);
    // Told to the person paid, so a changed account never goes unnoticed.
    if (linked) {
      notifyUsers([linked.id], {
        title: 'Salary bank account changed',
        body: `${data.bank_account ? `Your salary will go to the account ending ${data.bank_account.slice(-4)}.` : 'Your salary account was removed.'} If you did not ask for this, tell a company owner.`,
        type: 'payroll',
        link: '/profile'
      });
    }
  }
  const numbersChanged = detailsChanged.filter((field) => !field.startsWith('bank_'));
  if (numbersChanged.length) changes.push(`${numbersChanged.join(', ').replace('_number', '').toUpperCase()} changed`);
  logAudit(
    req,
    'updated employee',
    'Employee',
    id,
    `${data.first_name} ${data.last_name} (${existing.employee_code})${changes.length ? ` — ${changes.join(', ')}` : ''}`
  );

  const employee = db.prepare(`${EMPLOYEE_SELECT} WHERE e.id = ?`).get(id);
  const login = db.prepare('SELECT id, email, role, active FROM users WHERE employee_id = ?').get(id) ?? null;
  res.json({ employee, login, onboarding: onboardingSummary(id) });
});

// Lists only say whether there is a photo; the picture itself is fetched once and cached.
router.get('/:id/photo', (req, res) => {
  const id = Number(req.params.id);
  if (req.user.role === 'employee' && req.user.employeeId !== id) {
    return res.status(403).json({ error: 'You can only view your own photo.' });
  }
  const photo = db.prepare('SELECT photo FROM employees WHERE id = ?').get(id)?.photo;
  if (!photo) return res.status(404).json({ error: 'No photo.' });
  res.json({ photo });
});

router.patch('/:id/photo', express.json({ limit: '10mb' }), (req, res) => {
  const id = Number(req.params.id);
  if (req.user.role === 'employee' && req.user.employeeId !== id) {
    return res.status(403).json({ error: 'You can only change your own photo.' });
  }
  const existing = db.prepare('SELECT id, first_name, last_name FROM employees WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Employee not found.' });

  const photo = req.body?.photo;
  if (photo !== null && photo !== undefined) {
    if (typeof photo !== 'string' || !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(photo)) {
      return res.status(400).json({ error: 'Upload a PNG, JPG or WebP image for the profile photo.' });
    }
    if (photo.length > 1_500_000) {
      return res.status(400).json({ error: 'Profile photo must be smaller than about 1 MB.' });
    }
  }

  db.prepare('UPDATE employees SET photo = ?, updated_at = ? WHERE id = ?').run(
    photo ?? null,
    nowStamp(),
    id
  );
  logAudit(req, photo ? 'updated photo' : 'removed photo', 'Employee', id, `${existing.first_name} ${existing.last_name}`);
  res.json({ photo: photo ?? null });
});

router.delete('/:id', requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id, first_name, last_name, employee_code FROM employees WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Employee not found.' });

  // The record's linked portal account must not be the caller's own login; deleting the employee
  // would cascade-delete the signed-in admin's user row and bypass the user self-delete guard.
  const linkedAccount = db.prepare('SELECT id, role, is_owner, active FROM users WHERE employee_id = ?').get(id);
  if (linkedAccount && linkedAccount.id === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete your own account through the employee record.' });
  }

  // R1: deleting the employee also deletes the linked login, so the same owner-only rule applies.
  if (linkedAccount && ['hr', 'admin'].includes(linkedAccount.role) && !req.user.isOwner) {
    return res.status(403).json({ error: 'Only a company owner can delete an HR or administrator employee.' });
  }

  // N1: deleting the employee removes its linked login, so only a company owner may delete an
  // employee linked to a company owner, and the last active owner must never be removed.
  if (linkedAccount && linkedAccount.is_owner) {
    if (!req.user.isOwner) {
      return res.status(403).json({ error: 'Only a company owner can delete an employee linked to a company owner.' });
    }
    if (isProtectedOwner(linkedAccount.id, req.user)) {
      return res.status(403).json({
        error: "You cannot delete another company owner's record. They must give up owner status first."
      });
    }
  }

  // Protect payroll history: deleting the employee cascades payroll rows, so refuse when any
  // payslip is Processed/Paid or belongs to a locked month. Such employees should be marked
  // Resigned instead.
  const protectedPayslips = db
    .prepare(
      `SELECT COUNT(*) AS count FROM payroll p
       WHERE p.employee_id = ?
         AND (
           p.status IN ('Processed', 'Paid')
           OR EXISTS (SELECT 1 FROM payroll_locks pl WHERE pl.month = p.month AND pl.locked = 1)
         )`
    )
    .get(id).count;
  if (protectedPayslips > 0) {
    return res.status(409).json({
      error:
        'This employee has processed or paid payslips, or payslips in a locked month, so the record cannot be deleted. ' +
        'Mark the employee as Resigned instead to keep payroll history.'
    });
  }

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM users WHERE employee_id = ?').run(id);
    db.prepare('INSERT OR IGNORE INTO retired_employee_codes (employee_code) VALUES (?)').run(existing.employee_code);
    db.prepare('DELETE FROM employees WHERE id = ?').run(id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  logAudit(req, 'deleted employee', 'Employee', id, `${existing.first_name} ${existing.last_name} (${existing.employee_code}) removed with all records`);
  res.json({ message: 'Employee deleted.' });
});

export default router;
