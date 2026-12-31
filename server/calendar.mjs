import { db } from './db.mjs';
import { isWeeklyOff } from './settings.mjs';
import { dateRange } from './util.mjs';

export function getHolidayMap(start, end) {
  const rows = db
    .prepare('SELECT date, name FROM holidays WHERE date BETWEEN ? AND ?')
    .all(start, end);
  return new Map(rows.map((r) => [r.date, r.name]));
}

export function getHolidaySet(start, end) {
  return new Set(getHolidayMap(start, end).keys());
}

export function isHoliday(dateStr) {
  return Boolean(db.prepare('SELECT 1 AS x FROM holidays WHERE date = ?').get(dateStr));
}

export function isWorkingDay(dateStr) {
  return !isWeeklyOff(dateStr) && !isHoliday(dateStr);
}

export function workingDaysInRange(start, end) {
  if (start > end) return [];
  const holidays = getHolidaySet(start, end);
  return dateRange(start, end).filter((d) => !isWeeklyOff(d) && !holidays.has(d));
}

export function countWorkdaysWithHolidays(start, end) {
  return workingDaysInRange(start, end).length;
}
