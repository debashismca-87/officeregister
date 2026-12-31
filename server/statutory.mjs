/**
 * Provident fund, ESI and professional tax (owner decisions Q5, Q11 and Q12).
 * No database access, so tests can call these directly. Sources are in docs/accounting-rules.md.
 *
 * Not handled here, so HR enters them by hand: the split month of September 2026, the 25,000 ESI
 * limit for persons with disabilities, arrears and statutory overtime.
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
export const PF_MINIMUM_ADMIN_CHARGE = 500;

const ESI_WAGE_LIMIT = 21000;
const ESI_LOW_DAILY_WAGE = 176;

/** Allowances as a percentage of basic (Q13), unless a company owner has set others. */
const DEFAULT_RATES = { hra: 8, conveyance: 2 };

const paise = (amount) => Math.round(amount * 100) / 100;

/** The entry in force for a payroll month (YYYY-MM); lists are newest first. */
const inForce = (list, month) => list.find((entry) => month >= entry.from);

export const defaultAllowances = (basic, { hra, conveyance } = DEFAULT_RATES) =>
  Math.round(paise((basic * (hra + conveyance)) / 100));

/** Splits an allowance into HRA and conveyance. The two always add up to it. */
export function splitAllowances(total, rates = DEFAULT_RATES) {
  const share = rates.hra + rates.conveyance;
  const hra = share === 0 ? total : Math.min(total, Math.round(paise((total * rates.hra) / share)));
  return { hra, conveyance: paise(total - hra) };
}

/**
 * Wages for PF and ESI under section 2(88) of the Code on Social Security, 2020 (Q12). The owner
 * confirmed that the portal's allowance is HRA or conveyance, which that section leaves out. If a
 * company pays more allowance than basic, the law adds part of it back: HR enters that by hand.
 */
export const statutoryWages = (basic) => basic;

export function professionalTax(gross, month) {
  const { slabs } = inForce(PROFESSIONAL_TAX, month);
  return slabs.find(([upTo]) => gross <= upTo)[1];
}

/** The part of someone's wages that provident fund is worked out on. */
export const pfWages = (wages, month) => Math.min(wages, inForce(PF_WAGE_LIMITS, month).limit);

/** Employee's provident fund share. */
export function providentFund(wages, month) {
  return Math.round(pfWages(wages, month) * PF_RATE);
}

/**
 * Employer's side of provident fund: a matching 12%, of which 8.33% goes to pension (EPS) for
 * pension members, plus 0.5% insurance (EDLI) and 0.5% administration charges.
 */
export function employerProvidentFund(wages, month, pensionMember) {
  const base = pfWages(wages, month);
  const eps = pensionMember ? Math.round((base * 833) / 10000) : 0;
  return { eps, epf: providentFund(wages, month) - eps, edli: paise(base * 0.005), admin: paise(base * 0.005) };
}

/** Pension membership needs wages within the current limit on joining, or on 17 September 2026. */
export function pensionEligible(monthlySalary) {
  return statutoryWages(monthlySalary) <= PF_WAGE_LIMITS[0].limit;
}

// Whole paise first: wages * 0.0075 can land just above a whole rupee and round up wrongly.
const roundedUp = (wages, basisPoints) => Math.ceil((Math.round(wages * 100) * basisPoints) / 1_000_000);

/**
 * ESI shares: 0.75% and 3.25% of the wages earned, each rounded up to the next rupee. The limit is
 * checked on the full month's wages, so unpaid days never bring someone in. `covered` means they
 * already contributed in this contribution period, so they stay in until it ends, on all their wages.
 */
export function esiShares({ wages, fullWages, paidDays, covered = false }) {
  if (fullWages > ESI_WAGE_LIMIT && !covered) return { employee: 0, employer: 0 };
  return {
    employee: wages <= ESI_LOW_DAILY_WAGE * paidDays ? 0 : roundedUp(wages, 75),
    employer: roundedUp(wages, 325)
  };
}

/** First month of the ESI contribution period (April to September, October to March). */
export function esiPeriodStart(month) {
  const [year, number] = month.split('-').map(Number);
  if (number >= 10) return `${year}-10`;
  return number >= 4 ? `${year}-04` : `${year - 1}-10`;
}
