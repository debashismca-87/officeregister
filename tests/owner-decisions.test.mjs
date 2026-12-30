// Tests for the owner decisions Q3, Q4, Q6, Q7, Q8 and Q10 (docs/review-fixes.md).
// Runs its own server and scratch database in the system temp folder.
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-decisions-'));
const dbPath = path.join(workDir, 'app.db');
const PORT = 4995;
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
const parse = (s) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
const plus = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const weekend = (s) => [0, 6].includes(parse(s).getDay());
const today = iso(new Date());
const monthAt = (offset) => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth() + offset, 1)).slice(0, 7); };
const daysIn = (month) => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
const range = (a, b) => { const out = []; for (let d = a; d <= b; d = plus(d, 1)) out.push(d); return out; };

function dbRun(sql, ...params) {
  const conn = new DatabaseSync(dbPath);
  try {
    return conn.prepare(sql).run(...params);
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
  env: { ...process.env, PORT: String(PORT), DB_PATH: dbPath, JWT_SECRET: 'decisions-test-secret', SEED_DEMO_DATA: '1', AUTO_BACKUP: 'off' },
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
  const holidays = new Set((await call('GET', '/holidays', owner)).data.holidays.map((h) => h.date));
  const working = (s) => !weekend(s) && !holidays.has(s);
  const seeded = (await call('GET', '/employees', owner)).data.items;
  const template = {
    ...seeded[1], status: 'Active', exit_date: null, reporting_manager_id: null,
    joining_date: '2020-01-01', pf_enabled: true, esi_enabled: false, pt_enabled: true
  };
  let counter = 0;
  async function add(patch = {}, role = null) {
    counter += 1;
    const email = `person${counter}@test.in`;
    const res = await call('POST', '/employees', owner, {
      ...template, first_name: `Person${counter}`, email, ...patch,
      ...(role ? { create_login: true, login_role: role, login_password: 'Temp@123456' } : {})
    });
    if (res.status !== 201) throw new Error(`Could not add employee: ${JSON.stringify(res)}`);
    const person = { ...res.data.employee, userId: res.data.login?.id, loginEmail: email };
    if (role) {
      const temp = await login(email, 'Temp@123456');
      person.token = (await call('POST', '/auth/change-password', temp, {
        current_password: 'Temp@123456', new_password: 'Changed@123456'
      })).data.token;
    }
    return person;
  }
  // The payroll month here is in the future, where the API refuses attendance, so write it directly.
  const mark = async (person, date, status) =>
    dbRun(
      `INSERT INTO attendance (employee_id, date, status) VALUES (?, ?, ?)
       ON CONFLICT (employee_id, date) DO UPDATE SET status = excluded.status, notes = ''`,
      person.id, date, status
    );
  async function approvedLeave(person, body, approver = hr) {
    const made = await call('POST', '/leaves', hr, { employee_id: person.id, reason: 'Test', ...body });
    if (made.status !== 201) throw new Error(`Could not apply leave: ${JSON.stringify(made)}`);
    const done = await call('PATCH', `/leaves/${made.data.item.id}/review`, approver, { status: 'Approved' });
    if (done.status !== 200) throw new Error(`Could not approve leave: ${JSON.stringify(done)}`);
    return made.data.item;
  }
  let res;

  // ---------- Q3 and Q4: part month, unpaid days, final payslip ----------
  const month = monthAt(2);
  const total = daysIn(month);
  const work = range(`${month}-01`, `${month}-${total}`).filter(working);
  const weekendDay = range(`${month}-01`, `${month}-${total}`).find(weekend);

  const full = await add({ monthly_salary: 31000 });
  const joiner = await add({ monthly_salary: 31000, joining_date: `${month}-28` });
  const aboveEsi = await add({ monthly_salary: 31000, joining_date: `${month}-28`, esi_enabled: true });
  const esiStaff = await add({ monthly_salary: 17500, esi_enabled: true });
  const midEarner = await add({ monthly_salary: 40000 });
  const later = await add({ monthly_salary: 31000, joining_date: `${monthAt(3)}-01` });
  const leaver = await add({ monthly_salary: 31000 });
  await call('PUT', `/employees/${leaver.id}`, hr, { ...leaver, status: 'Resigned', exit_date: `${month}-10` });
  const gone = await add({ monthly_salary: 31000 });
  await call('PUT', `/employees/${gone.id}`, hr, { ...gone, status: 'Resigned', exit_date: plus(`${month}-01`, -1) });

  const absentee = await add({ monthly_salary: 62000 }, 'employee');
  await approvedLeave(absentee, { leave_type: 'Unpaid', start_date: work[0], end_date: work[0] });
  await approvedLeave(absentee, { leave_type: 'Unpaid', start_date: work[1], end_date: work[1], half_day: true });
  await approvedLeave(absentee, { leave_type: 'Casual', start_date: work[2], end_date: work[2] });
  await mark(absentee, work[3], 'Absent');
  await mark(absentee, weekendDay, 'Absent');
  await approvedLeave(absentee, { leave_type: 'Unpaid', start_date: work[4], end_date: work[4] });
  await mark(absentee, work[4], 'Present');

  res = await call('POST', '/payroll/generate', hr, { month });
  check('payroll generates', res.status === 200, res);
  const register = async () => (await call('GET', `/payroll?month=${month}`, owner)).data;
  let rows = (await register()).rows;
  const slip = (person) => rows.find((r) => r.employee_id === person.id);

  check('Q3 full month pays the full salary', slip(full)?.basic_salary === 31000 && slip(full)?.employed_days === total, slip(full));
  const joinDays = total - 27;
  check(
    'Q3 joiner on the 28th is paid by calendar days',
    slip(joiner)?.employed_days === joinDays && slip(joiner)?.basic_salary === Math.round((31000 * joinDays) / total),
    slip(joiner)
  );
  check('a part month does not bring someone above the ESI limit into ESI', slip(aboveEsi)?.esi === 0, slip(aboveEsi));
  check('Q5 ESI is rounded up to the next rupee', slip(esiStaff)?.esi === 145, slip(esiStaff));
  check('Q5 no professional tax up to 20,000 gross', slip(esiStaff)?.professional_tax === 0, slip(esiStaff));
  check('Q5 professional tax follows the slab', slip(midEarner)?.professional_tax === 140, slip(midEarner));
  check(
    'Q5 professional tax uses the reduced pay of a part month',
    slip(joiner)?.professional_tax === 0 && slip(full)?.professional_tax === 140,
    [slip(joiner)?.professional_tax, slip(full)?.professional_tax]
  );
  await call('PATCH', `/payroll/${slip(midEarner)?.id}`, hr, { bonus: 60000 });
  await call('POST', `/payroll/${slip(midEarner)?.id}/recalculate`, hr);
  rows = (await call('GET', `/payroll?month=${month}`, owner)).data.rows;
  check('Q5 recalculating includes the bonus in professional tax', slip(midEarner)?.professional_tax === 208, slip(midEarner));
  check('Q3 someone joining after the month gets no payslip', !slip(later));
  check(
    '3.3 leaver gets a final part-month payslip',
    slip(leaver)?.employed_days === 10 && slip(leaver)?.basic_salary === Math.round((31000 * 10) / total),
    slip(leaver)
  );
  check('3.3 someone who left before the month gets no payslip', !slip(gone));
  const s = slip(absentee);
  check('Q4 counts unpaid leave, unpaid half days and absences only', s?.unpaid_days === 2.5, s);
  check('Q4 unpaid days reduce basic salary', s?.basic_salary === Math.round((62000 * (total - 2.5)) / total), s);
  check('Q4 payslip shows the full salary and the amount deducted', s?.monthly_salary === 62000 && s?.unpaid_amount === 62000 - s?.basic_salary, s);
  check(
    'net pay adds up',
    s && s.net_pay === s.basic_salary + s.allowances - s.deductions && s.allowances === Math.round(s.basic_salary * 0.1),
    s
  );

  let data = await register();
  check('payslips start up to date and none are missing', data.missing === 0 && data.rows.every((r) => !r.stale), data.missing);
  await mark(full, work[5], 'Absent');
  rows = (await register()).rows;
  check('a payslip is flagged when attendance changes after generation', slip(full)?.stale === true && slip(joiner)?.stale === false, slip(full));

  res = await call('POST', `/payroll/${slip(full).id}/recalculate`, hr);
  rows = (await register()).rows;
  check(
    'recalculating brings the payslip up to date',
    res.status === 200 && slip(full).stale === false && slip(full).unpaid_days === 1 &&
      slip(full).net_pay === slip(full).basic_salary + slip(full).allowances - slip(full).deductions,
    slip(full)
  );

  // Unmarked days: last month, for someone with no attendance at all.
  const last = monthAt(-1);
  const unmarkedPerson = await add({ joining_date: `${last}-01` });
  const expected = range(`${last}-01`, `${last}-${daysIn(last)}`).filter(working).length;
  res = await call('GET', `/payroll/preview?month=${last}`, hr);
  const found = res.data?.unmarked?.find((u) => u.employee_id === unmarkedPerson.id);
  check('Q4 HR is warned about unmarked days before generating', found?.days === expected, { status: res.status, found, expected });
  await call('POST', '/payroll/generate', hr, { month: last });
  const lastSlip = (await call('GET', `/payroll?month=${last}`, hr)).data.rows.find((r) => r.employee_id === unmarkedPerson.id);
  check('Q4 unmarked days are not deducted', lastSlip?.unpaid_days === 0 && lastSlip?.basic_salary === unmarkedPerson.monthly_salary, lastSlip);
  res = await call('GET', `/payroll/preview?month=${last}`, absentee.token);
  check('employees cannot open the payroll preview', res.status === 403, res.status);

  // ---------- Q6: drafts are hidden from staff ----------
  res = await call('GET', '/payroll/mine', absentee.token);
  const dash = await call('GET', '/dashboard', absentee.token);
  check('Q6 staff cannot see Draft payslips', res.data.items.length === 0 && dash.data.personal.payslips.length === 0, [res.data, dash.data.personal.payslips]);
  await call('PATCH', `/payroll/${s?.id}`, hr, { status: 'Processed' });
  res = await call('GET', '/payroll/mine', absentee.token);
  check('Q6 staff see the payslip once processed', res.data.items.length === 1 && res.data.items[0].unpaid_days === 2.5, res.data);

  // ---------- Q8: year-end leave ----------
  const y1 = new Date().getFullYear() + 1;
  const y2 = y1 + 1;
  const balance = async (person, year, type) =>
    (await call('GET', `/leaves/balance?employeeId=${person.id}&year=${year}`, hr)).data.balances.find((b) => b.type === type);
  const crosser = await add({}, 'employee');
  const inY1 = range(`${y1}-12-20`, `${y1}-12-31`).filter(working).length;
  const inY2 = range(`${y2}-01-01`, `${y2}-01-08`).filter(working).length;
  const cross = await approvedLeave(crosser, { leave_type: 'Casual', start_date: `${y1}-12-20`, end_date: `${y2}-01-08` });
  const [b1, b2] = [await balance(crosser, y1, 'Casual'), await balance(crosser, y2, 'Casual')];
  check('Q8 each year is charged for its own days', b1.used === inY1 && b2.used === inY2 && inY1 + inY2 === cross.days, { b1, b2, inY1, inY2 });
  const listed = (await call('GET', `/leaves?employeeId=${crosser.id}`, hr)).data.items.find((l) => l.id === cross.id);
  check('Q8 leave list carries the split for reports', listed.days_by_year?.[y1] === inY1 && listed.days_by_year?.[y2] === inY2, listed.days_by_year);
  const other = await add();
  res = await call('POST', '/leaves', hr, {
    employee_id: other.id, leave_type: 'Casual', start_date: `${y1}-12-30`, end_date: `${y2}-01-28`, reason: 'Too long'
  });
  check('Q8 the second year has its own limit', res.status === 400 && res.data.error.includes(String(y2)), res);

  // ---------- Q7: cancelling approved leave ----------
  const planned = await approvedLeave(crosser, { leave_type: 'Earned', start_date: work[6], end_date: work[8] });
  await mark(crosser, work[7], 'WFH');
  const records = async () =>
    (await call('GET', `/attendance?month=${month}&employeeId=${crosser.id}`, hr)).data.records.map((r) => `${r.date}:${r.status}`);
  res = await call('PATCH', `/leaves/${planned.id}/cancel`, crosser.token);
  check('Q7 staff cannot cancel approved leave', res.status === 409, res);
  res = await call('PATCH', `/leaves/${planned.id}/cancel`, hr);
  check('Q7 HR can cancel approved leave before it starts', res.status === 200 && res.data.item.status === 'Cancelled', res);
  check('Q7 cancelling clears its attendance but keeps later corrections', JSON.stringify(await records()) === JSON.stringify([`${work[7]}:WFH`]), await records());
  check('Q7 cancelling restores the balance', (await balance(crosser, Number(month.slice(0, 4)), 'Earned')).used === 0);
  const notices = (await call('GET', '/notifications', crosser.token)).data.notifications;
  check('Q7 the employee is told', notices.some((n) => n.title === 'Leave cancelled'), notices.map((n) => n.title));

  const started = dbRun(
    "INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days, reason, status) VALUES (?, 'Sick', ?, ?, 1, 'Started', 'Approved')",
    other.id, today, plus(today, 1)
  ).lastInsertRowid;
  res = await call('PATCH', `/leaves/${started}/cancel`, hr);
  check('Q7 leave that has started cannot be cancelled', res.status === 409, res);

  const hr2 = await add({}, 'hr');
  const hrLeave = await approvedLeave(hr2, { leave_type: 'Casual', start_date: work[6], end_date: work[6] }, owner);
  res = await call('PATCH', `/leaves/${hrLeave.id}/cancel`, hr);
  const own = await call('PATCH', `/leaves/${hrLeave.id}/cancel`, hr2.token);
  check('Q7 HR leave needs an owner to cancel', res.status === 403 && own.status === 403, [res, own]);
  res = await call('PATCH', `/leaves/${hrLeave.id}/cancel`, owner);
  check('Q7 owner can cancel HR leave', res.status === 200, res);

  const paidPerson = await add({ monthly_salary: 31000 });
  const unpaidLeave = await approvedLeave(paidPerson, { leave_type: 'Unpaid', start_date: work[9], end_date: work[9] });
  await call('POST', '/payroll/generate', hr, { month });
  rows = (await register()).rows;
  await call('PATCH', `/payroll/${slip(paidPerson).id}`, hr, { status: 'Paid' });
  res = await call('PATCH', `/leaves/${unpaidLeave.id}/cancel`, hr);
  check('Q7 warns when the deduction is already in a paid payslip', res.status === 200 && res.data.warning?.includes(month), res);

  // ---------- Q10: owners cannot remove each other ----------
  const ownerId = (await call('GET', '/auth/me', owner)).data.user.id;
  const linked = await add();
  res = await call('POST', '/users', owner, {
    name: 'Owner Two', email: 'owner.two@test.in', password: 'Temp@123456', role: 'admin', is_owner: true, employee_id: linked.id
  });
  const owner2Id = res.data.user.id;
  res = await call('POST', '/users', owner, {
    name: 'Typo Owner', email: 'typo@test.in', password: 'Temp@123456', role: 'admin', is_owner: true
  });
  const typoId = res.data.user.id;
  res = await call('PATCH', `/users/${ownerId}`, owner, { is_owner: false });
  check('Q10 an owner cannot hand over to accounts nobody has signed in to', res.status === 400, res);
  res = await call('DELETE', `/users/${typoId}`, owner);
  check('Q10 an owner account nobody has used can be removed', res.status === 200, res);
  const temp2 = await login('owner.two@test.in', 'Temp@123456');
  const owner2 = (await call('POST', '/auth/change-password', temp2, {
    current_password: 'Temp@123456', new_password: 'Changed@123456'
  })).data.token;
  for (const [name, body] of Object.entries({
    deactivate: { active: false },
    demote: { is_owner: false },
    'change the role of': { role: 'employee' },
    'reset the password of': { password: 'Another@123456' },
    'change the login email of': { email: 'moved@test.in' }
  })) {
    res = await call('PATCH', `/users/${owner2Id}`, owner, body);
    check(`Q10 an owner cannot ${name} another owner`, res.status === 403, res);
  }
  res = await call('DELETE', `/users/${owner2Id}`, owner);
  check('Q10 an owner cannot delete another owner', res.status === 403, res);
  res = await call('PUT', `/employees/${linked.id}`, owner, { ...linked, email: 'moved2@test.in' });
  check('Q10 nor change their login email through the employee record', res.status === 403, res);
  res = await call('PUT', `/employees/${linked.id}`, owner, { ...linked, status: 'Resigned', exit_date: plus(today, -40) });
  check('Q10 nor end their access through the employee record', res.status === 403, res);
  res = await call('DELETE', `/employees/${linked.id}`, owner);
  check('Q10 nor delete their employee record', res.status === 403, res);
  const longGone = await add();
  await call('PUT', `/employees/${longGone.id}`, hr, { ...longGone, status: 'Resigned', exit_date: plus(today, -40) });
  res = await call('PATCH', `/users/${owner2Id}`, owner, { employee_id: longGone.id });
  check('Q10 nor link them to someone who has left', res.status === 403, res);
  res = await call('PATCH', `/users/${owner2Id}`, owner, { name: 'Owner Second' });
  check('Q10 harmless edits still work', res.status === 200, res);
  dbRun("UPDATE employees SET status = 'Resigned', exit_date = ? WHERE id = ?", plus(today, -1), linked.id);
  const me = await call('GET', '/auth/me', owner);
  check('Q10 an owner who has left no longer blocks the remaining one', me.data.user.soleOwner === true, me.data.user);
  dbRun("UPDATE employees SET status = 'Active', exit_date = NULL WHERE id = ?", linked.id);
  res = await call('PATCH', `/users/${ownerId}`, owner, { is_owner: false });
  check('Q10 an owner can step down while another owner is active', res.status === 200 && res.data.user.is_owner === 0, res);
  res = await call('PATCH', `/users/${owner2Id}`, owner2, { is_owner: false });
  check('Q10 the last owner cannot step down', res.status === 400, res);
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
