import { db, dbPathResolved } from '../server/db.mjs';
import { backupDatabase } from '../server/backup.mjs';

try {
  console.log(`Backup written to ${backupDatabase()} (from ${dbPathResolved})`);
} catch (err) {
  console.error('Backup failed:', err);
  process.exitCode = 1;
} finally {
  db.close();
}
