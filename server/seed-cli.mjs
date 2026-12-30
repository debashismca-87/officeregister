import path from 'node:path';
import { db, dbPathResolved, hasData } from './db.mjs';
import { backupDatabase } from './backup.mjs';
import { seedAll } from './seed.mjs';

// Seeding deletes every record, so a database that is in use needs --force and is backed up first.
if (hasData()) {
  if (!process.argv.includes('--force')) {
    console.error(
      `Refusing to seed: ${dbPathResolved} already has data, and seeding deletes all of it.\n` +
        'To replace it with demo data, run: npm run seed -- --force (a backup is written first).'
    );
    process.exit(1);
  }
  const target = backupDatabase(path.join(path.dirname(path.resolve(dbPathResolved)), 'backups'));
  console.log(`Existing data backed up to ${target}`);
}

seedAll(db);
const counts = {
  departments: db.prepare('SELECT COUNT(*) AS c FROM departments').get().c,
  employees: db.prepare('SELECT COUNT(*) AS c FROM employees').get().c,
  users: db.prepare('SELECT COUNT(*) AS c FROM users').get().c,
  attendance: db.prepare('SELECT COUNT(*) AS c FROM attendance').get().c,
  leaves: db.prepare('SELECT COUNT(*) AS c FROM leave_requests').get().c,
  payroll: db.prepare('SELECT COUNT(*) AS c FROM payroll').get().c
};
console.log('Database reset and seeded:', counts);
