import { Router } from 'express';
import { authRequired, requireRole } from '../auth.mjs';
import { logAudit } from '../audit.mjs';
import { mailEnabled, mailStatus, sendTestMail } from '../mail.mjs';

const router = Router();
router.use(authRequired, requireRole('admin'), (req, res, next) => {
  if (!req.user.isOwner) return res.status(403).json({ error: 'Only a company owner can manage email.' });
  next();
});

router.get('/', (req, res) => res.json(mailStatus()));

router.post('/test', async (req, res) => {
  if (!mailEnabled) return res.status(409).json({ error: 'Email is not set up.' });
  try {
    await sendTestMail(req.user.email, req.user.name);
  } catch (err) {
    return res.status(502).json({ error: `The email could not be sent. ${err.message}` });
  }
  logAudit(req, 'sent test email', 'User', req.user.id, req.user.email);
  res.json({ message: `Test email sent to ${req.user.email}.` });
});

export default router;
