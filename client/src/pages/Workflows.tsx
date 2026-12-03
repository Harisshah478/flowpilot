import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { GitBranch, Pencil, Play, Plus } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, fmtDateTime, Modal, PageLoading, Spinner, Status, useLoad, useToast } from '../ui';

const TRIGGERS: Record<string, string> = {
  manual: 'Started by hand',
  document_verified: 'When a document is verified',
  meeting_confirmed: 'When a meeting is confirmed',
};

export default function Workflows() {
  const nav = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<'definitions' | 'runs'>('definitions');
  const [showNew, setShowNew] = useState(false);
  const [starting, setStarting] = useState<any>(null);
  const defs = useLoad<any[]>(() => api.get('/workflows'), []);
  const runs = useLoad<any[]>(() => api.get('/instances'), [tab], tab === 'runs' ? 5000 : undefined);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Workflows</h1>
          <p>Approval and task flows that run themselves, with reminders, escalation and a full history.</p>
        </div>
        {can() && (
          <button className="btn primary" onClick={() => setShowNew(true)}>
            <Plus size={16} /> New workflow
          </button>
        )}
      </div>
      <div className="tabs">
        <button className={`tab ${tab === 'definitions' ? 'active' : ''}`} onClick={() => setTab('definitions')}>
          Workflows
        </button>
        <button className={`tab ${tab === 'runs' ? 'active' : ''}`} onClick={() => setTab('runs')}>
          Runs
        </button>
      </div>

      {tab === 'definitions' &&
        (defs.error ? (
          <ErrorBox error={defs.error} onRetry={defs.reload} />
        ) : !defs.data ? (
          <PageLoading />
        ) : !defs.data.length ? (
          <div className="card">
            <Empty icon={<GitBranch />} title="No workflows yet" />
          </div>
        ) : (
          <div className="grid grid-2">
            {defs.data.map((w) => (
              <div key={w._id} className="card stack">
                <div className="spread">
                  <h3 style={{ margin: 0 }}>{w.name}</h3>
                  {w.publishedVersionId ? <span className="badge green">Live v{w.latestVersion}</span> : <span className="badge amber">Draft</span>}
                </div>
                <div className="small muted">{w.description}</div>
                <div className="small">
                  <strong>Trigger:</strong> {TRIGGERS[w.trigger]} {w.triggerDocType ? `(${w.triggerDocType})` : ''}
                </div>
                <div className="row wrap small">
                  {Object.entries(w.stats || {}).map(([s, n]) => (
                    <span key={s} className="row" style={{ gap: 4 }}>
                      <Status value={s} /> {n as number}
                    </span>
                  ))}
                  {!Object.keys(w.stats || {}).length && <span className="muted">No runs yet</span>}
                </div>
                <div className="row">
                  {can() && (
                    <Link className="btn sm" to={`/workflows/${w._id}/edit`}>
                      <Pencil size={14} /> Edit
                    </Link>
                  )}
                  {w.publishedVersionId && (
                    <button className="btn sm primary" onClick={() => setStarting(w)}>
                      <Play size={14} /> Start run
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}

      {tab === 'runs' &&
        (!runs.data ? (
          <PageLoading />
        ) : !runs.data.length ? (
          <div className="card">
            <Empty title="No runs yet">Verify a quotation or start a workflow by hand.</Empty>
          </div>
        ) : (
          <div className="card flush table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Version</th>
                  <th>Started by</th>
                  <th>Started</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {runs.data.map((r) => (
                  <tr key={r._id} className="clickable" onClick={() => nav(`/workflows/instances/${r._id}`)}>
                    <td>
                      <strong>{r.name}</strong>
                    </td>
                    <td>v{r.version}</td>
                    <td>{r.startedBy?.name}</td>
                    <td>{fmtDateTime(r.createdAt)}</td>
                    <td>
                      <Status value={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {showNew && <NewWorkflow onClose={() => setShowNew(false)} onCreated={(id) => nav(`/workflows/${id}/edit`)} />}
      {starting && (
        <StartRun
          workflow={starting}
          onClose={() => setStarting(null)}
          onStarted={(id) => {
            toast('Workflow started', 'success');
            nav(`/workflows/instances/${id}`);
          }}
        />
      )}
    </div>
  );
}

function NewWorkflow({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState({ name: '', description: '', trigger: 'manual', triggerDocType: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title="New workflow"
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
                const w = await api.post('/workflows', { ...f, triggerDocType: f.triggerDocType || null });
                onCreated(w._id);
              } catch (e: any) {
                setError(e.message);
                setBusy(false);
              }
            }}
          >
            {busy && <Spinner />} Create & open builder
          </button>
        </>
      }
    >
      {error && <ErrorBox error={error} />}
      <label className="field">
        Name
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus placeholder="e.g. Leave request" />
      </label>
      <label className="field">
        Description
        <textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </label>
      <label className="field">
        Starts
        <select value={f.trigger} onChange={(e) => setF({ ...f, trigger: e.target.value })}>
          {Object.entries(TRIGGERS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      {f.trigger === 'document_verified' && (
        <label className="field">
          Only for document type
          <select value={f.triggerDocType} onChange={(e) => setF({ ...f, triggerDocType: e.target.value })}>
            <option value="">Any</option>
            {['quotation', 'invoice', 'purchase_request', 'receipt'].map((t) => (
              <option key={t} value={t}>
                {t.replace('_', ' ')}
              </option>
            ))}
          </select>
        </label>
      )}
    </Modal>
  );
}

function StartRun({ workflow, onClose, onStarted }: { workflow: any; onClose: () => void; onStarted: (id: string) => void }) {
  const [name, setName] = useState(workflow.name);
  const [json, setJson] = useState('{\n  \n}');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title={`Start: ${workflow.name}`}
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
              let context = {};
              try {
                context = JSON.parse(json || '{}');
              } catch {
                return setError('Starting data must be valid JSON, e.g. {"amount": 15000}');
              }
              setBusy(true);
              try {
                const inst = await api.post(`/workflows/${workflow._id}/start`, { name, context });
                onStarted(inst._id);
              } catch (e: any) {
                setError(e.message);
                setBusy(false);
              }
            }}
          >
            {busy && <Spinner />} Start
          </button>
        </>
      }
    >
      {error && <ErrorBox error={error} />}
      <label className="field">
        Run name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        Starting data (optional)
        <span className="hint">Most workflows ask for what they need with a Form step, so you can leave this empty.</span>
        <textarea className="mono" rows={4} value={json} onChange={(e) => setJson(e.target.value)} />
      </label>
    </Modal>
  );
}
