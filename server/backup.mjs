import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { db, dbPathResolved, hasData } from './db.mjs';
import { notifyUsers } from './notify.mjs';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const base = path.basename(dbPathResolved, path.extname(dbPathResolved));
const AUTO_NAME = new RegExp(
  `^${base.replace(/[^a-zA-Z0-9]/g, '\\$&')}-auto-(\\d{4}-\\d{2}-\\d{2})-(\\d{2})-(\\d{2})-(\\d{2})\\.db$`
);

/** Backups are kept beside the database, in a folder that Git ignores. */
export const backupDir = path.join(path.dirname(path.resolve(dbPathResolved)), 'backups');

/** Throws unless the file is an undamaged portal database. */
export function verifyBackup(file) {
  const copy = new DatabaseSync(file, { readOnly: true });
  try {
    const result = copy.prepare('PRAGMA integrity_check').get().integrity_check;
    if (result !== 'ok') throw new Error(`integrity check failed: ${result}`);
    copy.prepare('SELECT COUNT(*) AS c FROM users').get();
    copy.prepare('SELECT COUNT(*) AS c FROM payroll').get();
  } finally {
    copy.close();
  }
}

/** Writes a checked, consistent copy of the open database into backupDir and returns its path. */
export function backupDatabase(label = '') {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const target = path.join(backupDir, `${base}-${label}${stamp}.db`);
  const partial = `${target}.partial`;
  fs.rmSync(partial, { force: true });
  db.exec(`VACUUM INTO '${partial.replace(/'/g, "''")}'`);
  verifyBackup(partial);
  fs.renameSync(partial, target);
  return target;
}

/** This database's automatic backups in a folder, newest first. */
function automaticBackups(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => AUTO_NAME.test(name)).sort().reverse();
}

function takenAt(name) {
  const [, date, hours, minutes, seconds] = AUTO_NAME.exec(name);
  return Date.parse(`${date}T${hours}:${minutes}:${seconds}Z`);
}

/** Only automatic backups are ever removed; ones made by hand stay until someone deletes them. */
function removeOld(dir, keep) {
  for (const name of automaticBackups(dir).slice(keep)) fs.rmSync(path.join(dir, name));
}

/**
 * Makes today's backup if the last one is a day old, and copies the newest one to copyDir (another
 * disk or a synced folder). Throws when either part fails.
 */
export function runAutomaticBackup({ copyDir, keep }) {
  if (!hasData()) return;
  const [latest] = automaticBackups(backupDir);
  if (!latest || Date.now() - takenAt(latest) >= DAY) {
    backupDatabase('auto-');
    removeOld(backupDir, keep);
  }
  if (!copyDir) return;
  const [newest] = automaticBackups(backupDir);
  const target = path.join(copyDir, newest);
  if (fs.existsSync(target)) return;
  // The folder must already exist, so an unplugged disk is an error and not a new local folder.
  fs.copyFileSync(path.join(backupDir, newest), `${target}.partial`);
  verifyBackup(`${target}.partial`);
  fs.renameSync(`${target}.partial`, target);
  removeOld(copyDir, keep);
}

/** Checks once an hour whether a backup is due. Owners are told once a day while it is failing. */
export function startAutomaticBackups() {
  if (String(process.env.AUTO_BACKUP || '').trim().toLowerCase() === 'off') return;
  const copyDir = String(process.env.BACKUP_COPY_DIR || '').trim();
  const keep = Math.max(1, Number.parseInt(process.env.BACKUP_KEEP, 10) || 30);
  let toldAt = 0;
  const run = () => {
    try {
      runAutomaticBackup({ copyDir, keep });
    } catch (err) {
      console.error('Automatic backup failed:', err);
      if (Date.now() - toldAt < DAY) return;
      toldAt = Date.now();
      const owners = db.prepare('SELECT id FROM users WHERE is_owner = 1 AND active = 1').all();
      notifyUsers(owners.map((row) => row.id), {
        title: 'Automatic backup failed',
        body: `The daily backup did not finish: ${err.message}`.slice(0, 300)
      });
    }
  };
  run();
  setInterval(run, HOUR).unref();
}
