import { db } from './db.mjs';
import { isPayslipStale, payrollForMonth } from './payroll-utils.mjs';
import { pfWages, providentFund, statutoryWages } from './statutory.mjs';
import { monthBounds, round2 } from './util.mjs';

/**
 * Files for paying salaries and filing the month's PF and ESI returns. The formats are described, with
 * sources, in docs/accounting-rules.md. Nothing here pays or files anything.
 */

const fullName = (row) => `${row.first_name} ${row.last_name}`;
/** Banks and EPFO refuse accents and punctuation in names. */
const plainName = (row) =>
  fullName(row).normalize('NFKD').replace(/[^A-Za-z. ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const namesOf = (rows) => {
  const shown = rows.slice(0, 5).map(fullName).join(', ');
  return rows.length > 5 ? `${shown} and ${rows.length - 5} more` : shown;
};
const sum = (rows, amount) => round2(rows.reduce((total, row) => total + amount(row), 0));

const pfTotal = (row) => Number(row.pf) + Number(row.employer_eps) + Number(row.employer_epf);
const esiTotal = (row) => Number(row.esi) + Number(row.employer_esi);

/**
 * What each file would hold for a month: who is in it, who is left out and why, and anything that stops
 * it being made. `mayPay` says whether the caller may pay a row; the bank file has the same people as
 * the Mark paid button.
 */
export function payrollFiles(month, mayPay) {
  const pay = payrollForMonth(month);
  const rows = db
    .prepare(
      `SELECT p.*, e.first_name, e.last_name, e.employee_code, e.bank_account, e.bank_ifsc, e.uan, e.esi_number, e.esi_enabled,
              (SELECT u.role FROM users u WHERE u.employee_id = p.employee_id LIMIT 1) AS portal_role
       FROM payroll p JOIN employees e ON e.id = p.employee_id
       WHERE p.month = ? ORDER BY e.employee_code`
    )
    .all(month);
  const stale = rows.filter((row) => isPayslipStale(row, pay.get(row.employee_id)));
  const without = (list, field, reason) =>
    list.filter((row) => !row[field]).map((row) => ({ employee_id: row.employee_id, name: fullName(row), reason }));

  // Bank: only what is still to be paid, so the same salary is not sent twice.
  const processed = rows.filter((row) => row.status === 'Processed' && Number(row.net_pay) > 0);
  const payable = processed.filter(mayPay);
  const outdated = payable.filter((row) => stale.includes(row));
  const bankRows = payable.filter((row) => row.bank_account);
  const bank = {
    rows: bankRows,
    count: bankRows.length,
    total: sum(bankRows, (row) => Number(row.net_pay)),
    leftOut: without(payable, 'bank_account', 'No bank account saved'),
    notes: [
      ...(processed.length > payable.length ? [`${processed.length - payable.length} left out: only a company owner, or another owner, can pay them.`] : []),
      ...(rows.some((row) => row.status === 'Draft') ? ['Draft payslips are left out. Mark them processed first.'] : [])
    ],
    blocked: outdated.length ? `Recalculate the payslips that are out of date first: ${namesOf(outdated)}.` : null
  };

  // Returns cover the whole month, so every payslip has to be final.
  const generated = new Set(rows.map((row) => row.employee_id));
  const missing = [...pay.values()].filter((item) => !generated.has(item.employee.id)).map((item) => item.employee);
  const drafts = rows.filter((row) => row.status === 'Draft');
  let unfinished = null;
  if (rows.length === 0) unfinished = 'Generate payroll for this month first.';
  else if (missing.length) unfinished = `Generate the missing payslips first: ${namesOf(missing)}.`;
  else if (drafts.length) unfinished = `Mark the draft payslips processed first: ${namesOf(drafts)}.`;
  else if (stale.length) unfinished = `Recalculate the payslips that are out of date first: ${namesOf(stale)}.`;

  const members = rows.filter((row) => row.pf > 0 || row.employer_epf > 0);
  const pfRows = members.filter((row) => row.uan);
  // EPFO works the shares out from the wages again and refuses a line that does not match.
  const edited = pfRows.filter((row) => {
    const share = providentFund(statutoryWages(row.basic_salary), month);
    return Number(row.pf) !== share || Number(row.employer_eps) + Number(row.employer_epf) !== share;
  });
  const pf = {
    rows: pfRows,
    count: pfRows.length,
    total: sum(pfRows, pfTotal),
    leftOut: without(members, 'uan', 'No UAN saved'),
    notes: edited.length ? [`PF was changed by hand or is from older payslips, so EPFO may refuse these lines: ${namesOf(edited)}.`] : [],
    blocked: unfinished
  };

  const insured = rows.filter((row) => row.esi > 0 || row.employer_esi > 0);
  const esiRows = insured.filter((row) => row.esi_number);
  const unpaid = rows.filter((row) => row.esi_enabled && Number(row.basic_salary) === 0);
  const esi = {
    rows: esiRows,
    count: esiRows.length,
    total: sum(esiRows, esiTotal),
    leftOut: without(insured, 'esi_number', 'No ESI number saved'),
    notes: unpaid.length ? [`No wages this month, so enter 0 days and the reason on the ESIC site: ${namesOf(unpaid)}.`] : [],
    blocked: unfinished
  };
  return { month, bank, pf, esi };
}

const csv = (rows) => rows.map((row) => row.join(',')).join('\r\n') + '\r\n';

export function bankFile(month, rows) {
  const label = new Date(`${month}-01T00:00:00Z`)
    .toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
    .toUpperCase();
  return {
    name: `salary-payment-${month}.csv`,
    type: 'text/csv',
    text: csv([
      ['Beneficiary name', 'Account number', 'IFSC', 'Amount', 'Payment type', 'Remarks'],
      ...rows.map((row) => [plainName(row), row.bank_account, row.bank_ifsc, Number(row.net_pay).toFixed(2), 'NEFT', `SALARY ${label}`])
    ])
  };
}

/** EPFO's electronic return (ECR 2.0): one line for each member, 11 values, no headings. */
export function pfFile(month, rows) {
  const lines = rows.map((row) => {
    const gross = Number(row.basic_salary) + Number(row.allowances) + Number(row.bonus) + Number(row.arrears);
    const wages = pfWages(statutoryWages(Number(row.basic_salary)), month);
    return [
      row.uan,
      plainName(row),
      Math.round(gross),
      Math.round(wages),
      row.employer_eps > 0 ? Math.round(wages) : 0,
      Math.round(wages),
      Math.round(row.pf),
      Math.round(row.employer_eps),
      Math.round(row.employer_epf),
      // Days without wages, whole days only: a half day worked still has a contribution.
      Math.floor(row.unpaid_days ?? 0),
      0
    ].join('#~#');
  });
  return { name: `pf-ecr-${month}.txt`, type: 'text/plain', text: lines.join('\r\n') + '\r\n' };
}

/** The columns of ESIC's monthly contribution sheet, to paste into the template from its site. */
export function esiFile(month, rows) {
  const { daysInMonth } = monthBounds(month);
  return {
    name: `esi-contribution-${month}.csv`,
    type: 'text/csv',
    text: csv([
      ['IP Number', 'IP Name', 'No of Days for which wages paid/payable during the month', 'Total Monthly Wages', 'Reason Code for Zero workings days', 'Last Working Day'],
      ...rows.map((row) => [
        row.esi_number,
        plainName(row),
        // ESIC rounds part days up.
        Math.ceil(row.employed_days === null ? daysInMonth : row.employed_days - row.unpaid_days),
        Math.round(statutoryWages(Number(row.basic_salary))),
        '',
        ''
      ])
    ])
  };
}
