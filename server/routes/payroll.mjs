import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, requireRole, isSoleActiveOwner } from '../auth.mjs';
import { bankFile, esiFile, payrollFiles, pfFile } from '../payroll-files.mjs';
import { isPayslipStale, payrollForMonth } from '../payroll-utils.mjs';
import { company, payRates } from '../settings.mjs';
import {
  PF_MINIMUM_ADMIN_CHARGE,
  defaultAllowances,
  employerProvidentFund,
  esiPeriodStart,
  esiShares,
  professionalTax,
  providentFund,
  splitAllowances,
  statutoryWages
} from '../statutory.mjs';
import {
  isMonthStr,
  monthBounds,
  monthOf,
  nowStamp,
  round2,
  str,
  todayStr
} from '../util.mjs';
import { logAudit } from '../audit.mjs';
import { managerUserIds, notifyUsers, userForEmployee } from '../notify.mjs';

const router = Router();
router.use(authRequired);

const EMPLOYER_FIELDS = ['employer_eps', 'employer_epf', 'employer_edli', 'employer_admin', 'employer_esi'];
// The account someone is paid to, as its last four digits.
const PAID_TO = "(SELECT substr(bank_account, -4) FROM employees WHERE id = payroll.employee_id)";
const STATUS_RANK = { Draft: 0, Processed: 1, Paid: 2 };

function getLock(month) {
  return db.prepare('SELECT * FROM payroll_locks WHERE month = ?').get(month) ?? null;
}

function assertUnlocked(month, res) {
  const lock = getLock(month);
  if (lock?.locked) {
    res.status(409).json({ error: `Payroll for ${month} is locked. Unlock it before making changes.` });
    return false;
  }
  return true;
}

function portalUserForEmployee(employeeId) {
  return db.prepare('SELECT role FROM users WHERE employee_id = ?').get(employeeId) ?? null;
}

/**
 * Owner decision Q1: nobody edits their own payslip, and payslips for HR/administrators can
 * only be changed (or deleted) by a company owner.
 */
function canChangePayslip(req, res, employeeId, action = 'edit') {
  if (req.user.employeeId != null && req.user.employeeId === employeeId && !isSoleActiveOwner(req.user)) {
    res.status(403).json({ error: `You cannot ${action} your own payslip.` });
    return false;
  }
  const target = portalUserForEmployee(employeeId);
  if (target && ['admin', 'hr'].includes(target.role) && !req.user.isOwner) {
    res.status(403).json({
      error: `Payslips for HR and administrators can only be ${action === 'delete' ? 'deleted' : 'changed'} by a company owner.`
    });
    return false;
  }
  return true;
}

/** N8: whether this caller may mark a payslip paid. `row` needs employee_id and portal_role. */
function mayPay(user, row) {
  if (user.employeeId != null && row.employee_id === user.employeeId && !isSoleActiveOwner(user)) return false;
  return user.isOwner || !['admin', 'hr'].includes(row.portal_role);
}

/** Default amounts for a payslip, from its calculated basic pay. A bonus counts for professional tax only. */
function defaultAmounts(pay, month, bonus = 0) {
  const { employee, basic_salary: basic, monthly_salary: salary } = pay;
  const rates = payRates(month);
  const allowances = defaultAllowances(basic, rates);
  const wages = statutoryWages(basic);
  const esi = employee.esi_enabled
    ? esiShares({
        wages,
        fullWages: statutoryWages(salary),
        paidDays: pay.employed_days - pay.unpaid_days,
        covered: contributedThisEsiPeriod(employee.id, month)
      })
    : { employee: 0, employer: 0 };
  const company = employee.pf_enabled
    ? employerProvidentFund(wages, month, Boolean(employee.eps_enabled))
    : { eps: 0, epf: 0, edli: 0, admin: 0 };
  return {
    allowances,
    ...splitAllowances(allowances, rates),
    pf: employee.pf_enabled ? providentFund(wages, month) : 0,
    esi: esi.employee,
    pt: employee.pt_enabled ? professionalTax(basic + allowances + bonus, month) : 0,
    // In the order of the employer_* columns: EPS, EPF, EDLI, administration charges, ESI.
    employer: [company.eps, company.epf, company.edli, company.admin, esi.employer]
  };
}

