import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, GitFork, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { api, fileUrl } from '../api';
import { useAuth } from '../auth';
import { useProjects, useWorkflows } from '../hooks';
import { Confidence, ErrorBox, fmtDateTime, fmtMoney, PageLoading, Spinner, Status, useLoad, useToast } from '../ui';

const FIELDS: { key: string; label: string; type?: string }[] = [
  { key: 'supplierName', label: 'Supplier' },
  { key: 'documentNumber', label: 'Document number' },
  { key: 'documentDate', label: 'Date', type: 'date' },
  { key: 'validUntil', label: 'Valid until', type: 'date' },
  { key: 'currency', label: 'Currency' },
  { key: 'ntn', label: 'NTN / tax ID' },
  { key: 'buyerName', label: 'Buyer' },
  { key: 'subtotal', label: 'Subtotal', type: 'number' },
  { key: 'taxAmount', label: 'Tax', type: 'number' },
  { key: 'totalAmount', label: 'Total amount', type: 'number' },
];

const DOC_TYPES = ['quotation', 'invoice', 'purchase_request', 'receipt', 'report', 'unknown'];

export default function DocumentDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const projects = useProjects();
  const workflows = useWorkflows();
  const { data: doc, error, loading, reload } = useLoad<any>(() => api.get(`/documents/${id}`), [id]);
  const [fields, setFields] = useState<any>({ lineItems: [] });
  const [docType, setDocType] = useState('unknown');
  const [projectId, setProjectId] = useState('');
  const [workflowChoice, setWorkflowChoice] = useState('auto');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!doc) return;
    const src = doc.verified || doc.extracted || {};
    setFields({ ...src, lineItems: src.lineItems || [] });
    setDocType(doc.docType || 'unknown');
    setProjectId(doc.projectId?._id || '');
    setWarnings(doc.validationWarnings || []);
  }, [doc]);

  useEffect(() => {
    if (!doc || !['uploaded', 'processing'].includes(doc.status)) return;
    const h = setInterval(reload, 2000);
    return () => clearInterval(h);
  }, [doc, reload]);

  // live re-check as the reviewer edits
  useEffect(() => {
    if (!doc || doc.status !== 'review') return;
    const h = setTimeout(async () => {
      try {
        const r = await api.post(`/documents/${id}/check`, { fields });
        setWarnings(r.warnings);
      } catch {
        /* ignore while typing */
      }
    }, 500);
    return () => clearTimeout(h);
  }, [fields, doc, id]);

  if (loading && !doc) return <PageLoading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;

  const editable = doc.status === 'review' && user?.role !== 'auditor';
  const set = (k: string, v: any) => setFields({ ...fields, [k]: v });
  const setLine = (i: number, k: string, v: any) => setFields({ ...fields, lineItems: fields.lineItems.map((l: any, idx: number) => (idx === i ? { ...l, [k]: v } : l)) });
  const conf = doc.fieldConfidence || {};
  const matchingAuto = workflows.filter((w) => w.trigger === 'document_verified' && w.publishedVersionId && (!w.triggerDocType || w.triggerDocType === docType));

  const verify = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/documents/${id}/verify`, {
        docType,
        fields,
        projectId: projectId || null,
        startWorkflowId: workflowChoice !== 'auto' && workflowChoice !== 'none' ? workflowChoice : null,
        autoTrigger: workflowChoice === 'auto',
      });
      const started = res.workflowInstances?.length;
      toast(started ? `Verified. Workflow "${res.workflowInstances[0].name}" started.` : 'Verified and saved.', 'success');
      if (started) nav(`/workflows/instances/${res.workflowInstances[0]._id}`);
      else reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const isText = doc.mimeType?.startsWith('text/');
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="page-head">
        <div>
          <div className="small muted">
            <Link to="/documents">Documents</Link> /
          </div>
          <h1>{doc.originalName}</h1>
          <p>
            <Status value={doc.status} /> · uploaded by {doc.uploadedBy?.name} {fmtDateTime(doc.createdAt)}
            {doc.aiProvider && <span className="small"> · read by {doc.aiProvider}</span>}
            {doc.verifiedBy && <span> · verified by {doc.verifiedBy.name}</span>}
          </p>
        </div>
        <div className="row">
          <Link className="btn" to={`/trace/document/${doc._id}`}>
            <GitFork size={16} /> Trace
          </Link>
          {doc.workflowInstanceId && (
            <Link className="btn" to={`/workflows/instances/${doc.workflowInstanceId}`}>
              Open workflow
            </Link>
          )}
          {doc.status === 'failed' && (
            <button className="btn" onClick={async () => (await api.post(`/documents/${id}/reprocess`), reload())}>
              <RotateCcw size={16} /> Try again
            </button>
          )}
        </div>
      </div>

      {['uploaded', 'processing'].includes(doc.status) && (
        <div className="alert info">
          <Spinner /> Reading the document. This page updates on its own.
        </div>
      )}
      {doc.status === 'failed' && <ErrorBox error={doc.processingError} />}

      <div className="split">
        <div className="card">
          <h2>Original</h2>
          {isText ? <div className="doc-text">{doc.rawText}</div> : <iframe className="doc-preview" src={fileUrl(doc._id)} title="Document preview" />}
        </div>

        {(doc.status === 'review' || doc.status === 'verified') && (
          <div className="stack">
            <div className="card">
              <div className="card-head">
                <h2>{editable ? 'Check the extracted fields' : 'Verified fields'}</h2>
                <select value={docType} onChange={(e) => setDocType(e.target.value)} disabled={!editable} style={{ width: 180 }} aria-label="Document type">
                  {DOC_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>
              {warnings.length > 0 && (
                <div className="alert warn mb">
                  <AlertTriangle size={18} />
                  <div>
                    {warnings.map((w) => (
                      <div key={w}>{w}</div>
                    ))}
                  </div>
                </div>
              )}
              {warnings.length === 0 && editable && (
                <div className="alert success mb">
                  <CheckCircle2 size={18} /> All arithmetic and format checks pass.
                </div>
              )}
              <div className="form-grid">
                {FIELDS.map((f) => (
                  <label key={f.key} className="field">
                    <span className="row">
                      {f.label} <Confidence value={conf[f.key]} />
                    </span>
                    <input type={f.type || 'text'} value={fields[f.key] ?? ''} disabled={!editable} onChange={(e) => set(f.key, f.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} />
                  </label>
                ))}
              </div>
            </div>

            <div className="card">
              <div className="card-head">
                <h3>Line items</h3>
                {editable && (
                  <button className="btn sm" onClick={() => set('lineItems', [...fields.lineItems, { description: '', quantity: null, unitPrice: null, amount: null }])}>
                    <Plus size={14} /> Add line
                  </button>
                )}
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Description</th>
                      <th>Qty</th>
                      <th>Unit price</th>
                      <th>Amount</th>
                      {editable && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {fields.lineItems.map((l: any, i: number) => (
                      <tr key={i}>
                        <td>{editable ? <input value={l.description ?? ''} onChange={(e) => setLine(i, 'description', e.target.value)} /> : l.description}</td>
                        {['quantity', 'unitPrice', 'amount'].map((k) => (
                          <td key={k} style={{ width: 110 }}>
                            {editable ? <input type="number" value={l[k] ?? ''} onChange={(e) => setLine(i, k, e.target.value === '' ? null : Number(e.target.value))} /> : k === 'quantity' ? l[k] : fmtMoney(l[k], '')}
                          </td>
                        ))}
                        {editable && (
                          <td>
                            <button className="btn ghost icon" aria-label="Remove line" onClick={() => set('lineItems', fields.lineItems.filter((_: any, idx: number) => idx !== i))}>
                              <Trash2 size={14} />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {editable && (
              <div className="card stack">
                <h3>After verifying</h3>
                <label className="field">
                  Link to project
                  <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    <option value="">No project</option>
                    {projects.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Workflow
                  <select value={workflowChoice} onChange={(e) => setWorkflowChoice(e.target.value)}>
                    <option value="auto">Automatic {matchingAuto.length ? `(${matchingAuto.map((w) => w.name).join(', ')})` : '(none match this type)'}</option>
                    <option value="none">Don't start a workflow</option>
                    {workflows
                      .filter((w) => w.publishedVersionId)
                      .map((w) => (
                        <option key={w._id} value={w._id}>
                          Start: {w.name}
                        </option>
                      ))}
                  </select>
                </label>
                <button className="btn primary" onClick={verify} disabled={busy}>
                  {busy ? <Spinner /> : <CheckCircle2 size={16} />} Verify {fields.totalAmount ? `(${fmtMoney(fields.totalAmount, fields.currency || 'PKR')})` : ''}
                </button>
                <span className="small muted">Verified values are stored next to the AI values so extraction accuracy can be measured in Reports.</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
