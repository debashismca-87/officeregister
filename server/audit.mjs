import { db } from './db.mjs';
import { nowStamp } from './util.mjs';

export function logAudit(req, action, entityType, entityId, details = '') {
  try {
    db.prepare(
      `INSERT INTO audit_log (user_id, user_name, action, entity_type, entity_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      req?.user?.id ?? null,
      req?.user?.name ?? 'System',
      String(action),
      String(entityType ?? ''),
      String(entityId ?? ''),
      String(details ?? ''),
      nowStamp()
    );
  } catch (err) {
    console.error('Audit log failed:', err);
  }
}
