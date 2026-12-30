// Employer PF/ESI shares, the smaller fixes from section 4.8, and backup and restore.
// Runs its own servers and scratch databases in the system temp folder.
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-production-'));
const dbPath = path.join(workDir, 'app.db');
const copyDir = path.join(workDir, 'second-disk');
const PORT = 4994;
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

const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const plus = (s, n) => iso(new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)) + n));
const weekend = (s) => [0, 6].includes(new Date(`${s}T12:00:00`).getDay());
const today = iso(new Date());

function withDb(file, use) {
  const conn = new DatabaseSync(file);
  try {
    return use(conn);
  } finally {
    conn.close();
  }
}
const dbRun = (sql, ...params) => withDb(dbPath, (conn) => conn.prepare(sql).run(...params));

function runNode(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, DB_PATH: dbPath, PORT: String(PORT), ...env } });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('exit', (code) => resolve({ code, output }));
  });
}

async function startServer() {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: {
      ...process.env, PORT: String(PORT), DB_PATH: dbPath, JWT_SECRET: 'production-test-secret-0123456789abcdef',
      SEED_DEMO_DATA: '1', AUTO_BACKUP: '', BACKUP_COPY_DIR: copyDir, BACKUP_KEEP: '3', TRUST_PROXY: '1'
    },
    stdio: 'ignore'
  });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  for (let i = 0; i < 80; i += 1) {
    if (await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)) {
      return { stop: () => { child.kill(); return exited; } };
    }
    await sleep(150);
  }
  child.kill();
  throw new Error('Test server did not start');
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
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) };
}
const login = async (email, password) => (await call('POST', '/auth/login', null, { email, password })).data?.token;

