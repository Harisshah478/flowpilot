import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { Empty, ErrorBox, PageLoading, Status, useLoad } from '../ui';

const FIELD_NAMES: Record<string, string> = {
  supplierName: 'Supplier',
  documentNumber: 'Doc number',
  documentDate: 'Date',
  currency: 'Currency',
  totalAmount: 'Total',
};

export default function Reports() {
  const { data, error, loading, reload } = useLoad<any>(() => api.get('/dashboard/reports'), []);
  if (loading && !data) return <PageLoading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const acc = Object.entries(data.documentExtractionAccuracy.fields)
    .filter(([, v]) => v)
    .map(([k, v]: any) => ({ field: FIELD_NAMES[k] || k, Accuracy: v.pct, label: `${v.correct}/${v.total}` }));
  const m = data.meetingActionItems;
  const w = data.workflows;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="page-head">
        <div>
          <h1>Reports</h1>
          <p>How well the AI is doing and how smoothly work flows. These numbers feed the project's evaluation chapter.</p>
        </div>
        <button className="btn" onClick={() => window.print()}>
          Print
        </button>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>Document extraction accuracy</h2>
          <p className="small muted">Share of fields where the AI value matched what a person verified ({data.documentExtractionAccuracy.verifiedDocuments} verified documents).</p>
          {acc.length ? (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={acc}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="field" fontSize={12} />
                <YAxis domain={[0, 100]} unit="%" fontSize={12} />
                <Tooltip formatter={(v: any, _n: any, p: any) => [`${v}% (${p.payload.label})`, 'Accuracy']} />
                <Bar dataKey="Accuracy" fill="#2f5bea" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <Empty title="Verify some documents to see accuracy" />
          )}
        </div>
        <div className="card">
          <h2>Meeting action items</h2>
          <p className="small muted">Of the items the AI proposed in confirmed meetings, how many people kept.</p>
          <div className="grid grid-kpi">
            <div className="kpi">
              <span className="label">Proposed</span>
              <span className="value">{m.proposed}</span>
            </div>
            <div className="kpi">
              <span className="label">Kept</span>
              <span className="value">{m.accepted}</span>
            </div>
            <div className="kpi">
              <span className="label">Removed</span>
              <span className="value">{m.rejected}</span>
            </div>
            <div className="kpi">
              <span className="label">Precision (proxy)</span>
              <span className="value">{m.precisionProxy === null ? '-' : `${m.precisionProxy}%`}</span>
            </div>
          </div>
          <p className="small muted mt">For true recall, compare against a hand-labelled answer key (see docs/TEST_PLAN.md).</p>
        </div>
      </div>

      <div className="card">
        <h2>Workflow runs</h2>
        <div className="row wrap">
          <span>
            Total <strong>{w.total}</strong>
          </span>
          {Object.entries(w.byStatus).map(([s, n]) => (
            <span key={s} className="row">
              <Status value={s} /> {n as number}
            </span>
          ))}
          <span className="right">
            Average time to finish: <strong>{w.avgCycleHours === null ? '-' : `${w.avgCycleHours} h`}</strong>
          </span>
        </div>
      </div>
    </div>
  );
}
