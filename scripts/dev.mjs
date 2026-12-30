import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const children = [];

function run(label, args, env = {}) {
  const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, stdio: 'inherit' });
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`[${label}] exited with code ${code}`);
      stopAll(code);
    }
  });
  children.push(child);
  return child;
}

let stopping = false;
function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  setTimeout(() => process.exit(code), 200);
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));

// Local development only: the API requires JWT_SECRET and demo data is seeded only when
// SEED_DEMO_DATA is enabled. Development supplies both.
run('server', ['server/index.mjs'], {
  JWT_SECRET: process.env.JWT_SECRET || 'chakraborty-enterprise-dev-secret-local-only',
  SEED_DEMO_DATA: process.env.SEED_DEMO_DATA ?? '1'
});
run('client', [
  path.join('node_modules', 'vite', 'bin', 'vite.js'),
  '--config',
  path.join('client', 'vite.config.js')
]);
