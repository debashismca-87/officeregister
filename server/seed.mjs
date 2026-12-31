import { hashPassword } from './auth.mjs';
import {
  addDays,
  monthBounds,
  monthOf,
  round2,
  todayStr
} from './util.mjs';
import { isWorkingDay, workingDaysInRange } from './calendar.mjs';
import { isWeeklyOff } from './settings.mjs';
import { ONBOARDING_TEMPLATE } from './onboarding-utils.mjs';
import {
  defaultAllowances,
  employerProvidentFund,
  pensionEligible,
  professionalTax,
  providentFund,
  splitAllowances,
  statutoryWages
} from './statutory.mjs';

const DEPARTMENTS = [
  { name: 'Engineering', code: 'ENG', description: 'Software development, infrastructure and technical operations' },
  { name: 'Human Resources', code: 'HR', description: 'Recruitment, employee relations and people operations' },
  { name: 'Finance', code: 'FIN', description: 'Accounts, payroll and financial planning' },
  { name: 'Sales', code: 'SAL', description: 'Client acquisition and revenue growth' },
  { name: 'Operations', code: 'OPS', description: 'Logistics, warehousing and order fulfilment' },
  { name: 'Customer Support', code: 'CS', description: 'Customer service and after-sales support' }
];

const EMPLOYEES = [
  ['Priya', 'Sen', 'priya.sen@chakraborty.in', '+91 98301 24517', '1994-08-12', 'Female', 'Salt Lake, Kolkata', 'ENG', 'Senior Software Engineer', '2023-04-10', 'Full-time', 'Active', 92000],
  ['Rahul', 'Banerjee', 'rahul.banerjee@chakraborty.in', '+91 98302 33190', '1998-02-25', 'Male', 'Behala, Kolkata', 'ENG', 'Software Engineer', '2024-07-15', 'Full-time', 'Active', 58000],
  ['Sneha', 'Mukherjee', 'sneha.mukherjee@chakraborty.in', '+91 90071 45028', '1996-11-03', 'Female', 'Ballygunge, Kolkata', 'ENG', 'Frontend Developer', '2024-02-01', 'Full-time', 'Active', 54000],
  ['Arjun', 'Chatterjee', 'arjun.chatterjee@chakraborty.in', '+91 98305 77124', '1992-06-18', 'Male', 'New Town, Kolkata', 'ENG', 'DevOps Engineer', '2023-11-20', 'Full-time', 'Active', 76000],
  ['Moumita', 'Das', 'moumita.das@chakraborty.in', '+91 98303 61072', '1989-01-29', 'Female', 'Lake Town, Kolkata', 'HR', 'HR Manager', '2022-01-10', 'Full-time', 'Active', 65000],
  ['Debjani', 'Ghosh', 'debjani.ghosh@chakraborty.in', '+91 98311 88430', '1997-07-09', 'Female', 'Dum Dum, Kolkata', 'HR', 'HR Executive', '2024-09-02', 'Full-time', 'Active', 38000],
  ['Souvik', 'Roy', 'souvik.roy@chakraborty.in', '+91 98304 55219', '1984-12-05', 'Male', 'Tollygunge, Kolkata', 'FIN', 'Finance Manager', '2021-06-14', 'Full-time', 'Active', 78000],
  ['Ananya', 'Bhattacharya', 'ananya.bhattacharya@chakraborty.in', '+91 98309 20365', '1995-05-21', 'Female', 'Garia, Kolkata', 'FIN', 'Accountant', '2023-03-06', 'Full-time', 'Active', 42000],
  ['Nisha', 'Paul', 'nisha.paul@chakraborty.in', '+91 90730 11884', '2001-09-14', 'Female', 'Barrackpore, Kolkata', 'FIN', 'Junior Accountant', null, 'Full-time', 'Active', 29000],
  ['Kaushik', 'Dutta', 'kaushik.dutta@chakraborty.in', '+91 98306 40811', '1981-04-02', 'Male', 'Bhowanipore, Kolkata', 'SAL', 'Sales Manager', '2020-09-01', 'Full-time', 'Active', 85000],
  ['Riya', 'Sharma', 'riya.sharma@chakraborty.in', '+91 98312 67395', '1999-03-30', 'Female', 'Howrah, West Bengal', 'SAL', 'Sales Executive', '2024-05-13', 'Full-time', 'Active', 35000],
  ['Aniket', 'Ghosh', 'aniket.ghosh@chakraborty.in', '+91 90072 51840', '2000-10-11', 'Male', 'Madhyamgram, Kolkata', 'SAL', 'Sales Executive', '2025-01-06', 'Full-time', 'Active', 32000],
  ['Deepak', 'Prasad', 'deepak.prasad@chakraborty.in', '+91 98313 72406', '1990-08-19', 'Male', 'Konnagar, Hooghly', 'SAL', 'Sales Executive', '2022-05-02', 'Full-time', 'Resigned', 34000],
  ['Tanmoy', 'Saha', 'tanmoy.saha@chakraborty.in', '+91 98307 31654', '1987-11-27', 'Male', 'Shyamnagar, North 24 Parganas', 'OPS', 'Operations Lead', '2022-08-22', 'Full-time', 'Active', 60000],
  ['Pooja', 'Verma', 'pooja.verma@chakraborty.in', '+91 90073 90217', '1998-06-08', 'Female', 'Kasba, Kolkata', 'OPS', 'Operations Executive', '2024-10-07', 'Full-time', 'Active', 30000],
  ['Sujoy', 'Nandi', 'sujoy.nandi@chakraborty.in', '+91 98315 44708', '1993-02-16', 'Male', 'Barasat, Kolkata', 'OPS', 'Warehouse Coordinator', '2023-07-17', 'Full-time', 'Active', 28000],
  ['Manas', 'Kundu', 'manas.kundu@chakraborty.in', '+91 90734 62811', '2000-12-22', 'Male', 'Baranagar, Kolkata', 'OPS', 'Logistics Coordinator', null, 'Full-time', 'Active', 30000],
  ['Ritu', 'Agarwal', 'ritu.agarwal@chakraborty.in', '+91 98308 19045', '1991-09-03', 'Female', 'Alipore, Kolkata', 'CS', 'Support Lead', '2023-01-09', 'Full-time', 'Active', 48000],
  ['Vikram', 'Singh', 'vikram.singh@chakraborty.in', '+91 98316 23871', '1997-01-17', 'Male', 'Park Circus, Kolkata', 'CS', 'Support Executive', '2025-06-02', 'Contract', 'Active', 26000],
  ['Ishita', 'Kar', 'ishita.kar@chakraborty.in', '+91 90735 77629', '1999-07-25', 'Female', 'Santoshpur, Kolkata', 'CS', 'Support Executive', '2025-08-18', 'Full-time', 'Active', 25000]
];

