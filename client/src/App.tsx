import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  CheckSquare,
  ClipboardCheck,
  FileText,
  FolderKanban,
  GitBranch,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Mic,
  ScrollText,
  Users,
} from 'lucide-react';
import { useAuth } from './auth';
import { api } from './api';
import { PageLoading, timeAgo, useLoad } from './ui';
import Login from './pages/Login';
// Each screen is its own chunk, loaded on first visit (code splitting keeps the first load small).
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Meetings = lazy(() => import('./pages/Meetings'));
const MeetingDetail = lazy(() => import('./pages/MeetingDetail'));
const Documents = lazy(() => import('./pages/Documents'));
const DocumentDetail = lazy(() => import('./pages/DocumentDetail'));
const Projects = lazy(() => import('./pages/Projects'));
const ProjectDetail = lazy(() => import('./pages/ProjectDetail'));
const MyTasks = lazy(() => import('./pages/MyTasks'));
const Workflows = lazy(() => import('./pages/Workflows'));
const WorkflowBuilder = lazy(() => import('./pages/WorkflowBuilder'));
const InstanceDetail = lazy(() => import('./pages/InstanceDetail'));
const Approvals = lazy(() => import('./pages/Approvals'));
const Trace = lazy(() => import('./pages/Trace'));
const Admin = lazy(() => import('./pages/Admin'));
const AuditLog = lazy(() => import('./pages/AuditLog'));
const Reports = lazy(() => import('./pages/Reports'));
const Privacy = lazy(() => import('./pages/Privacy'));
const NotFound = lazy(() => import('./pages/NotFound'));

export default function App() {
  const { user, loading } = useAuth();
  if (loading) return <PageLoading />;
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
      <Route
        path="/privacy"
        element={
          <Suspense fallback={<PageLoading />}>
            <main className="page" style={{ maxWidth: 820, margin: '0 auto' }}>
              <Privacy />
            </main>
          </Suspense>
        }
      />
      <Route path="*" element={user ? <Shell /> : <Navigate to="/login" replace />} />
    </Routes>
  );
}

function Shell() {
  const { user, org, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    const section = TITLES.find(([prefix]) => location.pathname === prefix || (prefix !== '/' && location.pathname.startsWith(prefix)));
    document.title = `${section ? section[1] : 'Page not found'} · FlowPilot`;
  }, [location.pathname]);
  const approvals = useLoad(() => api.get('/approvals?scope=mine&status=pending'), [location.pathname], 30000);
  const pendingCount = approvals.data?.length || 0;

  const link = (to: string, icon: ReactNode, label: string, count?: number) => (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
      {icon}
      <span>{label}</span>
      {!!count && <span className="count">{count}</span>}
    </NavLink>
  );

  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      {open && <div className="sidebar-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />}
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Main navigation">
        <div className="brand">
          <div className="brand-logo">
            <GitBranch size={18} />
          </div>
          FlowPilot
        </div>
        {link('/', <LayoutDashboard size={18} />, 'Dashboard')}
        {link('/my-tasks', <ListChecks size={18} />, 'My tasks')}
        {link('/approvals', <ClipboardCheck size={18} />, 'Approvals', pendingCount)}
        <div className="nav-section">Capture</div>
        {link('/meetings', <Mic size={18} />, 'Meetings')}
        {link('/documents', <FileText size={18} />, 'Documents')}
        <div className="nav-section">Execute</div>
        {link('/projects', <FolderKanban size={18} />, 'Projects')}
        {link('/workflows', <GitBranch size={18} />, 'Workflows')}
        <div className="nav-section">Insight</div>
        {link('/reports', <BarChart3 size={18} />, 'Reports')}
        {can('manager', 'auditor') && link('/audit', <ScrollText size={18} />, 'Audit log')}
        {can() && link('/admin', <Users size={18} />, 'People & roles')}
        <div className="sidebar-foot">
          <Link to="/privacy" className="small" style={{ color: '#9fb0d0' }}>
            Privacy & data
          </Link>
          <div style={{ color: '#fff', fontWeight: 600 }}>{user?.name}</div>
          <div>
            {org?.name} · {user?.role}
          </div>
          <button className="btn sm ghost" style={{ color: '#c9d2e6', padding: '6px 0' }} onClick={logout}>
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon menu-btn" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu size={20} />
          </button>
          <div className="grow" />
          <Link to="/approvals" className="btn sm" title="Your pending approvals">
            <CheckSquare size={15} /> {pendingCount} pending
          </Link>
          <NotificationBell />
        </header>
        <main className="page" id="main" tabIndex={-1}>
          <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/my-tasks" element={<MyTasks />} />
            <Route path="/approvals" element={<Approvals onChange={approvals.reload} />} />
            <Route path="/meetings" element={<Meetings />} />
            <Route path="/meetings/:id" element={<MeetingDetail />} />
            <Route path="/documents" element={<Documents />} />
            <Route path="/documents/:id" element={<DocumentDetail />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/projects/:id" element={<ProjectDetail />} />
            <Route path="/workflows" element={<Workflows />} />
            <Route path="/workflows/:id/edit" element={<WorkflowBuilder />} />
            <Route path="/workflows/instances/:id" element={<InstanceDetail />} />
            <Route path="/trace/:kind/:id" element={<Trace />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/audit" element={<AuditLog />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}

const TITLES: [string, string][] = [
  ['/my-tasks', 'My tasks'],
  ['/approvals', 'Approvals'],
  ['/meetings', 'Meetings'],
  ['/documents', 'Documents'],
  ['/projects', 'Projects'],
  ['/workflows/instances', 'Workflow run'],
  ['/workflows', 'Workflows'],
  ['/trace', 'Traceability'],
  ['/reports', 'Reports'],
  ['/audit', 'Audit log'],
  ['/admin', 'People & roles'],
  ['/', 'Dashboard'],
];

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const { data, reload } = useLoad(() => api.get('/notifications'), [], 20000);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const unread = data?.unread || 0;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="btn icon" onClick={() => setOpen(!open)} aria-label={`Notifications (${unread} unread)`}>
        <Bell size={18} />
        {unread > 0 && <span className="badge red" style={{ padding: '0 6px', marginLeft: 2 }}>{unread}</span>}
      </button>
      {open && (
        <div className="notif-panel">
          <div className="spread" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)' }}>
            <strong>Notifications</strong>
            <button
              className="btn sm ghost"
              onClick={async () => {
                await api.post('/notifications/read', {});
                reload();
              }}
            >
              Mark all read
            </button>
          </div>
          {!data?.items?.length && <div className="empty small">You're all caught up.</div>}
          {data?.items?.map((n: any) => (
            <a
              key={n._id}
              href={n.link || '#'}
              className={`notif ${n.read ? '' : 'unread'}`}
              onClick={async (e) => {
                e.preventDefault();
                await api.post('/notifications/read', { ids: [n._id] });
                setOpen(false);
                reload();
                if (n.link) nav(n.link);
              }}
            >
              <div style={{ fontWeight: 600, display: 'inline' }}>{n.title}</div>
              {n.body && <div className="small muted">{n.body}</div>}
              <div className="small muted">{timeAgo(n.createdAt)}</div>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