let server;
try {
  // Old automatic backups and one made by hand, to see what the clean-up removes.
  const backups = path.join(workDir, 'backups');
  fs.mkdirSync(backups);
  fs.mkdirSync(copyDir);
  const old = ['2020-01-01', '2020-01-02', '2020-01-03'].map((d) => `app-auto-${d}-10-00-00.db`);
  for (const name of [...old, 'app-2020-01-01-10-00-00.db', 'other-auto-2020-01-01-10-00-00.db']) {
    fs.writeFileSync(path.join(backups, name), 'x');
  }

  server = await startServer();
  const owner = await login('admin@chakraborty.in', 'Admin@123');
  const hr = await login('hr@chakraborty.in', 'Hr@1234');
  let res;

  const seeded = (await call('GET', '/employees', owner)).data.items;
  const template = {
    ...seeded[1], status: 'Active', exit_date: null, reporting_manager_id: null, joining_date: '2020-01-01',
    pf_enabled: true, esi_enabled: false, pt_enabled: true, eps_enabled: undefined
  };
  let counter = 0;
  async function add(patch = {}) {
    counter += 1;
    const made = await call('POST', '/employees', owner, { ...template, first_name: `Worker${counter}`, email: `worker${counter}@test.in`, ...patch });
    if (made.status !== 201) throw new Error(`Could not add employee: ${JSON.stringify(made)}`);
    return made.data.employee;
  }
  async function leaveFor(person, body) {
    const made = await call('POST', '/leaves', hr, { employee_id: person.id, reason: 'Test', leave_type: 'Casual', ...body });
    if (made.status !== 201) throw new Error(`Could not apply leave: ${JSON.stringify(made)}`);
    return made.data.item;
  }
  const review = (item) => call('PATCH', `/leaves/${item.id}/review`, hr, { status: 'Approved' });

  // ---------- Employer shares ----------
  const member = await add({ monthly_salary: 20000 });
  const senior = await add({ monthly_salary: 60000 });
  const worker = await add({ monthly_salary: 15000, esi_enabled: true });
  const nearLimit = await add({ monthly_salary: 20000, esi_enabled: true });
  check('pension membership is worked out from the salary', member.eps_enabled === 1 && senior.eps_enabled === 0, [member.eps_enabled, senior.eps_enabled]);
  res = await call('PUT', `/employees/${member.id}`, owner, { ...member, monthly_salary: 60000, eps_enabled: undefined });
  check('a raise does not end pension membership', res.data.employee?.eps_enabled === 1, res.data);
  await call('PUT', `/employees/${member.id}`, owner, { ...member, monthly_salary: 20000 });

  const register = async (month) => (await call('GET', `/payroll?month=${month}`, hr)).data;
  const slipFor = (data, person) => data.rows.find((r) => r.employee_id === person.id);
  const shares = (slip) => [slip.pf, slip.employer_eps, slip.employer_epf, slip.employer_edli, slip.employer_admin];
  await call('POST', '/payroll/generate', hr, { month: '2027-04' });
  let data = await register('2027-04');
  let slip = slipFor(data, member);
  check('PF leaves out the allowance: 12% of 20,000 on both sides', shares(slip).join() === '2400,1666,734,100,100', shares(slip));
  check('the employer share is not taken from net pay', slip.net_pay === 22000 - 2400 - slip.professional_tax, slip.net_pay);
  slip = slipFor(data, senior);
  check('someone who joined above the limit has no pension share', shares(slip).join() === '3000,0,3000,125,125', shares(slip));
  slip = slipFor(data, worker);
  check('ESI has an employee and an employer share', slip.esi === 113 && slip.employer_esi === 488, [slip.esi, slip.employer_esi]);
  slip = slipFor(data, nearLimit);
  check('an allowance does not push someone out of ESI', slip.esi === 150 && slip.employer_esi === 650, [slip.esi, slip.employer_esi]);
  slip = slipFor(data, member);
  check('the allowance is 8% HRA and 2% conveyance', slip.hra === 1600 && slip.conveyance === 400 && slip.allowances === 2000, slip);
  check('the register totals both parts', data.totals.hra + data.totals.conveyance === data.totals.allowances, data.totals);
  const sum = (field) => data.rows.reduce((total, row) => total + row[field], 0);
  const { pf } = data.deposits;
  check(
    'the PF deposit adds up',
    Math.abs(pf.total - (sum('pf') + sum('employer_eps') + sum('employer_epf') + pf.edli + pf.admin)) < 0.01 &&
      pf.admin === Math.max(500, Math.round(sum('employer_admin'))),
    pf
  );
  check('the ESI deposit adds up', data.deposits.esi.total === 113 + 488 + 150 + 650, data.deposits.esi);

  const change = (body) => call('PATCH', `/payroll/${slip.id}`, hr, body);
  res = await change({ hra: 3000 });
  check('changing HRA changes the total and net pay', res.data.item?.allowances === 3400 && res.data.item.conveyance === 400 && res.data.item.net_pay === slip.net_pay + 1400, res.data);
  res = await change({ hra: 3000, conveyance: 500, allowances: 9 });
  check('a total that does not match its parts is refused', res.status === 400, res.data);
  res = await change({ conveyance: -1 });
  check('a negative conveyance is refused', res.status === 400, res.data);
  res = await change({ allowances: 1000 });
  check('a total sent on its own is split', res.data.item?.hra === 800 && res.data.item.conveyance === 200, res.data);
  res = await call('POST', `/payroll/${slip.id}/recalculate`, hr);
  check('recalculating resets both parts', res.data.item?.hra === 1600 && res.data.item.conveyance === 400 && res.data.item.net_pay === slip.net_pay, res.data);

  await call('PUT', `/employees/${worker.id}`, owner, { ...worker, monthly_salary: 30000 });
  for (const month of ['2027-09', '2027-10']) await call('POST', '/payroll/generate', hr, { month });
  slip = slipFor(await register('2027-09'), worker);
  check('after a raise ESI continues to the end of September', slip.esi === 225 && slip.employer_esi === 975, [slip.esi, slip.employer_esi]);
  slip = slipFor(await register('2027-10'), worker);
  check('and stops when the next period starts', slip.esi === 0 && slip.employer_esi === 0, [slip.esi, slip.employer_esi]);

  res = await call('PATCH', `/payroll/${slip.id}`, hr, { employer_esi: 99 });
  check('HR can correct an employer share', res.data.item?.employer_esi === 99 && res.data.item.net_pay === slip.net_pay, res.data);
  await call('POST', `/payroll/${slip.id}/recalculate`, hr);
  check('recalculating resets it', slipFor(await register('2027-10'), worker).employer_esi === 0);
  dbRun('UPDATE payroll SET employer_eps = NULL, employer_epf = NULL, employer_edli = NULL, employer_admin = NULL, employer_esi = NULL WHERE id = ?', slip.id);
  await call('PATCH', `/payroll/${slip.id}`, hr, { tds: 10 });
  data = await register('2027-10');
  check('older payslips without employer shares are counted as incomplete', data.deposits.incomplete === 1 && slipFor(data, worker).employer_epf === null, data.deposits);

  // ---------- Attendance ----------
  const mark = (person, body) => call('POST', '/attendance/mark', hr, { employee_id: person.id, status: 'Present', ...body });
  const recent = await add({ joining_date: plus(today, -10) });
  res = await mark(recent, { date: plus(today, 1) });
  check('attendance cannot be marked for a future date', res.status === 400, res.status);
  res = await mark(recent, { date: plus(today, -11) });
  check('nor before the joining date', res.status === 400, res.status);
  res = await mark(recent, { date: plus(today, -1), check_in: '10:00', check_out: '09:00' });
  check('nor with a check-out before the check-in', res.status === 400, res.status);
  res = await mark(recent, { date: plus(today, -1), check_in: '10:00', check_out: '18:00' });
  check('a normal past day can be marked', res.status === 200, res);
  const left = await add({ status: 'Resigned', exit_date: plus(today, -5) });
  res = await mark(left, { date: plus(today, -4) });
  check('nor after the exit date', res.status === 400, res.status);

  // ---------- Leave ----------
  const holidays = new Set((await call('GET', '/holidays', owner)).data.holidays.map((h) => h.date));
  const working = (s) => !weekend(s) && !holidays.has(s);
  let past = plus(today, -3);
  while (!working(past)) past = plus(past, -1);
  const present = await add();
  await mark(present, { date: past, check_in: '09:30', check_out: '13:00' });
  await review(await leaveFor(present, { start_date: past, end_date: past, half_day: true }));
  const day = withDb(dbPath, (conn) => conn.prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?').get(present.id, past));
  check('approving leave keeps the recorded times', day.status === 'Half Day' && day.check_in === '09:30' && day.check_out === '13:00', day);

  let start = plus(today, 20);
  while (![0, 1, 2].every((n) => working(plus(start, n)))) start = plus(start, 1);
  const [middle, end] = [plus(start, 1), plus(start, 2)];
  const resigning = await add();
  const pending = await leaveFor(resigning, { start_date: start, end_date: end });
  dbRun("UPDATE employees SET status = 'Resigned', exit_date = ? WHERE id = ?", start, resigning.id);
  res = await review(pending);
  check('leave past the exit date cannot be approved', res.status === 400, res);

  const away = await add();
  const trip = await leaveFor(away, { start_date: start, end_date: end });
  await review(trip);
  const waiting = await leaveFor(await add(), { start_date: middle, end_date: middle });
  const days = () => withDb(dbPath, (conn) => [
    conn.prepare('SELECT days FROM leave_requests WHERE id = ?').get(trip.id).days,
    conn.prepare("SELECT COUNT(*) AS c FROM attendance WHERE employee_id = ? AND status = 'Leave'").get(away.id).c
  ].join());
  res = await call('POST', '/holidays', hr, { date: middle, name: 'New holiday' });
  check('a new holiday gives the leave day back', res.data.leave_updated >= 2 && (await days()) === '2,2', [res.data, days()]);
  res = await review(waiting);
  check('leave that is now only a holiday cannot be approved', res.status === 400, res);
  const holidayId = (await call('GET', '/holidays', hr)).data.holidays.find((h) => h.date === middle).id;
  res = await call('PUT', `/holidays/${holidayId}`, hr, { date: end, name: 'New holiday' });
  check('moving the holiday updates both dates', res.status === 200 && days() === '2,2', [res.data, days()]);
  const marks = withDb(dbPath, (conn) => conn.prepare('SELECT date FROM attendance WHERE employee_id = ? ORDER BY date').all(away.id).map((r) => r.date));
  check('the attendance marks follow it', marks.join() === [start, middle].join(), marks);
  await call('DELETE', `/holidays/${holidayId}`, hr);
  check('removing it counts the day again', days() === '3,3', days());

  // ---------- Employees ----------
  const a = await add();
  const b = await add({ reporting_manager_id: a.id });
  const c = await add({ reporting_manager_id: b.id });
  res = await call('PUT', `/employees/${a.id}`, owner, { ...a, reporting_manager_id: c.id });
  check('reporting managers cannot form a loop', res.status === 400, res);
  res = await call('PUT', `/employees/${c.id}`, owner, { ...c, reporting_manager_id: a.id });
  check('a normal manager change works', res.status === 200, res);

  const named = (await call('POST', '/employees', owner, {
    ...template, first_name: 'Old', last_name: 'Name', email: 'renamed@test.in', create_login: true, login_role: 'employee', login_password: 'Temp@123456'
  })).data;
  await call('PUT', `/employees/${named.employee.id}`, owner, { ...named.employee, first_name: 'New' });
  const account = (await call('GET', '/users', owner)).data.users.find((u) => u.id === named.login.id);
  check('renaming an employee renames their portal user', account?.name === 'New Name', account);

  const png = 'data:image/png;base64,iVBORw0KGgo=';
  await call('PATCH', `/employees/${a.id}/photo`, owner, { photo: png });
  const listed = (await call('GET', '/employees', owner)).data.items;
  const inList = listed.find((e) => e.id === a.id);
  check('lists say there is a photo without sending it', inList.has_photo === 1 && listed.every((e) => !('photo' in e)), inList);
  res = await call('GET', `/employees/${a.id}/photo`, owner);
  check('the photo can be fetched on its own', res.data.photo === png, res);
  const temp = await login('renamed@test.in', 'Temp@123456');
  const staff = (await call('POST', '/auth/change-password', temp, { current_password: 'Temp@123456', new_password: 'Changed@123456' })).data.token;
  res = await call('GET', `/employees/${a.id}/photo`, staff);
  check('staff cannot fetch other photos', res.status === 403, res.status);

  const lastAdded = await add();
  await call('DELETE', `/employees/${lastAdded.id}`, owner);
  const next = await add();
  check('the code of a deleted employee is not used again', next.employee_code > lastAdded.employee_code, [lastAdded.employee_code, next.employee_code]);

  const dash = (await call('GET', '/dashboard', owner)).data;
  check(
    'nobody is listed as not marked on a day off',
    dash.workingDay === working(today) && (dash.workingDay || dash.exceptionCounts.notMarked === 0),
    [dash.workingDay, dash.exceptionCounts]
  );

  // ---------- Hosting ----------
  const secure = await fetch(`${base}/health`, { headers: { 'X-Forwarded-Proto': 'https' } });
  const plain = await fetch(`${base}/health`);
  check('HTTPS visitors are told to stay on HTTPS', secure.headers.has('strict-transport-security') && !plain.headers.has('strict-transport-security'));

  // ---------- Data folder ----------
  const code = path.join(workDir, 'code', 'server');
  fs.mkdirSync(code, { recursive: true });
  for (const name of ['db.mjs', 'statutory.mjs']) fs.copyFileSync(path.join(root, 'server', name), path.join(code, name));
  const elsewhere = path.join(workDir, 'elsewhere', 'app.db');
  res = await runNode([path.join(code, 'db.mjs')], { DB_PATH: elsewhere });
  check('with DB_PATH set, nothing is written in the code folder', res.code === 0 && fs.existsSync(elsewhere) && !fs.existsSync(path.join(code, 'data')), res);

  // ---------- Upgrade ----------
  const oldDb = path.join(workDir, 'old.db');
  withDb(dbPath, (conn) => conn.prepare('VACUUM INTO ?').run(oldDb));
  withDb(oldDb, (conn) => conn.exec('ALTER TABLE payroll DROP COLUMN hra; ALTER TABLE payroll DROP COLUMN conveyance;'));
  res = await runNode(['--input-type=module', '-e', "await import('./server/db.mjs')"], { DB_PATH: oldDb });
  const upgraded = withDb(oldDb, (conn) => conn.prepare('SELECT status, allowances, hra, conveyance FROM payroll').all());
  const paid = upgraded.filter((r) => r.status === 'Paid');
  const unpaid = upgraded.filter((r) => r.status !== 'Paid');
  check('an upgrade splits unpaid payslips', unpaid.length > 0 && unpaid.every((r) => r.hra !== null && Math.abs(r.hra + r.conveyance - r.allowances) < 0.001), res);
  check('and leaves paid ones as they were', paid.length > 0 && paid.every((r) => r.hra === null && r.conveyance === null), paid[0]);

  // ---------- Backup and restore ----------
  const today1 = fs.readdirSync(backups).filter((n) => n.startsWith('app-auto-') && !old.includes(n));
  check('the portal backs itself up on start', today1.length === 1, fs.readdirSync(backups));
  check('old automatic backups are cleared, all others are kept',
    !fs.existsSync(path.join(backups, old[0])) && fs.existsSync(path.join(backups, old[1])) &&
      fs.existsSync(path.join(backups, 'app-2020-01-01-10-00-00.db')) && fs.existsSync(path.join(backups, 'other-auto-2020-01-01-10-00-00.db')),
    fs.readdirSync(backups));
  check('the backup is copied to the second place', fs.readdirSync(copyDir).join() === today1[0], fs.readdirSync(copyDir));

  res = await runNode(['scripts/backup.mjs']);
  const made = fs.readdirSync(backups).find((n) => /^app-20\d\d/.test(n) && !n.startsWith('app-2020'));
  check('a backup can be made by hand', res.code === 0 && Boolean(made), res);
  const file = path.join(backups, made);
  const count = (target) => withDb(target, (conn) => conn.prepare('SELECT COUNT(*) AS c FROM employees').get().c);
  const before = count(file);
  await add();
  res = await runNode(['scripts/restore.mjs', file]);
  check('restore refuses while the portal is running', res.code === 1 && count(dbPath) === before + 1, res);

  await server.stop();
  server = null;
  const damaged = path.join(workDir, 'damaged.db');
  fs.writeFileSync(damaged, 'not a database');
  res = await runNode(['scripts/restore.mjs', damaged]);
  check('a damaged backup is refused and nothing changes', res.code === 1 && count(dbPath) === before + 1, res);
  res = await runNode(['scripts/restore.mjs', file]);
  const saved = fs.readdirSync(backups).find((n) => n.startsWith('app-before-restore-'));
  check('a backup restores, and the replaced data is saved first', res.code === 0 && count(dbPath) === before && count(path.join(backups, saved)) === before + 1, res);

  fs.rmSync(copyDir, { recursive: true });
  for (const name of fs.readdirSync(backups)) if (name.startsWith('app-auto-')) fs.rmSync(path.join(backups, name));
  server = await startServer();
  const again = await login('admin@chakraborty.in', 'Admin@123');
  check('the portal works after a restore', (await call('GET', '/employees', again)).data.items.length === before);
  const notices = (await call('GET', '/notifications', again)).data.notifications;
  check('owners are told when the second place is missing', notices.some((n) => n.title === 'Automatic backup failed'), notices.map((n) => n.title));
  check('the local backup is still made', fs.readdirSync(backups).some((n) => n.startsWith('app-auto-')));
} catch (err) {
  failures += 1;
  console.error('TEST RUN ERROR:', err);
} finally {
  await server?.stop();
  fs.rmSync(workDir, { recursive: true, force: true });
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  process.exitCode = failures === 0 ? 0 : 1;
}