const REPORTING = {
  'rahul.banerjee@chakraborty.in': 'priya.sen@chakraborty.in',
  'sneha.mukherjee@chakraborty.in': 'priya.sen@chakraborty.in',
  'arjun.chatterjee@chakraborty.in': 'priya.sen@chakraborty.in',
  'debjani.ghosh@chakraborty.in': 'moumita.das@chakraborty.in',
  'ananya.bhattacharya@chakraborty.in': 'souvik.roy@chakraborty.in',
  'nisha.paul@chakraborty.in': 'souvik.roy@chakraborty.in',
  'riya.sharma@chakraborty.in': 'kaushik.dutta@chakraborty.in',
  'aniket.ghosh@chakraborty.in': 'kaushik.dutta@chakraborty.in',
  'deepak.prasad@chakraborty.in': 'kaushik.dutta@chakraborty.in',
  'pooja.verma@chakraborty.in': 'tanmoy.saha@chakraborty.in',
  'sujoy.nandi@chakraborty.in': 'tanmoy.saha@chakraborty.in',
  'manas.kundu@chakraborty.in': 'tanmoy.saha@chakraborty.in',
  'vikram.singh@chakraborty.in': 'ritu.agarwal@chakraborty.in',
  'ishita.kar@chakraborty.in': 'ritu.agarwal@chakraborty.in'
};

const RECENT_JOINER_EMAILS = {
  'nisha.paul@chakraborty.in': -15,
  'manas.kundu@chakraborty.in': -36
};

