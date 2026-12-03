import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileText, Upload } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, fmtDate, fmtMoney, PageLoading, Spinner, Status, useLoad, useToast } from '../ui';

const FILTERS = [
  { v: '', l: 'All' },
  { v: 'review', l: 'Needs review' },
  { v: 'verified', l: 'Verified' },
  { v: 'failed', l: 'Failed' },
];

export default function Documents() {
  const [status, setStatus] = useState('');
  const nav = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [drag, setDrag] = useState(false);
  const { data, error, loading, reload } = useLoad<any[]>(() => api.get(`/documents${status ? `?status=${status}` : ''}`), [status], 4000);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append('files', f));
    setUploading(true);
    try {
      const docs = await api.post('/documents', fd);
      toast(`${docs.length} document(s) uploaded. Reading fields...`, 'success');
      if (docs.length === 1) nav(`/documents/${docs[0]._id}`);
      else reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Documents</h1>
          <p>Upload quotations, invoices and purchase requests. Check the extracted fields, then verify to start the right workflow.</p>
        </div>
        {user?.role !== 'auditor' && (
          <>
            <button className="btn primary" onClick={() => input.current?.click()} disabled={uploading}>
              {uploading ? <Spinner /> : <Upload size={16} />} Upload documents
            </button>
            <input ref={input} type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.txt" onChange={(e) => upload(e.target.files)} />
          </>
        )}
      </div>

      {user?.role !== 'auditor' && (
        <div
          className={`card center mb ${drag ? 'drag-over' : ''}`}
          style={{ borderStyle: 'dashed', background: drag ? 'var(--primary-soft)' : undefined, cursor: 'pointer' }}
          onClick={() => input.current?.click()}
          onDragOver={(e) => (e.preventDefault(), setDrag(true))}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            upload(e.dataTransfer.files);
          }}
        >
          <Upload size={22} className="muted" />
          <div>
            <strong>Drop files here</strong> or click to choose · PDF, image or .txt up to 25 MB
          </div>
          <div className="small muted">Try server/samples/quotation-rackmasters.txt (above PKR 500,000) and quotation-shelfline.txt</div>
        </div>
      )}

      <div className="tabs">
        {FILTERS.map((f) => (
          <button key={f.v} className={`tab ${status === f.v ? 'active' : ''}`} onClick={() => setStatus(f.v)}>
            {f.l}
          </button>
        ))}
      </div>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data ? (
        <PageLoading />
      ) : !data?.length ? (
        <div className="card">
          <Empty icon={<FileText />} title="No documents here yet" />
        </div>
      ) : (
        <div className="card flush table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>File</th>
                <th>Type</th>
                <th>Supplier</th>
                <th>Amount</th>
                <th>Uploaded</th>
                <th>Checks</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => {
                const f = d.verified || d.extracted || {};
                return (
                  <tr key={d._id} className="clickable" onClick={() => nav(`/documents/${d._id}`)}>
                    <td>
                      <strong>{d.originalName}</strong>
                    </td>
                    <td>{d.docType?.replace('_', ' ')}</td>
                    <td>{f.supplierName || '-'}</td>
                    <td>{fmtMoney(f.totalAmount, f.currency || 'PKR')}</td>
                    <td className="small">
                      {fmtDate(d.createdAt)}
                      <div className="muted">{d.uploadedBy?.name}</div>
                    </td>
                    <td>{d.validationWarnings?.length ? <span className="badge amber">{d.validationWarnings.length} to check</span> : d.status === 'review' || d.status === 'verified' ? <span className="badge green">OK</span> : '-'}</td>
                    <td>
                      {['uploaded', 'processing'].includes(d.status) ? (
                        <span className="row">
                          <Spinner /> Reading
                        </span>
                      ) : (
                        <Status value={d.status} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
