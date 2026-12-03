import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { ErrorBox, Modal, PageLoading, Spinner, useLoad, useToast } from '../ui';

const ROLE_HELP: Record<string, string> = {
  admin: 'Everything, including people, roles and workflows',
  manager: 'Projects, confirming meetings, cancelling runs, audit log',
  employee: 'Upload meetings and documents, work on tasks',
  approver: 'Decide approvals assigned to them',
  auditor: 'Read-only access to everything, including history',
};

export default function Admin() {
  const { can, ai } = useAuth();
  const toast = useToast();
  const users = useLoad<any[]>(() => api.get('/admin/users'), []);
  const deps = useLoad<any[]>(() => api.get('/admin/departments'), []);
  const [editing, setEditing] = useState<any>(null);
  const [newDep, setNewDep] = useState('');

  if (!users.data || !deps.data) return <PageLoading />;
  const depName = (id?: string) => deps.data!.find((d) => d._id === id)?.name || '-';
  const userName = (id?: string) => users.data!.find((u) => u._id === id)?.name || '-';

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="page-head">
        <div>
          <h1>People & roles</h1>
          <p>Roles decide what each person can do. Permissions are checked on the server, not just hidden in the interface.</p>
        </div>
        {can() && (
          <button className="btn primary" onClick={() => setEditing({ name: '', email: '', role: 'employee', password: '' })}>
            <Plus size={16} /> Add person
          </button>
        )}
      </div>

      <div className="card flush table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Department</th>
              <th>Reports to</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {users.data.map((u) => (
              <tr key={u._id} className={can() ? 'clickable' : ''} onClick={() => can() && setEditing({ ...u, password: '' })}>
                <td>
                  <strong>{u.name}</strong>
                </td>
                <td>{u.email}</td>
                <td>
                  <span className="badge blue" title={ROLE_HELP[u.role]}>
                    {u.role}
                  </span>
                </td>
                <td>{depName(u.departmentId)}</td>
                <td>{userName(u.managerId)}</td>
                <td>{u.active ? <span className="badge green">Active</span> : <span className="badge">Disabled</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>Departments</h2>
          {deps.data.map((d) => (
            <div key={d._id} className="spread" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
              <span>
                {d.name} <span className="small muted">· head {userName(d.headUserId)}</span>
              </span>
              {can() && (
                <button
                  className="btn ghost icon"
                  aria-label={`Delete ${d.name}`}
                  onClick={async () => {
                    try {
                      await api.del(`/admin/departments/${d._id}`);
                      deps.reload();
                    } catch (e: any) {
                      toast(e.message, 'error');
                    }
                  }}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
          {can() && (
            <div className="row mt">
              <input value={newDep} onChange={(e) => setNewDep(e.target.value)} placeholder="New department" />
              <button
                className="btn"
                disabled={newDep.trim().length < 2}
                onClick={async () => {
                  await api.post('/admin/departments', { name: newDep });
                  setNewDep('');
                  deps.reload();
                }}
              >
                Add
              </button>
            </div>
          )}
        </div>
        <div className="card">
          <h2>What each role can do</h2>
          {Object.entries(ROLE_HELP).map(([r, h]) => (
            <div key={r} style={{ padding: '5px 0' }}>
              <span className="badge blue">{r}</span> <span className="small">{h}</span>
            </div>
          ))}
          <h3 className="mt">AI services</h3>
          <div className="small">Text understanding: {ai?.llm}</div>
          <div className="small">Speech to text: {ai?.stt}</div>
          <div className="small">Scanned documents: {ai?.ocr}</div>
          <div className="small muted mt">Set ANTHROPIC_API_KEY / STT_API_KEY in server/.env to switch these on.</div>
        </div>
      </div>

      {editing && (
        <EditUser
          user={editing}
          users={users.data}
          departments={deps.data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            users.reload();
            toast('Saved', 'success');
          }}
        />
      )}
    </div>
  );
}

function EditUser({ user, users, departments, onClose, onSaved }: any) {
  const [f, setF] = useState({ ...user, departmentId: user.departmentId || '', managerId: user.managerId || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isNew = !user._id;
  return (
    <Modal
      title={isNew ? 'Add person' : `Edit ${user.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              const body: any = { name: f.name, email: f.email, role: f.role, departmentId: f.departmentId || null, managerId: f.managerId || null, active: f.active };
              if (f.password) body.password = f.password;
              try {
                if (isNew) await api.post('/admin/users', body);
                else await api.patch(`/admin/users/${user._id}`, body);
                onSaved();
              } catch (e: any) {
                setError(e.message);
                setBusy(false);
              }
            }}
          >
            {busy && <Spinner />} Save
          </button>
        </>
      }
    >
      {error && <ErrorBox error={error} />}
      <div className="form-grid">
        <label className="field">
          Name
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        <label className="field">
          Email
          <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </label>
        <label className="field">
          Role
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            {Object.keys(ROLE_HELP).map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <span className="hint">{ROLE_HELP[f.role]}</span>
        </label>
        <label className="field">
          Department
          <select value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}>
            <option value="">-</option>
            {departments.map((d: any) => (
              <option key={d._id} value={d._id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Reports to
          <select value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })}>
            <option value="">-</option>
            {users
              .filter((u: any) => u._id !== user._id)
              .map((u: any) => (
                <option key={u._id} value={u._id}>
                  {u.name}
                </option>
              ))}
          </select>
          <span className="hint">Used for escalations and "manager" approvals.</span>
        </label>
        <label className="field">
          {isNew ? 'Password' : 'New password (optional)'}
          <input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} minLength={8} />
        </label>
      </div>
      {!isNew && (
        <label className="row">
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Account active
        </label>
      )}
    </Modal>
  );
}
