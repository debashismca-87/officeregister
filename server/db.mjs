import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pensionEligible, splitAllowances } from './statutory.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'officeregister.db');
// Only the database's own folder: on a server the code folder can be read-only.
fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
export const dbPathResolved = dbPath;

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys = ON;');

const LEAVE_REQUESTS_SQL = `
  CREATE TABLE IF NOT EXISTS leave_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    leave_type TEXT NOT NULL CHECK (leave_type IN ('Casual', 'Sick', 'Earned', 'Comp Off', 'Unpaid')),
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    days REAL NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Cancelled')),
    reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TEXT,
    review_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    half_day INTEGER NOT NULL DEFAULT 0
  )
`;

db.exec(`
  CREATE TABLE IF NOT EXISTS departments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_code TEXT NOT NULL UNIQUE,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    phone TEXT NOT NULL DEFAULT '',
    dob TEXT,
    gender TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
    designation TEXT NOT NULL,
    joining_date TEXT NOT NULL,
    employment_type TEXT NOT NULL DEFAULT 'Full-time',
    status TEXT NOT NULL DEFAULT 'Active',
    monthly_salary REAL NOT NULL DEFAULT 0,
    reporting_manager_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
    probation_end_date TEXT,
    confirmation_date TEXT,
    exit_date TEXT,
    exit_reason TEXT NOT NULL DEFAULT '',
    photo TEXT,
    pf_enabled INTEGER NOT NULL DEFAULT 1,
    esi_enabled INTEGER NOT NULL DEFAULT 0,
    eps_enabled INTEGER NOT NULL DEFAULT 1,
    pt_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('admin', 'hr', 'employee')),
    employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
    active INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    is_owner INTEGER NOT NULL DEFAULT 0,
    token_version INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Present' CHECK (status IN ('Present', 'Absent', 'Half Day', 'Leave', 'WFH')),
    check_in TEXT,
    check_out TEXT,
    notes TEXT NOT NULL DEFAULT '',
    UNIQUE (employee_id, date)
  );

  ${LEAVE_REQUESTS_SQL};

  CREATE TABLE IF NOT EXISTS payroll (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    month TEXT NOT NULL,
    basic_salary REAL NOT NULL,
    allowances REAL NOT NULL DEFAULT 0,
    deductions REAL NOT NULL DEFAULT 0,
    net_pay REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Processed', 'Paid')),
    notes TEXT NOT NULL DEFAULT '',
    processed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    bonus REAL NOT NULL DEFAULT 0,
    arrears REAL NOT NULL DEFAULT 0,
    pf REAL NOT NULL DEFAULT 0,
    esi REAL NOT NULL DEFAULT 0,
    professional_tax REAL NOT NULL DEFAULT 0,
    tds REAL NOT NULL DEFAULT 0,
    other_deductions REAL NOT NULL DEFAULT 0,
    payment_date TEXT,
    UNIQUE (employee_id, month)
  );

  CREATE TABLE IF NOT EXISTS holidays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'Public Holiday',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT 'system',
    link TEXT NOT NULL DEFAULT '',
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    user_name TEXT NOT NULL DEFAULT 'System',
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL DEFAULT '',
    entity_id TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS employee_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'Other',
    title TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    size INTEGER NOT NULL DEFAULT 0,
    content BLOB NOT NULL,
    uploaded_by INTEGER,
    uploaded_by_name TEXT NOT NULL DEFAULT '',
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS onboardings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL UNIQUE REFERENCES employees(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'Not started',
    target_date TEXT,
    notes TEXT NOT NULL DEFAULT '',
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS onboarding_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    onboarding_id INTEGER NOT NULL REFERENCES onboardings(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    assignee TEXT NOT NULL DEFAULT 'HR',
    due_date TEXT,
    done INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    position INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS retired_employee_codes (
    employee_code TEXT PRIMARY KEY
  );

  CREATE TABLE IF NOT EXISTS password_links (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    name TEXT NOT NULL,
    effective_from TEXT NOT NULL DEFAULT '',
    value TEXT NOT NULL,
    PRIMARY KEY (name, effective_from)
  );

  CREATE TABLE IF NOT EXISTS leave_adjustments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    year INTEGER NOT NULL,
    leave_type TEXT NOT NULL CHECK (leave_type IN ('Casual', 'Sick', 'Earned', 'Comp Off')),
    days REAL NOT NULL,
    reason TEXT NOT NULL,
    created_by_name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS payroll_locks (
    month TEXT PRIMARY KEY,
    locked INTEGER NOT NULL DEFAULT 0,
    locked_at TEXT,
    locked_by TEXT
  );
`);

