// Statutory amounts (Q5, Q11, Q12): slab edges, rounding, limits and the October 2026 change.
import {
  employerProvidentFund,
  esiPeriodStart,
  esiShares,
  pensionEligible,
  professionalTax,
  providentFund,
  splitAllowances,
  statutoryWages
} from '../server/statutory.mjs';

let checks = 0;
let failures = 0;
function same(name, actual, expected) {
  checks += 1;
  if (actual === expected) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name} — got ${actual}, expected ${expected}`);
  }
}

for (const [gross, tax] of [
  [0, 0], [20000, 0], [20001, 100], [30000, 100], [30001, 140], [50000, 140],
  [50001, 170], [100000, 170], [100001, 208]
]) {
  same(`professional tax on ${gross} from October 2026`, professionalTax(gross, '2026-10'), tax);
}
for (const [gross, tax] of [
  [10000, 0], [10001, 110], [15001, 130], [25000, 130], [25001, 150], [40000, 150], [40001, 200]
]) {
  same(`professional tax on ${gross} in September 2026`, professionalTax(gross, '2026-09'), tax);
}

for (const [basic, month, pf] of [
  [10000, '2026-10', 1200], [20000, '2026-10', 2400], [25000, '2026-10', 3000], [60000, '2027-01', 3000],
  [10000, '2026-09', 1200], [20000, '2026-09', 1800], [60000, '2026-08', 1800]
]) {
  same(`PF on ${basic} wages in ${month}`, providentFund(basic, month), pf);
}

for (const [total, parts] of [[2000, '1600+400'], [2273, '1818+455'], [0, '0+0'], [0.7, '0.7+0'], [100.55, '80+20.55']]) {
  const { hra, conveyance } = splitAllowances(total);
  same(`an allowance of ${total} splits into HRA and conveyance`, `${hra}+${conveyance}`, parts);
}
same('HRA and conveyance do not count as PF and ESI wages', statutoryWages(20000), 20000);

// EPFO's own FAQ table (question 13) for October 2026: [wages, EPS, EPF, EDLI, administration].
for (const [wages, eps, epf, charge] of [
  [10000, 833, 367, 50], [15000, 1250, 550, 75], [20000, 1666, 734, 100], [25000, 2083, 917, 125], [35000, 2083, 917, 125]
]) {
  same(`employer PF on ${wages} wages`, JSON.stringify(employerProvidentFund(wages, '2026-10', true)),
    JSON.stringify({ eps, epf, edli: charge, admin: charge }));
}
same('without pension membership the whole 12% goes to EPF', JSON.stringify(employerProvidentFund(35000, '2026-10', false)),
  JSON.stringify({ eps: 0, epf: 3000, edli: 125, admin: 125 }));
same('employer PF used the 15,000 limit in September 2026', employerProvidentFund(35000, '2026-09', true).eps, 1250);
same('pension membership is allowed at 25,000 wages', pensionEligible(25000), true);
same('pension membership stops above 25,000 wages', pensionEligible(25001), false);

const esi = (wages, fullWages = wages, paidDays = 30) => esiShares({ wages, fullWages, paidDays }).employee;
const both = (options) => Object.values(esiShares({ paidDays: 30, ...options })).join('/');
same('employer ESI is 3.25%, rounded up on its own', both({ wages: 19500, fullWages: 19500 }), '147/634');
same('after a raise above the limit ESI continues on all the wages', both({ wages: 23000, fullWages: 23000, covered: true }), '173/748');
same('the employer still pays at a daily average of 176', both({ wages: 5280, fullWages: 5280 }), '0/172');
for (const [month, start] of [
  ['2026-04', '2026-04'], ['2026-09', '2026-04'], ['2026-10', '2026-10'], ['2026-12', '2026-10'], ['2027-01', '2026-10'], ['2027-03', '2026-10']
]) {
  same(`ESI contribution period of ${month}`, esiPeriodStart(month), start);
}
same('ESI on 21,000 rounds 157.50 up', esi(21000), 158);
same('ESI rounds up from a small fraction', esi(19250), 145);
same('ESI does not round up a whole rupee amount', esi(20000), 150);
same('no ESI above the 21,000 limit', esi(21001), 0);
same('unpaid days do not bring someone under the limit', esi(15000, 30000), 0);
same('ESI is on the pay earned in the month', esi(10000, 20000, 15), 75);
same('no employee share at a daily average of 176', esi(5280), 0);
same('employee share applies above 176 a day', esi(5281), 40);

console.log(`\n${checks} checks, ${failures} failure(s)`);
process.exitCode = failures === 0 ? 0 : 1;
