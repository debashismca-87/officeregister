import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.mjs';

/** Writes a consistent copy of the open database into backupDir and returns its path. */
export function backupDatabase(backupDir) {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const target = path.join(backupDir, `officeregister-${stamp}.db`);
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  return target;
}