// Upgrade path for databases created before "Comp Off" leave type existed.
function migrateLeaveRequestsCheck() {
  const table = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'leave_requests'")
    .get();
  if (!table?.sql || table.sql.includes("'Comp Off'")) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN;');
  try {
    db.exec('ALTER TABLE leave_requests RENAME TO leave_requests_legacy;');
    db.exec(LEAVE_REQUESTS_SQL + ';');
    const legacyColumns = db
      .prepare('PRAGMA table_info(leave_requests_legacy)')
      .all()
      .map((c) => c.name);
    const halfDayExpr = legacyColumns.includes('half_day') ? 'half_day' : '0';
    db.exec(`
      INSERT INTO leave_requests
        (id, employee_id, leave_type, start_date, end_date, days, reason, status,
         reviewed_by, reviewed_at, review_note, created_at, half_day)
      SELECT id, employee_id, leave_type, start_date, end_date, days, reason, status,
             reviewed_by, reviewed_at, review_note, created_at, ${halfDayExpr}
      FROM leave_requests_legacy;
    `);
    db.exec('DROP TABLE leave_requests_legacy;');
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

migrateLeaveRequestsCheck();

function ensureColumn(table, column, ddl) {
  const columns = db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((c) => c.name);
  if (!columns.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl};`);
    return true;
  }
  return false;
}

ensureColumn('employees', 'reporting_manager_id', 'INTEGER');
ensureColumn('employees', 'probation_end_date', 'TEXT');
ensureColumn('employees', 'confirmation_date', 'TEXT');
ensureColumn('employees', 'exit_date', 'TEXT');
ensureColumn('employees', 'exit_reason', "TEXT NOT NULL DEFAULT ''");
ensureColumn('employees', 'photo', 'TEXT');
ensureColumn('employees', 'pf_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('employees', 'esi_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('employees', 'pt_enabled', 'INTEGER NOT NULL DEFAULT 1');
if (ensureColumn('employees', 'eps_enabled', 'INTEGER NOT NULL DEFAULT 1')) {
  const setPension = db.prepare('UPDATE employees SET eps_enabled = ? WHERE id = ?');
  for (const row of db.prepare('SELECT id, monthly_salary FROM employees').all()) {
    setPension.run(pensionEligible(Number(row.monthly_salary)) ? 1 : 0, row.id);
  }
}

ensureColumn('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'token_version', 'INTEGER NOT NULL DEFAULT 0');
const addedOwnerColumn = ensureColumn('users', 'is_owner', 'INTEGER NOT NULL DEFAULT 0');
if (addedOwnerColumn) {
  // Existing databases: promote the earliest administrator to company owner so the
  // owner-approval rules have someone who can approve HR/admin leave and pay changes.
  db.exec(
    "UPDATE users SET is_owner = 1 WHERE id = (SELECT MIN(id) FROM users WHERE role = 'admin')"
  );
}
ensureColumn('leave_requests', 'half_day', 'INTEGER NOT NULL DEFAULT 0');

ensureColumn('payroll', 'bonus', 'REAL NOT NULL DEFAULT 0');
ensureColumn('payroll', 'arrears', 'REAL NOT NULL DEFAULT 0');
ensureColumn('payroll', 'pf', 'REAL NOT NULL DEFAULT 0');
ensureColumn('payroll', 'esi', 'REAL NOT NULL DEFAULT 0');
ensureColumn('payroll', 'professional_tax', 'REAL NOT NULL DEFAULT 0');
ensureColumn('payroll', 'tds', 'REAL NOT NULL DEFAULT 0');
ensureColumn('payroll', 'other_deductions', 'REAL NOT NULL DEFAULT 0');
ensureColumn('payroll', 'payment_date', 'TEXT');
// Q3/Q4: how the basic pay was worked out. NULL on payslips generated before these existed.
ensureColumn('payroll', 'monthly_salary', 'REAL');
ensureColumn('payroll', 'month_days', 'INTEGER');
ensureColumn('payroll', 'employed_days', 'INTEGER');
ensureColumn('payroll', 'unpaid_days', 'REAL');
ensureColumn('payroll', 'unpaid_amount', 'REAL');
// Q12: what the company pays on top of net pay. NULL on payslips generated before these existed.
for (const column of ['employer_eps', 'employer_epf', 'employer_edli', 'employer_admin', 'employer_esi']) {
  ensureColumn('payroll', column, 'REAL');
}

// Q13: the two parts of allowances. Unpaid payslips get them here; paid ones never change and stay NULL.
ensureColumn('payroll', 'hra', 'REAL');
if (ensureColumn('payroll', 'conveyance', 'REAL')) {
  const setParts = db.prepare('UPDATE payroll SET hra = ?, conveyance = ? WHERE id = ?');
  for (const row of db.prepare("SELECT id, allowances FROM payroll WHERE status <> 'Paid'").all()) {
    const { hra, conveyance } = splitAllowances(Number(row.allowances));
    setParts.run(hra, conveyance, row.id);
  }
}

// Where salary is paid, and the numbers its returns are filed under.
export const PAY_DETAIL_FIELDS = ['bank_name', 'bank_account', 'bank_ifsc', 'pan', 'uan', 'esi_number'];
for (const column of PAY_DETAIL_FIELDS) ensureColumn('employees', column, "TEXT NOT NULL DEFAULT ''");
// The last digits of the account a payslip was paid to, kept as they were on the day.
ensureColumn('payroll', 'paid_to', "TEXT NOT NULL DEFAULT ''");

// N4: Resigned employees must have an exit date. Existing rows without one get a fixed stored
// date (last-updated date, then joining date) instead of a window that renews from today.
db.exec(`
  UPDATE employees
  SET exit_date = COALESCE(date(updated_at), date(joining_date), date('now'))
  WHERE status = 'Resigned' AND (exit_date IS NULL OR trim(exit_date) = '');
`);

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance (date);
  CREATE INDEX IF NOT EXISTS idx_leave_adjustments_employee ON leave_adjustments (employee_id);
  CREATE INDEX IF NOT EXISTS idx_leave_employee ON leave_requests (employee_id);
  CREATE INDEX IF NOT EXISTS idx_payroll_month ON payroll (month);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, read);
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at);
  CREATE INDEX IF NOT EXISTS idx_documents_employee ON employee_documents (employee_id);
  CREATE INDEX IF NOT EXISTS idx_onboarding_tasks_parent ON onboarding_tasks (onboarding_id);
`);

export function hasData() {
  return db.prepare('SELECT COUNT(*) AS c FROM users').get().c > 0;
}

/** The next code, never one that was used before, even by an employee who has been deleted. */
export function nextEmployeeCode() {
  const row = db
    .prepare(
      `SELECT MAX(
         COALESCE((SELECT MAX(CAST(substr(employee_code, 5) AS INTEGER)) FROM employees WHERE employee_code LIKE 'EMP-%'), 0),
         COALESCE((SELECT MAX(CAST(substr(employee_code, 5) AS INTEGER)) FROM retired_employee_codes), 0)
       ) AS max_no`
    )
    .get();
  return `EMP-${String(Number(row.max_no) + 1).padStart(4, '0')}`;
}
