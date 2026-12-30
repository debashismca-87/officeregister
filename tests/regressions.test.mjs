// Regression tests for the third review (R1, R2, R4, R5) and items 3.5, 4.1, 4.4, 4.5 and 4.7.
// Runs its own server and scratch database in the system temp folder.
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-regressions-'));
const dbPath = path.join(workDir, 'app.db');
const PORT = 4996;
const base = `http://localhost:${PORT}/api`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
let failures = 0;
function check(name, condition, extra) {
  checks += 1;
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${extra === undefined ? '' : ` — ${JSON.stringify(extra)}`}`);
  }
}

function day(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function runNode(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env } });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('exit', (code) => resolve({ code, output }));
  });
}

function dbRun(file, sql, ...params) {
  const conn = new DatabaseSync(file);
  try {
    return conn.prepare(sql).run(...params);
  } finally {
    conn.close();
  }
}

function dbGet(file, sql, ...params) {
  const conn = new DatabaseSync(file, { readOnly: true });
  try {
    return conn.prepare(sql).get(...params);
  } finally {
    conn.close();
  }
}

async function call(method, uri, token, body) {
  const res = await fetch(base + uri, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const login = async (email, password) => (await call('POST', '/auth/login', null, { email, password })).data?.token;

const server = spawn(process.execPath, ['server/index.mjs'], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), DB_PATH: dbPath, JWT_SECRET: 'regression-test-secret', SEED_DEMO_DATA: '1', AUTO_BACKUP: 'off' },
  stdio: 'ignore'
});
const serverExit = new Promise((resolve) => server.on('exit', resolve));

try {
  let up = false;
  for (let i = 0; i < 60 && !up; i += 1) {
    up = await fetch(`${base}/health`).then((r) => r.ok).catch(() => false);
    if (!up) await sleep(150);
  }
  if (!up) throw new Error('Test server did not start');

  const owner = await login('admin@chakraborty.in', 'Admin@123');
  const hr = await login('hr@chakraborty.in', 'Hr@1234');
  const rahul = await login('rahul.banerjee@chakraborty.in', 'Welcome@123');
  const employees = (await call('GET', '/employees', owner)).data.items;
  const template = { ...employees[1], status: 'Active', exit_date: null, reporting_manager_id: null };

  async function createWithLogin(firstName, email, role) {
    const res = await call('POST', '/employees', owner, {
      ...template, first_name: firstName, email, create_login: true, login_role: role, login_password: 'Temp@123456'
    });
    const temp = await login(email, 'Temp@123456');
    const changed = await call('POST', '/auth/change-password', temp, {
      current_password: 'Temp@123456', new_password: 'Changed@123456'
    });
    return { employee: res.data.employee, userId: res.data.login.id, token: changed.data.token };
  }

  // ---------- R1: only an owner may delete HR/administrator logins ----------
  const admin2 = await createWithLogin('Second', 'second.admin@test.in', 'admin');
  const hr2 = await createWithLogin('Another', 'another.hr@test.in', 'hr');
  const plain = await createWithLogin('Plain', 'plain.staff@test.in', 'employee');
  let res = await call('DELETE', `/users/${hr2.userId}`, admin2.token);
  check('R1 non-owner admin cannot delete an HR login', res.status === 403, res);
  res = await call('DELETE', `/employees/${hr2.employee.id}`, admin2.token);
  check('R1 non-owner admin cannot delete an HR-linked employee', res.status === 403, res);
  res = await call('DELETE', `/users/${plain.userId}`, admin2.token);
  check('R1 non-owner admin can still delete an employee login', res.status === 200, res);
  res = await call('DELETE', `/users/${hr2.userId}`, owner);
  check('R1 owner can delete an HR login', res.status === 200, res);

  // ---------- R2: a sole active owner may link their own employee record ----------
  const ownerId = (await call('GET', '/auth/me', owner)).data.user.id;
  const free = employees.find((e) => !e.portal_role && e.status === 'Active');
  res = await call('PATCH', `/users/${ownerId}`, owner, { employee_id: free.id });
  check('R2 sole owner can link their own employee record', res.status === 200 && res.data.user.employee_id === free.id, res);
  const owner2 = (await call('POST', '/users', owner, {
    name: 'Owner Two', email: 'owner.two@test.in', password: 'Temp@123456', role: 'admin', is_owner: true
  })).data.user;
  // The second owner counts once they have signed in and set their own password.
  const owner2Temp = await login('owner.two@test.in', 'Temp@123456');
  const owner2Token = (await call('POST', '/auth/change-password', owner2Temp, {
    current_password: 'Temp@123456', new_password: 'Changed@123456'
  })).data.token;
  res = await call('PATCH', `/users/${ownerId}`, owner, { employee_id: null });
  check('R2 owner cannot change their own link when another owner is active', res.status === 400, res);
  await call('PATCH', `/users/${owner2.id}`, owner2Token, { is_owner: false });
  await call('DELETE', `/users/${owner2.id}`, owner);
  res = await call('PATCH', `/users/${admin2.userId}`, admin2.token, { employee_id: null });
  check('R2 non-owner admin still cannot change their own link', res.status === 400, res);

  // ---------- R4: exit dates ----------
  const leaver = await createWithLogin('Leaver', 'leaver@test.in', 'employee');
  const put = (patch) => call('PUT', `/employees/${leaver.employee.id}`, hr, { ...leaver.employee, ...patch });
  res = await put({ status: 'Active', exit_date: day(-30) });
  check('R4 exit date is refused unless the status is Resigned', res.status === 400, res);
  res = await put({ status: 'Resigned', exit_date: '2001-01-01' });
  check('R4 exit date before joining is refused', res.status === 400, res);
  res = await call('POST', '/employees/import', hr, {
    rows: [{ ...template, email: 'badexit@test.in', department: template.department_code, exit_date: day(-1) }]
  });
  check('R4 CSV import refuses an exit date for an active employee', res.data.created === 0 && res.data.errors.length === 1, res);
  res = await put({ status: 'Resigned', exit_date: day(20) });
  check('R4 a future exit date is accepted for notice', res.status === 200, res);
  res = await call('POST', '/leaves', leaver.token, {
    leave_type: 'Unpaid', start_date: day(10), end_date: day(30), reason: 'Past exit'
  });
  check('R4 leave ending after the exit date is refused', res.status === 400 && /exit date/i.test(res.data.error), res);
  res = await call('POST', '/leaves', leaver.token, {
    leave_type: 'Unpaid', start_date: day(2), end_date: day(9), reason: 'Within notice'
  });
  check('R4 leave within the notice period is accepted', res.status === 201, res);
  const beforeCount = (await call('GET', '/dashboard', hr)).data;
  await put({ status: 'Resigned', exit_date: day(-1) });
  const afterCount = (await call('GET', '/dashboard', hr)).data;
  const active = (d) => d.overview.activeEmployees;
  check('R4 dashboard counts staff on notice until their exit date', active(beforeCount) === active(afterCount) + 1, [
    active(beforeCount), active(afterCount)
  ]);

  // ---------- 4.1: half-day check-in (rows written directly so any calendar day works) ----------
  const rahulId = (await call('GET', '/auth/me', rahul)).data.user.employeeId;
  dbRun(dbPath, 'DELETE FROM attendance WHERE employee_id = ? AND date = ?', rahulId, day());
  dbRun(
    dbPath,
    "UPDATE leave_requests SET status = 'Cancelled' WHERE employee_id = ? AND start_date <= ? AND end_date >= ?",
    rahulId, day(), day()
  );
  dbRun(
    dbPath,
    "INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days, reason, status, half_day) VALUES (?, 'Casual', ?, ?, 0.5, 'Half', 'Approved', 1)",
    rahulId, day(), day()
  );
  dbRun(dbPath, "INSERT INTO attendance (employee_id, date, status) VALUES (?, ?, 'Half Day')", rahulId, day());
  res = await call('POST', '/attendance/check-in', rahul);
  check('4.1 half-day staff can check in and stay Half Day', res.status === 200 && res.data.record.status === 'Half Day', res);
  res = await call('POST', '/attendance/check-out', rahul);
  check('4.1 half-day staff can check out and stay Half Day', res.status === 200 && res.data.record.status === 'Half Day', res);
  dbRun(dbPath, 'DELETE FROM attendance WHERE employee_id = ? AND date = ?', rahulId, day());
  res = await call('POST', '/attendance/check-in', rahul);
  check('4.1 check-in uses Half Day even if the attendance row was cleared', res.data?.record?.status === 'Half Day', res);
  dbRun(dbPath, 'DELETE FROM attendance WHERE employee_id = ? AND date = ?', rahulId, day());
  dbRun(dbPath, "UPDATE leave_requests SET half_day = 0, days = 1 WHERE employee_id = ? AND reason = 'Half'", rahulId);
  res = await call('POST', '/attendance/check-in', rahul);
  check('4.1 full-day leave still blocks check-in', res.status === 400, res);

  // ---------- 4.4: timestamps use local time ----------
  const near = (stamp) => Math.abs(new Date(String(stamp).replace(' ', 'T')) - Date.now()) < 120000;
  const target = employees.find((e) => e.status === 'Active' && e.id !== rahulId && e.id !== free.id);
  res = await call('POST', '/leaves', hr, {
    employee_id: target.id, leave_type: 'Unpaid', start_date: day(200), end_date: day(206), reason: 'Stamp'
  });
  check('4.4 leave request is stamped in local time', near(res.data.item?.created_at), res.data);
  const notice = (await call('GET', '/notifications', hr)).data.notifications[0];
  check('4.4 notification is stamped in local time', near(notice.created_at), notice);
  res = await call('POST', `/employees/${target.id}/documents`, hr, {
    title: 'Note', file_name: 'a.txt', mime_type: 'text/plain', data: 'aGk='
  });
  check('4.4 document is stamped in local time', near(res.data.document?.uploaded_at), res.data);

  // ---------- 4.5: bad input ----------
  const month = day().slice(0, 7);
  await call('POST', '/payroll/generate', hr, { month });
  const slip = (await call('GET', `/payroll?month=${month}`, hr)).data.rows.find((r) => !r.portal_role && r.status !== 'Paid');
  res = await call('PATCH', `/payroll/${slip?.id}`, hr, { status: 'constructor' });
  check('4.5 unknown payslip status returns 400', res.status === 400, res);
  res = await call('POST', '/holidays/import', hr, { rows: [null, 'text', { date: '2099-02-03', name: 'Valid' }] });
  check('4.5 unreadable holiday rows become row errors', res.status === 200 && res.data.created === 1 && res.data.errors.length === 2, res);

  // ---------- 3.5: CSV yes/no values ----------
  const flagRow = (email, value) => ({
    ...template, email, department: template.department_code, pf_enabled: value, esi_enabled: value, pt_enabled: value
  });
  res = await call('POST', '/employees/import', hr, {
    rows: [
      flagRow('f1@test.in', ' TRUE '), flagRow('f2@test.in', 'yes'), flagRow('f3@test.in', 'No'),
      flagRow('f4@test.in', ''), flagRow('f5@test.in', 'maybe')
    ]
  });
  const flags = (email) => {
    const row = dbGet(dbPath, 'SELECT pf_enabled p, esi_enabled e, pt_enabled t FROM employees WHERE email = ?', email);
    return row ? `${row.p}${row.e}${row.t}` : null;
  };
  check('3.5 TRUE and yes turn deductions on', flags('f1@test.in') === '111' && flags('f2@test.in') === '111', [flags('f1@test.in'), flags('f2@test.in')]);
  check('3.5 No turns deductions off', flags('f3@test.in') === '000', flags('f3@test.in'));
  check('3.5 blank uses the defaults', flags('f4@test.in') === '101', flags('f4@test.in'));
  check('3.5 other values are row errors', flags('f5@test.in') === null && res.data.errors.length === 1, res.data);

  // ---------- 4.7: department audit ----------
  const dept = (await call('POST', '/departments', hr, { name: 'Audit Dept', code: 'AUD' })).data.department;
  await call('PUT', `/departments/${dept.id}`, hr, { name: 'Audit Dept 2', code: 'AUD' });
  await call('DELETE', `/departments/${dept.id}`, owner);
  const audited = dbGet(dbPath, "SELECT COUNT(*) AS c FROM audit_log WHERE entity_type = 'Department' AND entity_id = ?", String(dept.id)).c;
  check('4.7 department create, update and delete are audited', audited === 3, audited);

  // ---------- R5: seeding never wipes data silently ----------
  const seedDb = path.join(workDir, 'seed.db');
  let seed = await runNode(['server/seed-cli.mjs'], { DB_PATH: seedDb });
  check('R5 seed works on an empty database', seed.code === 0, seed);
  dbRun(seedDb, "UPDATE users SET name = 'Keep Me' WHERE id = 1");
  seed = await runNode(['server/seed-cli.mjs'], { DB_PATH: seedDb });
  check(
    'R5 seed refuses a database with data',
    seed.code !== 0 && /--force/.test(seed.output) && dbGet(seedDb, 'SELECT name FROM users WHERE id = 1').name === 'Keep Me',
    seed
  );
  seed = await runNode(['server/seed-cli.mjs', '--force'], { DB_PATH: seedDb });
  const backupDir = path.join(workDir, 'backups');
  const backups = fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : [];
  check(
    'R5 seed --force backs up the old data first',
    seed.code === 0 && backups.length === 1 &&
      dbGet(path.join(backupDir, backups[0]), 'SELECT name FROM users WHERE id = 1').name === 'Keep Me',
    { seed, backups }
  );
} catch (err) {
  failures += 1;
  console.error('TEST RUN ERROR:', err);
} finally {
  server.kill();
  await serverExit;
  fs.rmSync(workDir, { recursive: true, force: true });
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  process.exitCode = failures === 0 ? 0 : 1;
}
