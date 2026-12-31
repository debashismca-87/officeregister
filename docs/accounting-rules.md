# Accounting rules and sources

How the portal works out provident fund (PF), ESI and professional tax, where each rule came from, and what a person must still check. The code is `server/statutory.mjs`. Checked on 30 December 2026.

These rules were settled from published sources, not by a licensed accountant. Have a qualified person check the first month's payroll and sign the PF and ESI filings.

## The 10% allowance is HRA or conveyance

PF and ESI are due on "wages", which since 21 November 2025 means everything paid except a fixed list that includes house rent allowance (HRA), conveyance, overtime and commission ([section 2(88) explained by Taxmann](https://www.taxmann.com/post/blog/analysis-definition-of-wages-code-on-social-security)).

The owner confirmed on 30 December 2026 that the portal's 10% allowance is HRA or conveyance (Q12). So PF and ESI are worked out on basic alone. Professional tax still counts the allowance.

- **How it is split (Q13):** HRA 8% of basic, conveyance 2%. Payslips name both. No law fixes this split. Many Indian companies pay HRA of 40% or 50% of basic, because the income tax exemption limits use those rates; the portal keeps the total at 10% so that nobody's pay changes. Owners change the rates on the Settings page, from a chosen month.
- **Keep proof.** Salary agreements should name HRA and conveyance too. An allowance with any other name counts as wages, and PF would then be underpaid.
- **The half rule.** If allowances and other excluded pay come to more than half of the total, the law adds the excess back to wages. The default 10% never reaches that, and Settings refuses rates above 100%. If HR raises an allowance above basic on a payslip, HR must correct PF and ESI by hand.
- **To change it:** `statutoryWages` in `server/statutory.mjs`, and `pensionByDefault` in `client/src/pages/EmployeeForm.jsx`.

## Provident fund

| Rule | Amount | Source |
|---|---|---|
| Wage limit | 25,000 from October 2026; 15,000 before | S.O. 5109(E), 17 September 2026, as described in the EPFO FAQ below |
| Staff share | 12% | [EPFO FAQ, question 13](https://www.sgcms.com/regulatory-updates/faqs-by-epfo-wage-ceiling-raised-to-25000/) |
| Company share | 12%: 8.33% to pension (EPS), the rest to EPF | Same |
| Insurance (EDLI) and administration | 0.5% each, company only | Same |
| Minimum administration charge | 500 a month for the company | Same |
| Members paid on 15,000 before | Move to the new limit | Same, question 7, scenario C |

- **Pension (EPS):** only for people whose wages were within the limit when they joined, or on 17 September 2026. For everyone else the company's whole 12% goes to EPF. The portal sets this from the salary when someone is added and does not change it after a raise. HR can change it on the employee form.
- **Age 58:** pension contributions stop. HR must untick the pension setting. This comes from general knowledge, not a source checked for this work.
- **September 2026** has two limits in one month. The portal does not work that out.

## ESI

| Rule | Amount | Source |
|---|---|---|
| Staff share | 0.75%, rounded up | [Taxguru, December 2026](https://taxguru.in/corporate-law/esi-contribution-salary-exceeds-rs-21-000-social-security-code.html), citing rule 19(1) of the Social Security (Central) Rules, 2026 |
| Company share | 3.25%, rounded up separately | Same |
| Limit | 21,000 of full monthly basic | Same, citing S.O. 6339(E) |
| Raise above the limit | ESI continues on all wages until 30 September or 31 March | Same, citing S.O. 2351(E) |
| Average of 176 a day or less | No staff share; the company still pays | [factoHR](https://factohr.com/esi-calculation/) and the ESIC site |

The portal knows someone was already covered from an earlier payslip with ESI in the same period (April to September, October to March). Generate the months in order.

## Professional tax

West Bengal slab from 1 October 2026, Notification 1607-F.T. dated 16 September 2026. It is charged on basic, allowances and bonus. Only secondary sources were checked.

## Deposits

The Payroll page shows the month's totals: what was taken from staff, what the company adds, and the total. PF and ESI are due by the 15th of the next month. The page gives no professional tax due date, because none was confirmed.

The portal does not pay or file anything. **Payroll → Bank and return files** makes the files below. None has been tried on the real EPFO, ESIC or bank sites, so have an accountant check the first ones.

| File | Layout | Source |
|---|---|---|
| PF (ECR 2.0, .txt) | 11 fields separated by `#~#`: UAN, name, gross, EPF, EPS and EDLI wages, employee share, EPS, the rest of the employer share, days without pay, refund | [EPFO file structure](https://epfindia.gov.in/site_docs/PDFs/OnlineECR_PDFs/ECR_ForEmployers_FileStructure.pdf), [ECR 2.0](https://www.epfindia.gov.in:443/site_docs/PDFs/EPFOUnifiedPortal/Introduction_ECR2.0.pdf), [revamped ECR](https://www.epfindia.gov.in/site_en/revamped_ecr.php), [the 11 columns](https://discover.oreateai.com/discover/epfo-ecr-file-format-complete-11column-structure-and-text-file-creation-guide) |
| ESI (.csv) | ESI number, name, days, wages, reason and last day for zero days. Paste into the template from the ESIC site | [ESIC guide](https://shmch.delhi.gov.in/sites/default/files/inline-files/esic_2.pdf), [sample](https://docs.pockethrms.com/report-generation/esi-return-file) |
| Bank (.csv) | Name, account, IFSC, amount, NEFT, remarks. Each bank has its own sheet, so match the columns | none: no common layout |

## Leave carried forward

Up to 30 unused earned days carry forward by default. The labour codes set 30 days for workers, and days above that may have to be paid out ([Business Standard](https://business-standard.com/economy/news/under-new-labour-laws-unused-leaves-beyond-30-will-be-paid-for-by-employer-123090800275_1.html)). The portal does not calculate that payment.

## What HR enters by hand

- ESI for people with disabilities (limit 25,000).
- PF and ESI on arrears, and when allowances are more than basic.
- Income tax (TDS).
- Overtime, gratuity and statutory bonus. The portal does not calculate these.
