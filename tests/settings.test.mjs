// Tests for company settings, leave rules (carry forward, joiners, comp off), bank and statutory
// numbers, and the bank, PF and ESI files. Runs its own server and scratch database in the temp folder.
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-settings-'));
const dbPath = path.join(workDir, 'app.db');
const PORT = 4992;
const base = `http://localhost:${PORT}/api`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
let failures = 0;
function check(name, condition, extra) {
  checks += 1;
  if (condition) return console.log(`PASS  ${name}`);
  failures += 1;
  return console.log(`FAIL  ${name}${extra === undefined ? '' : ` — ${JSON.stringify(extra)}`}`);
}

const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const parse = (s) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
const plus = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const dayOf = (s) => parse(s).getDay();
/** The first date from `start` that falls on this weekday. */
const next = (start, day) => { let d = start; while (dayOf(d) !== day) d = plus(d, 1); return d; };
const today = iso(new Date());
const Y = Number(today.slice(0, 4));
const thisMonth = today.slice(0, 7);
const nextMonth = iso(new Date(Y, new Date().getMonth() + 1, 1)).slice(0, 7);

function dbRun(sql, ...params) {
  const conn = new DatabaseSync(dbPath);
  try {
    return conn.prepare(sql).run(...params);
  } finally {
    conn.close();
  }
}

