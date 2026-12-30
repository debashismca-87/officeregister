// Statutory amounts from the accountant (Q5): slab edges, rounding, limits and the October 2026 change.
import { employeeEsi, professionalTax, providentFund } from '../server/statutory.mjs';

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
  same(`PF on ${basic} basic in ${month}`, providentFund(basic, month), pf);
}

const esi = (gross, fullGross = gross, paidDays = 30) => employeeEsi({ gross, fullGross, paidDays });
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
