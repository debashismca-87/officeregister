import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowUpDown,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Users as UsersIcon
} from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import CardTable from '../components/CardTable.jsx';
import {
  Alert,
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorBlock,
  Field,
  Modal,
  PageHeader,
  SkeletonTable,
  StatusBadge
} from '../ui.jsx';
import { csvToObjects, downloadCsv, formatCurrency, formatDate } from '../format.js';

const PAGE_SIZE = 10;

export default function Employees() {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get('q') || '';
  const departmentId = searchParams.get('departmentId') || '';
  const status = searchParams.get('status') || '';
  const sortBy = searchParams.get('sortBy') || 'name';
  const sortDir = searchParams.get('sortDir') === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number(searchParams.get('page')) || 1);

  const [departments, setDepartments] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;
  const setSearchParamsRef = useRef(setSearchParams);
  setSearchParamsRef.current = setSearchParams;

  useEffect(() => {
    let active = true;
    api('/departments')
      .then((res) => {
        if (active) setDepartments(res.departments);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (q.trim()) params.set('q', q.trim());
        if (departmentId) params.set('departmentId', departmentId);
        if (status) params.set('status', status);
        params.set('sortBy', sortBy);
        params.set('sortDir', sortDir);
        params.set('page', String(page));
        params.set('pageSize', String(PAGE_SIZE));
        const res = await api(`/employees?${params.toString()}`);
        if (active) {
          setData(res);
          setError('');
        }
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [q, departmentId, status, sortBy, sortDir, page, reloadKey]);

  // Only correct the URL when a new server response arrives. The effect depends on `data`
  // alone on purpose: React Router recreates `setSearchParams` on every URL change, and
  // re-running here on URL changes would compare a fresh URL against the previous page's
  // data and undo pagination clicks. Refs supply the latest params and setter.
  useEffect(() => {
    if (!data?.page) return;
    const current = searchParamsRef.current;
    if (Number(current.get('page') || 1) === data.page) return;
    const next = new URLSearchParams(current);
    next.set('page', String(data.page));
    setSearchParamsRef.current(next, { replace: true });
  }, [data]);

  function updateParams(patch, { resetPage = true } = {}) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        Object.entries(patch).forEach(([key, value]) => {
          if (value === '' || value === null || value === undefined) next.delete(key);
          else next.set(key, String(value));
        });
        if (resetPage) next.delete('page');
        return next;
      },
      { replace: true }
    );
  }

  function handleSort(field) {
    if (sortBy === field) {
      updateParams({ sortBy: field, sortDir: sortDir === 'asc' ? 'desc' : 'asc' });
    } else {
      updateParams({ sortBy: field, sortDir: 'asc' });
    }
  }

  const hasFilters = Boolean(q || departmentId || status);

  function clearFilters() {
    updateParams({ q: '', departmentId: '', status: '' });
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/employees/${deleting.id}`, { method: 'DELETE' });
      toast.success(`${deleting.first_name} ${deleting.last_name} was deleted.`);
      setDeleting(null);
      setReloadKey((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Employees"
        subtitle="Employee records, department allocation, onboarding and portal access."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setImportOpen(true)}>
              <Upload size={16} aria-hidden="true" /> Import CSV
            </button>
            <Link to="/employees/new" className="btn btn-primary">
              <Plus size={16} aria-hidden="true" /> Add employee
            </Link>
          </>
        }
      />

      <div className="filter-bar">
        <div className="search-wrap">
          <Search size={16} aria-hidden="true" />
          <input
            className="input"
            type="search"
            placeholder="Search name, code, email, designation"
            aria-label="Search employees"
            value={q}
            onChange={(event) => updateParams({ q: event.target.value })}
          />
        </div>
        <select
          className="input filter-select"
          aria-label="Filter by department"
          value={departmentId}
          onChange={(event) => updateParams({ departmentId: event.target.value })}
        >
          <option value="">All departments</option>
          {departments.map((dept) => (
            <option key={dept.id} value={dept.id}>
              {dept.name}
            </option>
          ))}
        </select>
        <select
          className="input filter-select"
          aria-label="Filter by status"
          value={status}
          onChange={(event) => updateParams({ status: event.target.value })}
        >
          <option value="">All statuses</option>
          <option value="Active">Active</option>
          <option value="On Leave">On Leave</option>
          <option value="Resigned">Resigned</option>
        </select>
        <select
          className="input filter-select phone-only"
          aria-label="Sort employees"
          value={`${sortBy}:${sortDir}`}
          onChange={(event) => {
            const [field, dir] = event.target.value.split(':');
            updateParams({ sortBy: field, sortDir: dir });
          }}
        >
          {[
            ['name', 'Name', 'A–Z', 'Z–A'],
            ['department', 'Department', 'A–Z', 'Z–A'],
            ['joining', 'Joined', 'oldest', 'newest'],
            ['status', 'Status', 'A–Z', 'Z–A'],
            ['salary', 'Salary', 'lowest', 'highest']
          ].flatMap(([field, label, up, down]) => [
            <option key={field} value={`${field}:asc`}>
              Sort: {label}, {up}
            </option>,
            <option key={`${field}-desc`} value={`${field}:desc`}>
              Sort: {label}, {down}
            </option>
          ])}
        </select>
        {hasFilters ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
            Clear filters
          </button>
        ) : null}
        <span className="filter-count" role="status">
          {loading ? 'Updating…' : data ? `${data.total} employee${data.total === 1 ? '' : 's'}` : ''}
        </span>
      </div>

      {error && !data ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : loading && !data ? (
        <SkeletonTable rows={7} cols={6} label="Loading employees" />
      ) : data && data.items.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<UsersIcon size={20} aria-hidden="true" />}
            title="No employees found"
            text={
              hasFilters
                ? 'No records match these filters. Adjust the search or clear the filters.'
                : 'Add your first employee to start building the company directory.'
            }
            action={
              hasFilters ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>
                  Clear filters
                </button>
              ) : (
                <Link to="/employees/new" className="btn btn-primary btn-sm">
                  <Plus size={14} aria-hidden="true" /> Add employee
                </Link>
              )
            }
          />
        </div>
      ) : data ? (
        <>
          <div className={`table-wrap${loading ? ' is-loading' : ''}`}>
            <CardTable>
              <thead>
                <tr>
                  <SortHeader label="Employee" field="name" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Department" field="department" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                  <th>Designation</th>
                  <SortHeader label="Joined" field="joining" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Status" field="status" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Monthly salary" field="salary" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} className="num" />
                  <th className="actions-col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((emp) => (
                  <tr key={emp.id}>
                    <td>
                      <div className="entity">
                        <Avatar
                          first={emp.first_name}
                          last={emp.last_name}
                          deptCode={emp.department_code}
                          photoOf={emp.has_photo ? emp.id : null}
                        />
                        <div className="entity-text">
                          <Link to={`/employees/${emp.id}`} className="entity-name">
                            {emp.first_name} {emp.last_name}
                          </Link>
                          <span className="entity-meta">{emp.employee_code}</span>
                        </div>
                      </div>
                    </td>
                    <td>{emp.department_name || '—'}</td>
                    <td>{emp.designation}</td>
                    <td className="nowrap">{formatDate(emp.joining_date)}</td>
                    <td>
                      <StatusBadge status={emp.status} />
                    </td>
                    <td className="num">{formatCurrency(emp.monthly_salary)}</td>
                    <td>
                      <div className="row-actions">
                        <Link
                          to={`/employees/${emp.id}`}
                          className="btn btn-ghost btn-icon"
                          aria-label={`View ${emp.first_name} ${emp.last_name}`}
                          title="View"
                        >
                          <Eye size={16} aria-hidden="true" />
                        </Link>
                        <Link
                          to={`/employees/${emp.id}/edit`}
                          className="btn btn-ghost btn-icon"
                          aria-label={`Edit ${emp.first_name} ${emp.last_name}`}
                          title="Edit"
                        >
                          <Pencil size={16} aria-hidden="true" />
                        </Link>
                        {user.role === 'admin' ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon btn-ghost-danger"
                            onClick={() => setDeleting(emp)}
                            aria-label={`Delete ${emp.first_name} ${emp.last_name}`}
                            title="Delete"
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </CardTable>
          </div>

          <nav className="pager" aria-label="Employee pages">
            <span className="pager-info">
              Showing {(data.page - 1) * data.pageSize + 1}–{Math.min(data.page * data.pageSize, data.total)} of{' '}
              {data.total} · page size {PAGE_SIZE}
            </span>
            <div className="pager-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={data.page <= 1}
                onClick={() => updateParams({ page: data.page - 1 }, { resetPage: false })}
              >
                Previous
              </button>
              <span className="pager-page">
                Page {data.page} of {data.totalPages}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={data.page >= data.totalPages}
                onClick={() => updateParams({ page: data.page + 1 }, { resetPage: false })}
              >
                Next
              </button>
            </div>
          </nav>
        </>
      ) : null}

      {importOpen ? (
        <ImportEmployeesModal
          onClose={() => setImportOpen(false)}
          onImported={(message) => {
            toast.success(message);
            setReloadKey((n) => n + 1);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete employee"
        message={
          deleting
            ? `Delete ${deleting.first_name} ${deleting.last_name} (${deleting.employee_code})? Their attendance, leave requests, documents, onboarding checklist, draft payslips and portal login are removed permanently. Employees with processed or paid payslips, or payslips in a locked month, cannot be deleted — mark them as Resigned instead.`
            : ''
        }
        confirmLabel="Delete employee"
        busy={busy}
        onConfirm={confirmDelete}
        onClose={() => {
          if (!busy) setDeleting(null);
        }}
      />
    </>
  );
}

function SortHeader({ label, field, sortBy, sortDir, onSort, className = '' }) {
  const active = sortBy === field;
  const ariaSort = active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
  return (
    <th className={className} aria-sort={ariaSort}>
      <button
        type="button"
        className={`sort-btn${active ? ' active' : ''}`}
        onClick={() => onSort(field)}
        title={`Sort by ${label.toLowerCase()}`}
      >
        {label}
        <ArrowUpDown size={13} aria-hidden="true" />
      </button>
    </th>
  );
}

function ImportEmployeesModal({ onClose, onImported }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  async function onFileChange(event) {
    const file = event.target.files?.[0];
    setError('');
    setResult(null);
    if (!file) {
      setRows(null);
      setFileName('');
      return;
    }
    try {
      const text = await file.text();
      const parsed = csvToObjects(text);
      setRows(parsed);
      setFileName(file.name);
      if (parsed.length === 0) setError('The CSV has no data rows below the header.');
    } catch {
      setError('Could not read that file. Choose a CSV file.');
      setRows(null);
    }
  }

  async function runImport() {
    if (!rows || rows.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const res = await api('/employees/import', { method: 'POST', body: { rows } });
      setResult(res);
      if (res.created > 0) {
        onImported(`${res.created} employee${res.created === 1 ? '' : 's'} imported with onboarding checklists.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function downloadTemplate() {
    downloadCsv(
      'employees-template.csv',
      [
        'first_name',
        'last_name',
        'email',
        'phone',
        'department',
        'designation',
        'joining_date',
        'employment_type',
        'status',
        'exit_date',
        'exit_reason',
        'monthly_salary',
        'gender',
        'dob',
        'address',
        'bank_name',
        'bank_account',
        'bank_ifsc',
        'pan',
        'uan',
        'esi_number'
      ],
      [
        [
          'Amit',
          'Saha',
          'amit.saha@chakraborty.in',
          '+91 98300 00000',
          'ENG',
          'Software Engineer',
          '2027-01-04',
          'Full-time',
          'Active',
          '',
          '',
          '48000',
          'Male',
          '1998-05-10',
          'Kolkata',
          '',
          '',
          '',
          '',
          '',
          ''
        ]
      ]
    );
  }

  return (
    <Modal
      open
      title="Import employees from CSV"
      onClose={() => {
        if (!busy) onClose();
      }}
      size="md"
      footer={
        result ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={runImport}
              disabled={busy || !rows || rows.length === 0}
            >
              {busy ? 'Importing…' : `Import ${rows?.length || 0} row${rows?.length === 1 ? '' : 's'}`}
            </button>
          </>
        )
      }
    >
      {error ? <Alert>{error}</Alert> : null}
      {!result ? (
        <>
          <p className="confirm-text">
            Required columns: <strong>first_name</strong>, <strong>last_name</strong>, <strong>email</strong>,{' '}
            <strong>department</strong> (name or code), <strong>designation</strong>, <strong>joining_date</strong>{' '}
            (YYYY-MM-DD) and <strong>monthly_salary</strong>. Optional: phone, employment_type, status, gender, dob,
            address, exit_date, exit_reason (exit_date is required when status is Resigned), bank_name, bank_account,
            bank_ifsc, pan, uan, esi_number. In Excel, format the account and UAN columns as text first, or it changes
            long numbers.
          </p>
          <div className="row-actions" style={{ justifyContent: 'flex-start' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={downloadTemplate}>
              <Upload size={14} aria-hidden="true" /> Download template
            </button>
          </div>
          <Field label="CSV file" htmlFor="employee-csv">
            <input
              id="employee-csv"
              className="input input-file"
              type="file"
              accept=".csv,text/csv"
              onChange={onFileChange}
            />
          </Field>
          {rows ? (
            <p className="field-hint">
              {fileName}: {rows.length} row{rows.length === 1 ? '' : 's'} ready to import. Each new employee gets a
              portal-ready onboarding checklist automatically.
            </p>
          ) : null}
        </>
      ) : (
        <div className="import-result">
          <p className="confirm-text">
            <strong>{result.created}</strong> created, <strong>{result.skipped}</strong> skipped.
          </p>
          {result.errors.length > 0 ? (
            <ul className="import-errors">
              {result.errors.slice(0, 12).map((item, index) => (
                <li key={index}>
                  Row {item.row}
                  {item.email ? ` (${item.email})` : ''}: {item.message}
                </li>
              ))}
              {result.errors.length > 12 ? <li>…and {result.errors.length - 12} more.</li> : null}
            </ul>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
