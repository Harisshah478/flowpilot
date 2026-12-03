import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import { AlertTriangle, CheckCircle2, Rocket, Save, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useUsers } from '../hooks';
import { NODE_META, nodeTypes } from '../components/flow';
import { ErrorBox, PageLoading, Spinner, useToast } from '../ui';

const OPS = ['>', '>=', '<', '<=', '==', '!=', 'contains', 'exists', 'not_exists'];
const ROLES = ['admin', 'manager', 'employee', 'approver', 'auditor'];

const toFlow = (draft: any) => ({
  nodes: (draft?.nodes || []).map((n: any, i: number) => ({ id: n.id, type: n.type, position: n.position || { x: 100, y: i * 100 }, data: n.data || {} })) as Node[],
  edges: (draft?.edges || []).map((e: any) => ({ id: e.id || `${e.source}-${e.target}`, source: e.source, target: e.target, label: e.label || undefined })) as Edge[],
});
const fromFlow = (nodes: Node[], edges: Edge[]) => ({
  nodes: nodes.map((n) => ({ id: n.id, type: n.type, position: n.position, data: n.data })),
  edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, label: (e.label as string) || undefined })),
});

export default function WorkflowBuilderPage() {
  return (
    <ReactFlowProvider>
      <WorkflowBuilder />
    </ReactFlowProvider>
  );
}

