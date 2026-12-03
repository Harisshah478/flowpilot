import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ListChecks } from 'lucide-react';
import { api } from '../api';
import { useUsers } from '../hooks';
import TaskDrawer from '../components/TaskDrawer';
import { Empty, ErrorBox, fmtDate, isOverdue, PageLoading, Status, useLoad, useToast } from '../ui';

export default function MyTasks() {
  const [scope, setScope] = useState<'mine' | 'overdue'>('mine');
  const [open, setOpen] = useState<string | null>(null);
  const users = useUsers();
  const toast = useToast();
  const { data, error, loading, reload } = useLoad<any[]>(() => api.get(scope === 'mine' ? '/tasks?mine=true' : '/tasks?overdue=true'), [scope]);

  const markDone = async (t: any) => {
    try {
      await api.patch(`/tasks/${t._id}`, { status: 'done' });
      toast('Nice - task completed', 'success');
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const open_ = (data || []).filter((t) => t.status !== 'done');
  const done = (data || []).filter((t) => t.status === 'done');
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My tasks</h1>
          <p>Everything assigned to you, soonest due first.</p>
        </div>
      </div>
      <div className="tabs">
        <button className={`tab ${scope === 'mine' ? 'active' : ''}`} onClick={() => setScope('mine')}>
          Assigned to me
        </button>
        <button className={`tab ${scope === 'overdue' ? 'active' : ''}`} onClick={() => setScope('overdue')}>
          All overdue
        </button>
      </div>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data ? (
        <PageLoading />
      ) : !open_.length && !done.length ? (
        <div className="card">
          <Empty icon={<ListChecks />} title="No tasks here">
            Tasks assigned to you from meetings, workflows or projects appear here.
          </Empty>
        </div>
      ) : (
        <div className="card flush table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Project</th>
                <th>Due</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...open_, ...done].map((t) => (
                <tr key={t._id} className="clickable" onClick={() => setOpen(t._id)}>
                  <td>
                    <strong style={t.status === 'done' ? { textDecoration: 'line-through', color: 'var(--muted)' } : undefined}>{t.title}</strong>
                    {scope === 'overdue' && <div className="small muted">{t.assigneeId?.name || 'Unassigned'}</div>}
                  </td>
                  <td>{t.projectId ? <Link to={`/projects/${t.projectId._id}`} onClick={(e) => e.stopPropagation()}>{t.projectId.name}</Link> : '-'}</td>
                  <td style={isOverdue(t) ? { color: 'var(--red)', fontWeight: 600 } : undefined}>{fmtDate(t.dueDate)}</td>
                  <td>
                    <Status value={t.status} />
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {t.status !== 'done' && scope === 'mine' && (
                      <button className="btn sm success" onClick={() => markDone(t)}>
                        <CheckCircle2 size={14} /> Done
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <TaskDrawer taskId={open} users={users} siblings={[]} onClose={() => setOpen(null)} onSaved={reload} />}
    </div>
  );
}
