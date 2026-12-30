import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testDb = path.join(root, 'server', 'data', 'test-officeregister.db');
const PORT = 4999;
const base = `http://localhost:${PORT}/api`;
const TEST_JWT_SECRET = 'chakraborty-enterprise-integration-test-secret';
const OLD_DEFAULT_SECRET = 'chakraborty-enterprise-dev-secret-change-me';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function removeDbFiles(file) {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(file + suffix);
    } catch {
      // ignore
    }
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
  const createdHoliday = await call('POST', '/holidays', { token: hr, body: { date: '2027-04-14', name: 'Bengali New Year', type: 'Company Holiday' } });
  check('create holiday', createdHoliday.status === 201 && createdHoliday.data.holiday.date === '2027-04-14');
  const dupHoliday = await call('POST', '/holidays', { token: hr, body: { date: '2027-04-14', name: 'Duplicate', type: 'Public Holiday' } });
  check('duplicate holiday rejected', dupHoliday.status === 409);
  const updHoliday = await call('PUT', `/holidays/${createdHoliday.data.holiday.id}`, { token: hr, body: { date: '2027-04-15', name: 'Poila Boishakh', type: 'Company Holiday' } });
  check('update holiday', updHoliday.status === 200 && updHoliday.data.holiday.date === '2027-04-15');
  const delHoliday = await call('DELETE', `/holidays/${createdHoliday.data.holiday.id}`, { token: hr });
  check('delete holiday', delHoliday.status === 200);
  const importHols = await call('POST', '/holidays/import', {
    token: hr,
    body: {
      rows: [
        { date: '2027-05-01', name: 'May Day', type: 'Company Holiday' },
        { date: '2027-01-26', name: 'Republic Day', type: 'Public Holiday' },
        { date: 'bad-date', name: 'Broken', type: 'Public Holiday' }
      ]
    }
  });
  check('holiday CSV import', importHols.status === 200 && importHols.data.created === 1 && importHols.data.errors.length === 2, JSON.stringify(importHols.data));
  const empHolidayForbidden = await call('POST', '/holidays', { token: emp, body: { date: '2027-06-01', name: 'X', type: 'Public Holiday' } });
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
      login_password: 'Test@1234'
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

  const newLogin = await call('POST', '/auth/login', { body: { email: 'test.employee@chakraborty.in', password: 'Test@1234' } });
  check('new employee login requires password change', newLogin.status === 200 && newLogin.data.user.mustChangePassword === true);
  const newEmpToken = newLogin.data.token;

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
  check('attendance month list with late/ot fields', attMonth.status === 200 && attMonth.data.records.length > 100 && attMonth.data.records.every((r) => 'late' in r && 'overtime_minutes' in r));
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

  const mark = await call('POST', '/attendance/mark', {
    token: hr,
    body: { employee_id: 2, date: '2026-12-01', status: 'WFH', check_in: '10:05', check_out: '19:10', notes: 'Test mark' }
  });
  check('mark attendance computes late + overtime', mark.status === 200 && mark.data.record.status === 'WFH' && mark.data.record.late === true && mark.data.record.overtime_minutes === 40, JSON.stringify(mark.data.record));
  const markBad = await call('POST', '/attendance/mark', { token: hr, body: { employee_id: 2, date: '2026-12-01', status: 'Bogus' } });
  check('mark attendance validates status', markBad.status === 400);

  // ---------- Leave (holidays, half-day, comp off, on-behalf) ----------
  const leaveList = await call('GET', '/leaves', { token: hr });
  check('leave list seeded', leaveList.status === 200 && leaveList.data.items.length === 14);
  const compOffExists = leaveList.data.items.some((l) => l.leave_type === 'Comp Off');
  check('comp-off leave seeded', compOffExists);

  const balances = await call('GET', '/leaves/balance', { token: emp });
  check('leave balances include Comp Off', balances.status === 200 && balances.data.balances.some((b) => b.type === 'Comp Off' && b.entitlement === null));

  // Priya: holiday-aware counting (2027-01-25 Mon to 27 Wed with Republic Day on 26th)
  const holidayLeave = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Casual', start_date: '2027-01-25', end_date: '2027-01-27', reason: 'Holiday aware test' }
  });
  check('leave days exclude weekends and holidays', holidayLeave.status === 201 && holidayLeave.data.item.days === 2, JSON.stringify(holidayLeave.data));

  // Half day on a holiday is rejected
  const halfOnHoliday = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Casual', start_date: '2027-01-26', end_date: '2027-01-26', half_day: true, reason: 'Bad half day' }
  });
  check('half-day on holiday rejected', halfOnHoliday.status === 400);

  // Half day valid (Priya, 2027-02-01 Monday)
  const halfDay = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Casual', start_date: '2027-02-01', end_date: '2027-02-01', half_day: true, reason: 'Half day bank work' }
  });
  check('half-day leave applies as 0.5 days', halfDay.status === 201 && halfDay.data.item.days === 0.5 && halfDay.data.item.half_day === 1, JSON.stringify(halfDay.data));
  const halfDayId = halfDay.data.item.id;
  const halfReview = await call('PATCH', `/leaves/${halfDayId}/review`, { token: hr, body: { status: 'Approved', review_note: 'Approved half day' } });
  check('approve half-day leave', halfReview.status === 200 && halfReview.data.item.status === 'Approved');
  const halfAttendance = await call('GET', '/attendance?month=2027-02&employeeId=1', { token: hr });
  check('approved half-day marks Half Day attendance', halfAttendance.data.records.some((r) => r.date === '2027-02-01' && r.status === 'Half Day'));

  // Comp off request
  const compOff = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Comp Off', start_date: '2027-02-02', end_date: '2027-02-02', reason: 'Comp off for weekend support' }
  });
  check('comp-off leave applies', compOff.status === 201 && compOff.data.item.days === 1);
  const compOffId = compOff.data.item.id;
  const compCancel = await call('PATCH', `/leaves/${compOffId}/cancel`, { token: emp });
  check('employee can cancel own pending comp-off', compCancel.status === 200);

  // Approve + holiday-aware attendance marking
  const approveHolidayLeave = await call('PATCH', `/leaves/${holidayLeave.data.item.id}/review`, { token: hr, body: { status: 'Approved', review_note: 'Approved' } });
  check('approve holiday-spanning leave', approveHolidayLeave.status === 200);
  const janAtt = await call('GET', '/attendance?month=2027-01&employeeId=1', { token: hr });
  check(
    'approval marks working days only (skips holiday)',
    janAtt.data.records.some((r) => r.date === '2027-01-25' && r.status === 'Leave') &&
      janAtt.data.records.some((r) => r.date === '2027-01-27' && r.status === 'Leave') &&
      !janAtt.data.records.some((r) => r.date === '2027-01-26'),
    JSON.stringify(janAtt.data.records.map((r) => [r.date, r.status]))
  );

  // Overlap & permissions
  const overlap = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Casual', start_date: '2027-01-26', end_date: '2027-01-28', reason: 'Overlap test' }
  });
  check('overlap rejected', overlap.status === 409);
  const approveForbidden = await call('PATCH', `/leaves/${compOffId}/review`, { token: emp, body: { status: 'Approved' } });
  check('employee cannot review', approveForbidden.status === 403);
  const cancelApproved = await call('PATCH', `/leaves/${halfDayId}/cancel`, { token: emp });
  check('cannot cancel approved leave', cancelApproved.status === 409);

  // Manager applies on behalf of an employee
  const onBehalf = await call('POST', '/leaves', {
    token: hr,
    body: { employee_id: 2, leave_type: 'Casual', start_date: '2027-02-08', end_date: '2027-02-08', reason: 'Applied by HR on behalf' }
  });
  check('HR applies leave on behalf', onBehalf.status === 201 && onBehalf.data.item.employee_id === 2);
  const onBehalfCancel = await call('PATCH', `/leaves/${onBehalf.data.item.id}/cancel`, { token: hr });
  check('HR cancels on-behalf request', onBehalfCancel.status === 200);

  // ---------- 1.4: leave range/year input limits ----------
  const longRange = await call('POST', '/leaves', {
    token: emp,
    body: { leave_type: 'Unpaid', start_date: '2027-03-01', end_date: '2028-09-01', reason: 'Over-long range test' }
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
  check(
    'statutory defaults applied (PF cap, PT, net)',
    priyaSlip.basic_salary === 92000 &&
      priyaSlip.allowances === 9200 &&
      priyaSlip.pf === 1800 &&
      priyaSlip.professional_tax === 200 &&
      priyaSlip.esi === 0 &&
      priyaSlip.deductions === 2000 &&
      priyaSlip.net_pay === 99200,
    JSON.stringify(priyaSlip)
  );
  const contractSlip = afterGen.data.rows.find((r) => r.employee_code === 'EMP-0019');
  check('contract employee has PF disabled', contractSlip && contractSlip.pf === 0 && contractSlip.professional_tax === 200, JSON.stringify(contractSlip));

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
  check('employee payslips include breakdown fields', myPayslips.status === 200 && myPayslips.data.items.length >= 3 && 'pf' in myPayslips.data.items[0] && 'bonus' in myPayslips.data.items[0]);
  check('employee notified of payslip payment', (await call('GET', '/notifications', { token: emp })).data.notifications.some((n) => n.title === 'Payslip paid'));

  // ---------- Users ----------
  const users = await call('GET', '/users', { token: admin });
  check('users list admin', users.status === 200 && users.data.users.length >= 5);
  const usersHr = await call('GET', '/users', { token: hr });
  check('hr cannot list users', usersHr.status === 403);
  const newUser = await call('POST', '/users', {
    token: admin,
    body: { name: 'Test User', email: 'test.user@chakraborty.in', password: 'Test@1234', role: 'hr', employee_id: 6 }
  });
  check('create user starts with must_change_password', newUser.status === 201 && newUser.data.user.must_change_password === 1);
  const uid = newUser.data.user.id;
  const patchUser = await call('PATCH', `/users/${uid}`, { token: admin, body: { active: false } });
  check('deactivate user', patchUser.status === 200 && patchUser.data.user.active === 0);
  const resetPassword = await call('PATCH', `/users/${uid}`, { token: admin, body: { active: true, password: 'Reset@1234' } });
  check('password reset sets must-change flag', resetPassword.status === 200 && resetPassword.data.user.must_change_password === 1);
  const delUser = await call('DELETE', `/users/${uid}`, { token: admin });
  check('delete user', delUser.status === 200);

  const changePw = await call('POST', '/auth/change-password', { token: newEmpToken, body: { current_password: 'Test@1234', new_password: 'Test@5678' } });
  check('change password', changePw.status === 200);
  const afterPw = await call('GET', '/auth/me', { token: newEmpToken });
  check('password change clears must-change flag', afterPw.data.user.mustChangePassword === false);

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
} catch (err) {
  failures += 1;
  console.error('TEST RUN ERROR:', err);
} finally {
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  cleanup();
}
