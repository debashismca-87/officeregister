// Replaces the portal database with a backup. Stop the portal first.
//
// Usage: npm run restore -- <backup file>
//
// The backup is checked before anything changes, and the current database is saved first.

import fs from 'node:fs';
import path from 'node:path';

const file = process.argv[2] ? path.resolve(process.argv[2]) : '';
if (!file || !fs.existsSync(file)) {
  console.error(file ? `Backup not found: ${file}` : 'Usage: npm run restore -- <backup file>');
  process.exit(1);
}

const port = Number(process.env.PORT) || 4000;
const running = await fetch(`http://localhost:${port}/api/health`, { signal: AbortSignal.timeout(3000) })
  .then((res) => res.json())
  .then((body) => body.service === 'chakraborty-enterprise-portal')
  .catch(() => false);
if (running) {
  console.error(`The portal is running on port ${port}. Stop it, then restore.`);
  process.exit(1);
}

const { db, dbPathResolved } = await import('../server/db.mjs');
const { backupDatabase, verifyBackup } = await import('../server/backup.mjs');
const target = path.resolve(dbPathResolved);
const incoming = `${target}.incoming`;

try {
  if (file === target) throw new Error('That file is the current database, not a backup.');
  fs.copyFileSync(file, incoming);
  verifyBackup(incoming);
  const saved = backupDatabase('before-restore-');
  db.close();
  for (const suffix of ['-journal', '-wal', '-shm']) fs.rmSync(target + suffix, { force: true });
  fs.renameSync(incoming, target);
  verifyBackup(target);
  console.log(`Restored ${file}\nto       ${target}\nThe previous database was saved as ${saved}`);
} catch (err) {
  fs.rmSync(incoming, { force: true });
  console.error(`Restore failed, and the current database was left as it was: ${err.message}`);
  process.exitCode = 1;
}
