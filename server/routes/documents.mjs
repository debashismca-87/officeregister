import express, { Router } from 'express';
import { db } from '../db.mjs';
import { authRequired, requireRole } from '../auth.mjs';
import { DOCUMENT_CATEGORIES, nowStamp, str } from '../util.mjs';
import { logAudit } from '../audit.mjs';

const router = Router();
router.use(authRequired);

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]);

function canAccessEmployee(req, employeeId) {
  if (req.user.role !== 'employee') return true;
  return req.user.employeeId === employeeId;
}

router.get('/employees/:id/documents', (req, res) => {
  const employeeId = Number(req.params.id);
  if (!canAccessEmployee(req, employeeId)) {
    return res.status(403).json({ error: 'You can only view your own documents.' });
  }
  const employee = db.prepare('SELECT id FROM employees WHERE id = ?').get(employeeId);
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });

  const documents = db
    .prepare(
      `SELECT id, employee_id, category, title, file_name, mime_type, size, uploaded_by_name, uploaded_at
       FROM employee_documents WHERE employee_id = ? ORDER BY uploaded_at DESC, id DESC`
    )
    .all(employeeId);
  res.json({ documents });
});

router.post('/employees/:id/documents', requireRole('admin', 'hr'), express.json({ limit: '10mb' }), (req, res) => {
  const employeeId = Number(req.params.id);
  const body = req.body ?? {};
  const title = str(body.title).slice(0, 150);
  const category = DOCUMENT_CATEGORIES.includes(str(body.category)) ? str(body.category) : 'Other';
  const fileName = str(body.file_name).slice(0, 200);
  const mimeType = str(body.mime_type);
  const data = typeof body.data === 'string' ? body.data : '';

  if (!title) return res.status(400).json({ error: 'Document title is required.' });
  if (!fileName) return res.status(400).json({ error: 'Choose a file to upload.' });
  if (!ALLOWED_MIME.has(mimeType)) {
    return res.status(400).json({ error: 'Supported file types: PDF, PNG, JPG, WebP, DOC/DOCX, TXT and CSV.' });
  }
  if (!data) return res.status(400).json({ error: 'The uploaded file is empty.' });

  let buffer;
  try {
    buffer = Buffer.from(data, 'base64');
  } catch {
    return res.status(400).json({ error: 'The uploaded file could not be read.' });
  }
  if (buffer.length === 0) return res.status(400).json({ error: 'The uploaded file is empty.' });
  if (buffer.length > MAX_BYTES) {
    return res.status(400).json({ error: 'Documents must be 5 MB or smaller.' });
  }

  const employee = db.prepare('SELECT id, first_name, last_name FROM employees WHERE id = ?').get(employeeId);
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });

  const result = db
    .prepare(
      `INSERT INTO employee_documents
        (employee_id, category, title, file_name, mime_type, size, content, uploaded_by, uploaded_by_name, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(employeeId, category, title, fileName, mimeType, buffer.length, buffer, req.user.id, req.user.name, nowStamp());

  const document = db
    .prepare(
      `SELECT id, employee_id, category, title, file_name, mime_type, size, uploaded_by_name, uploaded_at
       FROM employee_documents WHERE id = ?`
    )
    .get(Number(result.lastInsertRowid));

  logAudit(req, 'uploaded document', 'Document', document.id, `${title} for ${employee.first_name} ${employee.last_name}`);
  res.status(201).json({ document });
});

router.get('/documents/:id/download', (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM employee_documents WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Document not found.' });
  if (!canAccessEmployee(req, row.employee_id)) {
    return res.status(403).json({ error: 'You can only download your own documents.' });
  }

  const buffer = Buffer.from(row.content);
  res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${row.file_name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(row.file_name)}`
  );
  res.setHeader('Content-Length', buffer.length);
  res.send(buffer);
});

router.delete('/documents/:id', requireRole('admin', 'hr'), (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT id, title, employee_id FROM employee_documents WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Document not found.' });
  db.prepare('DELETE FROM employee_documents WHERE id = ?').run(id);
  logAudit(req, 'deleted document', 'Document', id, `${row.title} deleted from employee #${row.employee_id}`);
  res.json({ message: 'Document deleted.' });
});

export default router;
