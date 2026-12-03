import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Background, Controls, ReactFlow, ReactFlowProvider } from '@xyflow/react';
import { GitFork, XCircle } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { nodeTypes } from '../components/flow';
import { Confirm, ErrorBox, fmtDateTime, fmtMoney, PageLoading, Spinner, Status, useLoad, useToast } from '../ui';

const EVENT_DOT: Record<string, string> = {
  instance_completed: 'green',
  instance_rejected: 'red',
  instance_failed: 'red',
  instance_cancelled: 'red',
  approval_requested: 'amber',
  task_created: 'amber',
  form_requested: 'amber',
  timer_started: 'amber',
  node_resumed: 'green',
};

export default function InstanceDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const [cancelling, setCancelling] = useState(false);
  const { data, error, loading, reload } = useLoad<any>(() => api.get(`/instances/${id}`), [id], 4000);

  const flow = useMemo(() => {
    if (!data) return { nodes: [], edges: [] };
    const visited = new Set(data.events.filter((e: any) => e.nodeId).map((e: any) => e.nodeId));
    const active = new Set(data.instance.tokens.map((t: any) => t.nodeId));
    return {
      nodes: data.graph.nodes.map((n: any) => ({
        id: n.id,
        type: n.type,
        position: n.position,
        draggable: false,
        data: { ...n.data, __state: active.has(n.id) ? 'active' : visited.has(n.id) ? 'visited' : 'unvisited' },
      })),
      edges: data.graph.edges.map((e: any) => ({
        id: e.id || `${e.source}-${e.target}`,
        source: e.source,
        target: e.target,
        label: e.label,
        style: { strokeWidth: 2, stroke: visited.has(e.source) && visited.has(e.target) ? '#2f5bea' : '#cbd5e1' },
      })),
    };
  }, [data]);

  if (loading && !data) return <PageLoading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const { instance, events, approvals, tasks } = data;
  const doc = instance.context?.document;
  const formToken = instance.tokens.find((t: any) => t.waitingFor === 'form');
  const formNode = formToken && data.graph.nodes.find((n: any) => n.id === formToken.nodeId);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div>
          <div className="small muted">
            <Link to="/workflows">Workflows</Link> / runs /
          </div>
          <h1>{instance.name}</h1>
          <p>
            <Status value={instance.status} /> · version {instance.version} · started by {instance.startedBy?.name} {fmtDateTime(instance.createdAt)}
            {instance.completedAt && ` · finished ${fmtDateTime(instance.completedAt)}`}
          </p>
        </div>
        <div className="row">
          <Link className="btn" to={`/trace/workflow/${instance._id}`}>
            <GitFork size={16} /> Trace
          </Link>
          {instance.status === 'running' && can('manager') && (
            <button className="btn danger" onClick={() => setCancelling(true)}>
              <XCircle size={16} /> Cancel run
            </button>
          )}
        </div>
      </div>
      {instance.error && <ErrorBox error={instance.error} />}

      {formNode && <FormStep instanceId={instance._id} node={formNode} onDone={reload} />}

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(280px, 2fr)' }}>
        <div className="card flush" style={{ height: 520 }}>
          <ReactFlowProvider>
            <ReactFlow nodes={flow.nodes} edges={flow.edges} nodeTypes={nodeTypes} fitView nodesConnectable={false} elementsSelectable={false}>
              <Background gap={16} />
              <Controls showInteractive={false} />
            </ReactFlow>
          </ReactFlowProvider>
        </div>
        <div className="stack">
          {doc && (
            <div className="card">
              <h3>Document</h3>
              <div className="spread">
                <span>{doc.supplierName}</span>
                <strong>{fmtMoney(doc.totalAmount, doc.currency || 'PKR')}</strong>
              </div>
              {instance.documentId && (
                <Link className="small" to={`/documents/${instance.documentId._id}`}>
                  Open {instance.documentId.originalName}
                </Link>
              )}
            </div>
          )}
          <div className="card">
            <h3>Approvals</h3>
            {!approvals.length && <div className="small muted">None yet</div>}
            {approvals.map((a: any) => (
              <div key={a._id} className="item-row" style={{ marginBottom: 8 }}>
                <div className="spread">
                  <strong className="small">{a.title}</strong>
                  <Status value={a.status} />
                </div>
                <div className="small muted">
                  {a.approverId?.name} {a.decidedAt ? `· decided ${fmtDateTime(a.decidedAt)}` : `· due ${fmtDateTime(a.dueAt)}`}
                </div>
                {a.comment && <div className="small">"{a.comment}"</div>}
              </div>
            ))}
          </div>
          <div className="card">
            <h3>Tasks</h3>
            {!tasks.length && <div className="small muted">None yet</div>}
            {tasks.map((t: any) => (
              <div key={t._id} className="spread small" style={{ padding: '4px 0' }}>
                <Link to={t.projectId ? `/projects/${t.projectId}?task=${t._id}` : '/my-tasks'}>{t.title}</Link>
                <span className="row">
                  {t.assigneeId?.name} <Status value={t.status} />
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Execution history</h2>
        <div className="small muted mb">Every step is recorded here and cannot be edited (append-only log).</div>
        <div className="timeline">
          {events.map((e: any) => (
            <div key={e._id} className="tl-item">
              <div className={`tl-dot ${EVENT_DOT[e.type] || ''}`} />
              <div>
                <div className="spread">
                  <strong>{e.message}</strong>
                  <span className="small muted">{fmtDateTime(e.createdAt)}</span>
                </div>
                <div className="small muted">
                  {e.type.replace(/_/g, ' ')}
                  {e.actorId?.name && ` · by ${e.actorId.name}`}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {cancelling && (
        <Confirm
          title="Cancel this run?"
          message="Pending approvals are cancelled and the run stops. Tasks already created stay in their projects."
          confirmLabel="Cancel run"
          danger
          onClose={() => setCancelling(false)}
          onConfirm={async () => {
            await api.post(`/instances/${instance._id}/cancel`);
            toast('Run cancelled');
            reload();
          }}
        />
      )}
    </div>
  );
}

function FormStep({ instanceId, node, onDone }: { instanceId: string; node: any; onDone: () => void }) {
  const toast = useToast();
  const [values, setValues] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState(false);
  const fields = node.data.fields || [];
  const missing = fields.filter((f: any) => f.required && (values[f.key] === undefined || values[f.key] === ''));
  return (
    <div className="card" style={{ borderColor: 'var(--teal)' }}>
      <h2>{node.data.label || 'Form'}</h2>
      <p className="muted">This run is waiting for these details.</p>
      <div className="form-grid">
        {fields.map((f: any) => (
          <label key={f.key} className="field">
            {f.label}
            {f.required && ' *'}
            <input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })} />
          </label>
        ))}
      </div>
      <button
        className="btn primary mt"
        disabled={busy || missing.length > 0}
        onClick={async () => {
          setBusy(true);
          try {
            await api.post(`/instances/${instanceId}/forms/${node.id}`, { values });
            toast('Submitted', 'success');
            onDone();
          } catch (e: any) {
            toast(e.message, 'error');
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy && <Spinner />} Submit
      </button>
    </div>
  );
}
