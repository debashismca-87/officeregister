import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testDb = path.join(root, 'server', 'data', 'test-officeregister.db');
// The scratch database lives in server/data, beside the real backups.
process.env.AUTO_BACKUP = 'off';
const PORT = 4999;
const base = `http://localhost:${PORT}/api`;
const TEST_JWT_SECRET = 'chakraborty-enterprise-integration-test-secret';
const OLD_DEFAULT_SECRET = 'chakraborty-enterprise-dev-secret-change-me';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isoOfDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function testDay(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return isoOfDate(d);
}
function testYear() {
  return new Date().getFullYear();
}
function testDow(dateStr) {
  return new Date(`${dateStr}T12:00:00`).getDay();
}
function testAddDays(dateStr, days) {
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + days);
  return isoOfDate(d);
}
function testMonday(weeks = 0) {
  const d = new Date();
  const dow = d.getDay();
  d.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1) + weeks * 7);
  return isoOfDate(d);
}
function testPickWorkingDate(startDate, holidaySet) {
  let d = startDate;
  for (let i = 0; i < 45; i += 1) {
    const dow = testDow(d);
    if (dow !== 0 && dow !== 6 && !holidaySet.has(d)) return d;
    d = testAddDays(d, 1);
  }
  return startDate;
}

function removeDbFiles(file) {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(file + suffix);
    } catch {
      // ignore
    }
  }
}

function dbWrite(sql, ...params) {
  const conn = new DatabaseSync(testDb);
  try {
    conn.prepare(sql).run(...params);
  } finally {
    conn.close();
  }
}

/** Spawns a one-off node process, capturing output and exit info. */
function spawnNode(args, { env = {}, removeEnv = [] } = {}) {
  const merged = { ...process.env, ...env };
  for (const key of removeEnv) delete merged[key];
  const child = spawn(process.execPath, args, { cwd: root, env: merged, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve({ code, signal }));
  });
  return { child, exited, getStdout: () => stdout, getStderr: () => stderr };
}

/**
 * 1.2: the API server must refuse to start without JWT_SECRET, with a clear message.
 * Before the fix the server starts with a default secret and accepts forged admin tokens.
 */
async function checkStartupRequiresJwtSecret() {
  const dbPath = path.join(root, 'server', 'data', 'test-jwt-startup.db');
  removeDbFiles(dbPath);
  const proc = spawnNode(['server/index.mjs'], {
    env: { PORT: '4998', DB_PATH: dbPath },
    removeEnv: ['JWT_SECRET', 'SEED_DEMO_DATA']
  });
  let exitInfo = null;
  proc.exited.then((info) => {
    exitInfo = info;
  });
  let started = false;
  const deadline = Date.now() + 6000;
  while (!exitInfo && Date.now() < deadline) {
    try {
      const res = await fetch('http://localhost:4998/api/health');
      if (res.ok) {
        started = true;
        break;
      }
    } catch {
      // not up yet
    }
    await sleep(150);
  }
  let forgedAccepted = false;
  if (started) {
    const forged = jwt.sign({ sub: 1, role: 'admin', employeeId: null }, OLD_DEFAULT_SECRET, { expiresIn: '1h' });
    try {
      const res = await fetch('http://localhost:4998/api/users', { headers: { Authorization: `Bearer ${forged}` } });
      forgedAccepted = res.status !== 401;
    } catch {
      // ignore
    }
    proc.child.kill();
    await proc.exited;
  }
  const output = `${proc.getStdout()}\n${proc.getStderr()}`;
  check(
    'server refuses to start without JWT_SECRET',
    !started && Boolean(exitInfo) && exitInfo.code !== 0 && /JWT_SECRET/.test(output),
    JSON.stringify({ started, forgedAccepted, exit: exitInfo, output: output.slice(0, 300) })
  );
  removeDbFiles(dbPath);
}

/** 1.3 watch-out: server/seed.mjs imports auth.mjs, so `npm run seed` must work without JWT_SECRET. */
async function checkSeedCliRunsWithoutJwtSecret() {
  const dbPath = path.join(root, 'server', 'data', 'test-seedcli-no-secret.db');
  removeDbFiles(dbPath);
  const proc = spawnNode(['server/seed-cli.mjs'], { env: { DB_PATH: dbPath }, removeEnv: ['JWT_SECRET'] });
  let exitInfo = null;
  proc.exited.then((info) => {
    exitInfo = info;
  });
  const deadline = Date.now() + 20000;
  while (!exitInfo && Date.now() < deadline) await sleep(100);
  if (!exitInfo) proc.child.kill();
  const output = proc.getStdout() + proc.getStderr();
  check(
    'seed CLI still runs without JWT_SECRET',
    Boolean(exitInfo) && exitInfo.code === 0 && /seeded/i.test(output),
    JSON.stringify({ exit: exitInfo, output: output.slice(0, 300) })
  );
  removeDbFiles(dbPath);
}

/** Runs a short-lived process to completion and returns its exit info and output. */
async function waitForProcess(proc, timeoutMs = 15000) {
  let exitInfo = null;
  proc.exited.then((info) => {
    exitInfo = info;
  });
  const deadline = Date.now() + timeoutMs;
  while (!exitInfo && Date.now() < deadline) await sleep(100);
  if (!exitInfo) proc.child.kill();
  return { exitInfo, output: proc.getStdout() + proc.getStderr(), stdout: proc.getStdout(), stderr: proc.getStderr() };
}

/** 1.3: production bundle must not contain demo passwords. */
function checkProductionBundleHasNoDemoPasswords() {
  const assetsDir = path.join(root, 'client', 'dist', 'assets');
  let bundle = '';
  let files = [];
  try {
    files = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    for (const file of files) bundle += fs.readFileSync(path.join(assetsDir, file), 'utf8');
  } catch {
    // dist missing
  }
  const leaked = ['Admin@123', 'Hr@1234', 'Welcome@123', 'admin@chakraborty.in'].filter((s) => bundle.includes(s));
  check(
    'production bundle contains no demo credentials',
    files.length > 0 && leaked.length === 0,
    JSON.stringify({ files, leaked, note: files.length === 0 ? 'client/dist missing — run npm run build first' : '' })
  );
}

/**
 * 1.3: a production start on an empty database must not seed known-password accounts.
 * Also verifies the bootstrap path: `npm run create-admin` works on an empty DB without
 * JWT_SECRET, the new admin can sign in, and a second run without --force is refused.
 */
