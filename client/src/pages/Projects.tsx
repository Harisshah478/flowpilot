import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderKanban, Plus } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useUsers } from '../hooks';
import { Empty, ErrorBox, fmtDate, Modal, PageLoading, Spinner, Status, useLoad, useToast } from '../ui';

export default function Projects() {
  const nav = useNavigate();
  const { can } = useAuth();
  const [showNew, setShowNew] = useState(false);
  const { data, error, loading, reload } = useLoad<any[]>(() => api.get('/projects'), []);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Projects</h1>
          <p>Every task keeps a link to the meeting, document or workflow it came from.</p>
        </div>
        {can('manager') && (
          <button className="btn primary" onClick={() => setShowNew(true)}>
            <Plus size={16} /> New project
          </button>
        )}
      </div>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data ? (
        <PageLoading />
      ) : !data?.length ? (
        <div className="card">
          <Empty icon={<FolderKanban />} title="No projects yet">
            Confirm a meeting to create one automatically, or start one here.
          </Empty>
        </div>
      ) : (
        <div className="grid grid-3">
          {data.map((p) => {
            const pct = p.stats.total ? Math.round((p.stats.done / p.stats.total) * 100) : 0;
            return (
              <button key={p._id} className="card stack" style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }} onClick={() => nav(`/projects/${p._id}`)}>
                <div className="spread">
                  <h3 style={{ margin: 0 }}>{p.name}</h3>
                  <Status value={p.status} />
                </div>
                <div className="small muted">
                  Owner {p.ownerId?.name || '-'} · ends {fmtDate(p.endDate)}
                </div>
                <div className="progress" aria-label={`${pct}% complete`}>
                  <div style={{ width: `${pct}%` }} />
                </div>
                <div className="spread small">
                  <span>
                    {p.stats.done}/{p.stats.total} tasks done
                  </span>
                  {p.stats.overdue > 0 && <span className="badge red">{p.stats.overdue} overdue</span>}
                </div>
              </button>
            );
          })}
        </div>
      )}
      {showNew && <NewProject onClose={() => setShowNew(false)} onCreated={(id) => nav(`/projects/${id}`)} />}
    </div>
  );
}

function NewProject({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const users = useUsers();
  const toast = useToast();
  const [f, setF] = useState({ name: '', description: '', ownerId: '', startDate: '', endDate: '' });
  const [members, setMembers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title="New project"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy || f.name.trim().length < 2}
            onClick={async () => {
              setBusy(true);
              try {
                const p = await api.post('/projects', { ...f, ownerId: f.ownerId || undefined, startDate: f.startDate || null, endDate: f.endDate || null, memberIds: members.length ? members : undefined });
                toast('Project created', 'success');
                onCreated(p._id);
              } catch (e: any) {
                setError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Spinner />} Create project
          </button>
        </>
      }
    >
      {error && <ErrorBox error={error} />}
      <label className="field">
        Name
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
      </label>
      <label className="field">
        Description
        <textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </label>
      <div className="form-grid">
        <label className="field">
          Owner
          <select value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}>
            <option value="">Me</option>
            {users.map((u) => (
              <option key={u._id} value={u._id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Start
          <input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
        </label>
        <label className="field">
          End
          <input type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />
        </label>
      </div>
      <div className="field">
        <strong className="small">Members</strong>
        <div className="row wrap">
          {users.map((u) => (
            <label key={u._id} className={`badge ${members.includes(u._id) ? 'blue' : ''}`} style={{ cursor: 'pointer', padding: '4px 9px' }}>
              <input type="checkbox" checked={members.includes(u._id)} onChange={(e) => setMembers(e.target.checked ? [...members, u._id] : members.filter((m) => m !== u._id))} style={{ marginRight: 4 }} />
              {u.name}
            </label>
          ))}
        </div>
      </div>
    </Modal>
  );
}
