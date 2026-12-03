import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { GitFork, Send, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import type { UserLite } from '../hooks';
import { Confirm, ErrorBox, fmtDateTime, PageLoading, Spinner, Status, toInputDate, useToast } from '../ui';

interface Props {
  taskId?: string; // undefined = create
  projectId?: string;
  users: UserLite[];
  siblings: { _id: string; title: string }[];
  onClose: () => void;
  onSaved: () => void;
}

export default function TaskDrawer({ taskId, projectId, users, siblings, onClose, onSaved }: Props) {
  const toast = useToast();
  const { can, user } = useAuth();
  const [task, setTask] = useState<any>(taskId ? null : { title: '', description: '', status: 'todo', priority: 'medium', assigneeId: '', dueDate: '', startDate: toInputDate(new Date()), dependsOn: [] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = async () => {
    if (!taskId) return;
    const t = await api.get(`/tasks/${taskId}`);
    setTask({ ...t, assigneeId: t.assigneeId?._id || '', dueDate: toInputDate(t.dueDate), startDate: toInputDate(t.startDate), dependsOn: (t.dependsOn || []).map((d: any) => d._id) });
  };
  useEffect(() => {
    load().catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  if (!task) return <aside className="drawer"><PageLoading /></aside>;
  const readOnly = user?.role === 'auditor';
  const set = (k: string, v: any) => setTask({ ...task, [k]: v });

  const save = async () => {
    setBusy(true);
    setError(null);
    const body = {
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority,
      assigneeId: task.assigneeId || null,
      dueDate: task.dueDate || null,
      startDate: task.startDate || null,
      dependsOn: task.dependsOn,
      projectId: projectId || task.projectId || null,
    };
    try {
      if (taskId) await api.patch(`/tasks/${taskId}`, body);
      else await api.post('/tasks', body);
      toast(taskId ? 'Task updated' : 'Task created', 'success');
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const src = task.source;
  return (
    <aside className="drawer" role="dialog" aria-label="Task details">
      <div className="modal-head">
        <h2 style={{ margin: 0 }}>{taskId ? 'Task' : 'New task'}</h2>
        <div className="row">
          {taskId && (
            <Link className="btn sm" to={`/trace/task/${taskId}`}>
              <GitFork size={14} /> Trace
            </Link>
          )}
          <button className="btn ghost icon" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
      </div>
      <div className="drawer-body">
        {error && <ErrorBox error={error} />}
        {src && src.kind !== 'manual' && (
          <div className="alert info small">
            Created from a {src.kind}
            {src.meetingId && (
              <>
                {' '}
                - <Link to={`/meetings/${src.meetingId}`}>open meeting</Link>
              </>
            )}
            {src.workflowInstanceId && (
              <>
                {' '}
                - <Link to={`/workflows/instances/${src.workflowInstanceId}`}>open workflow</Link>
              </>
            )}
          </div>
        )}
        <label className="field">
          Title
          <input value={task.title} onChange={(e) => set('title', e.target.value)} disabled={readOnly} autoFocus={!taskId} />
        </label>
        <label className="field">
          Description
          <textarea rows={3} value={task.description || ''} onChange={(e) => set('description', e.target.value)} disabled={readOnly} />
        </label>
        <div className="form-grid">
          <label className="field">
            Status
            <select value={task.status} onChange={(e) => set('status', e.target.value)} disabled={readOnly}>
              <option value="todo">To do</option>
              <option value="in_progress">In progress</option>
              <option value="blocked">Blocked</option>
              <option value="done">Done</option>
            </select>
          </label>
          <label className="field">
            Priority
            <select value={task.priority} onChange={(e) => set('priority', e.target.value)} disabled={readOnly}>
              {['low', 'medium', 'high', 'urgent'].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Assignee
            <select value={task.assigneeId} onChange={(e) => set('assigneeId', e.target.value)} disabled={readOnly}>
              <option value="">Unassigned</option>
              {users.map((u) => (
                <option key={u._id} value={u._id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Start
            <input type="date" value={task.startDate} onChange={(e) => set('startDate', e.target.value)} disabled={readOnly} />
          </label>
          <label className="field">
            Due
            <input type="date" value={task.dueDate} onChange={(e) => set('dueDate', e.target.value)} disabled={readOnly} />
          </label>
        </div>
        <div className="field">
          <strong className="small">Depends on</strong>
          <span className="hint small muted">This task can't start until these are done. Circular dependencies are blocked.</span>
          <div className="row wrap">
            {siblings
              .filter((s) => s._id !== taskId)
              .map((s) => (
                <label key={s._id} className={`badge ${task.dependsOn.includes(s._id) ? 'blue' : ''}`} style={{ cursor: 'pointer', padding: '4px 9px' }}>
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={task.dependsOn.includes(s._id)}
                    onChange={(e) => set('dependsOn', e.target.checked ? [...task.dependsOn, s._id] : task.dependsOn.filter((d: string) => d !== s._id))}
                    style={{ marginRight: 4 }}
                  />
                  {s.title}
                </label>
              ))}
            {siblings.length <= 1 && <span className="small muted">No other tasks in this project.</span>}
          </div>
        </div>
        {!readOnly && (
          <div className="row">
            <button className="btn primary" onClick={save} disabled={busy || task.title.trim().length < 2}>
              {busy && <Spinner />} {taskId ? 'Save changes' : 'Create task'}
            </button>
            {taskId && can('manager') && (
              <button className="btn danger right" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={14} /> Delete
              </button>
            )}
          </div>
        )}

        {taskId && (
          <div className="stack">
            <h3>Comments</h3>
            {(task.comments || []).map((c: any) => (
              <div key={c._id} className="item-row">
                <div className="spread small">
                  <strong>{c.userId?.name || 'System'}</strong>
                  <span className="muted">{fmtDateTime(c.at)}</span>
                </div>
                <div>{c.text}</div>
              </div>
            ))}
            {!readOnly && (
              <div className="row">
                <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Write a comment" onKeyDown={(e) => e.key === 'Enter' && comment.trim() && document.getElementById('send-comment')?.click()} />
                <button
                  id="send-comment"
                  className="btn"
                  disabled={!comment.trim()}
                  onClick={async () => {
                    await api.post(`/tasks/${taskId}/comments`, { text: comment });
                    setComment('');
                    load();
                  }}
                >
                  <Send size={14} />
                </button>
              </div>
            )}
            <div className="small muted">
              <Status value={task.status} /> {task.completedAt && `completed ${fmtDateTime(task.completedAt)}`}
            </div>
          </div>
        )}
      </div>
      {confirmDelete && (
        <Confirm
          title="Delete task?"
          message="This removes the task and its dependency links. It cannot be undone."
          confirmLabel="Delete"
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            try {
              await api.del(`/tasks/${taskId}`);
              toast('Task deleted', 'success');
              onSaved();
              onClose();
            } catch (e: any) {
              toast(e.message, 'error');
            }
          }}
        />
      )}
    </aside>
  );
}
