import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from 'recharts';
import { AlertTriangle, CheckCircle2, FileText, FolderKanban, GitBranch, Mic } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, fmtDate, PageLoading, Status, timeAgo, useLoad } from '../ui';

const STATUS_COLOURS: Record<string, string> = { todo: '#94a3b8', in_progress: '#2f5bea', blocked: '#c4314b', done: '#138a52' };
const STATUS_NAMES: Record<string, string> = { todo: 'To do', in_progress: 'In progress', blocked: 'Blocked', done: 'Done' };

export default function Dashboard() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => api.get('/dashboard'), [], 30000);
  if (loading && !data) return <PageLoading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const k = data.kpis;
  const taskPie = Object.entries(data.tasksByStatus).map(([name, value]) => ({ name: STATUS_NAMES[name] || name, key: name, value }));

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head">
        <div>
          <h1>Good to see you, {user?.name.split(' ')[0]}</h1>
          <p>Here is what needs attention across meetings, documents, projects and approvals.</p>
        </div>
      </div>

      <GettingStarted />

      <div className="grid grid-kpi">
        <Kpi label="Active projects" value={k.activeProjects} to="/projects" />
        <Kpi label="Open tasks" value={k.openTasks} to="/my-tasks" />
        <Kpi label="Overdue tasks" value={k.overdueTasks} alert={k.overdueTasks > 0} />
        <Kpi label="Pending approvals" value={k.pendingApprovals} to="/approvals" alert={k.pendingApprovals > 0} />
        <Kpi label="Done this week" value={k.completedThisWeek} />
        <Kpi label="Meeting actions done" value={k.meetingActionCompletion === null ? '-' : `${k.meetingActionCompletion}%`} hint="Share of confirmed meeting action items whose task is done" />
        <Kpi label="Avg. approval time" value={k.avgApprovalHours === null ? '-' : `${k.avgApprovalHours} h`} />
      </div>

      <div className="grid grid-2">
        <div className="card">
          <div className="card-head">
            <h2>Waiting for you</h2>
          </div>
          {!data.myPendingApprovals.length && !data.myOpenTasks.length && <Empty icon={<CheckCircle2 />} title="Nothing waiting for you">New tasks and approvals will show up here.</Empty>}
          {data.myPendingApprovals.map((a: any) => (
            <Link key={a._id} to={`/approvals?id=${a._id}`} className="spread notif">
              <span>
                <span className="badge amber">Approve</span> {a.title}
              </span>
              <span className="small muted">{timeAgo(a.createdAt)}</span>
            </Link>
          ))}
          {data.myOpenTasks.map((t: any) => (
            <Link key={t._id} to={t.projectId ? `/projects/${t.projectId._id}?task=${t._id}` : '/my-tasks'} className="spread notif">
              <span>
                <Status value={t.status} /> {t.title}
              </span>
              <span className="small muted">due {fmtDate(t.dueDate)}</span>
            </Link>
          ))}
        </div>

        <div className="card">
          <div className="card-head">
            <h2>Overdue</h2>
            <span className="badge red">{k.overdueTasks}</span>
          </div>
          {!data.overdueTasks.length && <Empty icon={<CheckCircle2 />} title="No overdue work" />}
          {data.overdueTasks.map((t: any) => (
            <Link key={t._id} to={t.projectId ? `/projects/${t.projectId._id}?task=${t._id}` : '/my-tasks'} className="spread notif">
              <span>
                <AlertTriangle size={14} color="var(--red)" /> {t.title}
                <span className="small muted"> · {t.assigneeId?.name || 'Unassigned'}</span>
              </span>
              <span className="small" style={{ color: 'var(--red)' }}>
                {fmtDate(t.dueDate)}
              </span>
            </Link>
          ))}
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>Tasks by status</h2>
          {taskPie.length ? (
            <ResponsiveContainer width="100%" height={240}>
              <PieChart>
                <Pie data={taskPie} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={2}>
                  {taskPie.map((e) => (
                    <Cell key={e.key} fill={STATUS_COLOURS[e.key] || '#94a3b8'} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <Empty title="No tasks yet" />
          )}
        </div>
        <div className="card">
          <h2>Open work by department</h2>
          {data.departmentLoad.length ? (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={data.departmentLoad.map((d: any) => ({ name: d._id, Open: d.open, Overdue: d.overdue }))}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" fontSize={12} />
                <YAxis allowDecimals={false} fontSize={12} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Open" fill="#2f5bea" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Overdue" fill="#c4314b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <Empty title="No open work" />
          )}
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>Workflows & documents</h2>
          <div className="grid grid-2" style={{ gap: 8 }}>
            <div>
              <div className="small muted mb">Workflow runs</div>
              {Object.entries(data.workflowsByStatus).map(([s, n]) => (
                <div key={s} className="spread">
                  <Status value={s} /> <strong>{n as number}</strong>
                </div>
              ))}
              {!Object.keys(data.workflowsByStatus).length && <div className="muted small">None yet</div>}
            </div>
            <div>
              <div className="small muted mb">Documents</div>
              {Object.entries(data.documentsByStatus).map(([s, n]) => (
                <div key={s} className="spread">
                  <Status value={s} /> <strong>{n as number}</strong>
                </div>
              ))}
              {!Object.keys(data.documentsByStatus).length && <div className="muted small">None yet</div>}
            </div>
          </div>
        </div>
        <div className="card">
          <h2>Recent activity</h2>
          {data.recentActivity.map((a: any) => (
            <div key={a._id} className="spread small" style={{ padding: '5px 0', borderBottom: '1px solid var(--border)' }}>
              <span>
                <strong>{a.actorId?.name || 'System'}</strong> {a.action.replace('.', ' ').replace('_', ' ')}
              </span>
              <span className="muted">{timeAgo(a.createdAt)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, to, alert, hint }: { label: string; value: any; to?: string; alert?: boolean; hint?: string }) {
  const body = (
    <div className={`card kpi ${alert ? 'alert' : ''}`} title={hint}>
      <span className="label">{label}</span>
      <span className="value">{value}</span>
    </div>
  );
  return to ? (
    <Link to={to} style={{ color: 'inherit', textDecoration: 'none' }}>
      {body}
    </Link>
  ) : (
    body
  );
}

/** A guided walkthrough of the core flow, so new users know where to start. */
function GettingStarted() {
  const steps = [
    { icon: <Mic size={16} />, title: '1. Upload a meeting', text: 'Paste notes or upload audio. FlowPilot proposes decisions and action items.', to: '/meetings' },
    { icon: <FolderKanban size={16} />, title: '2. Confirm into tasks', text: 'Review the proposals, fix owners and dates, then confirm into a project.', to: '/projects' },
    { icon: <FileText size={16} />, title: '3. Verify a quotation', text: 'Upload a quotation; check the extracted fields side by side with the file.', to: '/documents' },
    { icon: <GitBranch size={16} />, title: '4. Approvals run', text: 'The procurement workflow routes approvals and creates follow-up tasks.', to: '/workflows' },
  ];
  return (
    <div className="card">
      <div className="card-head">
        <h2>How FlowPilot works</h2>
        <span className="small muted">Sample files are in server/samples</span>
      </div>
      <div className="steps">
        {steps.map((s) => (
          <Link key={s.title} to={s.to} className="step" style={{ color: 'inherit', textDecoration: 'none' }}>
            <div className="row" style={{ fontWeight: 700 }}>
              {s.icon} {s.title}
            </div>
            <div className="small muted">{s.text}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
