import express, { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired } from '../auth.mjs';
import { logAudit } from '../audit.mjs';
import { syncLeaveFrom } from '../leave-utils.mjs';
import { todayStr } from '../util.mjs';
import {
  RULE_NAMES,
  checkCompany,
  checkRule,
  company,
  forgetSettings,
  leaveStartYear,
  removeSetting,
  saveSetting,
  versions
} from '../settings.mjs';

const router = Router();
router.use(authRequired);
router.use((req, res, next) => {
  if (!req.user.isOwner) return res.status(403).json({ error: 'Only a company owner can see and change settings.' });
  return next();
});

const LABELS = { work: 'working hours and days off', leave: 'leave rules', pay: 'allowance rates' };

const current = () => ({
  company: company(),
  leave_start: leaveStartYear(),
  rules: Object.fromEntries(RULE_NAMES.map((name) => [name, versions(name)]))
});

/** Saves or removes a rule. New days off change how many days leave across them takes. */
function changeRule(name, from, change) {
  db.exec('BEGIN');
  try {
    const result = change();
    const leaveUpdated = name === 'work' ? syncLeaveFrom(from) : 0;
    db.exec('COMMIT');
    return { result, leaveUpdated };
  } catch (err) {
    db.exec('ROLLBACK');
    forgetSettings();
    throw err;
  }
}

router.get('/', (req, res) => res.json(current()));

router.put('/company', express.json({ limit: '1mb' }), (req, res) => {
  const { value, error } = checkCompany(req.body ?? {});
  if (error) return res.status(400).json({ error });
  saveSetting('company', '', value);
  logAudit(req, 'updated settings', 'Settings', 'company', `Company details: ${value.name}`);
  res.json(current());
});

router.put('/leave-start', (req, res) => {
  const year = Number(req.body?.year);
  const thisYear = Number(todayStr().slice(0, 4));
  if (!Number.isInteger(year) || year < thisYear - 1 || year > thisYear + 1) {
    return res.status(400).json({ error: `Choose a year from ${thisYear - 1} to ${thisYear + 1}.` });
  }
  saveSetting('leave_start', '', year);
  logAudit(req, 'updated settings', 'Settings', 'leave', `Unused earned leave counts from ${year}`);
  res.json(current());
});

router.post('/rules/:name', (req, res) => {
  const { name } = req.params;
  if (!RULE_NAMES.includes(name)) return res.status(404).json({ error: 'Setting not found.' });
  const { from, value, error } = checkRule(name, req.body ?? {});
  if (error) return res.status(400).json({ error });
  const { leaveUpdated } = changeRule(name, from, () => saveSetting(name, from, value));
  logAudit(req, 'updated settings', 'Settings', name, `New ${LABELS[name]} from ${from}: ${JSON.stringify(value)}`);
  res.json({ ...current(), leave_updated: leaveUpdated });
});

// Only a change that has not started yet: a rule already in use has judged real days.
router.delete('/rules/:name/:from', (req, res) => {
  const { name, from } = req.params;
  if (!RULE_NAMES.includes(name)) return res.status(404).json({ error: 'Setting not found.' });
  if (from <= todayStr()) return res.status(409).json({ error: 'This rule is already in use. Save a new one instead.' });
  const { result, leaveUpdated } = changeRule(name, from, () => removeSetting(name, from));
  if (!result) return res.status(404).json({ error: 'Setting not found.' });
  logAudit(req, 'updated settings', 'Settings', name, `Removed planned ${LABELS[name]} from ${from}`);
  res.json({ ...current(), leave_updated: leaveUpdated });
});

export default router;
