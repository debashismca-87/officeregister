// Creates the first administrator account on an empty database (production bootstrap).
//
// Usage:
//   npm run create-admin -- --email you@example.com --name "Your Name" [--password "..."]
//   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD="..." npm run create-admin
//
// Flags:
//   --email <address>   required (or ADMIN_EMAIL)
//   --name "<name>"     optional, defaults to "Administrator" (or ADMIN_NAME)
//   --password <value>  optional (or ADMIN_PASSWORD); if omitted a strong password is generated and printed once
//   --force             create another admin even when an active admin already exists
//
// Requires no JWT_SECRET: this script only uses the database and password hashing helpers.

import crypto from 'node:crypto';
import { db, dbPathResolved } from '../server/db.mjs';
import { hashPassword } from '../server/auth.mjs';
import { logAudit } from '../server/audit.mjs';
import { isValidEmail } from '../server/util.mjs';

const MIN_PASSWORD_LENGTH = 10;

function usage() {
  console.log(
    'Create the first portal administrator.\n\n' +
      'Usage: npm run create-admin -- [--email address] [--name "Full Name"] [--password value] [--force]\n\n' +
      'Environment alternatives: ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD\n' +
      'If --password is omitted, a strong password is generated and printed once.'
  );
}

function parseArgs(argv) {
  const result = { force: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force') {
      result.force = true;
    } else if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--email' || arg === '--name' || arg === '--password') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`);
      }
      result[arg.slice(2)] = value;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return result;
}

function generatePassword(length = 16) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const bytes = crypto.randomBytes(length * 3);
  let output = '';
  for (let i = 0; output.length < length && i < bytes.length; i += 1) {
    output += alphabet[bytes[i] % alphabet.length];
  }
  return output;
}

function fail(message) {
  console.error(message);
  db.close();
  process.exit(1);
}

let exitCode = 0;
try {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
  } else {
    const email = String(args.email ?? process.env.ADMIN_EMAIL ?? '')
      .trim()
      .toLowerCase();
    const name = String(args.name ?? process.env.ADMIN_NAME ?? 'Administrator').trim() || 'Administrator';
    const providedPassword = args.password ?? process.env.ADMIN_PASSWORD ?? '';

    if (!email) {
      console.error('An admin email is required.');
      usage();
      exitCode = 1;
    } else if (!isValidEmail(email)) {
      console.error(`"${email}" is not a valid email address.`);
      exitCode = 1;
    } else {
      const existingUser = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(email);
      if (existingUser) {
        console.error(`A portal account with email ${email} already exists.`);
        exitCode = 1;
      } else {
        const existingAdmin = db
          .prepare("SELECT email FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1")
          .get();
        if (existingAdmin && !args.force) {
          console.error(
            `An active administrator already exists (${existingAdmin.email}). ` +
              'Use the Portal users page to add more accounts, or pass --force to create another admin.'
          );
          exitCode = 1;
        } else {
          const generated = !providedPassword;
          const password = generated ? generatePassword() : String(providedPassword);
          if (password.length < MIN_PASSWORD_LENGTH) {
            console.error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
            exitCode = 1;
          } else {
            const result = db
              .prepare(
                'INSERT INTO users (name, email, password_hash, role, employee_id, active, must_change_password, is_owner) VALUES (?, ?, ?, ?, NULL, 1, ?, 1)'
              )
              .run(name, email, hashPassword(password), 'admin', generated ? 1 : 0);
            const userId = Number(result.lastInsertRowid);
            logAudit(
              null,
              'created first admin',
              'User',
              userId,
              `${name} <${email}> created with create-admin${generated ? ' (generated password)' : ''}`
            );
            console.log('Administrator account created.');
            console.log(`Database: ${dbPathResolved}`);
            console.log(`Name:     ${name}`);
            console.log(`Email:    ${email}`);
            if (generated) {
              console.log(`Password: ${password}`);
              console.log('You will be asked to choose a new password at first sign-in.');
            } else {
              console.log('Password: as provided (not printed).');
            }
            console.log('Next: set JWT_SECRET and run `npm start` (or use `npm run dev` locally).');
          }
        }
      }
    }
  }
} catch (err) {
  console.error(err.message);
  exitCode = 1;
} finally {
  try {
    db.close();
  } catch {
    // already closed
  }
}

process.exit(exitCode);