async function request(method, uri, token, body) {
  return fetch(base + uri, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
}
async function call(method, uri, token, body) {
  const res = await request(method, uri, token, body);
  return { status: res.status, data: await res.json().catch(() => null) };
}
const login = async (email, password) => (await call('POST', '/auth/login', null, { email, password })).data?.token;

const server = spawn(process.execPath, ['server/index.mjs'], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), DB_PATH: dbPath, JWT_SECRET: 'settings-test-secret', SEED_DEMO_DATA: '1', AUTO_BACKUP: 'off' },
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
  const seeded = (await call('GET', '/employees', owner)).data.items;
  const template = {
    ...seeded[1], status: 'Active', exit_date: null, reporting_manager_id: null, joining_date: '2020-01-01',
    monthly_salary: 20000, pf_enabled: true, eps_enabled: true, esi_enabled: true, pt_enabled: true
  };
  let counter = 0;
  async function add(patch = {}, role = null) {
    counter += 1;
    const email = `person${counter}@test.in`;
    const res = await call('POST', '/employees', owner, {
      ...template, first_name: `Person${counter}`, last_name: 'Test', email, ...patch,
      ...(role ? { create_login: true, login_role: role, login_password: 'Temp@123456' } : {})
    });
    if (res.status !== 201) throw new Error(`Could not add employee: ${JSON.stringify(res)}`);
    const person = res.data.employee;
    if (role) {
      const temp = await login(email, 'Temp@123456');
      person.token = (await call('POST', '/auth/change-password', temp, { current_password: 'Temp@123456', new_password: 'Changed@123456' })).data.token;
    }
    return person;
  }
  const balance = async (person, type, year = Y) =>
    (await call('GET', `/leaves/balance?employeeId=${person.id}&year=${year}`, hr)).data.balances.find((b) => b.type === type);
  const apply = (person, body) => call('POST', '/leaves', hr, { employee_id: person.id, reason: 'Test', ...body });

  // Demo holidays move with the calendar, and these checks count working days.
  dbRun('DELETE FROM holidays');

  // ---------- Who can use settings ----------
  check('HR cannot see settings', (await call('GET', '/settings', hr)).status === 403);
  check('HR cannot change settings', (await call('POST', '/settings/rules/work', hr, {})).status === 403);
  const start = (await call('GET', '/settings', owner)).data;
  check('settings start with the old fixed values', start.rules.work[0].value.late_after === '09:45' && start.rules.leave[0].value.Earned === 15 && start.rules.pay[0].value.hra === 8, start);
  check('unused earned leave counts from the first year in use', start.leave_start === Y, start.leave_start);

  // ---------- Company details ----------
  const logo = `data:image/png;base64,${'A'.repeat(200_000)}`;
  const saved = await call('PUT', '/settings/company', owner, { name: 'Test Traders', address: 'Howrah', pf_code: 'wbhlo123', logo });
  check('company details and a large logo are saved', saved.status === 200 && saved.data.company.pf_code === 'WBHLO123' && saved.data.company.logo === logo, saved.status);
  check('a logo that is not an image is refused', (await call('PUT', '/settings/company', owner, { name: 'X', logo: 'data:text/html;base64,AAAA' })).status === 400);
  check('a company needs a name', (await call('PUT', '/settings/company', owner, { name: ' ' })).status === 400);

  // ---------- Earned leave carried forward ----------
  const carrier = await add();
  check('unused earned leave is carried into next year', (await balance(carrier, 'Earned', Y + 1)).entitlement === 30, await balance(carrier, 'Earned', Y + 1));
  check('casual leave is not', (await balance(carrier, 'Casual', Y + 1)).entitlement === 12);
  await call('POST', '/leaves/adjustments', hr, { employee_id: carrier.id, leave_type: 'Earned', year: Y, days: -5, reason: 'Taken before the portal' });
  check('a correction changes this year and what is carried', (await balance(carrier, 'Earned')).entitlement === 10 && (await balance(carrier, 'Earned', Y + 1)).carried === 10);
  const capped = await call('POST', '/settings/rules/leave', owner, { effective_from: `${Y + 1}-01-01`, Casual: 12, Sick: 10, Earned: 18, carry_max: 4, prorate: true });
  const planned = await balance(carrier, 'Earned', Y + 1);
  check('next year can have its own days and limit', capped.status === 200 && planned.yearly === 18 && planned.carried === 4 && (await balance(carrier, 'Earned')).yearly === 15, planned);
  // Uses carried days next year, then tries to use the same days this year.
  dbRun("INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days, reason, status) VALUES (?, 'Earned', ?, ?, 22, 'x', 'Approved')", carrier.id, `${Y + 1}-06-01`, `${Y + 1}-06-30`);
  const lastWorkday = next(`${Y}-11-02`, 1);
  const twice = await apply(carrier, { leave_type: 'Earned', start_date: lastWorkday, end_date: plus(lastWorkday, 11) });
  check('carried days cannot be used twice', twice.status === 400 && twice.data.error.includes(String(Y + 1)), twice);
  await call('DELETE', `/settings/rules/leave/${Y + 1}-01-01`, owner);
  check('a planned change can be removed', (await call('GET', '/settings', owner)).data.rules.leave.length === 1);
  check('a rule in use cannot be removed', (await call('DELETE', '/settings/rules/leave/2000-01-01', owner)).status === 409);
  const later = await add();
  await call('PUT', '/settings/leave-start', owner, { year: Y + 1 });
  check('starting next year carries nothing from this year', (await balance(later, 'Earned', Y + 1)).carried === 0);
  await call('PUT', '/settings/leave-start', owner, { year: Y });

  // ---------- New staff ----------
  const july = await add({ joining_date: `${Y - 1}-07-15` });
  const lateJuly = await add({ joining_date: `${Y - 1}-07-16` });
  check('someone joining by the 15th gets that month', (await balance(july, 'Casual', Y - 1)).entitlement === 6, await balance(july, 'Casual', Y - 1));
  check('and after the 15th does not', (await balance(lateJuly, 'Casual', Y - 1)).entitlement === 5);
  check('the next year is full', (await balance(july, 'Casual')).entitlement === 12);
  check('there is no balance before joining', (await balance(july, 'Casual', Y - 2)).entitlement === 0);

  // ---------- Comp off ----------
  const worker = await add();
  const future = next(plus(today, 7), 3);
  const refused = await apply(worker, { leave_type: 'Comp Off', start_date: future, end_date: future });
  check('comp off needs a day that was earned', refused.status === 400 && refused.data.error.includes('0 days available'), refused.data);
  const sunday = next(plus(today, -13), 0);
  await call('POST', '/attendance/mark', hr, { employee_id: worker.id, date: sunday, status: 'Present' });
  await call('POST', '/attendance/mark', hr, { employee_id: worker.id, date: plus(sunday, -1), status: 'Half Day' });
  const earned = await balance(worker, 'Comp Off', Number(future.slice(0, 4)));
  check('work on days off earns comp off', earned.entitlement === 1.5, earned);
  const taken = await apply(worker, { leave_type: 'Comp Off', start_date: future, end_date: future });
  check('and it can be taken', taken.status === 201, taken.data);
  check('until it runs out', (await apply(worker, { leave_type: 'Comp Off', start_date: plus(future, 1), end_date: plus(future, 1) })).status === 400);
  check('approving it works', (await call('PATCH', `/leaves/${taken.data.item?.id}/review`, hr, { status: 'Approved' })).status === 200);

  // ---------- Corrections ----------
  const hrPerson = seeded.find((e) => e.portal_role === 'hr');
  const own = await call('POST', '/leaves/adjustments', hr, { employee_id: hrPerson.id, leave_type: 'Earned', year: Y, days: 5, reason: 'Mine' });
  check('HR cannot add to their own balance', own.status === 403, own);
  check('a correction needs a reason', (await call('POST', '/leaves/adjustments', hr, { employee_id: worker.id, leave_type: 'Earned', year: Y, days: 5 })).status === 400);
  const fixes = (await call('GET', `/leaves/adjustments?employeeId=${carrier.id}`, hr)).data.items;
  await call('DELETE', `/leaves/adjustments/${fixes[0].id}`, hr);
  check('a correction can be removed', (await balance(carrier, 'Earned')).entitlement === 15);

  // ---------- Office hours and days off ----------
  const early = await add();
  const lastWeek = next(plus(today, -7), 2);
  await call('POST', '/attendance/mark', hr, { employee_id: early.id, date: lastWeek, status: 'Present', check_in: '09:30', check_out: '18:45' });
  await call('POST', '/attendance/mark', hr, { employee_id: early.id, date: today, status: 'Present', check_in: '09:30', check_out: '18:45' });
  const workRule = { late_after: '09:15', overtime_after: '18:00', weekly_off: [0, 6], saturdays: null, effective_from: today };
  // A leave from Thursday to Monday takes 3 days while Saturday is off.
  const thursday = next(plus(today, 14), 4);
  const across = await apply(early, { leave_type: 'Casual', start_date: thursday, end_date: plus(thursday, 4) });
  const daysBefore = across.data.item?.days;
  await call('PATCH', `/leaves/${across.data.item?.id}/review`, hr, { status: 'Approved' });
  const sixDay = await call('POST', '/settings/rules/work', owner, { ...workRule, weekly_off: [0] });
  const recounted = (await call('GET', `/leaves?employeeId=${early.id}`, hr)).data.items[0].days;
  check('a new working Saturday is added to approved leave', sixDay.data.leave_updated >= 1 && recounted === daysBefore + 1, { daysBefore, recounted, sixDay: sixDay.data.leave_updated });
  const records = [];
  for (const month of new Set([lastWeek.slice(0, 7), thisMonth, plus(thursday, 2).slice(0, 7)])) {
    records.push(...(await call('GET', `/attendance?month=${month}&employeeId=${early.id}`, hr)).data.records);
  }
  const on = (date) => records.find((r) => r.date === date);
  check('and marked as leave', on(plus(thursday, 2))?.status === 'Leave', on(plus(thursday, 2)));
  check('new hours apply from their date', on(today).late === true && on(today).overtime_minutes === 45, on(today));
  check('and not before it', on(lastWeek).late === false && on(lastWeek).overtime_minutes === 15, on(lastWeek));
  check('the pages get the rules', (await call('GET', '/auth/me', hr)).data.rules.work[0].late_after === '09:15');
  await call('POST', '/settings/rules/work', owner, { ...workRule, weekly_off: [0, 6], saturdays: [2, 4] });
  const secondSaturday = next(`${nextMonth}-08`, 6);
  const alternate = await add();
  const off = await apply(alternate, { leave_type: 'Casual', start_date: secondSaturday, end_date: secondSaturday });
  const works = await apply(alternate, { leave_type: 'Casual', start_date: plus(secondSaturday, 7), end_date: plus(secondSaturday, 7) });
  check('only the 2nd and 4th Saturdays can be off', off.status === 400 && works.status === 201, [off.data, works.data]);
  check('rules cannot start in a past month', (await call('POST', '/settings/rules/work', owner, { ...workRule, effective_from: plus(`${thisMonth}-01`, -1) })).status === 400);
  check('all seven days cannot be off', (await call('POST', '/settings/rules/work', owner, { ...workRule, weekly_off: [0, 1, 2, 3, 4, 5, 6] })).status === 400);
  check('overtime cannot start before late time', (await call('POST', '/settings/rules/work', owner, { ...workRule, overtime_after: '08:00' })).status === 400);

  // ---------- Bank and statutory numbers ----------
  const numbers = { bank_name: 'SBI', bank_account: '00123 4567 8901', bank_ifsc: 'sbin0001234', pan: 'abcde1234f', uan: '100200300400', esi_number: '4100000001' };
  const paid = await add(numbers, 'employee');
  check('numbers are tidied and saved', paid.bank_account === '0012345678901' && paid.bank_ifsc === 'SBIN0001234' && paid.pan === 'ABCDE1234F', paid);
  check('lists do not have them', !('bank_account' in (await call('GET', '/employees', hr)).data.items[0]) && !('pan' in (await call('GET', '/employees', hr)).data.items[0]));
  check('the employee sees their own', (await call('GET', `/employees/${paid.id}`, paid.token)).data.employee.uan === '100200300400');
  check('and nobody else\'s', (await call('GET', `/employees/${early.id}`, paid.token)).status === 403);
  for (const [field, value] of [['pan', 'ABC'], ['uan', '1.0E+11'], ['bank_ifsc', 'SBIN1001234'], ['esi_number', '12'], ['bank_account', '12345']]) {
    check(`a wrong ${field} is refused`, (await call('PUT', `/employees/${paid.id}`, hr, { ...paid, [field]: value })).status === 400);
  }
  check('an account needs its IFSC', (await call('PUT', `/employees/${paid.id}`, hr, { ...paid, bank_ifsc: '' })).status === 400);
  const copy = await call('PUT', `/employees/${early.id}`, hr, { ...early, pan: 'ABCDE1234F' });
  check('two people cannot have the same PAN', copy.status === 400 && copy.data.error.includes('PAN'), copy);
  const { bank_name: a, bank_account: b, bank_ifsc: c, pan: d, uan: e, esi_number: f, ...without } = paid;
  const kept = await call('PUT', `/employees/${paid.id}`, hr, without);
  check('leaving the numbers out keeps them', kept.data.employee.bank_account === '0012345678901', kept.data);
  const hrRecord = (await call('GET', `/employees/${hrPerson.id}`, hr)).data.employee;
  check('HR cannot change their own account', (await call('PUT', `/employees/${hrPerson.id}`, hr, { ...hrRecord, bank_account: '1234567890', bank_ifsc: 'SBIN0001234' })).status === 403);
  await call('PUT', `/employees/${paid.id}`, hr, { ...paid, bank_account: '999988887777' });
  const told = (await call('GET', '/notifications', paid.token)).data;
  check('the employee is told when their account changes', JSON.stringify(told).includes('ending 7777'));
  const audit = JSON.stringify((await call('GET', '/audit', owner)).data);
  check('the audit trail has only the last digits', audit.includes('ending 8901 → ending 7777') && !audit.includes('999988887777'));
  const imported = await call('POST', '/employees/import', hr, {
    rows: [1, 2].map((n) => ({ first_name: 'Csv', last_name: `Row${n}`, email: `csv${n}@test.in`, department: 'ENG', designation: 'Dev', joining_date: '2020-01-01', monthly_salary: '30000', pan: 'PQRST1234Z' }))
  });
  check('an import refuses a repeated PAN', imported.data.created === 1 && imported.data.errors[0]?.message.includes('PAN'), imported.data);

  // ---------- Files ----------
  for (const person of (await call('GET', '/employees', owner)).data.items) {
    if (person.id !== paid.id && person.id !== early.id) dbRun("UPDATE employees SET status = 'Resigned', exit_date = '2020-02-01' WHERE id = ? AND id NOT IN (SELECT employee_id FROM users WHERE employee_id IS NOT NULL AND role != 'employee')", person.id);
  }
  const month = nextMonth;
  const files = async () => (await call('GET', `/payroll/files?month=${month}`, owner)).data;
  check('files wait for payroll', (await files()).pf.blocked.includes('Generate'));
  await call('POST', '/payroll/generate', owner, { month });
  check('returns wait for drafts', (await files()).pf.blocked.includes('draft') && (await request('GET', `/payroll/files/pf?month=${month}`, owner)).status === 409);
  const slips = (await call('GET', `/payroll?month=${month}`, owner)).data.rows;
  for (const slip of slips) await call('PATCH', `/payroll/${slip.id}`, owner, { status: 'Processed' });
  const ready = await files();
  check('people without an account are listed', ready.bank.count === 1 && ready.bank.leftOut.some((p) => p.employee_id === early.id) && !('rows' in ready.bank), ready.bank);
  const slip = slips.find((s) => s.employee_id === paid.id);
  const bank = await (await request('GET', `/payroll/files/bank?month=${month}`, owner)).text();
  check('the bank file has the account and net pay', bank.split('\r\n')[1].startsWith('PERSON TEST,') && bank.includes(`999988887777,SBIN0001234,${slip.net_pay.toFixed(2)},NEFT,SALARY `), bank);
  const ecr = await (await request('GET', `/payroll/files/pf?month=${month}`, owner)).text();
  // Basic 20,000: 12% is 2,400, of which 8.33% (1,666) goes to pension.
  check('the PF file is in the EPFO layout', ecr === '100200300400#~#PERSON TEST#~#22000#~#20000#~#20000#~#20000#~#2400#~#1666#~#734#~#0#~#0\r\n', ecr);
  const esi = await (await request('GET', `/payroll/files/esi?month=${month}`, owner)).text();
  check('the ESI file has days and wages', esi.split('\r\n')[1] === `4100000001,PERSON TEST,${slip.month_days},20000,,`, esi);
  check('staff cannot get the files', (await request('GET', `/payroll/files/bank?month=${month}`, paid.token)).status === 403);
  const asHr = (await call('GET', `/payroll/files?month=${month}`, hr)).data.bank;
  check('HR is told who only an owner can pay', asHr.notes.some((n) => n.includes('company owner')), asHr);
  await call('PUT', `/employees/${paid.id}`, owner, { ...paid, bank_account: '999988887777', monthly_salary: 21000 });
  check('an out-of-date payslip stops the bank file', (await files()).bank.blocked?.includes('Recalculate'));
  await call('POST', `/payroll/${slip.id}/recalculate`, owner);
  await call('POST', '/payroll/mark-paid', owner, { month });
  check('a paid salary is not in the bank file again', (await files()).bank.count === 0);
  const mine = (await call('GET', '/payroll/mine', paid.token)).data;
  check('the payslip has the company, PAN and paid account', mine.company.name === 'Test Traders' && mine.person.pan === 'ABCDE1234F' && mine.items[0].paid_to === '7777', mine.items[0]);

  // ---------- Allowance rates ----------
  const after = iso(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).slice(0, 7);
  check('allowances cannot be above basic', (await call('POST', '/settings/rules/pay', owner, { hra: 90, conveyance: 20, effective_from: `${after}-01` })).status === 400);
  await call('POST', '/settings/rules/pay', owner, { hra: 40, conveyance: 5, effective_from: `${after}-01` });
  await call('POST', '/payroll/generate', owner, { month: after });
  const raised = (await call('GET', `/payroll?month=${after}`, owner)).data.rows.find((s) => s.employee_id === paid.id);
  check('new rates apply from their month', raised.hra === 8400 && raised.conveyance === 1050, raised);
} finally {
  server.kill();
  await serverExit;
  fs.rmSync(workDir, { recursive: true, force: true });
}

console.log(`\n${checks} checks, ${failures} failure(s)`);
process.exit(failures > 0 ? 1 : 0);
