/**
 * Employee statutory deductions (owner decision Q5, answered 30 December 2026).
 * No database access, so tests can call these directly.
 *
 * Not handled here: the employer's shares, the 25,000 ESI limit for persons with disabilities, and
 * ESI continuing to the end of a contribution period after a raise. HR enters those by hand.
 */

// West Bengal professional tax on the month's gross: [gross up to, tax]. Newest schedule first.
// From 1 October 2026: Notification 1607-F.T. dated 16 September 2026.
const PROFESSIONAL_TAX = [
  { from: '2026-10', slabs: [[20000, 0], [30000, 100], [50000, 140], [100000, 170], [Infinity, 208]] },
  { from: '', slabs: [[10000, 0], [15000, 110], [25000, 130], [40000, 150], [Infinity, 200]] }
];

// Provident fund wage limit (Q11). S.O. 5109(E) raised it on 17 September 2026; the portal applies it
// from October, so HR works out the split month of September 2026 by hand.
const PF_WAGE_LIMITS = [
  { from: '2026-10', limit: 25000 },
  { from: '', limit: 15000 }
];
const PF_RATE = 0.12;

const ESI_WAGE_LIMIT = 21000;
const ESI_LOW_DAILY_WAGE = 176;

/** The entry in force for a payroll month (YYYY-MM); lists are newest first. */
const inForce = (list, month) => list.find((entry) => month >= entry.from);

export function professionalTax(gross, month) {
  const { slabs } = inForce(PROFESSIONAL_TAX, month);
  return slabs.find(([upTo]) => gross <= upTo)[1];
}

export function providentFund(basic, month) {
  return Math.round(Math.min(basic, inForce(PF_WAGE_LIMITS, month).limit) * PF_RATE);
}

/**
 * Employee share: 0.75% of the pay earned, rounded up to the next rupee. The limit is checked on
 * the full month's gross, so unpaid days never bring someone into ESI. Bonus counts for neither.
 */
export function employeeEsi({ gross, fullGross, paidDays }) {
  if (fullGross > ESI_WAGE_LIMIT || gross <= ESI_LOW_DAILY_WAGE * paidDays) return 0;
  // Whole paise first: gross * 0.0075 can land just above a whole rupee and round up wrongly.
  return Math.ceil((Math.round(gross * 100) * 75) / 1_000_000);
}