/** Whether an earlier payslip in the same ESI contribution period has ESI on it. */
function contributedThisEsiPeriod(employeeId, month) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 AS x FROM payroll
         WHERE employee_id = ? AND month >= ? AND month < ? AND (esi > 0 OR employer_esi > 0) LIMIT 1`
      )
      .get(employeeId, esiPeriodStart(month), month)
  );
}

/** What the company has to deposit for the month: staff deductions plus its own share. */
function depositsFor(rows, totals) {
  const members = rows.filter((row) => row.pf > 0 || row.employer_epf > 0).length;
  // EPFO takes whole rupees per account, and at least 500 for administration in a month with members.
  const edli = Math.round(totals.employer_edli);
  const admin = members > 0 ? Math.max(PF_MINIMUM_ADMIN_CHARGE, Math.round(totals.employer_admin)) : 0;
  return {
    pf: {
      members,
      employee: totals.pf,
      eps: totals.employer_eps,
      epf: totals.employer_epf,
      edli,
      admin,
      total: round2(totals.pf + totals.employer_eps + totals.employer_epf + edli + admin)
    },
    esi: { employee: totals.esi, employer: totals.employer_esi, total: round2(totals.esi + totals.employer_esi) },
    professional_tax: totals.professional_tax,
    // Payslips made before the employer's share was recorded.
    incomplete: rows.filter((row) => row.employer_epf === null).length
  };
}

router.get('/', requireRole('admin', 'hr'), (req, res) => {
  const month = isMonthStr(req.query.month) ? req.query.month : monthOf(todayStr());
  const rows = db
    .prepare(
      `SELECT p.*, e.first_name, e.last_name, e.employee_code, e.designation, e.photo IS NOT NULL AS has_photo,
              e.pan, e.uan, e.esi_number,
              d.name AS department_name, d.code AS department_code,
              (SELECT u.role FROM users u WHERE u.employee_id = p.employee_id LIMIT 1) AS portal_role
       FROM payroll p JOIN employees e ON e.id = p.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       WHERE p.month = ? ORDER BY d.name, e.first_name, e.last_name`
    )
    .all(month);

  const totals = rows.reduce(
    (acc, row) => {
      acc.basic = round2(acc.basic + Number(row.basic_salary));
      acc.allowances = round2(acc.allowances + Number(row.allowances));
      acc.hra = round2(acc.hra + Number(row.hra));
      acc.conveyance = round2(acc.conveyance + Number(row.conveyance));
      acc.bonus = round2(acc.bonus + Number(row.bonus));
      acc.arrears = round2(acc.arrears + Number(row.arrears));
      acc.pf = round2(acc.pf + Number(row.pf));
      acc.esi = round2(acc.esi + Number(row.esi));
      acc.professional_tax = round2(acc.professional_tax + Number(row.professional_tax));
      acc.tds = round2(acc.tds + Number(row.tds));
      for (const field of EMPLOYER_FIELDS) acc[field] = round2(acc[field] + Number(row[field]));
      acc.other_deductions = round2(acc.other_deductions + Number(row.other_deductions));
      acc.deductions = round2(acc.deductions + Number(row.deductions));
      acc.net = round2(acc.net + Number(row.net_pay));
      if (row.status === 'Paid') acc.paid += 1;
      if (row.status === 'Processed') acc.processed += 1;
      if (row.status === 'Draft') acc.draft += 1;
      return acc;
    },
    {
      basic: 0,
      allowances: 0,
      hra: 0,
      conveyance: 0,
      bonus: 0,
      arrears: 0,
      pf: 0,
      esi: 0,
      professional_tax: 0,
      tds: 0,
      ...Object.fromEntries(EMPLOYER_FIELDS.map((field) => [field, 0])),
      other_deductions: 0,
      deductions: 0,
      net: 0,
      paid: 0,
      processed: 0,
      draft: 0
    }
  );

  const pay = payrollForMonth(month);
  for (const row of rows) row.stale = isPayslipStale(row, pay.get(row.employee_id));
  const generated = new Set(rows.map((row) => row.employee_id));
  const lock = getLock(month);

  res.json({
    month,
    company: company(),
    rows,
    totals,
    deposits: depositsFor(rows, totals),
    activeEmployees: pay.size,
    missing: [...pay.keys()].filter((id) => !generated.has(id)).length,
    locked: Boolean(lock?.locked),
    lock: lock?.locked ? { at: lock.locked_at, by: lock.locked_by } : null
  });
});

/** What generating this month would do, and past working days nobody has marked (Q4). */
router.get('/preview', requireRole('admin', 'hr'), (req, res) => {
  const month = str(req.query.month);
  if (!isMonthStr(month)) return res.status(400).json({ error: 'Choose a valid payroll month (YYYY-MM).' });
  const generated = new Set(
    db.prepare('SELECT employee_id FROM payroll WHERE month = ?').all(month).map((row) => row.employee_id)
  );
  const pending = [...payrollForMonth(month).values()].filter((pay) => !generated.has(pay.employee.id));
  res.json({
    month,
    toGenerate: pending.length,
    monthComplete: monthBounds(month).end < todayStr(),
    unmarked: pending
      .filter((pay) => pay.unmarked_days > 0)
      .map((pay) => ({
        employee_id: pay.employee.id,
        name: `${pay.employee.first_name} ${pay.employee.last_name}`,
        employee_code: pay.employee.employee_code,
        days: pay.unmarked_days
      }))
  });
});

// Q6: staff see their payslips only once they are processed.
router.get('/mine', (req, res) => {
  if (!req.user.employeeId) return res.json({ items: [] });
  const items = db
    .prepare("SELECT * FROM payroll WHERE employee_id = ? AND status != 'Draft' ORDER BY month DESC")
    .all(req.user.employeeId);
  const person = db
    .prepare('SELECT pan, uan, esi_number FROM employees WHERE id = ?')
    .get(req.user.employeeId);
  res.json({ items, person, company: company() });
});

// ---------- Files for the bank, EPFO and ESIC ----------

router.get('/files', requireRole('admin', 'hr'), (req, res) => {
  const month = str(req.query.month);
  if (!isMonthStr(month)) return res.status(400).json({ error: 'Choose a valid payroll month (YYYY-MM).' });
  const files = payrollFiles(month, (row) => mayPay(req.user, row));
  for (const kind of Object.keys(FILES)) delete files[kind].rows;
  res.json(files);
});

const FILES = { bank: bankFile, pf: pfFile, esi: esiFile };
const FILE_LABELS = { bank: 'bank payment', pf: 'PF return', esi: 'ESI contribution' };

router.get('/files/:kind', requireRole('admin', 'hr'), (req, res) => {
  const { kind } = req.params;
  const month = str(req.query.month);
  if (!Object.hasOwn(FILES, kind)) return res.status(404).json({ error: 'File not found.' });
  if (!isMonthStr(month)) return res.status(400).json({ error: 'Choose a valid payroll month (YYYY-MM).' });
  const summary = payrollFiles(month, (row) => mayPay(req.user, row))[kind];
  if (summary.blocked) return res.status(409).json({ error: summary.blocked });
  if (summary.count === 0) return res.status(409).json({ error: 'There is nobody to put in this file.' });
  const { name, type, text } = FILES[kind](month, summary.rows);
  logAudit(req, `downloaded ${FILE_LABELS[kind]} file`, 'Payroll', month, `${summary.count} people · total ${summary.total}`);
  res.setHeader('Content-Type', `${type}; charset=utf-8`);
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(text);
});

router.post('/generate', requireRole('admin', 'hr'), (req, res) => {
  const body = req.body ?? {};
  const month = str(body.month);
  if (!isMonthStr(month)) return res.status(400).json({ error: 'Choose a valid payroll month (YYYY-MM).' });
  if (!assertUnlocked(month, res)) return;

  const employees = [...payrollForMonth(month).values()];

  const insert = db.prepare(
    `INSERT OR IGNORE INTO payroll
      (employee_id, month, basic_salary, allowances, bonus, arrears, pf, esi, professional_tax,
       tds, other_deductions, deductions, net_pay, status,
       monthly_salary, month_days, employed_days, unpaid_days, unpaid_amount,
       employer_eps, employer_epf, employer_edli, employer_admin, employer_esi, hra, conveyance)
     VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?, 0, 0, ?, ?, 'Draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  let created = 0;
  db.exec('BEGIN');
  try {
    for (const pay of employees) {
      const basic = pay.basic_salary;
      const { allowances, hra, conveyance, pf, esi, pt, employer } = defaultAmounts(pay, month);
      const deductions = round2(pf + esi + pt);
      const net = round2(basic + allowances - deductions);
      const result = insert.run(
        pay.employee.id, month, basic, allowances, pf, esi, pt, deductions, net,
        pay.monthly_salary, pay.month_days, pay.employed_days, pay.unpaid_days, pay.unpaid_amount,
        ...employer, hra, conveyance
      );
      created += Number(result.changes);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  logAudit(req, 'generated payroll', 'Payroll', month, `${created} draft payslip(s) generated for ${month}`);
  res.json({
    month,
    created,
    skipped: employees.length - created,
    message:
      created > 0
        ? `Generated ${created} payslip${created === 1 ? '' : 's'} for ${month}${employees.length - created > 0 ? `, ${employees.length - created} already existed` : ''}.`
        : `Everyone employed in ${month} already has a payslip.`
  });
});

