import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, dbPathResolved } from '../server/db.mjs';
import { backupDatabase } from '../server/backup.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

try {
  const target = backupDatabase(path.join(root, 'server', 'data', 'backups'));
  console.log(`Backup written to ${path.relative(root, target)} (from ${dbPathResolved})`);
} catch (err) {
  console.error('Backup failed:', err);
  process.exitCode = 1;
} finally {
  db.close();
}
