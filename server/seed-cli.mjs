import { db } from './db.mjs';
import { seedAll } from './seed.mjs';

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