router.post('/lock', requireRole('admin', 'hr'), (req, res) => {
  const month = str(req.body?.month);
  if (!isMonthStr(month)) return res.status(400).json({ error: 'Choose a valid payroll month (YYYY-MM).' });
  db.prepare(
    `INSERT INTO payroll_locks (month, locked, locked_at, locked_by) VALUES (?, 1, ?, ?)
     ON CONFLICT (month) DO UPDATE SET locked = 1, locked_at = excluded.locked_at, locked_by = excluded.locked_by`
  ).run(month, nowStamp(), req.user.name);
  logAudit(req, 'locked payroll', 'Payroll', month, `${month} locked by ${req.user.name}`);
  res.json({ month, locked: true });
});

router.post('/unlock', requireRole('admin'), (req, res) => {
  const month = str(req.body?.month);
  if (!isMonthStr(month)) return res.status(400).json({ error: 'Choose a valid payroll month (YYYY-MM).' });
  db.prepare('UPDATE payroll_locks SET locked = 0, locked_at = ?, locked_by = ? WHERE month = ?').run(
    nowStamp(),
    req.user.name,
    month
  );
  logAudit(req, 'unlocked payroll', 'Payroll', month, `${month} unlocked by ${req.user.name}`);
  res.json({ month, locked: false });
});

