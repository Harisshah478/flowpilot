import { useState } from 'react';
import { api } from '../api';
import { ErrorBox, fmtDateTime, PageLoading, useLoad } from '../ui';

const TYPES = ['', 'Meeting', 'Document', 'Project', 'Task', 'WorkflowDefinition', 'WorkflowInstance', 'Approval', 'User', 'Department'];

export default function AuditLog() {
  const [type, setType] = useState('');
  const { data, error, loading, reload } = useLoad<any[]>(() => api.get(`/audit${type ? `?entityType=${type}` : ''}`), [type]);
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Audit log</h1>
          <p>Who did what and when. Entries are append-only.</p>
        </div>
        <select value={type} onChange={(e) => setType(e.target.value)} style={{ width: 220 }} aria-label="Filter by record type">
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {t || 'All record types'}
            </option>
          ))}
        </select>
      </div>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data ? (
        <PageLoading />
      ) : (
        <div className="card flush table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Action</th>
                <th>Record</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((a) => (
                <tr key={a._id}>
                  <td className="small">{fmtDateTime(a.createdAt)}</td>
                  <td>{a.actorId?.name || 'System'}</td>
                  <td>
                    <span className="badge blue">{a.action}</span>
                  </td>
                  <td className="small">{a.entityType}</td>
                  <td className="small mono" style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={JSON.stringify(a.details)}>
                    {a.details ? JSON.stringify(a.details) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