function WorkflowBuilder() {
  const { id } = useParams();
  const toast = useToast();
  const users = useUsers();
  const { screenToFlowPosition } = useReactFlow();
  const [def, setDef] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selected, setSelected] = useState<{ kind: 'node' | 'edge'; id: string } | null>(null);
  const [validation, setValidation] = useState<{ valid: boolean; errors: string[]; warnings: string[] } | null>(null);
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null);
  const [dirty, setDirty] = useState(false);
  const seq = useRef(1);

  useEffect(() => {
    api
      .get(`/workflows/${id}`)
      .then((d) => {
        setDef(d);
        const f = toFlow(d.draft);
        setNodes(f.nodes);
        setEdges(f.edges);
        setValidation(d.validation);
      })
      .catch((e) => setError(e.message));
  }, [id, setNodes, setEdges]);

  // validate as you edit
  useEffect(() => {
    if (!def) return;
    const h = setTimeout(() => {
      api.post('/workflows/validate', fromFlow(nodes, edges)).then(setValidation).catch(() => {});
    }, 400);
    return () => clearTimeout(h);
  }, [nodes, edges, def]);

  const onConnect = useCallback(
    (c: Connection) => {
      const src = nodes.find((n) => n.id === c.source);
      const existing = edges.filter((e) => e.source === c.source).map((e) => e.label);
      let label: string | undefined;
      if (src?.type === 'condition') label = existing.includes('true') ? 'false' : 'true';
      if (src?.type === 'approval') label = existing.includes('approved') ? 'rejected' : 'approved';
      setEdges((eds) => addEdge({ ...c, id: `e-${Date.now()}`, label }, eds));
      setDirty(true);
    },
    [nodes, edges, setEdges],
  );

  /** Stop invalid wiring while drawing, instead of only failing at publish time. */
  const isValidConnection = useCallback(
    (c: Connection | Edge) => {
      if (!c.source || !c.target || c.source === c.target) return false;
      const src = nodes.find((n) => n.id === c.source);
      const dst = nodes.find((n) => n.id === c.target);
      if (!src || !dst || dst.type === 'start' || src.type === 'end') return false;
      if (edges.some((e) => e.source === c.source && e.target === c.target)) return false;
      const outs = edges.filter((e) => e.source === c.source).length;
      if ((src.type === 'condition' || src.type === 'approval') && outs >= 2) return false; // true/false or approved/rejected
      if (!['parallel', 'condition', 'approval'].includes(src.type as string) && outs >= 1) return false; // one exit; use Parallel to split
      return true;
    },
    [nodes, edges],
  );

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const type = e.dataTransfer.getData('application/flowpilot');
    if (!type) return;
    const nid = `${type}-${Date.now().toString(36)}-${seq.current++}`;
    const defaults: Record<string, any> = {
      approval: { approverType: 'role', approverRole: 'manager', dueHours: 24 },
      task: { title: 'New task', assigneeType: 'initiator', dueHours: 48, priority: 'medium' },
      condition: { field: 'amount', op: '>', value: 0 },
      delay: { hours: 1 },
      action: { action: 'notify', recipientType: 'initiator', message: 'Update on {{title}}' },
      form: { assigneeType: 'initiator', fields: [{ key: 'amount', label: 'Amount', type: 'number', required: true }] },
      end: { outcome: 'completed' },
    };
    setNodes((ns) => [...ns, { id: nid, type, position: screenToFlowPosition({ x: e.clientX, y: e.clientY }), data: { label: NODE_META[type].label, ...(defaults[type] || {}) } }]);
    setSelected({ kind: 'node', id: nid });
    setDirty(true);
  };

  const selNode = selected?.kind === 'node' ? nodes.find((n) => n.id === selected.id) : undefined;
  const selEdge = selected?.kind === 'edge' ? edges.find((e) => e.id === selected.id) : undefined;
  const patchNode = (patch: Record<string, any>) => {
    setNodes((ns) => ns.map((n) => (n.id === selNode?.id ? { ...n, data: { ...n.data, ...patch } } : n)));
    setDirty(true);
  };

  const save = async () => {
    setBusy('save');
    try {
      const r = await api.put(`/workflows/${id}`, { draft: fromFlow(nodes, edges), name: def.name, description: def.description, trigger: def.trigger, triggerDocType: def.triggerDocType || null });
      setValidation(r.validation);
      setDirty(false);
      toast('Draft saved', 'success');
      return true;
    } catch (e: any) {
      toast(e.message, 'error');
      return false;
    } finally {
      setBusy(null);
    }
  };
  const publish = async () => {
    if (!(await save())) return;
    setBusy('publish');
    try {
      const r = await api.post(`/workflows/${id}/publish`);
      setDef({ ...def, latestVersion: r.version.version, publishedVersionId: r.version._id });
      toast(`Published version ${r.version.version}. New runs use it; running ones keep their version.`, 'success');
    } catch (e: any) {
      toast(e.details?.errors?.[0] || e.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const styledEdges = useMemo(
    () =>
      edges.map((e) => ({
        ...e,
        animated: false,
        style: { strokeWidth: 2, stroke: e.label === 'rejected' || e.label === 'false' ? '#c4314b' : e.label ? '#138a52' : '#94a3b8' },
        labelStyle: { fontWeight: 700, fontSize: 11 },
        labelBgStyle: { fill: '#fff' },
        selected: selected?.id === e.id,
      })),
    [edges, selected],
  );

  if (error) return <ErrorBox error={error} />;
  if (!def) return <PageLoading />;

  return (
    <div className="stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <div className="small muted">
            <Link to="/workflows">Workflows</Link> /
          </div>
          <h1>{def.name}</h1>
          <p>
            {def.publishedVersionId ? <span className="badge green">Live v{def.latestVersion}</span> : <span className="badge amber">Never published</span>} {dirty && <span className="badge">Unsaved changes</span>}
          </p>
        </div>
        <div className="row">
          <button className="btn" onClick={save} disabled={!!busy}>
            {busy === 'save' ? <Spinner /> : <Save size={16} />} Save draft
          </button>
          <button className="btn primary" onClick={publish} disabled={!!busy || !validation?.valid} title={validation?.valid ? '' : 'Fix the problems listed first'}>
            {busy === 'publish' ? <Spinner /> : <Rocket size={16} />} Publish
          </button>
        </div>
      </div>

      <div className="alert info desktop-note">The workflow builder is designed for a laptop or desktop screen. You can view and approve workflows on mobile from Approvals and the run pages.</div>
      {validation && (
        <div className={`alert ${validation.valid ? (validation.warnings.length ? 'warn' : 'success') : 'error'}`}>
          {validation.valid ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
          <div>
            {validation.valid ? <strong>Ready to publish.</strong> : <strong>{validation.errors.length} problem(s) to fix before publishing:</strong>}
            {validation.errors.map((e) => (
              <div key={e}>• {e}</div>
            ))}
            {validation.warnings.map((w) => (
              <div key={w}>⚠ {w}</div>
            ))}
          </div>
        </div>
      )}

      <div className="builder">
        <div className="palette">
          <strong className="small">Drag steps onto the canvas</strong>
          {Object.entries(NODE_META)
            .filter(([k]) => k !== 'start')
            .map(([k, m]) => (
              <div key={k} className="palette-item" draggable onDragStart={(e) => e.dataTransfer.setData('application/flowpilot', k)} title={m.help} style={{ borderLeft: `4px solid ${m.colour}` }}>
                {m.icon} {m.label}
              </div>
            ))}
          <div className="small muted mt">Connect steps by dragging from the dot at the bottom of one step to the top of another. Select a step or arrow to edit it.</div>
        </div>
        <div className="canvas" onDrop={onDrop} onDragOver={(e) => e.preventDefault()} style={{ height: '100%' }}>
          <ReactFlow
            nodes={nodes}
            edges={styledEdges}
            nodeTypes={nodeTypes}
            onNodesChange={(c) => {
              onNodesChange(c);
              if (c.some((x) => x.type === 'position' || x.type === 'remove')) setDirty(true);
            }}
            onEdgesChange={(c) => {
              onEdgesChange(c);
              if (c.some((x) => x.type === 'remove')) setDirty(true);
            }}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            onNodeClick={(_, n) => setSelected({ kind: 'node', id: n.id })}
            onEdgeClick={(_, e) => setSelected({ kind: 'edge', id: e.id })}
            onPaneClick={() => setSelected(null)}
            fitView
            deleteKeyCode={['Delete', 'Backspace']}
          >
            <Background gap={16} />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>
        <div className="inspector">
          {!selNode && !selEdge && (
            <>
              <h3>Workflow settings</h3>
              <label className="field">
                Name
                <input value={def.name} onChange={(e) => (setDef({ ...def, name: e.target.value }), setDirty(true))} />
              </label>
              <label className="field">
                Description
                <textarea rows={3} value={def.description || ''} onChange={(e) => (setDef({ ...def, description: e.target.value }), setDirty(true))} />
              </label>
              <label className="field">
                Trigger
                <select value={def.trigger} onChange={(e) => (setDef({ ...def, trigger: e.target.value }), setDirty(true))}>
                  <option value="manual">Started by hand</option>
                  <option value="document_verified">When a document is verified</option>
                  <option value="meeting_confirmed">When a meeting is confirmed</option>
                </select>
              </label>
              {def.trigger === 'document_verified' && (
                <label className="field">
                  Document type
                  <select value={def.triggerDocType || ''} onChange={(e) => (setDef({ ...def, triggerDocType: e.target.value }), setDirty(true))}>
                    <option value="">Any</option>
                    {['quotation', 'invoice', 'purchase_request', 'receipt'].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="small muted">
                Use <span className="mono">{'{{document.totalAmount}}'}</span> style placeholders in titles and messages. Document workflows get the verified fields under <span className="mono">document.*</span>.
              </div>
              <div className="small muted">Versions: {def.versions?.map((v: any) => `v${v.version}`).join(', ') || 'none yet'}</div>
            </>
          )}

          {selEdge && (
            <>
              <h3>Connection</h3>
              <label className="field">
                Branch label
                <select
                  value={(selEdge.label as string) || ''}
                  onChange={(e) => {
                    setEdges((es) => es.map((x) => (x.id === selEdge.id ? { ...x, label: e.target.value || undefined } : x)));
                    setDirty(true);
                  }}
                >
                  <option value="">(none)</option>
                  <option value="true">true</option>
                  <option value="false">false</option>
                  <option value="approved">approved</option>
                  <option value="rejected">rejected</option>
                </select>
              </label>
              <button className="btn danger" onClick={() => (setEdges((es) => es.filter((x) => x.id !== selEdge.id)), setSelected(null), setDirty(true))}>
                <Trash2 size={14} /> Remove connection
              </button>
            </>
          )}

          {selNode && (
            <NodeInspector
              node={selNode}
              users={users}
              patch={patchNode}
              remove={() => {
                setNodes((ns) => ns.filter((n) => n.id !== selNode.id));
                setEdges((es) => es.filter((e) => e.source !== selNode.id && e.target !== selNode.id));
                setSelected(null);
                setDirty(true);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function NodeInspector({ node, users, patch, remove }: { node: Node; users: any[]; patch: (p: any) => void; remove: () => void }) {
  const d = node.data as any;
  const meta = NODE_META[node.type as string];
  const inp = (key: string, label: string, props: any = {}) => (
    <label className="field">
      {label}
      <input value={d[key] ?? ''} onChange={(e) => patch({ [key]: props.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })} {...props} />
    </label>
  );
  const personPicker = (prefix: 'approver' | 'assignee' | 'recipient', allowed: string[]) => (
    <>
      <label className="field">
        Who
        <select value={d[`${prefix}Type`] || allowed[0]} onChange={(e) => patch({ [`${prefix}Type`]: e.target.value })}>
          {allowed.map((a) => (
            <option key={a} value={a}>
              {{ user: 'A specific person', role: 'Anyone with a role (least busy)', manager: "The starter's manager", initiator: 'Whoever started the run' }[a]}
            </option>
          ))}
        </select>
      </label>
      {(d[`${prefix}Type`] || allowed[0]) === 'user' && (
        <label className="field">
          Person
          <select value={d[`${prefix}UserId`] || ''} onChange={(e) => patch({ [`${prefix}UserId`]: e.target.value })}>
            <option value="">- choose -</option>
            {users.map((u) => (
              <option key={u._id} value={u._id}>
                {u.name} ({u.role})
              </option>
            ))}
          </select>
        </label>
      )}
      {(d[`${prefix}Type`] || allowed[0]) === 'role' && (
        <label className="field">
          Role
          <select value={d[`${prefix}Role`] || ''} onChange={(e) => patch({ [`${prefix}Role`]: e.target.value })}>
            <option value="">- choose -</option>
            {ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      )}
    </>
  );

  return (
    <>
      <div className="spread">
        <h3 style={{ margin: 0, color: meta?.colour }}>{meta?.label}</h3>
        {node.type !== 'start' && (
          <button className="btn sm danger" onClick={remove}>
            <Trash2 size={14} />
          </button>
        )}
      </div>
      <div className="small muted">{meta?.help}</div>
      {inp('label', 'Label on canvas')}
      {node.type === 'approval' && (
        <>
          {inp('title', 'Request title')}
          {personPicker('approver', ['user', 'role', 'manager'])}
          {inp('dueHours', 'Respond within (hours)', { type: 'number', min: 1 })}
          {inp('instructions', 'Instructions for the approver')}
        </>
      )}
      {node.type === 'task' && (
        <>
          {inp('title', 'Task title')}
          {inp('description', 'Description')}
          {personPicker('assignee', ['user', 'role', 'manager', 'initiator'])}
          {inp('dueHours', 'Due in (hours)', { type: 'number', min: 1 })}
          <label className="field">
            Priority
            <select value={d.priority || 'medium'} onChange={(e) => patch({ priority: e.target.value })}>
              {['low', 'medium', 'high', 'urgent'].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
        </>
      )}
      {node.type === 'condition' && (
        <>
          {inp('field', 'Field (e.g. document.totalAmount)')}
          <label className="field">
            Operator
            <select value={d.op || '>'} onChange={(e) => patch({ op: e.target.value })}>
              {OPS.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          {!['exists', 'not_exists'].includes(d.op) && inp('value', 'Value')}
        </>
      )}
      {node.type === 'delay' && (
        <>
          {inp('hours', 'Hours', { type: 'number', min: 0 })}
          {inp('minutes', 'Minutes', { type: 'number', min: 0 })}
        </>
      )}
      {node.type === 'end' && (
        <label className="field">
          Outcome
          <select value={d.outcome || 'completed'} onChange={(e) => patch({ outcome: e.target.value })}>
            <option value="completed">Completed</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
      )}
      {node.type === 'action' && (
        <>
          <label className="field">
            Action
            <select value={d.action || 'notify'} onChange={(e) => patch({ action: e.target.value })}>
              <option value="notify">Send a notification</option>
              <option value="set_field">Set a data field</option>
              <option value="create_project">Create a project</option>
              <option value="update_project_status">Update project status</option>
            </select>
          </label>
          {(d.action || 'notify') === 'notify' && (
            <>
              {personPicker('recipient', ['initiator', 'user', 'role', 'manager'])}
              {inp('message', 'Message')}
              <label className="row small">
                <input type="checkbox" checked={!!d.email} onChange={(e) => patch({ email: e.target.checked })} /> Also send email
              </label>
            </>
          )}
          {d.action === 'set_field' && (
            <>
              {inp('key', 'Field name')}
              {inp('value', 'Value')}
            </>
          )}
          {d.action === 'create_project' && inp('projectName', 'Project name (placeholders allowed)')}
          {d.action === 'update_project_status' && (
            <label className="field">
              Status
              <select value={d.status || 'completed'} onChange={(e) => patch({ status: e.target.value })}>
                {['active', 'on_hold', 'completed'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {node.type === 'form' && (
        <>
          {personPicker('assignee', ['initiator', 'user', 'role', 'manager'])}
          <strong className="small">Fields</strong>
          {(d.fields || []).map((f: any, i: number) => (
            <div key={i} className="item-row">
              <input value={f.label} placeholder="Label" onChange={(e) => patch({ fields: d.fields.map((x: any, j: number) => (j === i ? { ...x, label: e.target.value } : x)) })} />
              <div className="row">
                <input value={f.key} placeholder="key" className="mono" onChange={(e) => patch({ fields: d.fields.map((x: any, j: number) => (j === i ? { ...x, key: e.target.value.replace(/\W/g, '') } : x)) })} />
                <select value={f.type} onChange={(e) => patch({ fields: d.fields.map((x: any, j: number) => (j === i ? { ...x, type: e.target.value } : x)) })}>
                  <option value="text">text</option>
                  <option value="number">number</option>
                  <option value="date">date</option>
                </select>
                <button className="btn ghost icon" onClick={() => patch({ fields: d.fields.filter((_: any, j: number) => j !== i) })} aria-label="Remove field">
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
          <button className="btn sm" onClick={() => patch({ fields: [...(d.fields || []), { key: `field${(d.fields || []).length + 1}`, label: 'New field', type: 'text', required: true }] })}>
            Add field
          </button>
        </>
      )}
    </>
  );
}
