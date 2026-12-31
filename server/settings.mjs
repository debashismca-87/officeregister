import { db } from './db.mjs';
import { isDateStr, isTimeStr, parseDate, round2, str, todayStr } from './util.mjs';

/**
 * Company settings a company owner can change. Rules are dated: each saved version applies from its
 * `effective_from` until the next one, so a change never alters how earlier days were judged.
 *  - work : from any date
 *  - leave: from 1 January of a year
 *  - pay  : from the first of a month
 * `company` and `leave_start` are single values, stored with an empty date.
 */
const DEFAULTS = {
  // days: 0 = Sunday to 6 = Saturday. saturdays: which Saturdays are off, null for all of them.
  work: { late_after: '09:45', overtime_after: '18:30', weekly_off: [0, 6], saturdays: null },
  leave: { Casual: 12, Sick: 10, Earned: 15, carry_max: 30, prorate: true },
  pay: { hra: 8, conveyance: 2 },
  company: { name: 'Chakraborty Enterprise', address: 'Kolkata, West Bengal, India', pf_code: '', esi_code: '', logo: null }
};
export const RULE_NAMES = ['work', 'leave', 'pay'];

const cache = new Map();

/** Saved versions of one setting, newest first. The built-in default is last, with an empty date. */
export function versions(name) {
  if (!cache.has(name)) {
    const rows = db
      .prepare('SELECT effective_from, value FROM settings WHERE name = ? ORDER BY effective_from DESC')
      .all(name)
      .map((row) => ({ from: row.effective_from, value: JSON.parse(row.value) }));
    if (DEFAULTS[name] && !rows.some((row) => row.from === '')) rows.push({ from: '', value: DEFAULTS[name] });
    cache.set(name, rows);
  }
  return cache.get(name);
}

export const settingOn = (name, date) => versions(name).find((version) => version.from <= date).value;
export const leaveRules = (year) => settingOn('leave', `${year}-01-01`);
export const payRates = (month) => settingOn('pay', `${month}-01`);
export const company = () => versions('company')[0].value;

export function saveSetting(name, from, value) {
  db.prepare(
    `INSERT INTO settings (name, effective_from, value) VALUES (?, ?, ?)
     ON CONFLICT (name, effective_from) DO UPDATE SET value = excluded.value`
  ).run(name, from, JSON.stringify(value));
  cache.delete(name);
}

export function removeSetting(name, from) {
  const { changes } = db.prepare('DELETE FROM settings WHERE name = ? AND effective_from = ?').run(name, from);
  cache.delete(name);
  return Number(changes) > 0;
}

/** Call after rolling back a transaction that saved or removed a setting. */
export const forgetSettings = () => cache.clear();

/**
 * The first year whose unused earned leave is carried forward. Leave taken before the portal was in
 * use is not recorded, so earlier years cannot be counted. Set to the year the first login was made.
 */
export function leaveStartYear() {
  const [saved] = versions('leave_start');
  if (saved) return saved.value;
  const first = db.prepare('SELECT MIN(created_at) AS at FROM users').get().at;
  const year = Number(String(first ?? todayStr()).slice(0, 4));
  // Kept once there is a login, so deleting old logins later cannot move it.
  if (first) saveSetting('leave_start', '', year);
  return year;
}

// ---------- Working days and hours ----------

/** Whether a date is a weekly day off under the rules in force that day. */
export function isWeeklyOff(date) {
  const { weekly_off: days, saturdays } = settingOn('work', date);
  const day = parseDate(date).getDay();
  if (!days.includes(day)) return false;
  return day !== 6 || !saturdays || saturdays.includes(Math.ceil(Number(date.slice(8, 10)) / 7));
}

export const isLateOn = (date, checkIn) => Boolean(checkIn) && checkIn > settingOn('work', date).late_after;

const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function enrichAttendanceRecord(record) {
  if (!record) return record;
  const { overtime_after: cutoff } = settingOn('work', record.date);
  return {
    ...record,
    late: isLateOn(record.date, record.check_in),
    overtime_minutes: record.check_out ? Math.max(0, minutes(record.check_out) - minutes(cutoff)) : 0
  };
}

