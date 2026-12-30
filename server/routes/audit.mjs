import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, requireRole } from '../auth.mjs';

const router = Router();
router.use(authRequired, requireRole('admin', 'hr'));

router.get('/', (req, res) => {
  const limit = Math.min(300, Math.max(1, parseInt(req.query.limit, 10) || 100));
  const entityType = String(req.query.entityType || '').trim();

  const total = entityType
    ? db.prepare('SELECT COUNT(*) AS c FROM audit_log WHERE entity_type = ?').get(entityType).c
    : db.prepare('SELECT COUNT(*) AS c FROM audit_log').get().c;
  let items;
  if (entityType) {
    items = db
      .prepare('SELECT * FROM audit_log WHERE entity_type = ? ORDER BY id DESC LIMIT ?')
      .all(entityType, limit);
  } else {
    items = db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit);
  }
  res.json({ items, total });
});

export default router;
