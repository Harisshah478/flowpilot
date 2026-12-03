import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, GitFork, Link2, Plus } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useUsers } from '../hooks';
import TaskDrawer from '../components/TaskDrawer';
import { ErrorBox, fmtDate, fmtMoney, isOverdue, PageLoading, Status, useLoad, useToast } from '../ui';

const COLUMNS = [
  { key: 'todo', label: 'To do' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'done', label: 'Done' },
];

export default function ProjectDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const users = useUsers();
  const { user } = useAuth();
  const [tab, setTab] = useState<'board' | 'list' | 'timeline' | 'linked' | 'report'>('board');
  const [creating, setCreating] = useState(false);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const { data, error, loading, reload } = useLoad<any>(() => api.get(`/projects/${id}`), [id]);
  const openTask = params.get('task');

  const tasks = data?.tasks || [];
  const byCol = useMemo(() => Object.fromEntries(COLUMNS.map((c) => [c.key, tasks.filter((t: any) => t.status === c.key)])), [tasks]);

  if (loading && !data) return <PageLoading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const { project } = data;
  const done = tasks.filter((t: any) => t.status === 'done').length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;

  const move = async (taskId: string, status: string) => {
    const t = tasks.find((x: any) => x._id === taskId);
    if (!t || t.status === status) return;
    try {
      await api.patch(`/tasks/${taskId}`, { status });
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div>
          <div className="small muted">
            <Link to="/projects">Projects</Link> /
          </div>
          <h1>{project.name}</h1>
          <p>
            <Status value={project.status} /> · owner {project.ownerId?.name} · {done}/{tasks.length} done ({pct}%)
            {project.sourceMeetingId && (
              <>
                {' '}
                · from meeting <Link to={`/meetings/${project.sourceMeetingId._id}`}>{project.sourceMeetingId.title}</Link>
              </>
            )}
          </p>
        </div>
        <div className="row">
          <Link className="btn" to={`/trace/project/${project._id}`}>
            <GitFork size={16} /> Trace
          </Link>
          {user?.role !== 'auditor' && (
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> Add task
            </button>
          )}
        </div>
      </div>

      <div className="tabs">
        {(
          [
            ['board', 'Board'],
            ['list', 'List'],
            ['timeline', 'Timeline'],
            ['linked', 'Meetings, documents & workflows'],
            ['report', 'Report'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>

      {tab === 'board' && (
        <div className="kanban">
          {COLUMNS.map((c) => (
            <div
              key={c.key}
              className={`kanban-col ${dragOver === c.key ? 'drag-over' : ''}`}
              onDragOver={(e) => (e.preventDefault(), setDragOver(c.key))}
              onDragLeave={() => setDragOver(null)}
              onDrop={(e) => {
                setDragOver(null);
                move(e.dataTransfer.getData('text/plain'), c.key);
              }}
            >
              <h3>
                {c.label} <span>{byCol[c.key].length}</span>
              </h3>
              {byCol[c.key].map((t: any) => (
                <div
                  key={t._id}
                  className={`task-card ${isOverdue(t) ? 'overdue' : ''}`}
                  draggable={user?.role !== 'auditor'}
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', t._id)}
                  onClick={() => setParams({ task: t._id })}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && setParams({ task: t._id })}
                >
                  <span className="title">{t.title}</span>
                  <div className="row wrap small">
                    <Status value={t.priority} />
                    {t.source?.kind && t.source.kind !== 'manual' && <span className="badge teal">{t.source.kind}</span>}
                    {t.dependsOn?.length > 0 && (
                      <span className="badge" title="Has dependencies">
                        <Link2 size={11} /> {t.dependsOn.length}
                      </span>
                    )}
                  </div>
                  <div className="spread small muted">
                    <span>{t.assigneeId?.name || 'Unassigned'}</span>
                    <span style={isOverdue(t) ? { color: 'var(--red)', fontWeight: 600 } : undefined}>{fmtDate(t.dueDate)}</span>
                  </div>
                </div>
              ))}
              {!byCol[c.key].length && <div className="small muted center" style={{ padding: 16 }}>Drop tasks here</div>}
            </div>
          ))}
        </div>
      )}

      {tab === 'list' && (
        <div className="card flush table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Assignee</th>
                <th>Due</th>
                <th>Priority</th>
                <th>Source</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((t: any) => (
                <tr key={t._id} className="clickable" onClick={() => setParams({ task: t._id })}>
                  <td>
                    <strong>{t.title}</strong>
                  </td>
                  <td>{t.assigneeId?.name || '-'}</td>
                  <td style={isOverdue(t) ? { color: 'var(--red)', fontWeight: 600 } : undefined}>{fmtDate(t.dueDate)}</td>
                  <td>
                    <Status value={t.priority} />
                  </td>
                  <td>{t.source?.kind || 'manual'}</td>
                  <td>
                    <Status value={t.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'timeline' && <Gantt tasks={tasks} schedule={data.schedule} onOpen={(tid) => setParams({ task: tid })} />}

      {tab === 'linked' && (
        <div className="grid grid-3">
          <div className="card">
            <h3>Meetings</h3>
            {data.meetings.map((m: any) => (
              <div key={m._id} className="spread">
                <Link to={`/meetings/${m._id}`}>{m.title}</Link>
                <span className="small muted">{fmtDate(m.meetingDate)}</span>
              </div>
            ))}
            {!data.meetings.length && <div className="muted small">None</div>}
          </div>
          <div className="card">
            <h3>Documents</h3>
            {data.documents.map((d: any) => (
              <div key={d._id} className="spread">
                <Link to={`/documents/${d._id}`}>{d.verified?.supplierName || d.originalName}</Link>
                <span className="small">{fmtMoney(d.verified?.totalAmount)}</span>
              </div>
            ))}
            {!data.documents.length && <div className="muted small">None</div>}
          </div>
          <div className="card">
            <h3>Workflow runs</h3>
            {data.workflowInstances.map((w: any) => (
              <div key={w._id} className="spread">
                <Link to={`/workflows/instances/${w._id}`}>{w.name}</Link>
                <Status value={w.status} />
              </div>
            ))}
            {!data.workflowInstances.length && <div className="muted small">None</div>}
          </div>
        </div>
      )}

      {tab === 'report' && <ProjectReport projectId={project._id} />}

      {(openTask || creating) && (
        <TaskDrawer
          taskId={creating ? undefined : openTask!}
          projectId={project._id}
          users={users}
          siblings={tasks.map((t: any) => ({ _id: t._id, title: t.title }))}
          onClose={() => {
            setCreating(false);
            params.delete('task');
            setParams(params);
          }}
          onSaved={reload}
        />
      )}
    </div>
  );
}

function Gantt({ tasks, schedule, onOpen }: { tasks: any[]; schedule: { order: string[]; critical: { path: string[]; length: number } }; onOpen: (id: string) => void }) {
  if (!tasks.length) return <div className="card muted">No tasks yet.</div>;
  const day = 86400000;
  const range = tasks.flatMap((t) => [new Date(t.startDate || t.createdAt).getTime(), new Date(t.dueDate || t.startDate || t.createdAt).getTime()]);
  const min = Math.min(...range, Date.now()) - day;
  const max = Math.max(...range, Date.now()) + day * 2;
  const pos = (ms: number) => `${((ms - min) / (max - min)) * 100}%`;
  const ordered = schedule.order.map((id) => tasks.find((t) => t._id === id)).filter(Boolean);
  const critical = new Set(schedule.critical.path);
  return (
    <div className="card">
      <div className="spread mb">
        <span className="small muted">Ordered by dependencies (topological sort). Red bars form the critical path ({schedule.critical.length} days): delaying any of them delays the project.</span>
      </div>
      <div className="gantt">
        <div className="gantt-row" style={{ minHeight: 24 }}>
          <div className="gantt-label small muted">Task</div>
          <div className="gantt-track small muted" style={{ height: 24 }}>
            <span style={{ position: 'absolute', left: 0 }}>{fmtDate(new Date(min))}</span>
            <span style={{ position: 'absolute', right: 0 }}>{fmtDate(new Date(max))}</span>
          </div>
        </div>
        {ordered.map((t: any) => {
          const s = new Date(t.startDate || t.createdAt).getTime();
          const e = Math.max(new Date(t.dueDate || s + day).getTime(), s + day / 2);
          return (
            <div className="gantt-row" key={t._id}>
              <button className="gantt-label btn ghost" style={{ justifyContent: 'flex-start' }} onClick={() => onOpen(t._id)} title={t.title}>
                {isOverdue(t) && <AlertTriangle size={13} color="var(--red)" />} {t.title}
              </button>
              <div className="gantt-track">
                <div className="gantt-today" style={{ left: pos(Date.now()) }} title="Today" />
                <div className={`gantt-bar ${t.status === 'done' ? 'done' : critical.has(t._id) ? 'critical' : ''}`} style={{ left: pos(s), width: `calc(${pos(e)} - ${pos(s)})` }} title={`${fmtDate(new Date(s))} - ${fmtDate(new Date(e))}`} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ProjectReport({ projectId }: { projectId: string }) {
  const { data, error } = useLoad<any>(() => api.get(`/projects/${projectId}/report`), [projectId]);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <PageLoading />;
  return (
    <div className="grid grid-2">
      <div className="card">
        <div className="spread">
          <h3>Progress report</h3>
          <button className="btn sm" onClick={() => window.print()}>
            Print
          </button>
        </div>
        <div className="grid grid-kpi mt">
          <div className="kpi">
            <span className="label">Completion</span>
            <span className="value">{data.totals.completion}%</span>
          </div>
          <div className="kpi">
            <span className="label">Done</span>
            <span className="value">{data.totals.done}</span>
          </div>
          <div className="kpi">
            <span className="label">In progress</span>
            <span className="value">{data.totals.in_progress}</span>
          </div>
          <div className="kpi alert">
            <span className="label">Overdue</span>
            <span className="value">{data.overdue.length}</span>
          </div>
        </div>
        <h3 className="mt">Milestones</h3>
        {data.milestones?.map((m: any) => (
          <div key={m._id} className="spread">
            <span>{m.name}</span>
            <span>{m.done ? <span className="badge green">Done</span> : fmtDate(m.dueDate)}</span>
          </div>
        ))}
        {!data.milestones?.length && <div className="muted small">No milestones</div>}
      </div>
      <div className="card">
        <h3>By person</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Person</th>
              <th>Tasks</th>
              <th>Done</th>
              <th>Overdue</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(data.byAssignee).map(([name, s]: any) => (
              <tr key={name}>
                <td>{name}</td>
                <td>{s.total}</td>
                <td>{s.done}</td>
                <td style={s.overdue ? { color: 'var(--red)', fontWeight: 600 } : undefined}>{s.overdue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
