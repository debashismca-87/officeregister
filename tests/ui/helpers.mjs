import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function scratchDbPath(name) {
  return path.join(root, 'server', 'data', `test-${name}.db`);
}

export function removeScratchDb(file) {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(file + suffix);
    } catch {
      // ignore
    }
  }
}

/**
 * Starts the built server (`node server/index.mjs`) against a scratch SQLite file.
 * Passes a JWT secret and demo-seed flag so the scratch database is seeded with demo accounts.
 */
export async function startTestServer({ port, dbPath, env = {} }) {
  removeScratchDb(dbPath);
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: dbPath,
      JWT_SECRET: 'ui-test-jwt-secret-do-not-use-in-production',
      SEED_DEMO_DATA: '1',
      // Scratch databases live in server/data, beside the real backups.
      AUTO_BACKUP: 'off',
      ...env
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk;
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk;
  });

  const baseUrl = `http://localhost:${port}`;
  let ready = false;
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // not up yet
    }
    await sleep(250);
  }
  if (!ready) {
    try {
      child.kill();
    } catch {
      // ignore
    }
    throw new Error(`UI test server did not start.\n${logs}`);
  }

  return {
    baseUrl,
    child,
    getLogs: () => logs,
    async stop() {
      try {
        child.kill();
      } catch {
        // ignore
      }
      await sleep(300);
      removeScratchDb(dbPath);
    }
  };
}

function resolveAgentBrowser() {
  if (process.platform === 'win32') {
    const exe = path.join(
      process.env.APPDATA || '',
      'npm',
      'node_modules',
      'agent-browser',
      'bin',
      'agent-browser-win32-x64.exe'
    );
    if (fs.existsSync(exe)) return exe;
  }
  return 'agent-browser';
}

export function agentBrowserAvailable() {
  try {
    const result = spawnSync(resolveAgentBrowser(), ['--version'], { encoding: 'utf8', timeout: 20000 });
    return result.status === 0;
  } catch {
    return false;
  }
}

/**
 * N9: if agent-browser is missing, skip locally but fail in CI (so CI cannot pass silently).
 */
export function requireAgentBrowser(testFile) {
  if (agentBrowserAvailable()) return;
  const inCi = Boolean(process.env.CI || process.env.GITHUB_ACTIONS);
  if (inCi) {
    console.error(`FAIL  agent-browser is not installed; UI test ${testFile} cannot run in CI.`);
    process.exit(1);
  }
  console.log(`SKIP  agent-browser is not installed; UI test ${testFile} was skipped.`);
  process.exit(0);
}

// Note: `agent-browser --version` exits cleanly; it does not launch a browser daemon.

/** Creates a small agent-browser driver bound to its own named browser session. */
export function createBrowser(session) {
  // A new name each run: a session left over from an interrupted run can refuse every command.
  const env = { ...process.env, AGENT_BROWSER_SESSION: `${session}-${process.pid}` };
  const exe = resolveAgentBrowser();

  /**
   * Runs an agent-browser command. Action commands use ignored stdio because the browser
   * process launched by `open` inherits the pipe handles and would keep them open.
   * `capture: true` is used only for fast commands that exit cleanly (--version, eval).
   */
  function run(args, { allowFailure = false, capture = false } = {}) {
    const result = capture
      ? spawnSync(exe, args, { env, encoding: 'utf8', timeout: 90000 })
      : spawnSync(exe, args, { env, stdio: 'ignore', timeout: 90000 });
    if (result.error) throw result.error;
    if (!allowFailure && result.status !== 0) {
      throw new Error(`agent-browser ${args.join(' ')} failed (status ${result.status})`);
    }
    return {
      status: result.status,
      stdout: capture ? (result.stdout || '').trim() : '',
      stderr: capture ? (result.stderr || '').trim() : ''
    };
  }

  /** Evaluates a JS expression in the page and parses its JSON result. */
  function evalJson(jsExpression) {
    const out = run(['eval', `(() => (${jsExpression}))()`], { capture: true }).stdout;
    const text = out.trim();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Unexpected agent-browser eval output: ${out}`);
    }
  }

  /** Polls an expression until it returns truthy or the timeout elapses. */
  async function waitFor(jsExpression, { timeoutMs = 5000, intervalMs = 150 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
      try {
        last = evalJson(jsExpression);
        if (last) return { ok: true, value: last };
      } catch {
        // page may be navigating
      }
      await sleep(intervalMs);
    }
    return { ok: false, value: last };
  }

  function close() {
    run(['close'], { allowFailure: true });
  }

  return { run, evalJson, waitFor, close };
}
