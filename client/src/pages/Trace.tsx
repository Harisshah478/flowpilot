import { useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { api } from '../api';
import { ErrorBox, fmtDateTime, PageLoading, Status, useLoad } from '../ui';

const KIND: Record<string, { label: string; colour: string; col: number }> = {
  meeting: { label: 'Meeting', colour: '#0f7f8c', col: 0 },
  project: { label: 'Project', colour: '#475569', col: 1 },
  task: { label: 'Task', colour: '#2f5bea', col: 2 },
  document: { label: 'Document', colour: '#b26a00', col: 3 },
  workflow: { label: 'Workflow', colour: '#7a3fd1', col: 4 },
  approval: { label: 'Approval', colour: '#138a52', col: 5 },
};

function TraceNode({ data }: NodeProps) {
  const d = data as any;
  const k = KIND[d.kind];
  return (
    <div className="trace-node" style={{ borderColor: k.colour }}>
      <Handle type="target" position={Position.Left} />
      <div className="small" style={{ color: k.colour, fontWeight: 700, textTransform: 'uppercase', fontSize: 10.5 }}>
        {k.label}
      </div>
      <div style={{ fontWeight: 600 }}>{d.label}</div>
      <div className="row small">
        <Status value={d.status} />
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { trace: TraceNode };

/** Source-to-completion view: everything linked to a record, laid out left-to-right by stage. */
export default function Trace() {
  const { kind, id } = useParams();
  const nav = useNavigate();
  const { data, error, loading } = useLoad<any>(() => api.get(`/trace/${kind}/${id}`), [kind, id]);

  const flow = useMemo(() => {
    if (!data) return { nodes: [], edges: [] };
    const perCol: Record<number, number> = {};
    const nodes = data.nodes.map((n: any) => {
      const col = KIND[n.kind].col;
      const row = (perCol[col] = (perCol[col] ?? -1) + 1);
      return { id: n.id, type: 'trace', position: { x: col * 270, y: row * 110 }, data: n };
    });
    const edges = data.edges.map((e: any, i: number) => {
      // draw left-to-right regardless of how the relation was discovered
      const a = data.nodes.find((n: any) => n.id === e.from);
      const b = data.nodes.find((n: any) => n.id === e.to);
      const swap = a && b && KIND[a.kind].col > KIND[b.kind].col;
      return { id: `t${i}`, source: swap ? e.to : e.from, target: swap ? e.from : e.to, label: e.label, style: { strokeWidth: 2 }, labelStyle: { fontSize: 10 } };
    });
    return { nodes, edges };
  }, [data]);

  if (loading && !data) return <PageLoading />;
  if (error) return <ErrorBox error={error} />;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Traceability</h1>
          <p>Everything connected to this {kind}: where it came from and what happened next. Click a box to open it.</p>
        </div>
      </div>
      <div className="trace-legend">
        {Object.entries(KIND).map(([k, v]) => (
          <span key={k} className="badge" style={{ background: '#fff', border: `2px solid ${v.colour}`, color: v.colour }}>
            {v.label}
          </span>
        ))}
      </div>
      <div className="card flush" style={{ height: 520 }}>
        <ReactFlowProvider>
          <ReactFlow nodes={flow.nodes} edges={flow.edges} nodeTypes={nodeTypes} fitView nodesConnectable={false} onNodeClick={(_, n) => nav((n.data as any).link)}>
            <Background gap={16} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </ReactFlowProvider>
      </div>
      <div className="card">
        <h2>Timeline</h2>
        <div className="timeline">
          {data.timeline.map((n: any) => (
            <div key={n.id} className="tl-item">
              <div className="tl-dot" style={{ borderColor: KIND[n.kind].colour }} />
              <div className="spread">
                <span>
                  <span className="small" style={{ color: KIND[n.kind].colour, fontWeight: 700 }}>
                    {KIND[n.kind].label}
                  </span>{' '}
                  <Link to={n.link}>{n.label}</Link> <Status value={n.status} />
                </span>
                <span className="small muted">{fmtDateTime(n.date)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
