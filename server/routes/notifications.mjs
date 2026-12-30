import { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired } from '../auth.mjs';

const router = Router();
router.use(authRequired);

router.get('/', (req, res) => {
  const notifications = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY read ASC, created_at DESC, id DESC LIMIT 40')
    .all(req.user.id);
  const unreadCount = db
    .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0')
    .get(req.user.id).c;
  res.json({ notifications, unreadCount });
});

router.patch('/:id/read', (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT id, user_id FROM notifications WHERE id = ?').get(id);
  if (!row || row.user_id !== req.user.id) return res.status(404).json({ error: 'Notification not found.' });
  db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(id);
  const unreadCount = db
    .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0')
    .get(req.user.id).c;
  res.json({ unreadCount });
});

router.post('/read-all', (req, res) => {
  db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ unreadCount: 0 });
});

export default router;
