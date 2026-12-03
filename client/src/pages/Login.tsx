import { useState } from 'react';
import { GitBranch } from 'lucide-react';
import { useAuth } from '../auth';
import { ErrorBox, Spinner } from '../ui';

const DEMO = [
  { email: 'admin@flowpilot.demo', label: 'Hamza (Admin)' },
  { email: 'manager@flowpilot.demo', label: 'Sara (Manager)' },
  { email: 'ali@flowpilot.demo', label: 'Ali (Procurement)' },
  { email: 'bilal@flowpilot.demo', label: 'Bilal (Warehouse)' },
  { email: 'ceo@flowpilot.demo', label: 'Usman (CEO approver)' },
  { email: 'auditor@flowpilot.demo', label: 'Zainab (Auditor)' },
];

export default function Login() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ email: '', password: '', name: '', organizationName: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e?: React.FormEvent, override?: { email: string; password: string }) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (override) await login(override.email, override.password);
      else if (mode === 'login') await login(form.email, form.password);
      else await register(form);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <section className="auth-hero">
        <div className="row">
          <div className="brand-logo" style={{ width: 40, height: 40 }}>
            <GitBranch size={22} />
          </div>
          <strong style={{ fontSize: 20 }}>FlowPilot</strong>
        </div>
        <h1>From meeting to done, with every step traceable.</h1>
        <ul>
          <li>Turn Urdu / English meeting notes into confirmed tasks</li>
          <li>Read quotations and invoices, then verify before anything moves</li>
          <li>Route approvals automatically with reminders and escalation</li>
          <li>See the full history from the first discussion to completion</li>
        </ul>
      </section>
      <section className="auth-form">
        <div className="card auth-card stack">
          <div>
            <h1>{mode === 'login' ? 'Sign in' : 'Create your organization'}</h1>
            <p className="muted">{mode === 'login' ? 'Welcome back.' : 'You will be the administrator.'}</p>
          </div>
          {error && <ErrorBox error={error} />}
          <form className="stack" onSubmit={submit}>
            {mode === 'register' && (
              <>
                <label className="field">
                  Organization name
                  <input value={form.organizationName} onChange={set('organizationName')} required minLength={2} placeholder="e.g. Al-Noor Traders" />
                </label>
                <label className="field">
                  Your name
                  <input value={form.name} onChange={set('name')} required minLength={2} />
                </label>
              </>
            )}
            <label className="field">
              Email
              <input type="email" value={form.email} onChange={set('email')} required autoComplete="email" />
            </label>
            <label className="field">
              Password
              <input type="password" value={form.password} onChange={set('password')} required minLength={mode === 'register' ? 8 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
              {mode === 'register' && <span className="hint">At least 8 characters.</span>}
            </label>
            <button className="btn primary" disabled={busy} type="submit">
              {busy && <Spinner />} {mode === 'login' ? 'Sign in' : 'Create organization'}
            </button>
          </form>
          <button className="btn ghost" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? 'New here? Create an organization' : 'Already have an account? Sign in'}
          </button>
          {mode === 'login' && (
            <div className="stack" style={{ gap: 8 }}>
              <div className="small muted">Demo accounts (password Password123!) - one click to try a role:</div>
              <div className="demo-accounts">
                {DEMO.map((d) => (
                  <button key={d.email} className="btn sm" disabled={busy} onClick={() => submit(undefined, { email: d.email, password: 'Password123!' })}>
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
