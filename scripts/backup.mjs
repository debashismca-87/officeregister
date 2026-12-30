import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, dbPathResolved } from '../server/db.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backupDir = path.join(root, 'server', 'data', 'backups');
fs.mkdirSync(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const target = path.join(backupDir, `officeregister-${stamp}.db`);

try {
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  console.log(`Backup written to ${path.relative(root, target)} (from ${dbPathResolved})`);
} catch (err) {
  console.error('Backup failed:', err);
  process.exitCode = 1;
} finally {
  db.close();
}
