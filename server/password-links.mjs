/** Single-use links for choosing a password: "Forgot password" and invitations. */
import crypto from 'node:crypto';
import { db } from './db.mjs';
import { getEmploymentAccess } from './access.mjs';
import { appUrl, mailEnabled, sendMail } from './mail.mjs';

const HOUR = 60 * 60 * 1000;
const RESET_HOURS = 1;
const INVITE_HOURS = 7 * 24;

const digest = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

function createLink(userId, hours) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM password_links WHERE user_id = ? OR expires_at <= ?').run(userId, Date.now());
  // Only the digest is stored, so a stolen backup holds no usable link.
  db.prepare('INSERT INTO password_links (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    digest(token), userId, Date.now() + hours * HOUR
  );
  // After the #, so the token never reaches a server log.
  return `${appUrl}/reset-password#${token}`;
}

/** The user a link belongs to, or null when it is unknown, used, expired or no longer allowed. */
export function userForLink(token) {
  const user = db
    .prepare(
      `SELECT u.* FROM password_links l JOIN users u ON u.id = l.user_id
       WHERE l.token_hash = ? AND l.expires_at > ? AND u.active = 1`
    )
    .get(digest(token), Date.now());
  return user && getEmploymentAccess(user.employee_id).state !== 'ended' ? user : null;
}

export function cancelLinks(userId) {
  db.prepare('DELETE FROM password_links WHERE user_id = ?').run(userId);
}

export function sendPasswordReset(user) {
  sendMail({
    to: user.email,
    name: user.name,
    subject: 'Reset your portal password',
    lines: [
      'Someone asked to reset the password of your portal account. The link works once, for one hour.',
      'If it was not you, ignore this email. Your password stays the same.'
    ],
    button: 'Choose a new password',
    link: createLink(user.id, RESET_HOURS)
  });
}

export function sendInvitation(user) {
  if (!mailEnabled) return;
  sendMail({
    to: user.email,
    name: user.name,
    subject: 'Your employee portal account',
    lines: [
      `An account was created for you. Sign in with ${user.email}.`,
      'Choose your password first. The link works once, for 7 days. After that, use "Forgot your password?" on the sign-in page.'
    ],
    button: 'Choose your password',
    link: createLink(user.id, INVITE_HOURS)
  });
}

export function sendPasswordChanged(user) {
  sendMail({
    to: user.email,
    name: user.name,
    subject: 'Your portal password was changed',
    lines: ['The password of your portal account was just changed.', 'If this was not you, tell your administrator now.']
  });
}

/** Cancels links sent to the old address, and tells its owner. */
export function loginEmailChanged(user, newEmail) {
  cancelLinks(user.id);
  sendMail({
    to: user.email,
    name: user.name,
    subject: 'Your portal sign-in email was changed',
    lines: [
      `Your portal account now uses ${newEmail} to sign in.`,
      'If you did not expect this, tell your administrator now.'
    ]
  });
}
