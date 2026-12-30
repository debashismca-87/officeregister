/**
 * Outgoing email through Resend's API or any SMTP server.
 *
 * Sending never delays or fails the request that caused it: messages wait in a queue in memory, are
 * retried, and are given up on after that. The portal's own notifications do not depend on it.
 */
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

const COMPANY = 'Chakraborty Enterprise';
const RETRY_AFTER_MS = [2_000, 15_000];
/** Between messages, to stay under Resend's limit of 10 a second. */
const GAP_MS = 150;
const TIMEOUT_MS = 20_000;

const env = (name) => String(process.env[name] || '').trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readSettings() {
  const provider = env('RESEND_API_KEY') ? 'resend' : env('SMTP_HOST') ? 'smtp' : '';
  if (!provider) return { enabled: false, provider: '', from: '', appUrl: '', problem: '' };
  const from = env('MAIL_FROM');
  let appUrl = '';
  try {
    const url = new URL(env('APP_URL'));
    if (['http:', 'https:'].includes(url.protocol)) appUrl = url.origin;
  } catch {
    // reported below
  }
  const problem = !from
    ? 'MAIL_FROM is missing.'
    : !appUrl
      ? 'APP_URL is missing or is not a web address such as https://portal.example.com.'
      : '';
  return { enabled: !problem, provider, from, appUrl, problem };
}

const settings = readSettings();
if (settings.problem) console.warn(`Email is off: ${settings.problem}`);

export const mailEnabled = settings.enabled;
/** Links in emails use APP_URL and never the request's Host header, which a caller can forge. */
export const appUrl = settings.appUrl;

const state = { lastSentAt: null, lastError: '', lastErrorAt: null };

export function mailStatus() {
  const { enabled, provider, from, problem } = settings;
  return { enabled, provider, from, problem, waiting: queue.length, ...state };
}

let transport;
function smtpTransport() {
  if (!transport) {
    const port = Number(env('SMTP_PORT')) || 587;
    const user = env('SMTP_USER');
    const secure = [465, 2465].includes(port);
    transport = nodemailer.createTransport({
      host: env('SMTP_HOST'),
      port,
      secure,
      // A password is never sent over an unencrypted connection.
      requireTLS: !secure && Boolean(user),
      auth: user ? { user, pass: env('SMTP_PASS') } : undefined,
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
      disableFileAccess: true,
      disableUrlAccess: true
    });
  }
  return transport;
}

/** Sends one message. The error it throws has `permanent` set when trying again cannot help. */
async function deliver({ id, to, subject, text, html }) {
  const headers = { 'Auto-Submitted': 'auto-generated' };
  if (settings.provider === 'smtp') {
    try {
      await smtpTransport().sendMail({ from: settings.from, to, subject, text, html, headers });
    } catch (err) {
      err.permanent = err.code === 'EAUTH' || err.responseCode >= 500;
      throw err;
    }
    return;
  }
  const res = await fetch(`${env('RESEND_API_URL') || 'https://api.resend.com'}/emails`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env('RESEND_API_KEY')}`,
      'Content-Type': 'application/json',
      // A retry after a lost answer must not send the message twice.
      'Idempotency-Key': id
    },
    body: JSON.stringify({ from: settings.from, to: [to], subject, text, html, headers }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (res.ok) return;
  const answer = await res.json().catch(() => null);
  const err = new Error(`Resend answered ${res.status}${answer?.message ? `: ${answer.message}` : ''}`);
  err.permanent = res.status !== 429 && res.status < 500;
  throw err;
}

function succeeded() {
  Object.assign(state, { lastSentAt: new Date().toISOString(), lastError: '', lastErrorAt: null });
}

function failed(err) {
  Object.assign(state, { lastError: String(err.message).slice(0, 300), lastErrorAt: new Date().toISOString() });
  console.error('Email was not sent:', err.message);
}

const queue = [];
let running = null;

async function drain() {
  while (queue.length > 0) {
    const message = queue[0];
    for (let attempt = 0; ; attempt += 1) {
      try {
        await deliver(message);
        succeeded();
        break;
      } catch (err) {
        if (err.permanent || attempt >= RETRY_AFTER_MS.length) {
          failed(err);
          break;
        }
        await sleep(RETRY_AFTER_MS[attempt]);
      }
    }
    queue.shift();
    await sleep(GAP_MS);
  }
}

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function compose({ to, name, subject, lines, button, link }) {
  const oneLine = (value) => String(value).replace(/[\r\n]+/g, ' ').trim();
  const greeting = `Hello ${oneLine(name || '') || 'there'},`;
  const footer = `Sent automatically by the ${COMPANY} portal. Please do not reply.`;
  const text = [greeting, ...lines, ...(link ? [`${button}: ${link}`] : []), footer].join('\n\n');
  const p = (value) => `<p style="margin:0 0 14px">${escapeHtml(value)}</p>`;
  const html =
    '<div style="font:15px/1.6 Arial,sans-serif;color:#1f2933;max-width:520px;margin:0 auto;padding:24px">' +
    `<p style="margin:0 0 18px;font-weight:bold">${COMPANY}</p>${p(greeting)}${lines.map(p).join('')}` +
    (link
      ? `<p style="margin:20px 0"><a href="${escapeHtml(link)}" style="background:#1f4e79;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${escapeHtml(button)}</a></p>`
      : '') +
    `<p style="margin:24px 0 0;font-size:12px;color:#6b7785">${escapeHtml(footer)}</p></div>`;
  return { id: crypto.randomUUID(), to, subject: oneLine(subject).slice(0, 200), text, html };
}

/** Queues a message. Does nothing when email is not set up. */
export function sendMail(message) {
  if (!mailEnabled || !message.to) return;
  queue.push(compose(message));
  running ??= drain().finally(() => {
    running = null;
  });
}

/** Sends one message at once and throws if it fails, for the "Send test email" button. */
export async function sendTestMail(to, name) {
  try {
    await deliver(
      compose({
        to,
        name,
        subject: 'Test email from the portal',
        lines: ['Email is working. The portal can now send notifications and password links.'],
        button: 'Open the portal',
        link: appUrl
      })
    );
    succeeded();
  } catch (err) {
    failed(err);
    throw err;
  }
}

/** Gives waiting messages a short time to leave before the portal stops. */
export async function finishMail(ms) {
  if (running) await Promise.race([running, sleep(ms)]);
}
