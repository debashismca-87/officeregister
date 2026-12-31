import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { api, apiDownload, saveBlob } from '../api.js';
import { Alert, LoadingBlock, Modal } from '../ui.jsx';
import { formatCurrency, formatMonth } from '../format.js';

const FILES = [
  {
    kind: 'bank',
    title: 'Bank payment file',
    text: 'Processed payslips that are not paid yet. Banks use different layouts, so match the columns to your bank’s bulk payment sheet. After paying, use Mark paid.'
  },
  { kind: 'pf', title: 'PF return (ECR)', text: 'The text file to upload on the EPFO employer site.' },
  {
    kind: 'esi',
    title: 'ESI contribution',
    text: 'The columns of the monthly contribution sheet. Paste them into the template from the ESIC site.'
  }
];

export default function PayrollFilesModal({ month, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    api(`/payroll/files?month=${month}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [month]);

  async function download(kind) {
    setBusy(kind);
    setError('');
    try {
      const { blob, filename } = await apiDownload(`/payroll/files/${kind}?month=${month}`);
      saveBlob(blob, filename);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <Modal
      open
      title={`Bank and return files · ${formatMonth(month)}`}
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Close
        </button>
      }
    >
      {error ? <Alert>{error}</Alert> : null}
      {!data && !error ? <LoadingBlock label="Checking payslips" /> : null}
      {data
        ? FILES.map(({ kind, title, text }) => {
            const file = data[kind];
            return (
              <section key={kind} className="file-block" aria-label={title}>
                <div className="file-block-head">
                  <div>
                    <h3>{title}</h3>
                    <p className="field-hint">
                      {file.count} {file.count === 1 ? 'person' : 'people'} · {formatCurrency(file.total)}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => download(kind)}
                    disabled={Boolean(busy || file.blocked) || file.count === 0}
                    aria-label={`Download ${title}`}
                  >
                    <Download size={14} aria-hidden="true" /> Download
                  </button>
                </div>
                <p className="field-hint">{text}</p>
                {file.blocked ? <Alert tone="info">{file.blocked}</Alert> : null}
                {file.leftOut.length > 0 ? (
                  <Alert tone="warning">
                    <div>
                      <strong>Left out: {file.leftOut[0].reason.toLowerCase().replace('uan', 'UAN').replace('esi', 'ESI')}</strong>
                      <ul className="left-out">
                        {file.leftOut.map((person) => (
                          <li key={person.employee_id}>
                            <Link to={`/employees/${person.employee_id}/edit`}>{person.name}</Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </Alert>
                ) : null}
                {file.notes.map((note) => (
                  <p key={note} className="field-hint">
                    {note}
                  </p>
                ))}
              </section>
            );
          })
        : null}
      <p className="field-hint">
        These files hold account numbers, so delete them once used. Do not open and save them in Excel: it changes long numbers.
      </p>
    </Modal>
  );
}