async function checkProductionStartAndBootstrap() {
  const dbPath = path.join(root, 'server', 'data', 'test-prod-start.db');
  removeDbFiles(dbPath);
  const proc = spawnNode(['server/index.mjs'], {
    env: { PORT: '4997', DB_PATH: dbPath, JWT_SECRET: TEST_JWT_SECRET },
    removeEnv: ['SEED_DEMO_DATA']
  });
  let exitInfo = null;
  proc.exited.then((info) => {
    exitInfo = info;
  });
  const origin = 'http://localhost:4997';
  let up = false;
  const deadline = Date.now() + 8000;
  while (!up && !exitInfo && Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/api/health`);
      if (res.ok) up = true;
    } catch {
      // not ready
    }
    if (!up) await sleep(200);
  }
  check('server starts on an empty production database without demo seeding', up && !exitInfo, JSON.stringify({ up, exit: exitInfo }));

  let demoLoginStatus = 0;
  if (up) {
    const res = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@chakraborty.in', password: 'Admin@123' })
    });
    demoLoginStatus = res.status;
  }
  check('production start creates no known-password demo accounts', demoLoginStatus === 401, `status ${demoLoginStatus}`);

  const cli = spawnNode(['scripts/create-admin.mjs'], {
    env: { DB_PATH: dbPath, ADMIN_EMAIL: 'owner@example.test', ADMIN_PASSWORD: 'OwnerPass123!', ADMIN_NAME: 'Owner' },
    removeEnv: ['JWT_SECRET']
  });
  const cliResult = await waitForProcess(cli);
  check(
    'create-admin CLI creates the first admin without JWT_SECRET',
    Boolean(cliResult.exitInfo) && cliResult.exitInfo.code === 0 && /created/i.test(cliResult.output),
    JSON.stringify({ exit: cliResult.exitInfo, output: cliResult.output.slice(0, 300) })
  );

  let ownerLogin = { status: 0, data: null };
  if (up) {
    const res = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.test', password: 'OwnerPass123!' })
    });
    ownerLogin.status = res.status;
    ownerLogin.data = await res.json().catch(() => null);
  }
  check(
    'bootstrap admin can sign in as an active admin',
    ownerLogin.status === 200 &&
      ownerLogin.data?.user?.role === 'admin' &&
      ownerLogin.data?.user?.mustChangePassword === false,
    JSON.stringify(ownerLogin)
  );

  const cli2 = spawnNode(['scripts/create-admin.mjs'], {
    env: { DB_PATH: dbPath, ADMIN_EMAIL: 'second@example.test', ADMIN_PASSWORD: 'SecondPass123!' },
    removeEnv: ['JWT_SECRET']
  });
  const cli2Result = await waitForProcess(cli2);
  const secondOutput = cli2Result.output.toLowerCase();
  check(
    'create-admin refuses a second admin without --force',
    Boolean(cli2Result.exitInfo) && cli2Result.exitInfo.code !== 0 && secondOutput.includes('--force'),
    JSON.stringify({ exit: cli2Result.exitInfo, output: cli2Result.output.slice(0, 300) })
  );

  if (up) {
    proc.child.kill();
    await proc.exited;
  }
  removeDbFiles(dbPath);
}

for (const suffix of ['', '-wal', '-shm']) {
  try {
    fs.unlinkSync(testDb + suffix);
  } catch {
    // ignore
  }
}

let failures = 0;
let checks = 0;

function check(name, condition, extra = '') {
  checks += 1;
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

async function call(method, uri, { token, body, headers, timeoutMs } = {}) {
  const res = await fetch(base + uri, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined
  });
  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { status: res.status, data, headers: res.headers };
}

async function waitForHealth() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return true;
    } catch {
      // not ready
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const server = spawn(process.execPath, ['server/index.mjs'], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), DB_PATH: testDb, JWT_SECRET: TEST_JWT_SECRET, SEED_DEMO_DATA: '1' },
  stdio: ['ignore', 'pipe', 'pipe']
});
server.stdout.on('data', () => {});
server.stderr.on('data', (chunk) => process.stderr.write(chunk));

function cleanup() {
  try {
    server.kill();
  } catch {
    // ignore
  }
  setTimeout(() => {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(testDb + suffix);
      } catch {
        // ignore
      }
    }
    process.exit(failures === 0 ? 0 : 1);
  }, 300);
}

try {
  const up = await waitForHealth();
  if (!up) throw new Error('Test server did not start.');
  console.log(`Test server ready on port ${PORT}\n`);

  // ---------- Health & headers ----------
  const health = await call('GET', '/health');
  check('health', health.status === 200 && health.data.ok === true);
  check('security headers', health.headers.get('x-content-type-options') === 'nosniff' && health.headers.get('x-frame-options') === 'DENY');

  await checkStartupRequiresJwtSecret();
  await checkSeedCliRunsWithoutJwtSecret();
  checkProductionBundleHasNoDemoPasswords();
  await checkProductionStartAndBootstrap();

  // ---------- Auth ----------
  const adminLogin = await call('POST', '/auth/login', { body: { email: 'admin@chakraborty.in', password: 'Admin@123' } });
  check('admin login', adminLogin.status === 200 && adminLogin.data.user.role === 'admin');
  check('seeded user does not need password change', adminLogin.data.user.mustChangePassword === false);
  const admin = adminLogin.data.token;

  const forgedToken = jwt.sign({ sub: 1, role: 'admin', employeeId: null }, OLD_DEFAULT_SECRET, { expiresIn: '1h' });
  const forgedUsers = await call('GET', '/users', { token: forgedToken });
  check('token signed with the old default secret is rejected when JWT_SECRET is set', forgedUsers.status === 401, JSON.stringify(forgedUsers.data));
  const hrLogin = await call('POST', '/auth/login', { body: { email: 'hr@chakraborty.in', password: 'Hr@1234' } });
  const hr = hrLogin.data.token;
  const priyaLogin = await call('POST', '/auth/login', { body: { email: 'priya.sen@chakraborty.in', password: 'Welcome@123' } });
  const emp = priyaLogin.data.token;
  const rahulLogin = await call('POST', '/auth/login', { body: { email: 'rahul.banerjee@chakraborty.in', password: 'Welcome@123' } });
  const rahulEmp = rahulLogin.data.token;

  const badLogin = await call('POST', '/auth/login', { body: { email: 'admin@chakraborty.in', password: 'wrong' } });
  check('bad login rejected', badLogin.status === 401);

  // Rate limiting (isolated email so other tests are unaffected)
  for (let i = 0; i < 10; i += 1) {
    await call('POST', '/auth/login', { body: { email: 'ratelimit@test.in', password: 'wrong' } });
  }
  const limited = await call('POST', '/auth/login', { body: { email: 'ratelimit@test.in', password: 'wrong' } });
  check('login rate limit triggers', limited.status === 429);

  const me = await call('GET', '/auth/me', { token: hr });
  check('me returns employee summary', me.status === 200 && me.data.employee?.employee_code === 'EMP-0005');

  // ---------- Holidays ----------
  const hols = await call('GET', '/holidays', { token: emp });
  check('holidays list seeded', hols.status === 200 && hols.data.holidays.length >= 8, JSON.stringify(hols.data));
  check('national holidays seeded', hols.data.holidays.some((h) => h.name === 'Republic Day'));
  const tYear = testYear();
  const holidayCreateDate = `${tYear}-04-14`;
  const holidayUpdateDate = `${tYear}-04-15`;
  const holidayImportNewDate = `${tYear}-05-01`;
  const holidaySeedDuplicateDate = `${tYear}-01-26`;
  const createdHoliday = await call('POST', '/holidays', { token: hr, body: { date: holidayCreateDate, name: 'Bengali New Year', type: 'Company Holiday' } });
  check('create holiday', createdHoliday.status === 201 && createdHoliday.data.holiday.date === holidayCreateDate);
  const dupHoliday = await call('POST', '/holidays', { token: hr, body: { date: holidayCreateDate, name: 'Duplicate', type: 'Public Holiday' } });
  check('duplicate holiday rejected', dupHoliday.status === 409);
  const updHoliday = await call('PUT', `/holidays/${createdHoliday.data.holiday.id}`, { token: hr, body: { date: holidayUpdateDate, name: 'Poila Boishakh', type: 'Company Holiday' } });
  check('update holiday', updHoliday.status === 200 && updHoliday.data.holiday.date === holidayUpdateDate);
  const delHoliday = await call('DELETE', `/holidays/${createdHoliday.data.holiday.id}`, { token: hr });
  check('delete holiday', delHoliday.status === 200);
  const importHols = await call('POST', '/holidays/import', {
    token: hr,
    body: {
      rows: [
        { date: holidayImportNewDate, name: 'May Day', type: 'Company Holiday' },
        { date: holidaySeedDuplicateDate, name: 'Republic Day', type: 'Public Holiday' },
        { date: 'bad-date', name: 'Broken', type: 'Public Holiday' }
      ]
    }
  });
  check('holiday CSV import', importHols.status === 200 && importHols.data.created === 1 && importHols.data.errors.length === 2, JSON.stringify(importHols.data));
  const empHolidayForbidden = await call('POST', '/holidays', { token: emp, body: { date: `${tYear}-06-01`, name: 'X', type: 'Public Holiday' } });
  check('employee cannot manage holidays', empHolidayForbidden.status === 403);

  // ---------- Dashboard ----------
  const dash = await call('GET', '/dashboard', { token: admin });
  check(
    'manager dashboard with trends',
    dash.status === 200 &&
      dash.data.role === 'manager' &&
      dash.data.headcountTrend?.length === 12 &&
      dash.data.payrollTrend?.length === 12 &&
      typeof dash.data.overview.attendanceRate === 'number' &&
      Array.isArray(dash.data.exceptions) &&
      dash.data.exceptionCounts &&
      dash.data.overview.activeEmployees === 19,
    JSON.stringify(dash.data?.overview)
  );
  check('dashboard exceptions include not marked', dash.data.exceptions.some((e) => e.type === 'Not marked') || dash.data.exceptionCounts.notMarked === 0);

  const empDash = await call('GET', '/dashboard', { token: emp });
  check('employee dashboard', empDash.status === 200 && empDash.data.personal?.employee?.employee_code === 'EMP-0001');
  check('employee dashboard has onboarding field', 'onboarding' in empDash.data.personal && Array.isArray(empDash.data.personal.onboardingTasks));

  // ---------- Departments ----------
  const depts = await call('GET', '/departments', { token: hr });
  const engDept = depts.data.departments.find((d) => d.code === 'ENG');
  const csDept = depts.data.departments.find((d) => d.code === 'CS');
  check('departments list', depts.status === 200 && depts.data.departments.length === 6);
  const badDeptDelete = await call('DELETE', `/departments/${csDept.id}`, { token: admin });
  check('department delete blocked with employees', badDeptDelete.status === 409);

  // ---------- Employees: list, sort, paging, CRUD ----------
  const paged = await call('GET', '/employees?page=1&pageSize=10&sortBy=name&sortDir=asc', { token: hr });
  check('employees pagination', paged.status === 200 && paged.data.items.length === 10 && paged.data.total >= 20 && paged.data.totalPages >= 2, JSON.stringify({ total: paged.data.total, totalPages: paged.data.totalPages }));
  const sortedNames = paged.data.items.map((e) => `${e.first_name} ${e.last_name}`);
  check('employees name sort asc', sortedNames.every((name, i) => i === 0 || sortedNames[i - 1].localeCompare(name) <= 0));
  const bySalary = await call('GET', '/employees?page=1&pageSize=5&sortBy=salary&sortDir=desc', { token: hr });
  check('employees salary sort desc', bySalary.data.items[0].monthly_salary >= bySalary.data.items[1].monthly_salary);
  const page2 = await call('GET', '/employees?page=2&pageSize=10&sortBy=name&sortDir=asc', { token: hr });
  check('employees page 2 differs', page2.data.items[0].id !== paged.data.items[0].id);

  const empListForbidden = await call('GET', '/employees', { token: emp });
  check('employee cannot list employees', empListForbidden.status === 403);
  const otherEmployee = await call('GET', '/employees/2', { token: emp });
  check('employee cannot read others', otherEmployee.status === 403);

  const newEmp = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'Test',
      last_name: 'Employee',
      email: 'test.employee@chakraborty.in',
      phone: '+91 90000 00000',
      dob: '1995-01-01',
      gender: 'Male',
      address: 'Kolkata',
      department_id: engDept.id,
      designation: 'QA Engineer',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 45000,
      reporting_manager_id: 1,
      probation_end_date: '2026-07-04',
      confirmation_date: '2026-07-04',
      pf_enabled: true,
      esi_enabled: false,
      pt_enabled: true,
      create_login: true,
      login_role: 'employee',
      login_password: 'Test@12345'
    }
  });
  check(
    'create employee with manager/dates/login/onboarding',
    newEmp.status === 201 &&
      newEmp.data.employee.employee_code === 'EMP-0021' &&
      newEmp.data.employee.reporting_manager_name === 'Priya Sen' &&
      newEmp.data.onboarding?.total === 10 &&
      newEmp.data.onboarding?.status === 'Not started' &&
      newEmp.data.login?.role === 'employee',
    JSON.stringify(newEmp.data)
  );
  const newId = newEmp.data.employee.id;

  const newLogin = await call('POST', '/auth/login', { body: { email: 'test.employee@chakraborty.in', password: 'Test@12345' } });
  check('new employee login requires password change', newLogin.status === 200 && newLogin.data.user.mustChangePassword === true);
  let newEmpToken = newLogin.data.token;
  const gateBlocked = await call('GET', '/dashboard', { token: newEmpToken });
  const gateAllowed = await call('GET', '/auth/me', { token: newEmpToken });
  check(
    'temporary-password session is blocked from normal APIs (403) but can read /auth/me',
    gateBlocked.status === 403 && gateAllowed.status === 200 && gateAllowed.data.user.mustChangePassword === true,
    JSON.stringify(gateBlocked.data)
  );
  const initialPwChange = await call('POST', '/auth/change-password', {
    token: newEmpToken,
    body: { current_password: 'Test@12345', new_password: 'Test@56789' }
  });
  newEmpToken = initialPwChange.data?.token;
  check(
    'changing the temporary password unlocks the session',
    initialPwChange.status === 200 && typeof newEmpToken === 'string',
    JSON.stringify(initialPwChange.data)
  );

  const updEmp = await call('PUT', `/employees/${newId}`, {
    token: admin,
    body: { ...newEmp.data.employee, designation: 'Senior QA Engineer', monthly_salary: 52000, exit_date: null, exit_reason: '' }
  });
  check('update employee', updEmp.status === 200 && updEmp.data.employee.designation === 'Senior QA Engineer');

  const managerSelf = await call('PUT', `/employees/${newId}`, {
    token: admin,
    body: { ...newEmp.data.employee, reporting_manager_id: newId }
  });
  check('employee cannot be own manager', managerSelf.status === 400);

  // Photo
  const tinyPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const photoSelf = await call('PATCH', `/employees/${newId}/photo`, { token: newEmpToken, body: { photo: tinyPng } });
  check('employee can set own photo', photoSelf.status === 200 && photoSelf.data.photo === tinyPng);
  const photoOther = await call('PATCH', `/employees/${newId}/photo`, { token: emp, body: { photo: tinyPng } });
  check('employee cannot set another photo', photoOther.status === 403);
  const photoBad = await call('PATCH', `/employees/${newId}/photo`, { token: hr, body: { photo: 'not-an-image' } });
  check('invalid photo rejected', photoBad.status === 400);
  const meAfterPhoto = await call('GET', '/auth/me', { token: newEmpToken });
  check('me includes photo', meAfterPhoto.data.employee?.photo === tinyPng);
  const removePhoto = await call('PATCH', `/employees/${newId}/photo`, { token: hr, body: { photo: null } });
  check('remove photo', removePhoto.status === 200 && removePhoto.data.photo === null);

  // ---------- Onboarding ----------
  const onboardingList = await call('GET', '/onboarding', { token: hr });
  check('onboarding list seeded', onboardingList.status === 200 && onboardingList.data.items.some((i) => i.first_name === 'Nisha') && onboardingList.data.items.some((i) => i.first_name === 'Manas' && i.status === 'Completed'), JSON.stringify(onboardingList.data.items?.map((i) => [i.first_name, i.status, i.done, i.total])));
  const onboardingForbidden = await call('GET', '/onboarding', { token: emp });
  check('employee cannot list onboarding workspace', onboardingForbidden.status === 403);

  const nisha = (await call('GET', '/employees?q=Nisha', { token: hr })).data.items[0];
  const nishaOnb = await call('GET', `/onboarding/${nisha.id}`, { token: hr });
  check('nisha onboarding in progress', nishaOnb.status === 200 && nishaOnb.data.onboarding.status === 'In progress' && nishaOnb.data.tasks.length === 10);
  for (const task of nishaOnb.data.tasks.filter((t) => !t.done)) {
    await call('PATCH', `/onboarding/tasks/${task.id}`, { token: hr, body: { done: true } });
  }
  const nishaAfter = await call('GET', `/onboarding/${nisha.id}`, { token: hr });
  check('onboarding completes when all tasks done', nishaAfter.data.onboarding.status === 'Completed' && nishaAfter.data.onboarding.done === 10);
  const reopen = await call('PATCH', `/onboarding/tasks/${nishaOnb.data.tasks[0].id}`, { token: hr, body: { done: false } });
  check('reopen task returns to in progress', reopen.status === 200 && reopen.data.onboarding.status === 'In progress');

  const newOnb = await call('GET', `/onboarding/${newId}`, { token: hr });
  const employeeTask = newOnb.data.tasks.find((t) => t.assignee === 'Employee');
  const hrTask = newOnb.data.tasks.find((t) => t.assignee === 'HR');
  const ownTaskToggle = await call('PATCH', `/onboarding/tasks/${employeeTask.id}`, { token: newEmpToken, body: { done: true } });
  check('employee can complete own onboarding task', ownTaskToggle.status === 200 && ownTaskToggle.data.onboarding.status === 'In progress');
  const hrTaskToggle = await call('PATCH', `/onboarding/tasks/${hrTask.id}`, { token: newEmpToken, body: { done: true } });
  check('employee cannot complete HR task', hrTaskToggle.status === 403);
  const mineOnboarding = await call('GET', '/onboarding/mine', { token: newEmpToken });
  check('employee onboarding/mine', mineOnboarding.status === 200 && mineOnboarding.data.tasks.length === 10);
  const otherOnb = await call('GET', `/onboarding/${nisha.id}`, { token: newEmpToken });
  check('employee cannot view others onboarding', otherOnb.status === 403);
  const onbTarget = await call('PATCH', `/onboarding/${newId}`, { token: hr, body: { target_date: '2027-02-15', notes: 'Check in weekly' } });
  check('update onboarding target and notes', onbTarget.status === 200 && onbTarget.data.onboarding.target_date === '2027-02-15' && onbTarget.data.onboarding.notes === 'Check in weekly');

  // ---------- Documents ----------
  const docText = 'Offer letter content for test';
  const uploadDoc = await call('POST', `/employees/${newId}/documents`, {
    token: hr,
    body: {
      title: 'Offer letter',
      category: 'Offer Letter',
      file_name: 'offer.txt',
      mime_type: 'text/plain',
      data: Buffer.from(docText).toString('base64')
    }
  });
  check('upload document', uploadDoc.status === 201 && uploadDoc.data.document.title === 'Offer letter', JSON.stringify(uploadDoc.data));
  const docId = uploadDoc.data.document.id;
  const docList = await call('GET', `/employees/${newId}/documents`, { token: hr });
  check('list documents', docList.status === 200 && docList.data.documents.length === 1 && docList.data.documents[0].size === docText.length);
  const download = await fetch(`${base}/documents/${docId}/download`, { headers: { Authorization: `Bearer ${newEmpToken}` } });
  const downloadText = await download.text();
  check('download document own access', download.status === 200 && downloadText === docText && (download.headers.get('content-disposition') || '').includes('offer.txt'));
  const downloadOther = await call('GET', `/documents/${docId}/download`, { token: emp });
  check('employee cannot download others documents', downloadOther.status === 403);
  const docBadMime = await call('POST', `/employees/${newId}/documents`, { token: hr, body: { title: 'X', category: 'Other', file_name: 'x.exe', mime_type: 'application/x-msdownload', data: Buffer.from('x').toString('base64') } });
  check('document type whitelist', docBadMime.status === 400);
  const docDelete = await call('DELETE', `/documents/${docId}`, { token: hr });
  check('delete document', docDelete.status === 200);

  // ---------- Employee CSV import ----------
  const importResult = await call('POST', '/employees/import', {
    token: hr,
    body: {
      rows: [
        { first_name: 'Import', last_name: 'One', email: 'import.one@chakraborty.in', department: 'ENG', designation: 'Tester', joining_date: '2026-02-01', employment_type: 'Full-time', status: 'Active', monthly_salary: 40000 },
        { first_name: 'Import', last_name: 'Two', email: 'import.two@chakraborty.in', department: 'Finance', designation: 'Analyst', joining_date: '2026-03-01', employment_type: 'Full-time', status: 'Active', monthly_salary: 36000 },
        { first_name: 'Import', last_name: 'BadDept', email: 'import.baddept@chakraborty.in', department: 'NoSuchDept', designation: 'Analyst', joining_date: '2026-03-01', monthly_salary: 36000 },
        { first_name: 'Import', last_name: 'Duplicate', email: 'import.one@chakraborty.in', department: 'ENG', designation: 'Tester', joining_date: '2026-02-01', monthly_salary: 40000 }
      ]
    }
  });
  check('employee CSV import counts', importResult.status === 200 && importResult.data.created === 2 && importResult.data.errors.length === 2, JSON.stringify(importResult.data));
  check('CSV import errors identify rows', importResult.data.errors.some((e) => e.row === 4) && importResult.data.errors.some((e) => e.row === 5));
  const importedOnboarding = await call('GET', '/onboarding', { token: hr });
  const importOne = (await call('GET', '/employees?q=Import%20One', { token: hr })).data.items[0];
  check('imported employee onboarding created', importOne && importedOnboarding.data.items.some((i) => i.employee_id === importOne.id));

  // ---------- Attendance ----------
  const attMonth = await call('GET', `/attendance?month=${empDash.data.month}`, { token: hr });
  check('attendance month list with late/ot fields', attMonth.status === 200 && attMonth.data.records.length > 0 && attMonth.data.records.every((r) => 'late' in r && 'overtime_minutes' in r));
  const empAtt = await call('GET', `/attendance?month=${empDash.data.month}`, { token: emp });
  check('employee sees only own attendance', empAtt.status === 200 && empAtt.data.records.every((r) => r.employee_id === 1));
  const attSummary = await call('GET', `/attendance/summary?month=${empDash.data.month}`, { token: admin });
  check('attendance summary late/ot', attSummary.status === 200 && attSummary.data.summary.every((r) => 'late_count' in r && 'overtime_minutes' in r) && attSummary.data.summary.some((r) => r.overtime_minutes > 0 || r.late_count > 0));

  const todayRes = await call('GET', '/attendance/today', { token: emp });
  check('today record for Priya', todayRes.status === 200 && todayRes.data.date);
  const checkIn = await call('POST', '/attendance/check-in', { token: emp });
  check('check-in', checkIn.status === 200 && Boolean(checkIn.data.record.check_in) && 'late' in checkIn.data.record);
  const checkInAgain = await call('POST', '/attendance/check-in', { token: emp });
  check('double check-in rejected', checkInAgain.status === 409);
  const checkOut = await call('POST', '/attendance/check-out', { token: emp });
  check('check-out', checkOut.status === 200 && Boolean(checkOut.data.record.check_out));

  const markDate = testDay(-35);
  const mark = await call('POST', '/attendance/mark', {
    token: hr,
    body: { employee_id: 2, date: markDate, status: 'WFH', check_in: '10:05', check_out: '19:10', notes: 'Test mark' }
  });
  check('mark attendance computes late + overtime', mark.status === 200 && mark.data.record.status === 'WFH' && mark.data.record.late === true && mark.data.record.overtime_minutes === 40, JSON.stringify(mark.data.record));
  const markBad = await call('POST', '/attendance/mark', { token: hr, body: { employee_id: 2, date: markDate, status: 'Bogus' } });
  check('mark attendance validates status', markBad.status === 400);

  // ---------- Leave (holidays, half-day, comp off, on-behalf) ----------
  const leaveList = await call('GET', '/leaves', { token: hr });
  check('leave list seeded', leaveList.status === 200 && leaveList.data.items.length >= 10 && leaveList.data.items.length <= 15, JSON.stringify({ count: leaveList.data.items.length }));
  const compOffExists = leaveList.data.items.some((l) => l.leave_type === 'Comp Off');
  check('comp-off leave seeded', compOffExists);

  const balances = await call('GET', '/leaves/balance', { token: emp });
  check('leave balances include Comp Off', balances.status === 200 && balances.data.balances.some((b) => b.type === 'Comp Off' && b.entitlement >= 0));

  // Pick a future Mon–Wed week (weeks ahead, so it cannot overlap seeded leave) in one calendar
  // month whose Monday and Wednesday are not holidays; make Tuesday a holiday (or reuse one).
  const holidaySet = new Set((await call('GET', '/holidays', { token: hr })).data.holidays.map((h) => h.date));
  let leaveWeekStart = null;
  let holidayDate = null;
  for (let weeks = 2; weeks < 20; weeks += 1) {
    const mon = testMonday(weeks);
    const tue = testAddDays(mon, 1);
    const wed = testAddDays(mon, 2);
    if (mon.slice(0, 7) !== wed.slice(0, 7)) continue;
    if (holidaySet.has(mon) || holidaySet.has(wed)) continue;
    leaveWeekStart = mon;
    holidayDate = tue;
    break;
  }
  if (!leaveWeekStart) throw new Error('No free Mon-Wed leave week found');
  const leaveWeekEnd = testAddDays(leaveWeekStart, 2);
  let createdLeaveHolidayId = null;
  if (!holidaySet.has(holidayDate)) {
    const leaveHoliday = await call('POST', '/holidays', {
      token: hr,
      body: { date: holidayDate, name: 'Holiday aware test day', type: 'Company Holiday' }
    });
    if (leaveHoliday.status === 201) {
      createdLeaveHolidayId = leaveHoliday.data.holiday.id;
      holidaySet.add(holidayDate);
    }
  }

  // Priya: holiday-aware counting (Mon–Wed with a holiday on Tuesday => 2 days)
  const holidayLeave = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Casual', start_date: leaveWeekStart, end_date: leaveWeekEnd, reason: 'Holiday aware test' }
  });
  check('leave days exclude weekends and holidays', holidayLeave.status === 201 && holidayLeave.data.item.days === 2, JSON.stringify(holidayLeave.data));

  // Half day on a holiday is rejected
  const halfOnHoliday = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Casual', start_date: holidayDate, end_date: holidayDate, half_day: true, reason: 'Bad half day' }
  });
  check('half-day on holiday rejected', halfOnHoliday.status === 400);

  // Half day valid (a free working day at least a week after the approved range)
  const halfDayDate = testPickWorkingDate(testAddDays(leaveWeekStart, 7), holidaySet);
  const halfDay = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Casual', start_date: halfDayDate, end_date: halfDayDate, half_day: true, reason: 'Half day bank work' }
  });
  check('half-day leave applies as 0.5 days', halfDay.status === 201 && halfDay.data.item.days === 0.5 && halfDay.data.item.half_day === 1, JSON.stringify(halfDay.data));
  const halfDayId = halfDay.data.item.id;
  const halfReview = await call('PATCH', `/leaves/${halfDayId}/review`, { token: hr, body: { status: 'Approved', review_note: 'Approved half day' } });
  check('approve half-day leave', halfReview.status === 200 && halfReview.data.item.status === 'Approved');
  const halfAttendance = await call('GET', `/attendance?month=${halfDayDate.slice(0, 7)}&employeeId=1`, { token: hr });
  check('approved half-day marks Half Day attendance', halfAttendance.data.records.some((r) => r.date === halfDayDate && r.status === 'Half Day'));

  // Comp off request (next free working day after the half day), from a day HR grants
  const grantedComp = await call('POST', '/leaves/adjustments', {
    token: hr,
    body: { employee_id: 1, leave_type: 'Comp Off', year: Number(testAddDays(halfDayDate, 1).slice(0, 4)), days: 1, reason: 'Weekend support' }
  });
  check('HR can grant a comp off', grantedComp.status === 201);
  const compOffDate = testPickWorkingDate(testAddDays(halfDayDate, 1), holidaySet);
  const compOff = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Comp Off', start_date: compOffDate, end_date: compOffDate, reason: 'Comp off for weekend support' }
  });
  check('comp-off leave applies', compOff.status === 201 && compOff.data.item.days === 1);
  const compOffId = compOff.data.item.id;
  const compCancel = await call('PATCH', `/leaves/${compOffId}/cancel`, { token: emp });
  check('employee can cancel own pending comp-off', compCancel.status === 200);

  // Approve + holiday-aware attendance marking
  const approveHolidayLeave = await call('PATCH', `/leaves/${holidayLeave.data.item.id}/review`, { token: hr, body: { status: 'Approved', review_note: 'Approved' } });
  check('approve holiday-spanning leave', approveHolidayLeave.status === 200);
  const leaveMonthAtt = await call('GET', `/attendance?month=${leaveWeekStart.slice(0, 7)}&employeeId=1`, { token: hr });
  check(
    'approval marks working days only (skips holiday)',
    leaveMonthAtt.data.records.some((r) => r.date === leaveWeekStart && r.status === 'Leave') &&
      leaveMonthAtt.data.records.some((r) => r.date === leaveWeekEnd && r.status === 'Leave') &&
      !leaveMonthAtt.data.records.some((r) => r.date === holidayDate),
    JSON.stringify(leaveMonthAtt.data.records.map((r) => [r.date, r.status]))
  );

  // Overlap & permissions
  const overlap = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Casual', start_date: holidayDate, end_date: testAddDays(holidayDate, 2), reason: 'Overlap test' }
  });
  check('overlap rejected', overlap.status === 409);
  const approveForbidden = await call('PATCH', `/leaves/${compOffId}/review`, { token: emp, body: { status: 'Approved' } });
  check('employee cannot review', approveForbidden.status === 403);
  const cancelApproved = await call('PATCH', `/leaves/${halfDayId}/cancel`, { token: emp });
  check('cannot cancel approved leave', cancelApproved.status === 409);

  // Manager applies on behalf of an employee
  const onBehalf = await call('POST', '/leaves', {
    token: hr,
    body: { employee_id: 2, leave_type: 'Casual', start_date: halfDayDate, end_date: halfDayDate, reason: 'Applied by HR on behalf' }
  });
  check('HR applies leave on behalf', onBehalf.status === 201 && onBehalf.data.item.employee_id === 2);
  const onBehalfCancel = await call('PATCH', `/leaves/${onBehalf.data.item.id}/cancel`, { token: hr });
  check('HR cancels on-behalf request', onBehalfCancel.status === 200);

  if (createdLeaveHolidayId) {
    await call('DELETE', `/holidays/${createdLeaveHolidayId}`, { token: hr });
  }

  // ---------- 1.4: leave range/year input limits ----------
  const longRangeStart = testDay(10);
  const longRange = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Unpaid', start_date: longRangeStart, end_date: testAddDays(longRangeStart, 400), reason: 'Over-long range test' }
  });
  check('leave range over 366 calendar days is rejected', longRange.status === 400, JSON.stringify(longRange.data));
  const implausibleYear = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Unpaid', start_date: '2099-01-01', end_date: '2099-01-02', reason: 'Implausible year test' }
  });
  check('leave with implausible year is rejected', implausibleYear.status === 400, JSON.stringify(implausibleYear.data));

  // ---------- Notifications ----------
  const hrNotif = await call('GET', '/notifications', { token: hr });
  check(
    'HR notified about leave requests',
    hrNotif.status === 200 && hrNotif.data.notifications.some((n) => n.title === 'New leave request') && hrNotif.data.unreadCount >= 2,
    JSON.stringify(hrNotif.data.notifications?.map((n) => n.title))
  );
  const priyaNotif = await call('GET', '/notifications', { token: emp });
  check('employee notified of leave approval', priyaNotif.status === 200 && priyaNotif.data.notifications.some((n) => n.title === 'Leave approved'));
  const firstUnread = priyaNotif.data.notifications.find((n) => !n.read);
  let readOneStatus = 200;
  if (firstUnread) {
    const readOne = await call('PATCH', `/notifications/${firstUnread.id}/read`, { token: emp });
    readOneStatus = readOne.status;
    check('mark notification read', readOne.status === 200 && readOne.data.unreadCount === priyaNotif.data.unreadCount - 1);
  } else {
    check('mark notification read', false, 'no unread notification to read');
  }
  const readAll = await call('POST', '/notifications/read-all', { token: emp });
  check('mark all notifications read', readAll.status === 200 && readAll.data.unreadCount === 0);

  // ---------- Payroll ----------
  const currentMonth = empDash.data.month;
  const before = await call('GET', `/payroll?month=${currentMonth}`, { token: hr });
  check('current month payroll empty', before.status === 200 && before.data.rows.length === 0 && before.data.locked === false);

  const lock = await call('POST', '/payroll/lock', { token: hr, body: { month: currentMonth } });
  check('lock payroll month', lock.status === 200 && lock.data.locked === true);
  const genLocked = await call('POST', '/payroll/generate', { token: hr, body: { month: currentMonth } });
  check('generate blocked while locked', genLocked.status === 409);
  const unlockForbidden = await call('POST', '/payroll/unlock', { token: hr, body: { month: currentMonth } });
  check('HR cannot unlock payroll', unlockForbidden.status === 403);
  const unlock = await call('POST', '/payroll/unlock', { token: admin, body: { month: currentMonth } });
  check('admin unlocks payroll', unlock.status === 200 && unlock.data.locked === false);

  const gen = await call('POST', '/payroll/generate', { token: hr, body: { month: currentMonth } });
  const afterGen = await call('GET', `/payroll?month=${currentMonth}`, { token: hr });
  const activeCount = afterGen.data.activeEmployees;
  check('generate payroll creates for active employees', gen.status === 200 && gen.data.created === activeCount && afterGen.data.rows.length === activeCount, JSON.stringify(gen.data));
  const genAgain = await call('POST', '/payroll/generate', { token: hr, body: { month: currentMonth } });
  check('generate payroll idempotent', genAgain.status === 200 && genAgain.data.created === 0);

  const priyaSlip = afterGen.data.rows.find((r) => r.employee_code === 'EMP-0001');
  // The demo data can mark random absences this month, and those reduce basic pay (Q4).
  const priyaBasic = Math.round((92000 * (priyaSlip.employed_days - priyaSlip.unpaid_days)) / priyaSlip.month_days);
  // 101,200 gross in a full month; under 1,00,000 if she has an absence.
  const priyaTax = priyaBasic + Math.round(priyaBasic * 0.1) > 100000 ? 208 : 170;
  check(
    'statutory defaults applied (PF cap, PT, net)',
    priyaSlip.basic_salary === priyaBasic &&
      priyaSlip.allowances === Math.round(priyaBasic * 0.1) &&
      priyaSlip.pf === 3000 &&
      priyaSlip.professional_tax === priyaTax &&
      priyaSlip.esi === 0 &&
      priyaSlip.deductions === 3000 + priyaTax &&
      priyaSlip.net_pay === priyaBasic + priyaSlip.allowances - 3000 - priyaTax,
    JSON.stringify(priyaSlip)
  );
  const contractSlip = afterGen.data.rows.find((r) => r.employee_code === 'EMP-0019');
  check('contract employee has PF disabled', contractSlip && contractSlip.pf === 0 && contractSlip.professional_tax > 0, JSON.stringify(contractSlip));

  const firstSlip = afterGen.data.rows.find((r) => r.status === 'Draft');
  const updatedSlip = await call('PATCH', `/payroll/${firstSlip.id}`, {
    token: hr,
    body: { bonus: 5000, arrears: 1000, tds: 500, allowances: 5000, status: 'Processed' }
  });
  const expectedNet = firstSlip.basic_salary + 5000 + 5000 + 1000 - (firstSlip.pf + firstSlip.esi + firstSlip.professional_tax + 500 + firstSlip.other_deductions);
  check(
    'update payslip breakdown + processed',
    updatedSlip.status === 200 &&
      updatedSlip.data.item.status === 'Processed' &&
      updatedSlip.data.item.bonus === 5000 &&
      updatedSlip.data.item.arrears === 1000 &&
      updatedSlip.data.item.tds === 500 &&
      updatedSlip.data.item.deductions === firstSlip.pf + firstSlip.esi + firstSlip.professional_tax + 500 &&
      updatedSlip.data.item.net_pay === expectedNet,
    JSON.stringify({ expectedNet, item: updatedSlip.data.item })
  );

  // Mark processed payslips paid in bulk
  const markPaid = await call('POST', '/payroll/mark-paid', { token: hr, body: { month: currentMonth } });
  check('bulk mark processed paid', markPaid.status === 200 && markPaid.data.updated === 1, JSON.stringify(markPaid.data));
  const afterPaid = await call('GET', `/payroll?month=${currentMonth}`, { token: hr });
  const paidRow = afterPaid.data.rows.find((r) => r.id === firstSlip.id);
  check('paid row has status Paid + payment date', paidRow.status === 'Paid' && Boolean(paidRow.payment_date));
  const editPaid = await call('PATCH', `/payroll/${firstSlip.id}`, { token: hr, body: { bonus: 1 } });
  check('paid payslip locked', editPaid.status === 409);
  const backwards = await call('PATCH', `/payroll/${firstSlip.id}`, { token: hr, body: { status: 'Draft' } });
  check('status backwards rejected', backwards.status === 409);
  const deletePaid = await call('DELETE', `/payroll/${firstSlip.id}`, { token: hr });
  check('delete paid payslip rejected', deletePaid.status === 409);

  const deleteDraft = await call('DELETE', `/payroll/${afterPaid.data.rows.find((r) => r.status === 'Draft').id}`, { token: hr });
  check('delete draft payslip', deleteDraft.status === 200);

  const myPayslips = await call('GET', '/payroll/mine', { token: emp });
  check('employee payslips include breakdown fields', myPayslips.status === 200 && myPayslips.data.items.length >= 2 && 'pf' in myPayslips.data.items[0] && 'bonus' in myPayslips.data.items[0]);
  check('employee notified of payslip payment', (await call('GET', '/notifications', { token: emp })).data.notifications.some((n) => n.title === 'Payslip paid'));

  // ---------- Users ----------
  const users = await call('GET', '/users', { token: admin });
  check('users list admin', users.status === 200 && users.data.users.length >= 5);
  const usersHr = await call('GET', '/users', { token: hr });
  check('hr cannot list users', usersHr.status === 403);
  const newUser = await call('POST', '/users', {
    token: admin,
    body: { name: 'Test User', email: 'test.user@chakraborty.in', password: 'TestUser@123', role: 'hr', employee_id: 6 }
  });
  check('create user starts with must_change_password', newUser.status === 201 && newUser.data.user.must_change_password === 1);
  const uid = newUser.data.user.id;
  const patchUser = await call('PATCH', `/users/${uid}`, { token: admin, body: { active: false } });
  check('deactivate user', patchUser.status === 200 && patchUser.data.user.active === 0);
  const resetPassword = await call('PATCH', `/users/${uid}`, { token: admin, body: { active: true, password: 'Reset@1234' } });
  check('password reset sets must-change flag', resetPassword.status === 200 && resetPassword.data.user.must_change_password === 1);
  const delUser = await call('DELETE', `/users/${uid}`, { token: admin });
  check('delete user', delUser.status === 200);

  const oldEmpTokenAfterPw = newEmpToken;
  const changePw = await call('POST', '/auth/change-password', { token: newEmpToken, body: { current_password: 'Test@56789', new_password: 'Test@67890' } });
  check('change password returns a fresh session token', changePw.status === 200 && typeof changePw.data.token === 'string', JSON.stringify(changePw.data));
  const rotatedEmpToken = changePw.data?.token;
  const oldTokenAfterPw = await call('GET', '/auth/me', { token: oldEmpTokenAfterPw });
  check('old session is rejected after a password change (401)', oldTokenAfterPw.status === 401);
  const afterPw = await call('GET', '/auth/me', { token: rotatedEmpToken });
  check('password change clears must-change flag', afterPw.data?.user?.mustChangePassword === false);

  // ---------- Audit log ----------
  const audit = await call('GET', '/audit?limit=50', { token: hr });
  const actions = audit.data.items.map((i) => i.action);
  check(
    'audit log records key actions',
    audit.status === 200 &&
      actions.includes('created employee') &&
      actions.includes('generated payroll') &&
      actions.includes('approved leave') &&
      actions.includes('locked payroll') &&
      actions.includes('uploaded document'),
    JSON.stringify(actions.slice(0, 20))
  );
  const auditFiltered = await call('GET', '/audit?entityType=Payroll&limit=20', { token: admin });
  check('audit filter by entity', auditFiltered.status === 200 && auditFiltered.data.items.every((i) => i.entity_type === 'Payroll'));
  const auditForbidden = await call('GET', '/audit', { token: emp });
  check('employee cannot read audit log', auditForbidden.status === 403);

  // ---------- 1.5: deleting an employee must not destroy paid/processed or locked-month payroll ----------
  const ishita = (await call('GET', '/employees?q=Ishita', { token: hr })).data.items[0];
  const delPaid = await call('DELETE', `/employees/${ishita.id}`, { token: admin });
  check('deleting an employee with a paid payslip is rejected (409)', delPaid.status === 409, JSON.stringify(delPaid.data));
  check(
    'paid-payslip delete refusal removes nothing',
    (await call('GET', `/employees/${ishita.id}`, { token: hr })).status === 200 &&
      (await call('GET', `/payroll?month=${currentMonth}`, { token: hr })).data.rows.some(
        (row) => row.employee_id === ishita.id && row.status === 'Paid'
      )
  );

  const impTwo = (await call('GET', '/employees?q=Import%20Two', { token: hr })).data.items[0];
  const impTwoPayroll = (await call('GET', `/payroll?month=${currentMonth}`, { token: hr })).data.rows;
  const impTwoSlip = impTwoPayroll.find((row) => row.employee_id === impTwo.id && row.status === 'Draft');
  await call('PATCH', `/payroll/${impTwoSlip.id}`, { token: hr, body: { status: 'Processed' } });
  const delProcessed = await call('DELETE', `/employees/${impTwo.id}`, { token: admin });
  check('deleting an employee with a processed payslip is rejected (409)', delProcessed.status === 409, JSON.stringify(delProcessed.data));
  check(
    'processed-payslip delete refusal leaves employee intact',
    (await call('GET', `/employees/${impTwo.id}`, { token: hr })).status === 200
  );

  const impOne = (await call('GET', '/employees?q=Import%20One', { token: hr })).data.items[0];
  await call('POST', '/payroll/lock', { token: admin, body: { month: currentMonth } });
  const delLockedMonth = await call('DELETE', `/employees/${impOne.id}`, { token: admin });
  check('deleting an employee with payslips in a locked month is rejected (409)', delLockedMonth.status === 409, JSON.stringify(delLockedMonth.data));
  check(
    'locked-month delete refusal leaves employee intact',
    (await call('GET', `/employees/${impOne.id}`, { token: hr })).status === 200
  );
  await call('POST', '/payroll/unlock', { token: admin, body: { month: currentMonth } });
  const delDraftOnly = await call('DELETE', `/employees/${impOne.id}`, { token: admin });
  check('employee with only draft payslips can be deleted once unlocked', delDraftOnly.status === 200, JSON.stringify(delDraftOnly.data));

  const tempHire = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'Temp',
      last_name: 'Hire',
      email: 'temp.hire@chakraborty.in',
      department_id: engDept.id,
      designation: 'Temporary Hire',
      joining_date: '2027-01-15',
      employment_type: 'Contract',
      status: 'Active',
      monthly_salary: 30000
    }
  });
  const delNoPayroll = await call('DELETE', `/employees/${tempHire.data?.employee?.id}`, { token: admin });
  check('employee created by mistake with no payroll history can be deleted', tempHire.status === 201 && delNoPayroll.status === 200, JSON.stringify(delNoPayroll.data));

  // ---------- 1.6: an admin cannot delete their own login through the employee record ----------
  // Uses a fresh employee with no protected payroll so the 1.5 guard does not mask the issue.
  const ownerEmployee = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'Owner',
      last_name: 'Employee',
      email: 'owner.employee@chakraborty.in',
      department_id: engDept.id,
      designation: 'Administrator',
      joining_date: '2027-02-01',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 40000
    }
  });
  const ownerEmployeeId = ownerEmployee.data?.employee?.id;
  const ownerAdmin = await call('POST', '/users', {
    token: admin,
    body: {
      name: 'Owner Admin',
      email: 'owner.admin@chakraborty.in',
      password: 'OwnerAdmin123!',
      role: 'admin',
      employee_id: ownerEmployeeId
    }
  });
  check(
    'admin account linked to an employee with no payroll history is created',
    ownerEmployee.status === 201 && ownerAdmin.status === 201 && ownerAdmin.data.user.employee_id === ownerEmployeeId
  );
  const ownerLogin = await call('POST', '/auth/login', { body: { email: 'owner.admin@chakraborty.in', password: 'OwnerAdmin123!' } });
  const ownerPwChange = await call('POST', '/auth/change-password', {
    token: ownerLogin.data?.token,
    body: { current_password: 'OwnerAdmin123!', new_password: 'OwnerAdmin456!' }
  });
  // 2.4 will return a fresh token from change-password; accept both shapes.
  const ownerToken = ownerPwChange.data?.token || ownerLogin.data?.token;
  check('linked admin can sign in and change the temporary password', ownerLogin.status === 200 && ownerPwChange.status === 200);

  const selfDelete = await call('DELETE', `/employees/${ownerEmployeeId}`, { token: ownerToken });
  check('admin cannot delete their own account through the employee record (400)', selfDelete.status === 400, JSON.stringify(selfDelete.data));
  const ownerMe = await call('GET', '/auth/me', { token: ownerToken });
  check('admin account still works after refused self-delete', ownerMe.status === 200 && ownerMe.data.user.role === 'admin');
  const ownerRelogin = await call('POST', '/auth/login', { body: { email: 'owner.admin@chakraborty.in', password: 'OwnerAdmin456!' } });
  check('admin can still sign in after refused self-delete', ownerRelogin.status === 200);
  check('employee record is untouched after refused self-delete', (await call('GET', `/employees/${ownerEmployeeId}`, { token: hr })).status === 200);
  await call('DELETE', `/users/${ownerAdmin.data.user.id}`, { token: admin });
  await call('DELETE', `/employees/${ownerEmployeeId}`, { token: admin });

  // ---------- Employee delete cascades onboarding/documents ----------
  const delEmpForbidden = await call('DELETE', `/employees/${newId}`, { token: hr });
  check('hr cannot delete employee', delEmpForbidden.status === 403);
  const delEmp = await call('DELETE', `/employees/${newId}`, { token: admin });
  check('admin deletes employee', delEmp.status === 200);
  const onboardingAfterDelete = await call('GET', `/onboarding/${newId}`, { token: hr });
  check('deleting employee removes onboarding', onboardingAfterDelete.status === 404);

  // unknown API route
  const notFound = await call('GET', '/nope', { token: admin });
  check('unknown API route returns 404 JSON', notFound.status === 404 && Boolean(notFound.data?.error));

  // 1.4: the reviewer's huge-range request must return 400 immediately and must not freeze the
  // single-threaded server. Kept last because a failing (pre-fix) run blocks the server loop.
  const hugeStarted = Date.now();
  let huge = null;
  try {
    huge = await call('POST', '/leaves', {
      token: emp,
      timeoutMs: 4000,
      body: { leave_type: 'Unpaid', start_date: '2030-01-01', end_date: '9999-12-31', reason: 'Huge range freeze test' }
    });
  } catch (err) {
    huge = { status: 0, data: { error: err.name || String(err) } };
  }
  check(
    'huge leave range returns 400 quickly without freezing the server',
    huge.status === 400 && Date.now() - hugeStarted < 4000,
    JSON.stringify(huge.data)
  );

  // ---------- 2.1: company-owner approval for HR/admin leave & pay; no self-approval/self-pay ----------
  const fullEmployeePayload = (emp, overrides = {}) => ({
    first_name: emp.first_name,
    last_name: emp.last_name,
    email: emp.email,
    phone: emp.phone || '',
    dob: emp.dob || '',
    gender: emp.gender || '',
    address: emp.address || '',
    department_id: emp.department_id,
    designation: emp.designation,
    joining_date: emp.joining_date,
    employment_type: emp.employment_type,
    status: emp.status,
    monthly_salary: emp.monthly_salary,
    reporting_manager_id: emp.reporting_manager_id ?? '',
    probation_end_date: emp.probation_end_date || '',
    confirmation_date: emp.confirmation_date || '',
    exit_date: emp.exit_date || '',
    exit_reason: emp.exit_reason || '',
    pf_enabled: Boolean(emp.pf_enabled),
    esi_enabled: Boolean(emp.esi_enabled),
    pt_enabled: Boolean(emp.pt_enabled),
    ...overrides
  });

  const ownerSelfCheck = await call('GET', '/auth/me', { token: admin });
  check('seeded admin is a company owner', ownerSelfCheck.status === 200 && ownerSelfCheck.data.user.isOwner === true, JSON.stringify(ownerSelfCheck.data?.user));
  const ownerLoginAgain = await call('POST', '/auth/login', { body: { email: 'admin@chakraborty.in', password: 'Admin@123' } });
  check('login response exposes isOwner', ownerLoginAgain.status === 200 && ownerLoginAgain.data.user.isOwner === true);

  // Non-owner admin linked to a fresh employee (no payroll history yet).
  const admin2Emp = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'Second',
      last_name: 'Admin',
      email: 'second.admin.employee@chakraborty.in',
      department_id: engDept.id,
      designation: 'Administrator',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 50000
    }
  });
  const admin2EmpId = admin2Emp.data?.employee?.id;
  const admin2User = await call('POST', '/users', {
    token: admin,
    body: {
      name: 'Second Admin',
      email: 'second.admin@chakraborty.in',
      password: 'SecondAdmin123!',
      role: 'admin',
      employee_id: admin2EmpId,
      is_owner: false
    }
  });
  const admin2Login = await call('POST', '/auth/login', { body: { email: 'second.admin@chakraborty.in', password: 'SecondAdmin123!' } });
  const admin2Pw = await call('POST', '/auth/change-password', {
    token: admin2Login.data?.token,
    body: { current_password: 'SecondAdmin123!', new_password: 'SecondAdmin456!' }
  });
  const admin2 = admin2Pw.data?.token || admin2Login.data?.token;
  check('non-owner admin account created and signed in', admin2User.status === 201 && admin2Login.status === 200, JSON.stringify(admin2User.data));

  // Owner flag governance
  const rogueOwner = await call('POST', '/users', {
    token: admin2,
    body: { name: 'Rogue Owner', email: 'rogue.owner@chakraborty.in', password: 'RogueOwner123!', role: 'admin', is_owner: true }
  });
  check('non-owner admin cannot create an owner account', rogueOwner.status === 403, JSON.stringify(rogueOwner.data));
  const allUsersNow = (await call('GET', '/users', { token: admin })).data.users;
  const hrUserId = allUsersNow.find((u) => u.email === 'hr@chakraborty.in').id;
  const escalateOwner = await call('PATCH', `/users/${hrUserId}`, { token: admin2, body: { role: 'admin', is_owner: true } });
  check('non-owner admin cannot grant owner status', escalateOwner.status === 403, JSON.stringify(escalateOwner.data));
  const secondOwner = await call('POST', '/users', {
    token: admin,
    body: { name: 'Second Owner', email: 'second.owner@chakraborty.in', password: 'SecondOwner123!', role: 'admin', is_owner: true }
  });
  check('owner can create another owner', secondOwner.status === 201 && secondOwner.data.user.is_owner === 1, JSON.stringify(secondOwner.data));
  await call('DELETE', `/users/${secondOwner.data.user.id}`, { token: admin });
  const adminUserId = allUsersNow.find((u) => u.email === 'admin@chakraborty.in').id;
  const selfDemoteOwner = await call('PATCH', `/users/${adminUserId}`, { token: admin, body: { is_owner: false } });
  check('the only owner cannot remove their own owner status', selfDemoteOwner.status === 400, JSON.stringify(selfDemoteOwner.data));

  // Leave: no self-review; HR/admin leave needs owner approval
  const hrEmployee = (await call('GET', '/employees?q=Moumita', { token: hr })).data.items[0];
  const hrOwnLeave = await call('POST', '/leaves', {
    token: hr,
    body: { leave_type: 'Casual', start_date: '2027-02-15', end_date: '2027-02-15', reason: 'HR own leave owner approval test' }
  });
  check('HR can apply for their own leave', hrOwnLeave.status === 201, JSON.stringify(hrOwnLeave.data));
  const hrSelfReview = await call('PATCH', `/leaves/${hrOwnLeave.data?.item?.id}/review`, { token: hr, body: { status: 'Approved' } });
  check('HR cannot review their own leave (403)', hrSelfReview.status === 403, JSON.stringify(hrSelfReview.data));
  const ownerReviewHr = await call('PATCH', `/leaves/${hrOwnLeave.data?.item?.id}/review`, {
    token: admin,
    body: { status: 'Approved', review_note: 'Owner approved HR leave' }
  });
  check('company owner can approve HR leave', ownerReviewHr.status === 200 && ownerReviewHr.data.item.status === 'Approved', JSON.stringify(ownerReviewHr.data));

  const admin2Leave = await call('POST', '/leaves', {
    token: admin2,
    body: { leave_type: 'Casual', start_date: '2027-02-16', end_date: '2027-02-16', reason: 'Admin own leave owner approval test' }
  });
  check('admin can apply for their own leave', admin2Leave.status === 201, JSON.stringify(admin2Leave.data));
  const hrReviewAdmin = await call('PATCH', `/leaves/${admin2Leave.data?.item?.id}/review`, { token: hr, body: { status: 'Approved' } });
  check('HR cannot approve an administrator leave (403)', hrReviewAdmin.status === 403, JSON.stringify(hrReviewAdmin.data));
  const ownerReviewAdmin = await call('PATCH', `/leaves/${admin2Leave.data?.item?.id}/review`, { token: admin, body: { status: 'Approved' } });
  check('company owner can approve an administrator leave', ownerReviewAdmin.status === 200 && ownerReviewAdmin.data.item.status === 'Approved');

  // Payroll: own payslip and HR/admin payslips need owner approval
  const payrollFor231 = await call('GET', `/payroll?month=${currentMonth}`, { token: hr });
  const hrSlip = payrollFor231.data.rows.find((row) => row.employee_id === hrEmployee.id);
  check('HR payslip row exists for current month', Boolean(hrSlip), JSON.stringify(payrollFor231.data.rows?.map((r) => [r.employee_code, r.status])));

  const hrEditOwn = await call('PATCH', `/payroll/${hrSlip.id}`, { token: hr, body: { bonus: 1 } });
  check('HR cannot edit their own payslip (403)', hrEditOwn.status === 403, JSON.stringify(hrEditOwn.data));
  const admin2EditHr = await call('PATCH', `/payroll/${hrSlip.id}`, { token: admin2, body: { bonus: 1 } });
  check('non-owner admin cannot edit an HR payslip (403)', admin2EditHr.status === 403, JSON.stringify(admin2EditHr.data));
  const ownerEditHr = await call('PATCH', `/payroll/${hrSlip.id}`, { token: admin, body: { bonus: 100, notes: 'Owner approved adjustment' } });
  check('company owner can edit an HR payslip', ownerEditHr.status === 200 && ownerEditHr.data.item.bonus === 100, JSON.stringify(ownerEditHr.data));

  await call('POST', '/payroll/generate', { token: admin, body: { month: currentMonth } });
  const payrollNow = await call('GET', `/payroll?month=${currentMonth}`, { token: hr });
  const admin2Slip = payrollNow.data.rows.find((row) => row.employee_id === admin2EmpId);
  check('payslip generated for linked admin employee', Boolean(admin2Slip), JSON.stringify(payrollNow.data.rows?.map((r) => [r.employee_id, r.status])));

  const admin2EditOwn = await call('PATCH', `/payroll/${admin2Slip.id}`, { token: admin2, body: { bonus: 1 } });
  check('admin cannot edit their own payslip (403)', admin2EditOwn.status === 403, JSON.stringify(admin2EditOwn.data));
  const hrEditAdmin2 = await call('PATCH', `/payroll/${admin2Slip.id}`, { token: hr, body: { bonus: 1 } });
  check('HR cannot edit an administrator payslip (403)', hrEditAdmin2.status === 403, JSON.stringify(hrEditAdmin2.data));
  const ownerEditAdmin2 = await call('PATCH', `/payroll/${admin2Slip.id}`, { token: admin, body: { status: 'Processed', notes: 'Owner processed' } });
  check('company owner can edit an administrator payslip', ownerEditAdmin2.status === 200 && ownerEditAdmin2.data.item.status === 'Processed');
  const ownerProcessHr = await call('PATCH', `/payroll/${hrSlip.id}`, { token: admin, body: { status: 'Processed' } });
  check('company owner can process an HR payslip', ownerProcessHr.status === 200 && ownerProcessHr.data.item.status === 'Processed');

  const hrBulkPaid = await call('POST', '/payroll/mark-paid', { token: hr, body: { month: currentMonth } });
  check(
    'HR bulk mark-paid pays permitted payslips and skips HR/admin ones',
    hrBulkPaid.status === 200 && hrBulkPaid.data.updated === 1 && hrBulkPaid.data.skipped === 2,
    JSON.stringify(hrBulkPaid.data)
  );
  const admin2BulkPaid = await call('POST', '/payroll/mark-paid', { token: admin2, body: { month: currentMonth } });
  check(
    'non-owner admin bulk mark-paid skips HR/admin processed payslips',
    admin2BulkPaid.status === 200 && admin2BulkPaid.data.updated === 0 && admin2BulkPaid.data.skipped === 2,
    JSON.stringify(admin2BulkPaid.data)
  );
  const ownerBulkPaid = await call('POST', '/payroll/mark-paid', { token: admin, body: { month: currentMonth } });
  check(
    'company owner can bulk mark HR/admin processed payslips paid',
    ownerBulkPaid.status === 200 && ownerBulkPaid.data.updated === 2 && ownerBulkPaid.data.skipped === 0,
    JSON.stringify(ownerBulkPaid.data)
  );

  // Salary / statutory flag edits through the employee record
  const hrEmployeeDetail = (await call('GET', `/employees/${hrEmployee.id}`, { token: hr })).data.employee;
  const hrPhoneEdit = await call('PUT', `/employees/${hrEmployee.id}`, {
    token: hr,
    body: fullEmployeePayload(hrEmployeeDetail, { phone: '+91 98303 61073' })
  });
  check('HR can still edit non-pay fields on their own record', hrPhoneEdit.status === 200, JSON.stringify(hrPhoneEdit.data));
  const hrSelfRaise = await call('PUT', `/employees/${hrEmployee.id}`, {
    token: hr,
    body: fullEmployeePayload(hrEmployeeDetail, { monthly_salary: 66000 })
  });
  check('HR cannot change their own salary (403)', hrSelfRaise.status === 403, JSON.stringify(hrSelfRaise.data));
  const hrSelfFlag = await call('PUT', `/employees/${hrEmployee.id}`, {
    token: hr,
    body: fullEmployeePayload(hrEmployeeDetail, { pf_enabled: false })
  });
  check('HR cannot change their own statutory flags (403)', hrSelfFlag.status === 403, JSON.stringify(hrSelfFlag.data));
  const admin2RaiseHr = await call('PUT', `/employees/${hrEmployee.id}`, {
    token: admin2,
    body: fullEmployeePayload(hrEmployeeDetail, { monthly_salary: 67000 })
  });
  check('non-owner admin cannot change an HR salary (403)', admin2RaiseHr.status === 403, JSON.stringify(admin2RaiseHr.data));
  const ownerRaiseHr = await call('PUT', `/employees/${hrEmployee.id}`, {
    token: admin,
    body: fullEmployeePayload(hrEmployeeDetail, { monthly_salary: 68000 })
  });
  check('company owner can change an HR salary', ownerRaiseHr.status === 200 && ownerRaiseHr.data.employee.monthly_salary === 68000, JSON.stringify(ownerRaiseHr.data));

  const admin2EmpDetail = (await call('GET', `/employees/${admin2EmpId}`, { token: hr })).data.employee;
  const admin2SelfFlag = await call('PUT', `/employees/${admin2EmpId}`, {
    token: admin2,
    body: fullEmployeePayload(admin2EmpDetail, { pt_enabled: false })
  });
  check('admin cannot change their own statutory flags (403)', admin2SelfFlag.status === 403, JSON.stringify(admin2SelfFlag.data));
  const hrFlagAdmin2 = await call('PUT', `/employees/${admin2EmpId}`, {
    token: hr,
    body: fullEmployeePayload(admin2EmpDetail, { pt_enabled: false })
  });
  check('HR cannot change an administrator statutory flags (403)', hrFlagAdmin2.status === 403, JSON.stringify(hrFlagAdmin2.data));

  // ---------- 2.2: only an admin may change an admin's login email ----------
  const admin2EmpLatest = (await call('GET', `/employees/${admin2EmpId}`, { token: hr })).data.employee;
  const hrEditAdminPhone = await call('PUT', `/employees/${admin2EmpId}`, {
    token: hr,
    body: fullEmployeePayload(admin2EmpLatest, { phone: '+91 90000 11111' })
  });
  check('HR can still edit non-email fields on an admin employee record', hrEditAdminPhone.status === 200, JSON.stringify(hrEditAdminPhone.data));
  const hrEditAdminEmail = await call('PUT', `/employees/${admin2EmpId}`, {
    token: hr,
    body: fullEmployeePayload(admin2EmpLatest, { email: 'second.admin.hijacked@chakraborty.in', phone: '+91 90000 11111' })
  });
  check('HR cannot change an administrator login email via the employee record (403)', hrEditAdminEmail.status === 403, JSON.stringify(hrEditAdminEmail.data));
  const admin2StillOriginalEmail = await call('GET', `/employees/${admin2EmpId}`, { token: hr });
  check(
    'admin login email is unchanged after the refused HR edit',
    admin2StillOriginalEmail.data.employee.email === 'second.admin.employee@chakraborty.in' &&
      admin2StillOriginalEmail.data.login.email === 'second.admin@chakraborty.in'
  );
  const admin2LoginOldEmail = await call('POST', '/auth/login', { body: { email: 'second.admin@chakraborty.in', password: 'SecondAdmin456!' } });
  check('admin can still sign in with the unchanged email', admin2LoginOldEmail.status === 200);
  const ownerEditAdminEmail = await call('PUT', `/employees/${admin2EmpId}`, {
    token: admin,
    body: fullEmployeePayload(admin2EmpLatest, { email: 'second.admin.new@chakraborty.in', phone: '+91 90000 11111' })
  });
  check('an administrator can change an administrator login email', ownerEditAdminEmail.status === 200, JSON.stringify(ownerEditAdminEmail.data));
  const admin2LoginNewEmail = await call('POST', '/auth/login', { body: { email: 'second.admin.new@chakraborty.in', password: 'SecondAdmin456!' } });
  check('admin login uses the updated email after an admin edit', admin2LoginNewEmail.status === 200);
  const revertAdminEmail = await call('PUT', `/employees/${admin2EmpId}`, {
    token: admin,
    body: fullEmployeePayload(ownerEditAdminEmail.data.employee, { email: 'second.admin.employee@chakraborty.in' })
  });
  await call('PUT', `/employees/${admin2EmpId}`, {
    token: admin,
    body: fullEmployeePayload(revertAdminEmail.data.employee, { email: 'second.admin@chakraborty.in' })
  });

  // ---------- 2.3: resigned employee access (owner decision Q2) ----------
  const isoOffset = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const isoAddMonths = (dateStr, months) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const t = new Date(y, m - 1 + months, 1);
    const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    const p = (n) => String(n).padStart(2, '0');
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(Math.min(d, last))}`;
  };
  const createLeaver = async (label) => {
    const email = `${label.toLowerCase()}@chakraborty.in`;
    const created = await call('POST', '/employees', {
      token: hr,
      body: {
        first_name: label,
        last_name: 'Leaver',
        email,
        department_id: engDept.id,
        designation: 'Leaver',
        joining_date: '2026-01-05',
        employment_type: 'Full-time',
        status: 'Active',
        monthly_salary: 30000,
        create_login: true,
        login_role: 'employee',
        login_password: 'Leaver@12345'
      }
    });
    const login = await call('POST', '/auth/login', { body: { email, password: 'Leaver@12345' } });
    const pw = await call('POST', '/auth/change-password', {
      token: login.data?.token,
      body: { current_password: 'Leaver@12345', new_password: 'Leaver@67890' }
    });
    return {
      id: created.data?.employee?.id,
      email,
      token: pw.data?.token || login.data?.token
    };
  };
  const setResigned = async (id, exitDate) => {
    const current = (await call('GET', `/employees/${id}`, { token: hr })).data.employee;
    return call('PUT', `/employees/${id}`, {
      token: hr,
      body: fullEmployeePayload(current, {
        status: 'Resigned',
        exit_date: exitDate || '',
        exit_reason: 'Resignation'
      })
    });
  };

  // A: exit date today → access runs through the exit date, ending after it
  const leaverA = await createLeaver('LeaverA');
  const updA = await setResigned(leaverA.id, isoOffset(0));
  const leaverAMe = await call('GET', '/auth/me', { token: leaverA.token });
  check(
    'resigned employee keeps full access through the exit date (today)',
    updA.status === 200 && leaverAMe.status === 200 && leaverAMe.data.user.employmentAccess === 'active',
    JSON.stringify(leaverAMe.data?.user)
  );
  const leaverADash = await call('GET', '/dashboard', { token: leaverA.token });
  check('resigned employee with exit date today can still use the dashboard', leaverADash.status === 200);

  // B: exit date yesterday → 1-month read-only window (payslips/documents)
  const leaverB = await createLeaver('LeaverB');
  const updB = await setResigned(leaverB.id, isoOffset(-1));
  const loginB = await call('POST', '/auth/login', { body: { email: leaverB.email, password: 'Leaver@67890' } });
  check(
    'exited employee can sign in during the 1-month payslip window',
    updB.status === 200 &&
      loginB.status === 200 &&
      loginB.data.user.employmentAccess === 'alumni' &&
      Boolean(loginB.data.user.accessEndsAt),
    JSON.stringify(loginB.data?.user)
  );
  const tokenB = loginB.data?.token;
  const bMine = await call('GET', '/payroll/mine', { token: tokenB });
  check('alumni can read own payslips', bMine.status === 200, JSON.stringify(bMine.data));
  const bSelf = await call('GET', `/employees/${leaverB.id}`, { token: tokenB });
  check('alumni can read own employee record', bSelf.status === 200);
  const bDocs = await call('GET', `/employees/${leaverB.id}/documents`, { token: tokenB });
  check('alumni can read own documents list', bDocs.status === 200);
  const bDash = await call('GET', '/dashboard', { token: tokenB });
  check('alumni operational access blocked (dashboard 403)', bDash.status === 403, JSON.stringify(bDash.data));
  const bLeaves = await call('GET', '/leaves', { token: tokenB });
  check('alumni operational access blocked (leave 403)', bLeaves.status === 403);
  const bCheckin = await call('POST', '/attendance/check-in', { token: tokenB });
  check('alumni cannot check in (403)', bCheckin.status === 403);
  const bOther = await call('GET', '/employees/1', { token: tokenB });
  check('alumni cannot read another employee record (403)', bOther.status === 403);
  const bNotif = await call('GET', '/notifications', { token: tokenB });
  check('alumni notifications endpoint blocked (403)', bNotif.status === 403);

  // C: exit date 40 days ago → access ended (old session 401, fresh login 403)
  const leaverC = await createLeaver('LeaverC');
  await setResigned(leaverC.id, isoOffset(-40));
  const cMe = await call('GET', '/auth/me', { token: leaverC.token });
  check('old session rejected after the 1-month grace period (401)', cMe.status === 401, JSON.stringify(cMe.data));
  const cDash = await call('GET', '/dashboard', { token: leaverC.token });
  check('old session blocked from dashboard after grace (401)', cDash.status === 401);
  const cLogin = await call('POST', '/auth/login', { body: { email: leaverC.email, password: 'Leaver@67890' } });
  check('fresh login refused after access has ended (403)', cLogin.status === 403, JSON.stringify(cLogin.data));

  // D: legacy row without an exit date uses its fixed stored date (updated_at), not today.
  const leaverD = await createLeaver('LeaverD');
  await setResigned(leaverD.id, isoOffset(-1));
  dbWrite('UPDATE employees SET exit_date = NULL, updated_at = ? WHERE id = ?', `${isoOffset(-10)} 09:00:00`, leaverD.id);
  const dDash = await call('GET', '/dashboard', { token: leaverD.token });
  check('legacy no-exit-date leaver in the window loses operational access (403)', dDash.status === 403, JSON.stringify(dDash.data));
  const dMe = await call('GET', '/auth/me', { token: leaverD.token });
  check(
    'legacy no-exit-date leaver gets a fixed 1-month window from the stored date',
    dMe.status === 200 &&
      dMe.data.user.employmentAccess === 'alumni' &&
      dMe.data.user.accessEndsAt === isoAddMonths(isoOffset(-10), 1),
    JSON.stringify(dMe.data?.user)
  );
  const dMine = await call('GET', '/payroll/mine', { token: leaverD.token });
  check('legacy no-exit-date leaver can still read payslips in the window', dMine.status === 200);
  const dLogin = await call('POST', '/auth/login', { body: { email: leaverD.email, password: 'Leaver@67890' } });
  check('legacy no-exit-date leaver can sign in read-only during grace', dLogin.status === 200 && dLogin.data.user.employmentAccess === 'alumni');

  for (const leaver of [leaverA, leaverB, leaverC, leaverD]) {
    await call('DELETE', `/employees/${leaver.id}`, { token: admin });
  }

  // ---------- 2.4: old sessions are invalidated after password change/reset ----------
  const pwUserEmp = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'Password',
      last_name: 'Tester',
      email: 'pw.tester@chakraborty.in',
      department_id: engDept.id,
      designation: 'Tester',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 32000,
      create_login: true,
      login_role: 'employee',
      login_password: 'PwTester@1234'
    }
  });
  const pwEmpId = pwUserEmp.data?.employee?.id;
  const pwLogin1 = await call('POST', '/auth/login', { body: { email: 'pw.tester@chakraborty.in', password: 'PwTester@1234' } });
  const pwToken1 = pwLogin1.data?.token;
  const pwChange = await call('POST', '/auth/change-password', {
    token: pwToken1,
    body: { current_password: 'PwTester@1234', new_password: 'PwTester@5678' }
  });
  check(
    'password change returns a fresh token for the current session',
    pwChange.status === 200 && typeof pwChange.data.token === 'string',
    JSON.stringify(pwChange.data)
  );
  const pwOld = await call('GET', '/auth/me', { token: pwToken1 });
  check('token from before a password change is rejected (401)', pwOld.status === 401, JSON.stringify(pwOld.data));
  const pwToken2 = pwChange.data?.token;
  const pwNew = await call('GET', '/auth/me', { token: pwToken2 });
  check('fresh token after password change works', pwNew.status === 200 && pwNew.data.user.mustChangePassword === false);
  const pwUsers = await call('GET', '/users', { token: admin });
  const pwUserRow = pwUsers.data.users.find((u) => u.email === 'pw.tester@chakraborty.in');
  const resetByAdmin = await call('PATCH', `/users/${pwUserRow.id}`, { token: admin, body: { password: 'PwReset@1234' } });
  check('admin password reset succeeds', resetByAdmin.status === 200 && resetByAdmin.data.user.must_change_password === 1);
  const pwAfterReset = await call('GET', '/auth/me', { token: pwToken2 });
  check('existing session is rejected after an admin password reset (401)', pwAfterReset.status === 401, JSON.stringify(pwAfterReset.data));
  const pwOldPwLogin = await call('POST', '/auth/login', { body: { email: 'pw.tester@chakraborty.in', password: 'PwTester@5678' } });
  check('old password no longer works after reset', pwOldPwLogin.status === 401);
  const pwTempLogin = await call('POST', '/auth/login', { body: { email: 'pw.tester@chakraborty.in', password: 'PwReset@1234' } });
  check('reset password works and forces a change', pwTempLogin.status === 200 && pwTempLogin.data.user.mustChangePassword === true);
  await call('DELETE', `/employees/${pwEmpId}`, { token: admin });

  // ---------- 2.5: forced password change enforced by the API ----------
  const gateEmp = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'Gate',
      last_name: 'Tester',
      email: 'gate.tester@chakraborty.in',
      department_id: engDept.id,
      designation: 'Tester',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 32000,
      create_login: true,
      login_role: 'employee',
      login_password: 'GateTemp@1234'
    }
  });
  const gateEmpId = gateEmp.data?.employee?.id;
  const gateLogin = await call('POST', '/auth/login', { body: { email: 'gate.tester@chakraborty.in', password: 'GateTemp@1234' } });
  const gateTempToken = gateLogin.data?.token;
  const gateMe = await call('GET', '/auth/me', { token: gateTempToken });
  check('forced-password-change user can still read /auth/me', gateMe.status === 200 && gateMe.data.user.mustChangePassword === true);
  const gateDash = await call('GET', '/dashboard', { token: gateTempToken });
  check('forced-password-change user is blocked from the dashboard (403)', gateDash.status === 403, JSON.stringify(gateDash.data));
  const gateLeave = await call('POST', '/leaves', {
    token: gateTempToken,
    body: { leave_type: 'Casual', start_date: '2027-03-01', end_date: '2027-03-01', reason: 'gate test' }
  });
  check('forced-password-change user is blocked from applying for leave (403)', gateLeave.status === 403);
  const gateNotif = await call('GET', '/notifications', { token: gateTempToken });
  check('forced-password-change user notifications endpoint returns 403', gateNotif.status === 403);
  const gateChange = await call('POST', '/auth/change-password', {
    token: gateTempToken,
    body: { current_password: 'GateTemp@1234', new_password: 'GateNew@12345' }
  });
  const gateNewToken = gateChange.data?.token;
  check('forced-password-change user can change password via the API', gateChange.status === 200 && typeof gateNewToken === 'string');
  const gateDashAfter = await call('GET', '/dashboard', { token: gateNewToken });
  check('session is unlocked after the forced password change', gateDashAfter.status === 200, JSON.stringify(gateDashAfter.data));
  const gateNotifAfter = await call('GET', '/notifications', { token: gateNewToken });
  check('notifications work after the password change', gateNotifAfter.status === 200);
  await call('DELETE', `/employees/${gateEmpId}`, { token: admin });

  // ---------- 2.6: smaller security hardening ----------
  let csvOk = false;
  let csvDetail = 'csvCell export missing';
  try {
    const { csvCell } = await import('../client/src/format.js');
    csvOk =
      csvCell('=SUM(A1:A3)') === "'=SUM(A1:A3)" &&
      csvCell('+cmd|calc') === "'+cmd|calc" &&
      csvCell('-note') === "'-note" &&
      csvCell('@SUM(A1)') === "'@SUM(A1)" &&
      csvCell(-1250.5) === '-1250.5' &&
      csvCell(42) === '42' &&
      csvCell('Kolkata, India') === '"Kolkata, India"' &&
      csvCell('say "hi"') === '"say ""hi"""';
    csvDetail = JSON.stringify([csvCell('=x'), csvCell(-1.5), csvCell('a,b')]);
  } catch (err) {
    csvDetail = err.message;
  }
  check('CSV export escapes formula prefixes but keeps negative numbers numeric', csvOk, csvDetail);

  // Password minimum raised to 10 characters (new passwords)
  const shortUser = await call('POST', '/users', {
    token: admin,
    body: { name: 'Short Pass', email: 'short.pass@chakraborty.in', password: 'Short1234', role: 'employee' }
  });
  check('portal user password shorter than 10 characters is rejected', shortUser.status === 400, JSON.stringify(shortUser.data));
  const policyUser = await call('POST', '/users', {
    token: admin,
    body: { name: 'Policy User', email: 'policy.user@chakraborty.in', password: 'PolicyUser@123', role: 'employee' }
  });
  check('portal user with a 10+ character password is created', policyUser.status === 201, JSON.stringify(policyUser.data));
  const policyUserId = policyUser.data?.user?.id;
  const shortReset = await call('PATCH', `/users/${policyUserId}`, { token: admin, body: { password: 'Short1234' } });
  check('admin password reset shorter than 10 characters is rejected', shortReset.status === 400);
  const policyLogin = await call('POST', '/auth/login', { body: { email: 'policy.user@chakraborty.in', password: 'PolicyUser@123' } });
  const shortChange = await call('POST', '/auth/change-password', {
    token: policyLogin.data?.token,
    body: { current_password: 'PolicyUser@123', new_password: 'Short1234' }
  });
  check('self password change shorter than 10 characters is rejected', shortChange.status === 400, JSON.stringify(shortChange.data));
  const okChange = await call('POST', '/auth/change-password', {
    token: policyLogin.data?.token,
    body: { current_password: 'PolicyUser@123', new_password: 'PolicyUser@456' }
  });
  check('self password change with 10+ characters succeeds', okChange.status === 200, JSON.stringify(okChange.data));
  const shortEmpLogin = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'Short',
      last_name: 'Login',
      email: 'short.login@chakraborty.in',
      department_id: engDept.id,
      designation: 'Tester',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 30000,
      create_login: true,
      login_role: 'employee',
      login_password: 'Short1234'
    }
  });
  check('employee portal login password shorter than 10 characters is rejected', shortEmpLogin.status === 400, JSON.stringify(shortEmpLogin.data));
  if (shortEmpLogin.data?.employee?.id) await call('DELETE', `/employees/${shortEmpLogin.data.employee.id}`, { token: admin });
  await call('DELETE', `/users/${policyUserId}`, { token: admin });

  // JSON body limit: small globally, large only on authenticated upload/import routes
  const bigPayload = JSON.stringify({ email: 'admin@chakraborty.in', password: 'Admin@123', pad: 'x'.repeat(150 * 1024) });
  const bigLoginRes = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bigPayload
  });
  check('oversized JSON body is rejected with 413 on general routes', bigLoginRes.status === 413, `status ${bigLoginRes.status}`);
  const largeBase64 = Buffer.alloc(150 * 1024, 'a').toString('base64');
  const unauthUpload = await fetch(`${base}/employees/1/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Unauth upload',
      category: 'Other',
      file_name: 'large.txt',
      mime_type: 'text/plain',
      data: largeBase64
    })
  });
  check('unauthenticated large upload is rejected with 401 before body parsing', unauthUpload.status === 401, `status ${unauthUpload.status}`);
  const largeDoc = await call('POST', '/employees/1/documents', {
    token: hr,
    body: {
      title: 'Large document',
      category: 'Other',
      file_name: 'large.txt',
      mime_type: 'text/plain',
      data: largeBase64
    }
  });
  check('authenticated document upload larger than 100 KB succeeds', largeDoc.status === 201, JSON.stringify(largeDoc.data));
  const largeDocId = largeDoc.data?.document?.id ?? largeDoc.data?.id;
  if (largeDocId) await call('DELETE', `/documents/${largeDocId}`, { token: admin });

  // Content-Security-Policy header
  const healthForCsp = await fetch(`${base}/health`);
  const csp = healthForCsp.headers.get('content-security-policy') || '';
  check(
    'Content-Security-Policy allows data: images and blocks framing/objects',
    csp.includes("default-src 'self'") &&
      /img-src[^;]*data:/.test(csp) &&
      csp.includes("frame-ancestors 'none'") &&
      csp.includes("object-src 'none'"),
    csp
  );

  // ---------- N1: owner accounts are protected from non-owner admins; last active owner kept ----------
  const ownerEmp = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'Owner',
      last_name: 'Linked',
      email: 'owner.linked@chakraborty.in',
      department_id: engDept.id,
      designation: 'Owner',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 100000
    }
  });
  const ownerEmpId = ownerEmp.data?.employee?.id;
  const ownerLinkedUser = await call('POST', '/users', {
    token: admin,
    body: {
      name: 'Owner Linked',
      email: 'owner.linked@chakraborty.in',
      password: 'OwnerLinked@123',
      role: 'admin',
      employee_id: ownerEmpId,
      is_owner: true
    }
  });
  const ownerLinkedUserId = ownerLinkedUser.data?.user?.id;
  check('owner account linked to an employee created', ownerLinkedUser.status === 201 && ownerLinkedUser.data.user.is_owner === 1, JSON.stringify(ownerLinkedUser.data));

  const nonOwnerResetOwner = await call('PATCH', `/users/${adminUserId}`, {
    token: admin2,
    body: { password: 'Takeover@12345' }
  });
  check('non-owner admin cannot reset the owner password (403)', nonOwnerResetOwner.status === 403, JSON.stringify(nonOwnerResetOwner.data));
  const ownerLoginAfterRefusedReset = await call('POST', '/auth/login', { body: { email: 'admin@chakraborty.in', password: 'Admin@123' } });
  check('owner password is unchanged after the refused reset', ownerLoginAfterRefusedReset.status === 200 && ownerLoginAfterRefusedReset.data.user.isOwner === true);
  const n1OwnerToken = ownerLoginAfterRefusedReset.data?.token || admin;

  const nonOwnerChangeOwnerEmail = await call('PATCH', `/users/${adminUserId}`, {
    token: admin2,
    body: { email: 'owner.taken@chakraborty.in' }
  });
  check('non-owner admin cannot change the owner email (403)', nonOwnerChangeOwnerEmail.status === 403, JSON.stringify(nonOwnerChangeOwnerEmail.data));
  const nonOwnerDeactivateOwner = await call('PATCH', `/users/${adminUserId}`, { token: admin2, body: { active: false } });
  const nonOwnerDemoteOwner = await call('PATCH', `/users/${adminUserId}`, { token: admin2, body: { role: 'hr' } });
  check(
    'non-owner admin cannot deactivate or demote the owner (403)',
    nonOwnerDeactivateOwner.status === 403 && nonOwnerDemoteOwner.status === 403,
    JSON.stringify([nonOwnerDeactivateOwner.data, nonOwnerDemoteOwner.data])
  );
  const nonOwnerDeleteOwner = await call('DELETE', `/users/${adminUserId}`, { token: admin2 });
  check('non-owner admin cannot delete the owner account (403)', nonOwnerDeleteOwner.status === 403, JSON.stringify(nonOwnerDeleteOwner.data));
  const nonOwnerResetSecondOwner = await call('PATCH', `/users/${ownerLinkedUserId}`, {
    token: admin2,
    body: { password: 'Takeover@12345' }
  });
  check('non-owner admin cannot reset any owner account password (403)', nonOwnerResetSecondOwner.status === 403, JSON.stringify(nonOwnerResetSecondOwner.data));

  const ownerEmpDetailBefore = (await call('GET', `/employees/${ownerEmpId}`, { token: hr })).data.employee;
  const nonOwnerChangeOwnerLoginEmail = await call('PUT', `/employees/${ownerEmpId}`, {
    token: admin2,
    body: fullEmployeePayload(ownerEmpDetailBefore, { email: 'owner.email.taken@chakraborty.in' })
  });
  check(
    'non-owner admin cannot change an owner login email via the employee record (403)',
    nonOwnerChangeOwnerLoginEmail.status === 403,
    JSON.stringify(nonOwnerChangeOwnerLoginEmail.data)
  );
  const ownerStillOriginal = await call('GET', `/employees/${ownerEmpId}`, { token: hr });
  check(
    'owner login email is unchanged after the refused edit',
    ownerStillOriginal.data.employee.email === 'owner.linked@chakraborty.in' &&
      ownerStillOriginal.data.login.email === 'owner.linked@chakraborty.in'
  );
  const nonOwnerDeleteOwnerEmployee = await call('DELETE', `/employees/${ownerEmpId}`, { token: admin2 });
  check(
    'non-owner admin cannot delete an employee linked to a company owner (403)',
    nonOwnerDeleteOwnerEmployee.status === 403,
    JSON.stringify(nonOwnerDeleteOwnerEmployee.data)
  );
  const ownerEmployeeStillExists = await call('GET', `/employees/${ownerEmpId}`, { token: hr });
  check('owner employee record survives the refused delete', ownerEmployeeStillExists.status === 200);

  const ownerSelfDeactivate = await call('PATCH', `/users/${adminUserId}`, { token: n1OwnerToken, body: { active: false } });
  const ownerSelfDemote = await call('PATCH', `/users/${adminUserId}`, { token: n1OwnerToken, body: { role: 'hr' } });
  const ownerSelfDelete = await call('DELETE', `/users/${adminUserId}`, { token: n1OwnerToken });
  check(
    'removing the last active owner is refused',
    ownerSelfDeactivate.status === 400 && ownerSelfDemote.status === 400 && ownerSelfDelete.status === 400,
    JSON.stringify([ownerSelfDeactivate.data, ownerSelfDemote.data, ownerSelfDelete.data])
  );
  const cleanupOwnerEmployee = await call('DELETE', `/employees/${ownerEmpId}`, { token: n1OwnerToken });
  check('an owner can delete another owner-linked employee (cleanup)', cleanupOwnerEmployee.status === 200, JSON.stringify(cleanupOwnerEmployee.data));

  // ---------- N2: role/account-link changes cannot bypass pay rules; no self link changes ----------
  const admin2UserId = admin2User.data?.user?.id;
  const n2SelfUnlink = await call('PATCH', `/users/${admin2UserId}`, { token: admin2, body: { employee_id: null } });
  check('non-owner admin cannot change their own employee link (400)', n2SelfUnlink.status === 400, JSON.stringify(n2SelfUnlink.data));
  const n2Admin2After = await call('GET', '/users', { token: admin });
  check(
    'own employee link is unchanged after refusal',
    n2Admin2After.data.users.find((u) => u.id === admin2UserId)?.employee_id === admin2EmpId
  );
  const n2DemoteHr = await call('PATCH', `/users/${hrUserId}`, { token: admin2, body: { role: 'employee' } });
  check('non-owner admin cannot demote an HR account (403)', n2DemoteHr.status === 403, JSON.stringify(n2DemoteHr.data));
  const n2RelinkHr = await call('PATCH', `/users/${hrUserId}`, { token: admin2, body: { employee_id: null } });
  check('non-owner admin cannot change an HR account employee link (403)', n2RelinkHr.status === 403, JSON.stringify(n2RelinkHr.data));
  const n2HrAfter = await call('GET', '/users', { token: admin });
  const hrRowAfter = n2HrAfter.data.users.find((u) => u.id === hrUserId);
  check('HR account role and employee link unchanged after refusals', hrRowAfter.role === 'hr' && hrRowAfter.employee_id === 5);

  const admin3User = await call('POST', '/users', {
    token: admin,
    body: { name: 'Third Admin', email: 'third.admin@chakraborty.in', password: 'ThirdAdmin@123', role: 'admin', is_owner: false }
  });
  const admin3Id = admin3User.data?.user?.id;
  const grantTargetUser = await call('POST', '/users', {
    token: admin,
    body: { name: 'Grant Target', email: 'grant.target@chakraborty.in', password: 'GrantTarget@123', role: 'employee' }
  });
  const grantTargetId = grantTargetUser.data?.user?.id;
  const n2ChangeAdminRole = await call('PATCH', `/users/${admin3Id}`, { token: admin2, body: { role: 'hr' } });
  check('non-owner admin cannot change an administrator account role (403)', n2ChangeAdminRole.status === 403, JSON.stringify(n2ChangeAdminRole.data));
  const n2GrantHr = await call('PATCH', `/users/${grantTargetId}`, { token: admin2, body: { role: 'hr' } });
  check('non-owner admin cannot grant HR role to an account (403)', n2GrantHr.status === 403, JSON.stringify(n2GrantHr.data));
  const n2GrantByCreate = await call('POST', '/users', {
    token: admin2,
    body: { name: 'Rogue Hr', email: 'rogue.hr@chakraborty.in', password: 'RogueHr@12345', role: 'hr' }
  });
  const n2GrantAdminByCreate = await call('POST', '/users', {
    token: admin2,
    body: { name: 'Rogue Admin', email: 'rogue.admin@chakraborty.in', password: 'RogueAdmin@12345', role: 'admin' }
  });
  check(
    'non-owner admin cannot create HR or administrator accounts (403)',
    n2GrantByCreate.status === 403 && n2GrantAdminByCreate.status === 403,
    JSON.stringify([n2GrantByCreate.data, n2GrantAdminByCreate.data])
  );
  const n2GrantViaEmployee = await call('POST', '/employees', {
    token: admin2,
    body: {
      first_name: 'Grant',
      last_name: 'Login',
      email: 'grant.login@chakraborty.in',
      department_id: engDept.id,
      designation: 'Tester',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 30000,
      create_login: true,
      login_role: 'admin',
      login_password: 'GrantLogin@123'
    }
  });
  check(
    'non-owner admin cannot grant an administrator role through employee creation (403)',
    n2GrantViaEmployee.status === 403,
    JSON.stringify(n2GrantViaEmployee.data)
  );
  const n2GrantAfter = await call('GET', '/users', { token: admin });
  check(
    'grant target and third admin remain unchanged after refusal',
    n2GrantAfter.data.users.find((u) => u.id === admin3Id)?.role === 'admin' &&
      n2GrantAfter.data.users.find((u) => u.id === grantTargetId)?.role === 'employee'
  );
  for (const maybeId of [admin3Id, grantTargetId]) {
    if (maybeId) await call('DELETE', `/users/${maybeId}`, { token: admin });
  }
  if (n2GrantViaEmployee.data?.employee?.id) {
    await call('DELETE', `/employees/${n2GrantViaEmployee.data.employee.id}`, { token: admin });
  }
  for (const emailNeedle of ['rogue.hr@chakraborty.in', 'rogue.admin@chakraborty.in']) {
    const list = await call('GET', '/users', { token: admin });
    const found = list.data.users.find((x) => x.email === emailNeedle);
    if (found) await call('DELETE', `/users/${found.id}`, { token: admin });
  }

  // ---------- N3: only an owner may change status/exit date of HR/admin employees; last owner cannot be resigned ----------
  const n3Emp = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'N3',
      last_name: 'Owner',
      email: 'n3.owner.employee@chakraborty.in',
      department_id: engDept.id,
      designation: 'Owner',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 100000
    }
  });
  const n3EmpId = n3Emp.data?.employee?.id;
  const n3OwnerUser = await call('POST', '/users', {
    token: admin,
    body: {
      name: 'N3 Owner',
      email: 'n3.owner@chakraborty.in',
      password: 'N3Owner@12345',
      role: 'admin',
      employee_id: n3EmpId,
      is_owner: true
    }
  });
  check('N3 owner account linked to employee created', n3OwnerUser.status === 201 && n3OwnerUser.data.user.is_owner === 1, JSON.stringify(n3OwnerUser.data));
  const n3OwnerLogin = await call('POST', '/auth/login', { body: { email: 'n3.owner@chakraborty.in', password: 'N3Owner@12345' } });
  const n3OwnerPw = await call('POST', '/auth/change-password', {
    token: n3OwnerLogin.data?.token,
    body: { current_password: 'N3Owner@12345', new_password: 'N3Owner@67890' }
  });
  const n3OwnerToken = n3OwnerPw.data?.token || n3OwnerLogin.data?.token;
  const n3EmpDetail = (await call('GET', `/employees/${n3EmpId}`, { token: hr })).data.employee;

  const hrResignOwner = await call('PUT', `/employees/${n3EmpId}`, {
    token: hr,
    body: fullEmployeePayload(n3EmpDetail, { status: 'Resigned', exit_date: n3EmpDetail.joining_date, exit_reason: 'Lockout' })
  });
  check('HR cannot change status or exit date of an owner/administrator employee (403)', hrResignOwner.status === 403, JSON.stringify(hrResignOwner.data));
  const admin2ResignOwner = await call('PUT', `/employees/${n3EmpId}`, {
    token: admin2,
    body: fullEmployeePayload(n3EmpDetail, { status: 'Resigned', exit_date: n3EmpDetail.joining_date, exit_reason: 'Lockout' })
  });
  check('non-owner admin cannot change status or exit date of an owner/administrator employee (403)', admin2ResignOwner.status === 403, JSON.stringify(admin2ResignOwner.data));
  const n3EmpAfterAttempts = await call('GET', `/employees/${n3EmpId}`, { token: hr });
  const n3OwnerMe = await call('GET', '/auth/me', { token: n3OwnerToken });
  check(
    'owner-linked employee stays Active and the owner session still works',
    n3EmpAfterAttempts.data.employee.status === 'Active' && n3OwnerMe.status === 200 && n3OwnerMe.data.user.employmentAccess === 'active',
    JSON.stringify({ status: n3EmpAfterAttempts.data.employee.status, me: n3OwnerMe.status })
  );
  const hrPhoneOwnerEmp = await call('PUT', `/employees/${n3EmpId}`, {
    token: hr,
    body: fullEmployeePayload(n3EmpDetail, { phone: '+91 90000 22222' })
  });
  check('HR can still edit non-status fields on an owner-linked employee', hrPhoneOwnerEmp.status === 200, JSON.stringify(hrPhoneOwnerEmp.data));

  // Make the N3 owner the only active owner: the first owner steps down themselves (Q10).
  const handOverOwnerFlag = await call('PATCH', `/users/${adminUserId}`, { token: admin, body: { is_owner: false } });
  check('an owner can step down while another owner is active', handOverOwnerFlag.status === 200 && handOverOwnerFlag.data.user.is_owner === 0, JSON.stringify(handOverOwnerFlag.data));
  const lastOwnerResignSelf = await call('PUT', `/employees/${n3EmpId}`, {
    token: n3OwnerToken,
    body: fullEmployeePayload(n3EmpDetail, { status: 'Resigned', exit_date: '2027-01-01', exit_reason: 'Self resign' })
  });
  check('resigning the last active owner through the employee record is refused (400)', lastOwnerResignSelf.status === 400, JSON.stringify(lastOwnerResignSelf.data));
  const n3EmpStillActive = await call('GET', `/employees/${n3EmpId}`, { token: hr });
  check('last owner employee remains Active after refused self-resign', n3EmpStillActive.data.employee.status === 'Active');

  // Cleanup: restore the original owner, then delete the N3 owner-linked employee.
  await call('PATCH', `/users/${adminUserId}`, { token: n3OwnerToken, body: { is_owner: true } });
  await call('PATCH', `/users/${n3OwnerUser.data.user.id}`, { token: n3OwnerToken, body: { is_owner: false } });
  await call('DELETE', `/employees/${n3EmpId}`, { token: admin });

  // ---------- N4: Resigned requires an exit date; legacy rows use a fixed stored date ----------
  const n4CreateResignedNoExit = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'N4',
      last_name: 'NoExit',
      email: 'n4.noexit@chakraborty.in',
      department_id: engDept.id,
      designation: 'Tester',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Resigned',
      monthly_salary: 30000
    }
  });
  check('creating a Resigned employee without an exit date is rejected (400)', n4CreateResignedNoExit.status === 400, JSON.stringify(n4CreateResignedNoExit.data));
  const n4Emp = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'N4',
      last_name: 'Validate',
      email: 'n4.validate@chakraborty.in',
      department_id: engDept.id,
      designation: 'Tester',
      joining_date: '2026-01-05',
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 30000
    }
  });
  const n4EmpId = n4Emp.data?.employee?.id;
  const n4EmpDetail = (await call('GET', `/employees/${n4EmpId}`, { token: hr })).data.employee;
  const n4UpdateResignedNoExit = await call('PUT', `/employees/${n4EmpId}`, {
    token: hr,
    body: fullEmployeePayload(n4EmpDetail, { status: 'Resigned', exit_date: '' })
  });
  check('marking an employee Resigned without an exit date is rejected (400)', n4UpdateResignedNoExit.status === 400, JSON.stringify(n4UpdateResignedNoExit.data));
  const n4UpdateWithExit = await call('PUT', `/employees/${n4EmpId}`, {
    token: hr,
    body: fullEmployeePayload(n4EmpDetail, { status: 'Resigned', exit_date: '2027-01-31', exit_reason: 'Resignation' })
  });
  check(
    'marking an employee Resigned with an exit date succeeds',
    n4UpdateWithExit.status === 200 && n4UpdateWithExit.data.employee.exit_date === '2027-01-31',
    JSON.stringify(n4UpdateWithExit.data)
  );

  const n4Import = await call('POST', '/employees/import', {
    token: hr,
    body: {
      rows: [
        {
          first_name: 'Csv',
          last_name: 'NoExit',
          email: 'csv.noexit@chakraborty.in',
          department: 'Engineering',
          designation: 'Tester',
          joining_date: '2026-01-05',
          monthly_salary: 30000,
          status: 'Resigned'
        },
        {
          first_name: 'Csv',
          last_name: 'WithExit',
          email: 'csv.withexit@chakraborty.in',
          department: 'Engineering',
          designation: 'Tester',
          joining_date: '2026-01-05',
          monthly_salary: 30000,
          status: 'Resigned',
          exit_date: '2027-01-31',
          exit_reason: 'Resignation'
        }
      ]
    }
  });
  check(
    'CSV import rejects Resigned rows without an exit date and keeps valid ones',
    n4Import.status === 200 &&
      n4Import.data.created === 1 &&
      n4Import.data.errors?.some((e) => e.email === 'csv.noexit@chakraborty.in' && /exit date/i.test(e.message)),
    JSON.stringify(n4Import.data)
  );
  const n4Imported = await call('GET', '/employees?q=csv.withexit', { token: hr });
  check(
    'CSV import persists exit date for a Resigned employee',
    n4Imported.data.items?.length === 1 &&
      n4Imported.data.items[0].status === 'Resigned' &&
      n4Imported.data.items[0].exit_date === '2027-01-31',
    JSON.stringify(n4Imported.data.items)
  );

  const leaverN4a = await createLeaver('LeaverN4a');
  await setResigned(leaverN4a.id, isoOffset(-1));
  dbWrite('UPDATE employees SET exit_date = NULL, updated_at = ? WHERE id = ?', `${isoOffset(-40)} 09:00:00`, leaverN4a.id);
  const n4aMe = await call('GET', '/auth/me', { token: leaverN4a.token });
  check('legacy Resigned row with an old stored date is ended (401)', n4aMe.status === 401, JSON.stringify(n4aMe.data));
  const n4aLogin = await call('POST', '/auth/login', { body: { email: leaverN4a.email, password: 'Leaver@67890' } });
  check('legacy Resigned row with an old stored date cannot sign in (403)', n4aLogin.status === 403, JSON.stringify(n4aLogin.data));

  const leaverN4b = await createLeaver('LeaverN4b');
  await setResigned(leaverN4b.id, isoOffset(-1));
  dbWrite('UPDATE employees SET exit_date = NULL, updated_at = ? WHERE id = ?', `${isoOffset(-10)} 09:00:00`, leaverN4b.id);
  const n4bLogin = await call('POST', '/auth/login', { body: { email: leaverN4b.email, password: 'Leaver@67890' } });
  check(
    'legacy no-exit-date row gets a fixed window from its stored date, not today',
    n4bLogin.status === 200 &&
      n4bLogin.data.user.employmentAccess === 'alumni' &&
      n4bLogin.data.user.accessEndsAt === isoAddMonths(isoOffset(-10), 1),
    JSON.stringify(n4bLogin.data?.user)
  );

  for (const emailToClean of [
    'n4.noexit@chakraborty.in',
    'n4.validate@chakraborty.in',
    'csv.noexit@chakraborty.in',
    'csv.withexit@chakraborty.in',
    leaverN4a.email,
    leaverN4b.email
  ]) {
    const foundList = await call('GET', `/employees?q=${encodeURIComponent(emailToClean)}`, { token: hr });
    for (const item of foundList.data.items ?? []) {
      if (item.email === emailToClean) await call('DELETE', `/employees/${item.id}`, { token: admin });
    }
  }

  // ---------- N5: staff serving notice can check in and apply for leave (employed through exit date) ----------
  const n5HolidaySet = new Set((await call('GET', '/holidays', { token: hr })).data.holidays.map((h) => h.date));
  const pickWorkingDay = (fromOffset, maxOffset) => {
    for (let i = fromOffset; i <= maxOffset; i += 1) {
      const s = isoOffset(i);
      const dow = new Date(`${s}T12:00:00`).getDay();
      if (dow !== 0 && dow !== 6 && !n5HolidaySet.has(s)) return s;
    }
    return null;
  };
  const n5Leaver = await createLeaver('LeaverN5');
  const n5SetResigned = await setResigned(n5Leaver.id, isoOffset(10));
  check('serving-notice employee marked Resigned with future exit date', n5SetResigned.status === 200, JSON.stringify(n5SetResigned.data));
  const n5CheckIn = await call('POST', '/attendance/check-in', { token: n5Leaver.token });
  check('staff serving notice can check in (up to exit date)', n5CheckIn.status === 200, JSON.stringify(n5CheckIn.data));
  const n5LeaveDate = pickWorkingDay(1, 7);
  const n5Apply = await call('POST', '/leaves', {
    token: n5Leaver.token,
    body: { leave_type: 'Casual', start_date: n5LeaveDate, end_date: n5LeaveDate, reason: 'Notice period leave' }
  });
  check('staff serving notice can apply for leave (up to exit date)', n5Apply.status === 201, JSON.stringify(n5Apply.data));
  await setResigned(n5Leaver.id, isoOffset(-1));
  const n5AfterExitApply = await call('POST', '/leaves', {
    token: hr,
    body: { leave_type: 'Casual', start_date: n5LeaveDate, end_date: n5LeaveDate, reason: 'After exit', employee_id: n5Leaver.id }
  });
  check('leave cannot be applied after the exit date (400)', n5AfterExitApply.status === 400, JSON.stringify(n5AfterExitApply.data));
  await call('DELETE', `/employees/${n5Leaver.id}`, { token: admin });

  // ---------- N8: Mark paid skips payslips the caller is not allowed to pay ----------
  const n8Date = new Date();
  const n8Next = new Date(n8Date.getFullYear(), n8Date.getMonth() + 1, 1);
  const n8Month = `${n8Next.getFullYear()}-${String(n8Next.getMonth() + 1).padStart(2, '0')}`;
  const n8Gen = await call('POST', '/payroll/generate', { token: admin, body: { month: n8Month } });
  check('N8 payroll generated for a scratch month', n8Gen.status === 200 && n8Gen.data.created > 0, JSON.stringify(n8Gen.data));
  const n8Rows = (await call('GET', `/payroll?month=${n8Month}`, { token: hr })).data.rows;
  const n8HrRow = n8Rows.find((r) => r.employee_id === hrEmployee.id);
  const n8AdminRow = n8Rows.find((r) => r.employee_id === admin2EmpId);
  const n8NormalRow = n8Rows.find((r) => r.portal_role === 'employee' && r.employee_id !== hrEmployee.id);
  check('N8 test payslips found', Boolean(n8HrRow && n8AdminRow && n8NormalRow));
  for (const row of [n8HrRow, n8AdminRow, n8NormalRow]) {
    const proc = await call('PATCH', `/payroll/${row.id}`, { token: admin, body: { status: 'Processed' } });
    if (proc.status !== 200) throw new Error('Could not process N8 payslip: ' + JSON.stringify(proc.data));
  }
  const n8HrBulk = await call('POST', '/payroll/mark-paid', { token: hr, body: { month: n8Month } });
  check(
    'Mark paid marks permitted payslips and skips own/HR/admin ones (HR caller)',
    n8HrBulk.status === 200 && n8HrBulk.data.updated === 1 && n8HrBulk.data.skipped === 2,
    JSON.stringify(n8HrBulk.data)
  );
  const n8AfterHr = (await call('GET', `/payroll?month=${n8Month}`, { token: hr })).data.rows;
  const n8StatusOf = (rows, id) => rows.find((r) => r.id === id)?.status;
  check(
    'HR Mark paid pays the regular payslip and leaves HR/admin payslips Processed',
    n8StatusOf(n8AfterHr, n8NormalRow.id) === 'Paid' &&
      n8StatusOf(n8AfterHr, n8HrRow.id) === 'Processed' &&
      n8StatusOf(n8AfterHr, n8AdminRow.id) === 'Processed'
  );
  const n8Admin2Bulk = await call('POST', '/payroll/mark-paid', { token: admin2, body: { month: n8Month } });
  check(
    'Mark paid skips own and HR payslips for a non-owner admin',
    n8Admin2Bulk.status === 200 && n8Admin2Bulk.data.updated === 0 && n8Admin2Bulk.data.skipped === 2,
    JSON.stringify(n8Admin2Bulk.data)
  );
  const n8OwnerBulk = await call('POST', '/payroll/mark-paid', { token: admin, body: { month: n8Month } });
  check(
    'company owner Mark paid then pays the remaining HR/admin payslips',
    n8OwnerBulk.status === 200 && n8OwnerBulk.data.updated === 2 && n8OwnerBulk.data.skipped === 0,
    JSON.stringify(n8OwnerBulk.data)
  );

  // ---------- N9: browser tests fail in CI when agent-browser is missing ----------
  const uiCiProc = spawnNode(['tests/ui/login-page.test.mjs'], {
    env: {
      APPDATA: path.join(root, 'no-agent-browser-appdata'),
      CI: 'true',
      GITHUB_ACTIONS: 'true'
    },
    removeEnv: ['PATH']
  });
  let uiCiExit = null;
  uiCiProc.exited.then((info) => {
    uiCiExit = info;
  });
  const uiCiDeadline = Date.now() + 20000;
  while (!uiCiExit && Date.now() < uiCiDeadline) await sleep(100);
  if (!uiCiExit) uiCiProc.child.kill();
  const uiCiOutput = `${uiCiProc.getStdout()}\n${uiCiProc.getStderr()}`;
  check(
    'UI tests fail in CI when agent-browser is missing',
    Boolean(uiCiExit) && uiCiExit.code === 1 && /FAIL/i.test(uiCiOutput),
    JSON.stringify({ exit: uiCiExit, output: uiCiOutput.slice(0, 240) })
  );

  // ---------- Q9: sole active company owner may approve own leave and pay ----------
  const q9Emp = await call('POST', '/employees', {
    token: hr,
    body: {
      first_name: 'Q9',
      last_name: 'SoleOwner',
      email: 'q9.owner.employee@chakraborty.in',
      department_id: engDept.id,
      designation: 'Owner',
      joining_date: testDay(-60),
      employment_type: 'Full-time',
      status: 'Active',
      monthly_salary: 100000
    }
  });
  const q9EmpId = q9Emp.data?.employee?.id;
  const q9OwnerUser = await call('POST', '/users', {
    token: admin,
    body: {
      name: 'Q9 Owner',
      email: 'q9.owner@chakraborty.in',
      password: 'Q9Owner@12345',
      role: 'admin',
      employee_id: q9EmpId,
      is_owner: true
    }
  });
  const q9UserId = q9OwnerUser.data?.user?.id;
  check('Q9 owner account linked to employee created', q9OwnerUser.status === 201 && q9OwnerUser.data.user.is_owner === 1, JSON.stringify(q9OwnerUser.data));
  const q9Login = await call('POST', '/auth/login', { body: { email: 'q9.owner@chakraborty.in', password: 'Q9Owner@12345' } });
  const q9Pw = await call('POST', '/auth/change-password', {
    token: q9Login.data?.token,
    body: { current_password: 'Q9Owner@12345', new_password: 'Q9Owner@67890' }
  });
  const q9Token = q9Pw.data?.token || q9Login.data?.token;
  const q9MeSole = await call('GET', '/auth/me', { token: q9Token });
  check('Q9 owner user reports soleOwner before handover', q9MeSole.data?.user?.isOwner === true && q9MeSole.data?.user?.soleOwner === false, JSON.stringify(q9MeSole.data?.user));

  const q9Handover = await call('PATCH', `/users/${adminUserId}`, { token: admin, body: { is_owner: false } });
  const q9MeAfter = await call('GET', '/auth/me', { token: q9Token });
  check(
    'Q9 owner becomes the sole active owner',
    q9Handover.status === 200 &&
      q9MeAfter.data?.user?.isOwner === true &&
      q9MeAfter.data?.user?.soleOwner === true,
    JSON.stringify(q9MeAfter.data?.user)
  );

  const q9HolidaySet = new Set((await call('GET', '/holidays', { token: hr })).data.holidays.map((h) => h.date));
  const q9LeaveDate = testPickWorkingDate(testMonday(4), q9HolidaySet);
  const q9LeaveApply = await call('POST', '/leaves', {
    token: q9Token,
    body: { leave_type: 'Casual', start_date: q9LeaveDate, end_date: q9LeaveDate, reason: 'Q9 sole owner own leave' }
  });
  check('Q9 sole owner can apply for their own leave', q9LeaveApply.status === 201, JSON.stringify(q9LeaveApply.data));
  const q9LeaveId = q9LeaveApply.data?.item?.id;
  const q9SelfReview = await call('PATCH', `/leaves/${q9LeaveId}/review`, {
    token: q9Token,
    body: { status: 'Approved', review_note: 'Sole owner self approval' }
  });
  check('sole active owner can approve their own leave', q9SelfReview.status === 200 && q9SelfReview.data.item.status === 'Approved', JSON.stringify(q9SelfReview.data));

  const q9Base = new Date();
  const q9Next2 = new Date(q9Base.getFullYear(), q9Base.getMonth() + 2, 1);
  const q9Month = `${q9Next2.getFullYear()}-${String(q9Next2.getMonth() + 1).padStart(2, '0')}`;
  const q9Gen = await call('POST', '/payroll/generate', { token: admin, body: { month: q9Month } });
  if (q9Gen.status !== 200) throw new Error('Q9 payroll generation failed: ' + JSON.stringify(q9Gen.data));
  const q9Rows = (await call('GET', `/payroll?month=${q9Month}`, { token: hr })).data.rows;
  const q9Slip = q9Rows.find((r) => r.employee_id === q9EmpId);
  check('Q9 payslip exists for the sole owner employee', Boolean(q9Slip), JSON.stringify(q9Rows?.map((r) => [r.employee_id, r.status])));
  const q9OwnPayslip = await call('PATCH', `/payroll/${q9Slip.id}`, {
    token: q9Token,
    body: { bonus: 100, status: 'Processed' }
  });
  check(
    'sole active owner can edit/process their own payslip',
    q9OwnPayslip.status === 200 && q9OwnPayslip.data.item.bonus === 100 && q9OwnPayslip.data.item.status === 'Processed',
    JSON.stringify(q9OwnPayslip.data)
  );
  const q9EmpDetail = (await call('GET', `/employees/${q9EmpId}`, { token: hr })).data.employee;
  const q9OwnSalary = await call('PUT', `/employees/${q9EmpId}`, {
    token: q9Token,
    body: fullEmployeePayload(q9EmpDetail, { monthly_salary: 105000, pf_enabled: false })
  });
  check(
    'sole active owner can change their own salary and statutory flags',
    q9OwnSalary.status === 200 && q9OwnSalary.data.employee.monthly_salary === 105000 && q9OwnSalary.data.employee.pf_enabled === 0,
    JSON.stringify(q9OwnSalary.data)
  );
  const q9OwnMarkPaid = await call('POST', '/payroll/mark-paid', { token: q9Token, body: { month: q9Month } });
  check(
    'sole active owner Mark paid pays their own processed payslip',
    q9OwnMarkPaid.status === 200 &&
      q9OwnMarkPaid.data.updated === 1 &&
      q9OwnMarkPaid.data.skipped === 0,
    JSON.stringify(q9OwnMarkPaid.data)
  );
  const q9SlipAfter = (await call('GET', `/payroll?month=${q9Month}`, { token: hr })).data.rows.find((r) => r.id === q9Slip.id);
  check('sole owner payslip is Paid after Mark paid', q9SlipAfter?.status === 'Paid', JSON.stringify(q9SlipAfter));

  // With a second active owner again, self-approval must be blocked.
  const q9RestoreOwner = await call('PATCH', `/users/${adminUserId}`, { token: q9Token, body: { is_owner: true } });
  const q9MeTwoOwners = await call('GET', '/auth/me', { token: q9Token });
  check(
    'restoring a second active owner clears soleOwner',
    q9RestoreOwner.status === 200 && q9MeTwoOwners.data?.user?.soleOwner === false,
    JSON.stringify(q9MeTwoOwners.data?.user)
  );
  const q9LeaveDate2 = testPickWorkingDate(testAddDays(q9LeaveDate, 1), q9HolidaySet);
  const q9Leave2 = await call('POST', '/leaves', {
    token: q9Token,
    body: { leave_type: 'Casual', start_date: q9LeaveDate2, end_date: q9LeaveDate2, reason: 'Q9 two owners own leave' }
  });
  const q9SelfReviewTwo = await call('PATCH', `/leaves/${q9Leave2.data?.item?.id}/review`, {
    token: q9Token,
    body: { status: 'Approved' }
  });
  check('owner cannot approve their own leave when another active owner exists (403)', q9SelfReviewTwo.status === 403, JSON.stringify(q9SelfReviewTwo.data));
  const q9OwnPayslipTwo = await call('PATCH', `/payroll/${q9Slip.id}`, { token: q9Token, body: { bonus: 1 } });
  check('owner cannot edit their own payslip when another active owner exists (403)', q9OwnPayslipTwo.status === 403, JSON.stringify(q9OwnPayslipTwo.data));

  // Per-IP login limit (kept last: it exhausts this test client's IP quota)
  for (let i = 0; i < 30; i += 1) {
    await call('POST', '/auth/login', { body: { email: `ipprobe${i}@test.in`, password: 'wrong-password' } });
  }
  const officeLogin = await call('POST', '/auth/login', { body: { email: 'admin@chakraborty.in', password: 'Admin@123' } });
  check(
    '30 failed logins from a shared office address do not block valid sign-ins (N9)',
    officeLogin.status === 200 && officeLogin.data.user.isOwner === true,
    JSON.stringify(officeLogin.data)
  );
  for (let i = 0; i < 100; i += 1) {
    await call('POST', '/auth/login', { body: { email: `ipprobe2${i}@test.in`, password: 'wrong-password' } });
  }
  const ipLimited = await call('POST', '/auth/login', { body: { email: 'admin@chakraborty.in', password: 'Admin@123' } });
  check('raised per-IP login limit still blocks after many failures (429)', ipLimited.status === 429, JSON.stringify(ipLimited.data));
  const ipLimitedNewEmail = await call('POST', '/auth/login', { body: { email: 'another.new@test.in', password: 'wrong-password' } });
  check('per-IP login limit blocks attempts across different accounts (429)', ipLimitedNewEmail.status === 429);
  const spoofedIpLogin = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9' },
    body: JSON.stringify({ email: 'admin@chakraborty.in', password: 'Admin@123' })
  });
  check('X-Forwarded-For is ignored unless TRUST_PROXY is configured', spoofedIpLogin.status === 429, `status ${spoofedIpLogin.status}`);
} catch (err) {
  failures += 1;
  console.error('TEST RUN ERROR:', err);
} finally {
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  cleanup();
}
