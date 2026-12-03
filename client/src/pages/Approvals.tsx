import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ClipboardCheck, XCircle } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, fmtDateTime, fmtMoney, Modal, PageLoading, Spinner, Status, useLoad, useToast } from '../ui';

export default function Approvals({ onChange }: { onChange?: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [status, setStatus] = useState('pending');
  const [deciding, setDeciding] = useState<{ approval: any; decision: 'approved' | 'rejected' } | null>(null);
  const { data, error, loading, reload } = useLoad<any[]>(() => api.get(`/approvals?scope=${scope}${status ? `&status=${status}` : ''}`), [scope, status], 10000);
  const focusId = params.get('id');

  useEffect(() => {
    if (focusId && data && !data.some((a) => a._id === focusId)) {
      setStatus('');
    }
  }, [focusId, data]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Approvals</h1>
          <p>Requests waiting for a decision. Each decision is recorded in the workflow history.</p>
        </div>
      </div>
      <div className="row wrap mb">
        <div className="tabs" style={{ marginBottom: 0 }}>
          {[
            ['pending', 'Pending'],
            ['approved', 'Approved'],
            ['rejected', 'Rejected'],
            ['', 'All'],
          ].map(([v, l]) => (
            <button key={v} className={`tab ${status === v ? 'active' : ''}`} onClick={() => setStatus(v)}>
              {l}
            </button>
          ))}
        </div>
        {can('manager', 'auditor') && (
          <select value={scope} onChange={(e) => setScope(e.target.value as any)} style={{ width: 200 }} className="right" aria-label="Whose approvals">
            <option value="mine">Assigned to me</option>
            <option value="all">Everyone's</option>
          </select>
        )}
      </div>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data ? (
        <PageLoading />
      ) : !data?.length ? (
        <div className="card">
          <Empty icon={<ClipboardCheck />} title={status === 'pending' ? 'No approvals waiting' : 'Nothing here'}>
            {status === 'pending' && 'When a workflow needs your decision it will appear here and in your notifications.'}
          </Empty>
        </div>
      ) : (
        <div className="stack">
          {data.map((a) => {
            const doc = a.details?.context?.document;
            return (
              <div key={a._id} className="card" style={a._id === focusId ? { borderColor: 'var(--primary)', boxShadow: '0 0 0 3px #dbe4ff' } : undefined}>
                <div className="spread">
                  <div className="grow">
                    <h3 style={{ margin: 0 }}>{a.title}</h3>
                    <div className="small muted">
                      {a.instanceId?.name} · requested {fmtDateTime(a.createdAt)} · {a.status === 'pending' ? `due ${fmtDateTime(a.dueAt)}` : `decided by ${a.decidedBy?.name} ${fmtDateTime(a.decidedAt)}`}
                      {scope === 'all' && ` · approver ${a.approverId?.name}`}
                    </div>
                  </div>
                  <Status value={a.status} />
                </div>
                {doc && (
                  <div className="grid grid-3 mt" style={{ gap: 8 }}>
                    <div>
                      <div className="small muted">Supplier</div>
                      <strong>{doc.supplierName || '-'}</strong>
                    </div>
                    <div>
                      <div className="small muted">Amount</div>
                      <strong>{fmtMoney(doc.totalAmount, doc.currency || 'PKR')}</strong>
                    </div>
                    <div>
                      <div className="small muted">Document</div>
                      {a.instanceId?.documentId ? <Link to={`/documents/${a.instanceId.documentId._id}`}>{a.instanceId.documentId.originalName}</Link> : '-'}
                    </div>
                  </div>
                )}
                {a.details?.summary && <p className="mt">{a.details.summary}</p>}
                {a.comment && <p className="mt small">Comment: "{a.comment}"</p>}
                <div className="row mt">
                  <Link className="btn sm" to={`/workflows/instances/${a.instanceId?._id}`}>
                    View workflow
                  </Link>
                  {a.status === 'pending' && can('employee', 'manager', 'approver') && (
                    <>
                      <button className="btn sm danger right" onClick={() => setDeciding({ approval: a, decision: 'rejected' })}>
                        <XCircle size={14} /> Reject
                      </button>
                      <button className="btn sm success" onClick={() => setDeciding({ approval: a, decision: 'approved' })}>
                        <CheckCircle2 size={14} /> Approve
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {deciding && (
        <Decide
          {...deciding}
          onClose={() => setDeciding(null)}
          onDone={() => {
            toast(deciding.decision === 'approved' ? 'Approved - the workflow moves on' : 'Rejected - the requester has been told', 'success');
            setDeciding(null);
            params.delete('id');
            setParams(params);
            reload();
            onChange?.();
          }}
        />
      )}
    </div>
  );
}

function Decide({ approval, decision, onClose, onDone }: { approval: any; decision: 'approved' | 'rejected'; onClose: () => void; onDone: () => void }) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reject = decision === 'rejected';
  return (
    <Modal
      title={reject ? 'Reject request' : 'Approve request'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className={`btn ${reject ? 'danger solid' : 'success'}`}
            disabled={busy || (reject && !comment.trim())}
            onClick={async () => {
              setBusy(true);
              try {
                await api.post(`/approvals/${approval._id}/decide`, { decision, comment });
                onDone();
              } catch (e: any) {
                setError(e.message);
                setBusy(false);
              }
            }}
          >
            {busy && <Spinner />} {reject ? 'Reject' : 'Approve'}
          </button>
        </>
      }
    >
      {error && <ErrorBox error={error} />}
      <p>
        <strong>{approval.title}</strong>
      </p>
      <label className="field">
        {reject ? 'Reason (required)' : 'Comment (optional)'}
        <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} autoFocus />
      </label>
    </Modal>
  );
}
