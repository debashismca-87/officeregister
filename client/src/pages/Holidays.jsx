import { useEffect, useState } from 'react';
import { CalendarDays, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useToast } from '../toast.jsx';
import CardTable from '../components/CardTable.jsx';
import {
  Alert,
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorBlock,
  Field,
  LoadingBlock,
  Modal,
  PageHeader
} from '../ui.jsx';
import { csvToObjects, currentYear, downloadCsv, formatDate, formatWeekday } from '../format.js';

const HOLIDAY_TYPES = ['Public Holiday', 'Company Holiday', 'Optional Holiday'];
const TYPE_TONES = { 'Public Holiday': 'blue', 'Company Holiday': 'green', 'Optional Holiday': 'amber' };

/** Leave across a changed holiday is counted again; say so when that happened. */
const leaveNote = ({ leave_updated: count }) =>
  count > 0 ? ` ${count} leave request${count === 1 ? ' was' : 's were'} updated.` : '';

export default function Holidays() {
  const toast = useToast();
  const [holidays, setHolidays] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [year, setYear] = useState(Number(currentYear()));

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ date: '', name: '', type: 'Public Holiday' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleting, setDeleting] = useState(null);
  const [busyDelete, setBusyDelete] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState(null);
  const [importFileName, setImportFileName] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const [importResult, setImportResult] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api('/holidays')
      .then((res) => {
        if (active) setHolidays(res.holidays);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  function openCreate() {
    setEditing(null);
    setForm({ date: '', name: '', type: 'Public Holiday' });
    setFormError('');
    setModalOpen(true);
  }

  function openEdit(holiday) {
    setEditing(holiday);
    setForm({ date: holiday.date, name: holiday.name, type: holiday.type });
    setFormError('');
    setModalOpen(true);
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      if (editing) {
        const res = await api(`/holidays/${editing.id}`, { method: 'PUT', body: form });
        toast.success(`Holiday updated.${leaveNote(res)}`);
      } else {
        const res = await api('/holidays', { method: 'POST', body: form });
        toast.success(`Holiday added.${leaveNote(res)}`);
      }
      setModalOpen(false);
      setReloadKey((n) => n + 1);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusyDelete(true);
    try {
      const res = await api(`/holidays/${deleting.id}`, { method: 'DELETE' });
      toast.success(`${deleting.name} was removed from the holiday calendar.${leaveNote(res)}`);
      setDeleting(null);
      setReloadKey((n) => n + 1);
    } finally {
      setBusyDelete(false);
    }
  }

  function openImport() {
    setImportRows(null);
    setImportFileName('');
    setImportError('');
    setImportResult(null);
    setImportOpen(true);
  }

  async function onFileChange(event) {
    const file = event.target.files?.[0];
    setImportError('');
    setImportResult(null);
    if (!file) {
      setImportRows(null);
      setImportFileName('');
      return;
    }
    try {
      const text = await file.text();
      const rows = csvToObjects(text);
      setImportRows(rows);
      setImportFileName(file.name);
    } catch {
      setImportError('Could not read that file. Choose a CSV file.');
      setImportRows(null);
    }
  }

  async function runImport() {
    if (!importRows || importRows.length === 0) return;
    setImportBusy(true);
    setImportError('');
    try {
      const res = await api('/holidays/import', { method: 'POST', body: { rows: importRows } });
      setImportResult(res);
      if (res.created > 0) {
        toast.success(`Imported ${res.created} holiday${res.created === 1 ? '' : 's'}.${leaveNote(res)}`);
        setReloadKey((n) => n + 1);
      }
    } catch (err) {
      setImportError(err.message);
    } finally {
      setImportBusy(false);
    }
  }

  function downloadTemplate() {
    downloadCsv(
      'holidays-template.csv',
      ['date', 'name', 'type'],
      [
        ['2027-01-26', 'Republic Day', 'Public Holiday'],
        ['2027-03-08', 'Company Foundation Day', 'Company Holiday']
      ]
    );
  }

  const years = [Number(currentYear()) - 1, Number(currentYear()), Number(currentYear()) + 1];
  const visible = (holidays || []).filter((holiday) => Number(holiday.date.slice(0, 4)) === year);

  return (
    <>
      <PageHeader
        title="Holidays"
        subtitle="Company holiday calendar. Holidays are excluded from leave counts and attendance expectations."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={openImport}>
              <Download size={16} aria-hidden="true" /> Import CSV
            </button>
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} aria-hidden="true" /> Add holiday
            </button>
          </>
        }
      />

      <div className="filter-bar">
        <select
          className="input filter-select"
          aria-label="Holiday year"
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
        >
          {years.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <span className="filter-count" role="status">
          {loading ? 'Updating…' : `${visible.length} holiday${visible.length === 1 ? '' : 's'} in ${year}`}
        </span>
      </div>

      {error && !holidays ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : loading && !holidays ? (
        <LoadingBlock label="Loading holiday calendar" />
      ) : visible.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<CalendarDays size={20} aria-hidden="true" />}
            title={`No holidays added for ${year}`}
            text="Add company and public holidays so leave day counts and the attendance register match the working calendar."
            action={
              <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
                <Plus size={14} aria-hidden="true" /> Add holiday
              </button>
            }
          />
        </div>
      ) : (
        <div className="table-wrap">
          <CardTable>
            <thead>
              <tr>
                <th>Date</th>
                <th>Day</th>
                <th>Holiday</th>
                <th>Type</th>
                <th className="actions-col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((holiday) => (
                <tr key={holiday.id}>
                  <td className="nowrap">{formatDate(holiday.date)}</td>
                  <td>{formatWeekday(holiday.date)}</td>
                  <td>
                    <span className="entity-name-plain">{holiday.name}</span>
                  </td>
                  <td>
                    <Badge tone={TYPE_TONES[holiday.type] || 'neutral'}>{holiday.type}</Badge>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        onClick={() => openEdit(holiday)}
                        aria-label={`Edit ${holiday.name}`}
                        title="Edit"
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-ghost-danger"
                        onClick={() => setDeleting(holiday)}
                        aria-label={`Delete ${holiday.name}`}
                        title="Delete"
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </CardTable>
        </div>
      )}

      <Modal
        open={modalOpen}
        title={editing ? 'Edit holiday' : 'Add holiday'}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
        size="md"
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setModalOpen(false)}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" form="holiday-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add holiday'}
            </button>
          </>
        }
      >
        <form id="holiday-form" className="modal-form" onSubmit={save}>
          {formError ? <Alert>{formError}</Alert> : null}
          <div className="form-grid">
            <Field label="Date" htmlFor="holiday-date">
              <input
                id="holiday-date"
                className="input"
                type="date"
                value={form.date}
                onChange={(event) => setForm((prev) => ({ ...prev, date: event.target.value }))}
                required
              />
            </Field>
            <Field label="Type" htmlFor="holiday-type">
              <select
                id="holiday-type"
                className="input"
                value={form.type}
                onChange={(event) => setForm((prev) => ({ ...prev, type: event.target.value }))}
              >
                {HOLIDAY_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </Field>
            <div className="span-2">
              <Field label="Holiday name" htmlFor="holiday-name">
                <input
                  id="holiday-name"
                  className="input"
                  value={form.name}
                  onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder="e.g. Republic Day"
                  required
                  maxLength={120}
                />
              </Field>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={importOpen}
        title="Import holidays from CSV"
        onClose={() => {
          if (!importBusy) setImportOpen(false);
        }}
        size="md"
        footer={
          <>
            {importResult ? (
              <button type="button" className="btn btn-primary" onClick={() => setImportOpen(false)}>
                Done
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setImportOpen(false)}
                  disabled={importBusy}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={runImport}
                  disabled={importBusy || !importRows || importRows.length === 0}
                >
                  {importBusy ? 'Importing…' : `Import ${importRows?.length || 0} row${importRows?.length === 1 ? '' : 's'}`}
                </button>
              </>
            )}
          </>
        }
      >
        {importError ? <Alert>{importError}</Alert> : null}
        <p className="confirm-text">
          Upload a CSV with the columns <strong>date</strong> (YYYY-MM-DD), <strong>name</strong> and optional{' '}
          <strong>type</strong> (Public Holiday, Company Holiday or Optional Holiday).
        </p>
        <div className="row-actions" style={{ justifyContent: 'flex-start' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={downloadTemplate}>
            <Download size={14} aria-hidden="true" /> Download template
          </button>
        </div>
        {!importResult ? (
          <>
            <Field label="CSV file" htmlFor="holiday-csv">
              <input
                id="holiday-csv"
                className="input input-file"
                type="file"
                accept=".csv,text/csv"
                onChange={onFileChange}
              />
            </Field>
            {importRows ? (
              <p className="field-hint">
                {importFileName}: {importRows.length} row{importRows.length === 1 ? '' : 's'} ready to import.
              </p>
            ) : null}
          </>
        ) : (
          <div className="import-result">
            <p className="confirm-text">
              <strong>{importResult.created}</strong> created, <strong>{importResult.skipped}</strong> skipped.
            </p>
            {importResult.errors.length > 0 ? (
              <ul className="import-errors">
                {importResult.errors.slice(0, 12).map((item, index) => (
                  <li key={index}>
                    Row {item.row}: {item.message}
                  </li>
                ))}
                {importResult.errors.length > 12 ? (
                  <li>…and {importResult.errors.length - 12} more.</li>
                ) : null}
              </ul>
            ) : null}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete holiday"
        message={
          deleting
            ? `Remove ${deleting.name} (${formatDate(deleting.date)}) from the holiday calendar? Leave counts will include that date as a working day again.`
            : ''
        }
        confirmLabel="Delete holiday"
        busy={busyDelete}
        onConfirm={confirmDelete}
        onClose={() => {
          if (!busyDelete) setDeleting(null);
        }}
      />
    </>
  );
}