function mulberry32(seed) {
  let a = seed;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFor(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const pad2 = (n) => String(n).padStart(2, '0');

function minutesToTime(mins) {
  return `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;
}

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export function resetAll(db) {
  db.exec('PRAGMA foreign_keys = OFF;');
  const tables = [
    'onboarding_tasks',
    'onboardings',
    'employee_documents',
    'notifications',
    'audit_log',
    'payroll_locks',
    'settings',
    'leave_adjustments',
    'holidays',
    'payroll',
    'leave_requests',
    'attendance',
    'password_links',
    'users',
    'employees',
    'departments'
  ];
  for (const table of tables) {
    try {
      db.exec(`DELETE FROM ${table};`);
    } catch {
      // table may not exist yet
    }
  }
  try {
    db.exec('DELETE FROM sqlite_sequence;');
  } catch {
    // sqlite_sequence is created lazily
  }
  db.exec('PRAGMA foreign_keys = ON;');
}

export function seedAll(db) {
  resetAll(db);

  const today = todayStr();
  const currentMonth = monthOf(today);
  const prevMonth = shiftMonth(currentMonth, -1);
  const prevPrevMonth = shiftMonth(currentMonth, -2);
  const currentYear = Number(today.slice(0, 4));
  const todayDow = new Date(
    Number(today.slice(0, 4)),
    Number(today.slice(5, 7)) - 1,
    Number(today.slice(8, 10))
  ).getDay();
  const monday = addDays(today, -(todayDow === 0 ? 6 : todayDow - 1));
  const mondayNext = addDays(monday, 7);
  const mondayNext2 = addDays(monday, 14);
  const mondayLast = addDays(monday, -7);
  const mondayPrev2 = addDays(monday, -14);

  db.exec('BEGIN');
  try {
    // ---------- Holidays ----------
    const insertHoliday = db.prepare(
      'INSERT OR IGNORE INTO holidays (date, name, type) VALUES (?, ?, ?)'
    );
    for (const year of [currentYear, currentYear + 1]) {
      insertHoliday.run(`${year}-01-01`, "New Year's Day", 'Company Holiday');
      insertHoliday.run(`${year}-01-26`, 'Republic Day', 'Public Holiday');
      insertHoliday.run(`${year}-08-15`, 'Independence Day', 'Public Holiday');
      insertHoliday.run(`${year}-10-02`, 'Gandhi Jayanti', 'Public Holiday');
      insertHoliday.run(`${year}-12-25`, 'Christmas', 'Company Holiday');
    }

    // ---------- Departments ----------
    const deptIds = {};
    const insertDept = db.prepare('INSERT INTO departments (name, code, description) VALUES (?, ?, ?)');
    for (const d of DEPARTMENTS) {
      const result = insertDept.run(d.name, d.code, d.description);
      deptIds[d.code] = Number(result.lastInsertRowid);
    }

    // ---------- Employees ----------
    const employeeIds = {};
    const employeeRecords = [];
    const insertEmp = db.prepare(`
      INSERT INTO employees
        (employee_code, first_name, last_name, email, phone, dob, gender, address, department_id,
         designation, joining_date, employment_type, status, monthly_salary,
         probation_end_date, confirmation_date, exit_date, exit_reason, pf_enabled, esi_enabled, pt_enabled, eps_enabled)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `);

    EMPLOYEES.forEach((row, index) => {
      const [first, last, email, phone, dob, gender, address, dept, designation, joining, type, status, salary] = row;
      let joiningDate = joining;
      if (RECENT_JOINER_EMAILS[email] !== undefined) {
        joiningDate = addDays(today, RECENT_JOINER_EMAILS[email]);
      }
      const probationEnd = addDays(joiningDate, 180);
      const confirmation =
        status === 'Active' && joiningDate <= addDays(today, -180) ? probationEnd : null;
      const exitDate = status === 'Resigned' ? addDays(today, -45) : null;
      const exitReason = status === 'Resigned' ? 'Better opportunity elsewhere' : '';
      const pfEnabled = type === 'Contract' ? 0 : 1;
      const epsEnabled = Number(pensionEligible(salary));
      const code = `EMP-${String(index + 1).padStart(4, '0')}`;
      const result = insertEmp.run(
        code, first, last, email, phone, dob, gender, address, deptIds[dept],
        designation, joiningDate, type, status, salary,
        probationEnd, confirmation, exitDate, exitReason, pfEnabled, 1, epsEnabled
      );
      const id = Number(result.lastInsertRowid);
      employeeIds[email] = id;
      employeeRecords.push({
        id,
        email,
        first,
        last,
        joining_date: joiningDate,
        status,
        monthly_salary: salary,
        pf_enabled: pfEnabled,
        eps_enabled: epsEnabled,
        esi_enabled: 0,
        pt_enabled: 1
      });
    });

    const setManager = db.prepare(
      'UPDATE employees SET reporting_manager_id = (SELECT id FROM employees WHERE email = ?) WHERE email = ?'
    );
    for (const [email, managerEmail] of Object.entries(REPORTING)) {
      if (employeeIds[email] && employeeIds[managerEmail]) {
        setManager.run(managerEmail, email);
      }
    }

    // ---------- Users ----------
    const insertUser = db.prepare(
      'INSERT INTO users (name, email, password_hash, role, employee_id, active, must_change_password) VALUES (?, ?, ?, ?, ?, 1, 0)'
    );
    const adminResult = insertUser.run('Sourav Chakraborty', 'admin@chakraborty.in', hashPassword('Admin@123'), 'admin', null);
    const adminUserId = Number(adminResult.lastInsertRowid);
    // The demo administrator is the company owner (approves HR/admin leave and pay changes).
    db.prepare('UPDATE users SET is_owner = 1 WHERE id = ?').run(adminUserId);
    const hrResult = insertUser.run(
      'Moumita Das',
      'hr@chakraborty.in',
      hashPassword('Hr@1234'),
      'hr',
      employeeIds['moumita.das@chakraborty.in']
    );
    const hrUserId = Number(hrResult.lastInsertRowid);
    const priyaResult = insertUser.run(
      'Priya Sen',
      'priya.sen@chakraborty.in',
      hashPassword('Welcome@123'),
      'employee',
      employeeIds['priya.sen@chakraborty.in']
    );
    const priyaUserId = Number(priyaResult.lastInsertRowid);
    insertUser.run(
      'Rahul Banerjee',
      'rahul.banerjee@chakraborty.in',
      hashPassword('Welcome@123'),
      'employee',
      employeeIds['rahul.banerjee@chakraborty.in']
    );
    insertUser.run(
      'Ritu Agarwal',
      'ritu.agarwal@chakraborty.in',
      hashPassword('Welcome@123'),
      'employee',
      employeeIds['ritu.agarwal@chakraborty.in']
    );

    // ---------- Leave requests ----------
    const leaves = [
      { email: 'tanmoy.saha@chakraborty.in', type: 'Casual', start: mondayPrev2, end: addDays(mondayPrev2, 2), status: 'Approved', reason: 'Family wedding in Siliguri', note: 'Approved. Enjoy the wedding.', created: addDays(mondayPrev2, -2) },
      { email: 'riya.sharma@chakraborty.in', type: 'Earned', start: mondayLast, end: addDays(mondayLast, 1), status: 'Approved', reason: 'Personal travel', note: '', created: addDays(mondayLast, -3) },
      { email: 'pooja.verma@chakraborty.in', type: 'Earned', start: addDays(mondayPrev2, 3), end: addDays(mondayPrev2, 4), status: 'Approved', reason: 'Annual visit to family in Jaipur', note: '', created: addDays(mondayPrev2, -4) },
      { email: 'pooja.verma@chakraborty.in', type: 'Comp Off', start: addDays(mondayLast, 1), end: addDays(mondayLast, 1), status: 'Approved', reason: 'Comp-off for weekend release support', note: 'Approved comp-off.', created: addDays(mondayLast, -3) },
      { email: 'kaushik.dutta@chakraborty.in', type: 'Unpaid', start: addDays(mondayPrev2, 4), end: addDays(mondayPrev2, 4), status: 'Approved', reason: 'Personal work', note: '', created: addDays(mondayPrev2, -1) },
      { email: 'vikram.singh@chakraborty.in', type: 'Earned', start: addDays(mondayLast, 4), end: addDays(mondayLast, 4), status: 'Approved', reason: 'Exam preparation leave', note: '', created: addDays(mondayLast, -2) },
      { email: 'vikram.singh@chakraborty.in', type: 'Casual', start: addDays(mondayLast, 1), end: addDays(mondayLast, 1), status: 'Approved', halfDay: 1, reason: 'Passport appointment', note: 'Approved for half day.', created: addDays(mondayLast, -2) },
      { email: 'ananya.bhattacharya@chakraborty.in', type: 'Sick', start: monday, end: today, status: 'Approved', reason: 'Viral fever, doctor advised rest', note: 'Get well soon.', created: addDays(monday, -1) },
      { email: 'rahul.banerjee@chakraborty.in', type: 'Casual', start: mondayNext, end: addDays(mondayNext, 2), status: 'Pending', reason: "Cousin's wedding in Durgapur", note: '', created: addDays(today, -2) },
      { email: 'priya.sen@chakraborty.in', type: 'Sick', start: mondayNext, end: mondayNext, status: 'Pending', reason: 'Dental surgery follow-up', note: '', created: addDays(today, -1) },
      { email: 'arjun.chatterjee@chakraborty.in', type: 'Casual', start: mondayNext2, end: addDays(mondayNext2, 2), status: 'Pending', reason: 'Personal errand', note: '', created: addDays(today, -1) },
      { email: 'ritu.agarwal@chakraborty.in', type: 'Casual', start: addDays(mondayNext2, 4), end: addDays(mondayNext2, 4), status: 'Pending', reason: 'Apartment registration work', note: '', created: today },
      { email: 'aniket.ghosh@chakraborty.in', type: 'Casual', start: addDays(mondayNext, 3), end: addDays(mondayNext, 3), status: 'Pending', halfDay: 1, reason: 'Bank work in the morning', note: '', created: today },
      { email: 'sneha.mukherjee@chakraborty.in', type: 'Casual', start: mondayLast, end: mondayLast, status: 'Rejected', reason: 'Last-minute shopping', note: 'Release week, please pick another date.', created: addDays(mondayLast, -2) },
      { email: 'debjani.ghosh@chakraborty.in', type: 'Sick', start: addDays(today, -1), end: addDays(today, -1), status: 'Approved', reason: 'Migraine', note: 'Take rest.', created: addDays(today, -2) }
    ];

    const insertLeave = db.prepare(`
      INSERT INTO leave_requests
        (employee_id, leave_type, start_date, end_date, days, reason, status, reviewed_by, reviewed_at, review_note, created_at, half_day)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertLeavePending = db.prepare(`
      INSERT INTO leave_requests
        (employee_id, leave_type, start_date, end_date, days, reason, status, created_at, half_day)
      VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
    `);

    for (const leave of leaves) {
      const empId = employeeIds[leave.email];
      if (!empId) continue;
      const halfDay = leave.halfDay ? 1 : 0;
      let days;
      if (halfDay) {
        if (!isWorkingDay(leave.start)) continue;
        days = 0.5;
      } else {
        days = workingDaysInRange(leave.start, leave.end).length;
        if (days <= 0) continue;
      }
      const created = `${leave.created} 09:45:00`;
      if (leave.status === 'Pending') {
        insertLeavePending.run(empId, leave.type, leave.start, leave.end, days, leave.reason, `${leave.created} 10:15:00`, halfDay);
      } else {
        insertLeave.run(
          empId, leave.type, leave.start, leave.end, days, leave.reason, leave.status,
          hrUserId, `${leave.created} 11:30:00`, leave.note, created, halfDay
        );
      }
    }

    // ---------- Attendance ----------
    const approvedLeaves = db
      .prepare("SELECT employee_id, leave_type, start_date, end_date, half_day FROM leave_requests WHERE status = 'Approved'")
      .all();
    const leaveDateMap = new Map();
    for (const leave of approvedLeaves) {
      if (!leaveDateMap.has(leave.employee_id)) leaveDateMap.set(leave.employee_id, new Map());
      const dates = leave.half_day
        ? isWorkingDay(leave.start_date)
          ? [leave.start_date]
          : []
        : workingDaysInRange(leave.start_date, leave.end_date);
      for (const dateStr of dates) {
        leaveDateMap.get(leave.employee_id).set(dateStr, {
          type: leave.leave_type,
          halfDay: Boolean(leave.half_day)
        });
      }
    }

    const insertAttendance = db.prepare(`
      INSERT INTO attendance (employee_id, date, status, check_in, check_out, notes)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (employee_id, date) DO UPDATE SET
        status = excluded.status, check_in = excluded.check_in, check_out = excluded.check_out, notes = excluded.notes
    `);

    const attendanceStart = monthBounds(prevMonth).start;
    const allDates = [];
    let cursor = attendanceStart;
    while (cursor <= today) {
      allDates.push(cursor);
      cursor = addDays(cursor, 1);
    }
    const demoEmployeeId = employeeIds['priya.sen@chakraborty.in'];

    for (const emp of employeeRecords) {
      if (emp.status === 'Resigned') continue;

      for (const dateStr of allDates) {
        if (isWeeklyOff(dateStr)) continue;
        if (dateStr < emp.joining_date) continue;

        const leave = leaveDateMap.get(emp.id)?.get(dateStr);
        if (leave) {
          insertAttendance.run(
            emp.id,
            dateStr,
            leave.halfDay ? 'Half Day' : 'Leave',
            null,
            null,
            `Approved ${leave.type.toLowerCase()} leave${leave.halfDay ? ' (half day)' : ''}`
          );
          continue;
        }

        const rand = mulberry32(seedFor(`${emp.id}:${dateStr}`));
        let status;
        let checkIn = null;
        let checkOut = null;
        let notes = '';

        const roll = rand();
        if (dateStr === today) {
          status = roll < 0.86 ? 'Present' : 'WFH';
          const lateRoll = rand();
          checkIn = minutesToTime(
            9 * 60 + (lateRoll < 0.12 ? 46 + Math.floor(rand() * 24) : Math.floor(rand() * 44))
          );
          checkOut = null;
          if (status === 'WFH') notes = 'Working from home';
          if (emp.id === demoEmployeeId) checkIn = null;
        } else {
          if (roll < 0.84) status = 'Present';
          else if (roll < 0.89) status = 'WFH';
          else if (roll < 0.93) status = 'Half Day';
          else status = 'Absent';

          if (status === 'Present' || status === 'WFH') {
            const lateRoll = rand();
            checkIn = minutesToTime(
              9 * 60 + (lateRoll < 0.1 ? 46 + Math.floor(rand() * 25) : Math.floor(rand() * 44))
            );
            const outRoll = rand();
            checkOut = minutesToTime(
              outRoll < 0.2
                ? 18 * 60 + 31 + Math.floor(rand() * 55)
                : 17 * 60 + 50 + Math.floor(rand() * 39)
            );
            if (status === 'WFH') notes = 'Working from home';
          } else if (status === 'Half Day') {
            checkIn = minutesToTime(9 * 60 + 15 + Math.floor(rand() * 25));
            checkOut = minutesToTime(13 * 60 + 30 + Math.floor(rand() * 20));
            notes = 'Half day';
          } else {
            notes = 'Unplanned absence';
          }
        }

        insertAttendance.run(emp.id, dateStr, status, checkIn, checkOut, notes);
      }
    }

    // ---------- Payroll (previous two months, Paid) ----------
    const insertPayroll = db.prepare(`
      INSERT INTO payroll
        (employee_id, month, basic_salary, allowances, bonus, arrears, pf, esi, professional_tax, tds,
         other_deductions, deductions, net_pay, status, processed_at, payment_date,
         employer_eps, employer_epf, employer_edli, employer_admin, employer_esi, hra, conveyance)
      VALUES (?, ?, ?, ?, 0, 0, ?, 0, ?, 0, 0, ?, ?, 'Paid', ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `);
    for (const month of [prevPrevMonth, prevMonth]) {
      const end = monthBounds(month).end;
      for (const emp of employeeRecords) {
        if (emp.status === 'Resigned') continue;
        if (emp.joining_date > end) continue;
        const basic = emp.monthly_salary;
        const allowances = defaultAllowances(basic);
        const { hra, conveyance } = splitAllowances(allowances);
        const gross = basic + allowances;
        const pf = emp.pf_enabled ? providentFund(statutoryWages(basic), month) : 0;
        const company = emp.pf_enabled
          ? employerProvidentFund(statutoryWages(basic), month, Boolean(emp.eps_enabled))
          : { eps: 0, epf: 0, edli: 0, admin: 0 };
        const pt = emp.pt_enabled ? professionalTax(gross, month) : 0;
        const deductions = pf + pt;
        const net = round2(gross - deductions);
        insertPayroll.run(
          emp.id, month, basic, allowances, pf, pt, deductions, net, `${end} 16:30:00`, end,
          company.eps, company.epf, company.edli, company.admin, hra, conveyance
        );
      }
    }

    // ---------- Onboarding ----------
    function seedOnboarding(empId, joiningDate, doneCount) {
      const result = db
        .prepare('INSERT INTO onboardings (employee_id, status, target_date, completed_at) VALUES (?, ?, ?, ?)')
        .run(
          empId,
          doneCount >= ONBOARDING_TEMPLATE.length ? 'Completed' : doneCount > 0 ? 'In progress' : 'Not started',
          addDays(joiningDate, 14),
          doneCount >= ONBOARDING_TEMPLATE.length ? `${addDays(joiningDate, 14)} 17:00:00` : null
        );
      const onboardingId = Number(result.lastInsertRowid);
      const insertTask = db.prepare(
        'INSERT INTO onboarding_tasks (onboarding_id, title, assignee, due_date, done, done_at, position) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      ONBOARDING_TEMPLATE.forEach((task, index) => {
        const done = index < doneCount ? 1 : 0;
        const due = addDays(joiningDate, task.offset);
        insertTask.run(onboardingId, task.title, task.assignee, due, done, done ? `${due} 15:00:00` : null, index);
      });
    }

    const manas = employeeRecords.find((e) => e.email === 'manas.kundu@chakraborty.in');
    const nisha = employeeRecords.find((e) => e.email === 'nisha.paul@chakraborty.in');
    if (manas) seedOnboarding(manas.id, manas.joining_date, ONBOARDING_TEMPLATE.length);
    if (nisha) seedOnboarding(nisha.id, nisha.joining_date, 7);

    // ---------- Documents ----------
    const insertDocument = db.prepare(
      `INSERT INTO employee_documents (employee_id, category, title, file_name, mime_type, size, content, uploaded_by, uploaded_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const demoDocs = [
      {
        email: 'priya.sen@chakraborty.in',
        category: 'Offer Letter',
        title: 'Offer letter — Priya Sen',
        fileName: 'offer-letter-priya-sen.txt',
        text: 'Chakraborty Enterprise\n\nDear Priya Sen,\n\nThis is a sample offer letter placeholder for the demo database. In a live portal, the signed PDF offer letter would be stored here.\n\nRegards,\nHuman Resources'
      },
      {
        email: 'ananya.bhattacharya@chakraborty.in',
        category: 'ID Proof',
        title: 'Aadhaar (masked copy)',
        fileName: 'aadhaar-masked-ananya.txt',
        text: 'Sample identity proof placeholder for the demo database. Aadhaar number is masked in this copy.'
      }
    ];
    for (const doc of demoDocs) {
      const empId = employeeIds[doc.email];
      if (!empId) continue;
      const buffer = Buffer.from(doc.text, 'utf8');
      insertDocument.run(
        empId, doc.category, doc.title, doc.fileName, 'text/plain', buffer.length, buffer,
        hrUserId, 'Moumita Das'
      );
    }

    // ---------- Notifications ----------
    const insertNotification = db.prepare(
      'INSERT INTO notifications (user_id, title, body, type, link, read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertNotification.run(
      adminUserId,
      'Payroll marked paid',
      `${prevMonth} payroll was processed and marked paid for all employees.`,
      'payroll',
      '/payroll',
      1,
      `${addDays(today, -1)} 16:40:00`
    );
    insertNotification.run(
      hrUserId,
      'Leave requests waiting for review',
      '6 requests are pending your review.',
      'leave',
      '/leave?status=Pending',
      0,
      `${addDays(today, -1)} 10:20:00`
    );
    insertNotification.run(
      priyaUserId,
      'Payslip paid',
      `Your payslip for ${prevMonth} has been marked paid.`,
      'payroll',
      '/payroll',
      0,
      `${addDays(today, -1)} 16:35:00`
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