router.post('/mark-paid', requireRole('admin', 'hr'), (req, res) => {
  const month = str(req.body?.month);
  if (!isMonthStr(month)) return res.status(400).json({ error: 'Choose a valid payroll month (YYYY-MM).' });
  if (!assertUnlocked(month, res)) return;

  const processed = db
    .prepare(
      `SELECT p.id, p.employee_id, e.first_name, e.last_name,
              (SELECT u.role FROM users u WHERE u.employee_id = p.employee_id LIMIT 1) AS portal_role
       FROM payroll p JOIN employees e ON e.id = p.employee_id
       WHERE p.month = ? AND p.status = 'Processed'`
    )
    .all(month);
  const drafts = db
    .prepare("SELECT COUNT(*) AS c FROM payroll WHERE month = ? AND status = 'Draft'")
    .get(month).c;

  if (processed.length === 0) {
    return res.json({
      month,
      updated: 0,
      skipped: 0,
      message:
        drafts > 0
          ? `No processed payslips to mark paid. Mark ${drafts} draft payslip${drafts === 1 ? '' : 's'} as processed first.`
          : `No payslips found for ${month}.`
    });
  }

  // N8: pay the payslips this caller may pay; skip the rest (own payslip, and HR/administrator
  // payslips unless a company owner) and report how many were skipped.
  const permitted = processed.filter((row) => mayPay(req.user, row));
  const skipped = processed.length - permitted.length;

  if (permitted.length === 0) {
    return res.json({
      month,
      updated: 0,
      skipped,
      drafts,
      message: `Skipped ${skipped} processed payslip${skipped === 1 ? '' : 's'} you are not allowed to mark paid (your own payslip, or HR/administrator payslips which need a company owner).`
    });
  }

  const today = todayStr();
  const update = db.prepare(
    `UPDATE payroll SET status = 'Paid', payment_date = ?, processed_at = COALESCE(processed_at, ?), paid_to = ${PAID_TO}
     WHERE id = ?`
  );
  db.exec('BEGIN');
  try {
    for (const row of permitted) update.run(today, nowStamp(), row.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  for (const row of permitted) {
    const userId = userForEmployee(row.employee_id);
    if (userId) {
      notifyUsers([userId], {
        title: 'Payslip paid',
        body: `Your payslip for ${month} has been marked paid.`,
        type: 'payroll',
        link: '/payroll'
      });
    }
  }

  logAudit(
    req,
    'marked payslips paid',
    'Payroll',
    month,
    `${permitted.length} payslip(s) marked paid for ${month}${skipped ? ` (${skipped} skipped)` : ''}`
  );
  res.json({
    month,
    updated: permitted.length,
    skipped,
    drafts,
    message: `Marked ${permitted.length} processed payslip${permitted.length === 1 ? '' : 's'} as paid${drafts > 0 ? ` (${drafts} draft${drafts === 1 ? '' : 's'} still pending processing)` : ''}.${skipped > 0 ? ` Skipped ${skipped} payslip${skipped === 1 ? '' : 's'} you are not allowed to mark paid.` : ''}`
  });
});

router.patch('/:id', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const body = req.body ?? {};
  const row = db.prepare('SELECT * FROM payroll WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Payslip not found.' });
  if (!canChangePayslip(req, res, row.employee_id, 'edit')) return;
  if (!assertUnlocked(row.month, res)) return;
  if (row.status === 'Paid') {
    return res.status(409).json({ error: 'Paid payslips are locked and cannot be edited.' });
  }

  const numericFields = [
    'allowances', 'hra', 'conveyance', 'bonus', 'arrears', 'pf', 'esi', 'professional_tax', 'tds', 'other_deductions', ...EMPLOYER_FIELDS
  ];
  const values = {
    allowances: Number(row.allowances),
    hra: Number(row.hra),
    conveyance: Number(row.conveyance),
    bonus: Number(row.bonus),
    arrears: Number(row.arrears),
    pf: Number(row.pf),
    esi: Number(row.esi),
    professional_tax: Number(row.professional_tax),
    tds: Number(row.tds),
    other_deductions: Number(row.other_deductions),
    ...Object.fromEntries(EMPLOYER_FIELDS.map((field) => [field, row[field]]))
  };
  for (const field of numericFields) {
    if (body[field] !== undefined) {
      const num = Number(body[field]);
      if (!Number.isFinite(num) || num < 0) {
        return res.status(400).json({ error: `${field.replaceAll('_', ' ')} must be a number of 0 or more.` });
      }
      values[field] = round2(num);
    }
  }

  // Allowances is always the sum of its two parts. A total sent on its own is split the default way.
  if (body.hra !== undefined || body.conveyance !== undefined) {
    const total = round2(values.hra + values.conveyance);
    if (body.allowances !== undefined && values.allowances !== total) {
      return res.status(400).json({ error: 'Allowances must equal HRA plus conveyance.' });
    }
    values.allowances = total;
  } else if (body.allowances !== undefined) {
    Object.assign(values, splitAllowances(values.allowances, payRates(row.month)));
  }

  let status = row.status;
  if (body.status !== undefined) {
    const nextStatus = str(body.status);
    if (!Object.hasOwn(STATUS_RANK, nextStatus)) return res.status(400).json({ error: 'Payslip status is invalid.' });
    if (STATUS_RANK[nextStatus] < STATUS_RANK[row.status]) {
      return res.status(400).json({ error: 'Payslip status cannot move backwards.' });
    }
    status = nextStatus;
  }

  const notes = body.notes !== undefined ? str(body.notes).slice(0, 500) : row.notes;
  const deductions = round2(
    values.pf + values.esi + values.professional_tax + values.tds + values.other_deductions
  );
  const netPay = round2(Number(row.basic_salary) + values.allowances + values.bonus + values.arrears - deductions);
  if (netPay < 0) return res.status(400).json({ error: 'Net pay cannot be negative.' });

  const statusChanged = status !== row.status;
  const processedAt = status !== 'Draft' ? row.processed_at || nowStamp() : row.processed_at;
  const paymentDate = status === 'Paid' ? row.payment_date || todayStr() : row.payment_date;

  db.prepare(
    `UPDATE payroll SET
       allowances = ?, hra = ?, conveyance = ?, bonus = ?, arrears = ?, pf = ?, esi = ?, professional_tax = ?, tds = ?,
       other_deductions = ?, deductions = ?, net_pay = ?, status = ?, notes = ?,
       processed_at = ?, payment_date = ?, paid_to = ${status === 'Paid' ? PAID_TO : 'paid_to'},
       ${EMPLOYER_FIELDS.map((field) => `${field} = ?`).join(', ')}
     WHERE id = ?`
  ).run(
    values.allowances,
    values.hra,
    values.conveyance,
    values.bonus,
    values.arrears,
    values.pf,
    values.esi,
    values.professional_tax,
    values.tds,
    values.other_deductions,
    deductions,
    netPay,
    status,
    notes,
    processedAt,
    paymentDate,
    ...EMPLOYER_FIELDS.map((field) => values[field]),
    id
  );

  const employee = db.prepare('SELECT first_name, last_name FROM employees WHERE id = ?').get(row.employee_id);
  logAudit(
    req,
    'updated payslip',
    'Payroll',
    id,
    `${employee.first_name} ${employee.last_name} · ${row.month}${statusChanged ? ` · status ${row.status} → ${status}` : ' · amounts adjusted'}`
  );

  if (statusChanged && (status === 'Processed' || status === 'Paid')) {
    const userId = userForEmployee(row.employee_id);
    if (userId) {
      notifyUsers([userId], {
        title: `Payslip ${status.toLowerCase()}`,
        body: `Your payslip for ${row.month} is now ${status}.`,
        type: 'payroll',
        link: '/payroll'
      });
    }
  }

  const updated = db.prepare('SELECT * FROM payroll WHERE id = ?').get(id);
  res.json({ item: updated });
});