// ---------- Checking what an owner enters ----------

const between = (value, low, high) =>
  value !== null && value !== '' && Number.isFinite(Number(value)) && Number(value) >= low && Number(value) <= high;

const CHECKS = {
  work(body) {
    const lateAfter = str(body.late_after);
    const overtimeAfter = str(body.overtime_after);
    if (!isTimeStr(lateAfter) || !isTimeStr(overtimeAfter)) return { error: 'Enter both times as HH:MM.' };
    if (overtimeAfter <= lateAfter) return { error: 'The overtime time must be later than the late time.' };
    const days = Array.isArray(body.weekly_off) ? [...new Set(body.weekly_off)].sort() : null;
    if (!days || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return { error: 'Choose valid weekly days off.' };
    if (days.length > 6) return { error: 'At least one day of the week must be a working day.' };
    let saturdays = null;
    if (days.includes(6) && body.saturdays) {
      saturdays = Array.isArray(body.saturdays) ? [...new Set(body.saturdays)].sort() : [];
      if (!saturdays.length || saturdays.some((n) => !Number.isInteger(n) || n < 1 || n > 5)) {
        return { error: 'Choose which Saturdays are off.' };
      }
    }
    return { value: { late_after: lateAfter, overtime_after: overtimeAfter, weekly_off: days, saturdays } };
  },
  leave(body) {
    const value = { prorate: Boolean(body.prorate) };
    for (const field of ['Casual', 'Sick', 'Earned', 'carry_max']) {
      if (!between(body[field], 0, 365) || (Number(body[field]) * 2) % 1 !== 0) {
        return { error: 'Leave days must be from 0 to 365, in whole or half days.' };
      }
      value[field] = Number(body[field]);
    }
    return { value };
  },
  pay(body) {
    if (!between(body.hra, 0, 100) || !between(body.conveyance, 0, 100)) {
      return { error: 'HRA and conveyance must be percentages from 0 to 100.' };
    }
    const value = { hra: round2(body.hra), conveyance: round2(body.conveyance) };
    // Above basic, the law adds the excess back to PF and ESI wages, which the portal does not work out.
    if (value.hra + value.conveyance > 100) return { error: 'HRA and conveyance together cannot be more than 100% of basic.' };
    return { value };
  }
};

/** Checks a new version of a rule. Returns { from, value } or { error }. */
export function checkRule(name, body) {
  const from = str(body.effective_from);
  if (!isDateStr(from)) return { error: 'Choose the date the change starts.' };
  if (name === 'leave' && !from.endsWith('-01-01')) return { error: 'Leave rules start on 1 January.' };
  if (name === 'pay' && !from.endsWith('-01')) return { error: 'Pay rules start on the first day of a month.' };
  const today = todayStr();
  const earliest = name === 'leave' ? `${today.slice(0, 4)}-01-01` : `${today.slice(0, 7)}-01`;
  if (from < earliest) return { error: `The change cannot start before ${earliest}, because earlier records are already settled.` };
  if (Number(from.slice(0, 4)) > Number(today.slice(0, 4)) + 2) return { error: 'The change cannot start more than two years ahead.' };
  const checked = CHECKS[name](body);
  return checked.error ? checked : { from, value: checked.value };
}

const LOGO = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

export function checkCompany(body) {
  const value = {
    name: str(body.name).slice(0, 120),
    address: str(body.address).slice(0, 300),
    pf_code: str(body.pf_code).toUpperCase().slice(0, 30),
    esi_code: str(body.esi_code).replace(/\s/g, '').slice(0, 30),
    logo: body.logo || null
  };
  if (!value.name) return { error: 'Company name is required.' };
  if (value.logo !== null && (typeof value.logo !== 'string' || !LOGO.test(value.logo))) {
    return { error: 'The logo must be a PNG or JPG image.' };
  }
  if (value.logo && value.logo.length > 400_000) return { error: 'The logo must be 300 KB or smaller.' };
  return { value };
}
