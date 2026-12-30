import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Inbox, RefreshCw, X } from 'lucide-react';
import { initials, toneFor } from './format.js';
import { useEmployeePhoto } from './photos.js';

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {subtitle ? <p className="page-sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </div>
  );
}

export function Badge({ tone = 'neutral', children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function StatusBadge({ status }) {
  return <Badge tone={toneFor(status)}>{status}</Badge>;
}

/** Pass `photo` when it is already loaded, or `photoOf` (an employee id) to fetch it. */
export function Avatar({ first, last, deptCode, size = '', photo = null, photoOf = null }) {
  const fetched = useEmployeePhoto(photoOf);
  const src = photo || fetched;
  if (src) {
    return <img className={`avatar avatar-photo${size ? ` ${size}` : ''}`} src={src} alt="" />;
  }
  return (
    <span className={`avatar${size ? ` ${size}` : ''} av-${deptCode || 'default'}`} aria-hidden="true">
      {initials(first, last)}
    </span>
  );
}

export function Field({ label, htmlFor, hint, error, children }) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && !error ? <p className="field-hint">{hint}</p> : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Modal({ open, title, onClose, children, footer, size = 'md' }) {
  const ref = useRef(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    if (!dialog.open) dialog.showModal();
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const handleCancel = (event) => {
      event.preventDefault();
      onCloseRef.current?.();
    };
    const handleClick = (event) => {
      if (event.target === dialog) onCloseRef.current?.();
    };
    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('click', handleClick);
    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('click', handleClick);
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog ref={ref} className={`modal modal-${size}`} aria-labelledby={titleId}>
      <div className="modal-card">
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => onCloseRef.current?.()}
            aria-label="Close dialog"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </dialog>
  );
}

/** If `onConfirm` throws, the message is shown in the dialog: a toast would be hidden behind it. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onClose
}) {
  const [error, setError] = useState('');
  useEffect(() => {
    if (open) setError('');
  }, [open]);

  async function confirm() {
    setError('');
    try {
      await onConfirm();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Modal
      open={open}
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            onClick={confirm}
            disabled={busy}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      {error ? <Alert>{error}</Alert> : null}
      <p className="confirm-text">{message}</p>
    </Modal>
  );
}

export function LoadingBlock({ label = 'Loading' }) {
  return (
    <div className="state-block" role="status">
      <span className="spinner" aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

export function ErrorBlock({ message, onRetry }) {
  return (
    <div className="state-block" role="alert">
      <AlertCircle size={22} aria-hidden="true" />
      <p>{message || 'Something went wrong.'}</p>
      {onRetry ? (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" /> Try again
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({ title, text, action, icon }) {
  return (
    <div className="empty-state">
      <span className="empty-icon">{icon || <Inbox size={20} aria-hidden="true" />}</span>
      <p className="empty-title">{title}</p>
      {text ? <p className="empty-text">{text}</p> : null}
      {action}
    </div>
  );
}

export function Alert({ tone = 'error', children }) {
  return (
    <div className={`alert alert-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function SkeletonTable({ rows = 6, cols = 5, label = 'Loading table' }) {
  return (
    <div role="status" aria-label={label}>
      <div className="table-wrap skeleton-wrap" aria-hidden="true">
        <table className="table skeleton-table">
          <tbody>
            {Array.from({ length: rows }).map((_, rowIndex) => (
              <tr key={rowIndex}>
                {Array.from({ length: cols }).map((__, colIndex) => (
                  <td key={colIndex}>
                    <span
                      className="skeleton-bar"
                      style={{ width: `${45 + ((rowIndex * 7 + colIndex * 13) % 40)}%` }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