/**
 * Brings an unpaid payslip up to date with the current salary, dates, leave and attendance.
 * Allowances, PF, ESI and professional tax return to their defaults; other amounts are kept.
 */
router.post('/:id/recalculate', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM payroll WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Payslip not found.' });
  if (!canChangePayslip(req, res, row.employee_id, 'edit')) return;
  if (!assertUnlocked(row.month, res)) return;
  if (row.status === 'Paid') {
    return res.status(409).json({ error: 'Paid payslips are locked and cannot be edited.' });
  }
  const pay = payrollForMonth(row.month, row.employee_id).get(row.employee_id);
  if (!pay) {
    return res.status(409).json({ error: `This employee was not employed in ${row.month}, so there is nothing to pay.` });
  }

  const { allowances, hra, conveyance, pf, esi, pt, employer } = defaultAmounts(pay, row.month, Number(row.bonus));
  const deductions = round2(pf + esi + pt + Number(row.tds) + Number(row.other_deductions));
  const net = round2(pay.basic_salary + allowances + Number(row.bonus) + Number(row.arrears) - deductions);
  if (net < 0) {
    return res.status(400).json({ error: 'Net pay would be negative. Reduce TDS or other deductions first.' });
  }
  db.prepare(
    `UPDATE payroll SET basic_salary = ?, allowances = ?, hra = ?, conveyance = ?, pf = ?, esi = ?, professional_tax = ?, deductions = ?,
       net_pay = ?, monthly_salary = ?, month_days = ?, employed_days = ?, unpaid_days = ?, unpaid_amount = ?,
       ${EMPLOYER_FIELDS.map((field) => `${field} = ?`).join(', ')}
     WHERE id = ?`
  ).run(
    pay.basic_salary, allowances, hra, conveyance, pf, esi, pt, deductions, net,
    pay.monthly_salary, pay.month_days, pay.employed_days, pay.unpaid_days, pay.unpaid_amount, ...employer, id
  );
  logAudit(
    req,
    'recalculated payslip',
    'Payroll',
    id,
    `${pay.employee.first_name} ${pay.employee.last_name} · ${row.month} · net ${row.net_pay} → ${net}`
  );
  res.json({ item: db.prepare('SELECT * FROM payroll WHERE id = ?').get(id) });
});

router.delete('/:id', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM payroll WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Payslip not found.' });
  if (!canChangePayslip(req, res, row.employee_id, 'delete')) return;
  if (!assertUnlocked(row.month, res)) return;
  if (row.status !== 'Draft') {
    return res.status(409).json({ error: 'Only draft payslips can be deleted.' });
  }
  db.prepare('DELETE FROM payroll WHERE id = ?').run(id);
  logAudit(req, 'deleted draft payslip', 'Payroll', id, `Employee #${row.employee_id} · ${row.month}`);
  res.json({ message: 'Draft payslip deleted.' });
});

export default router;
