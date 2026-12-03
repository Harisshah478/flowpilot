import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, GitFork, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useProjects, useUsers } from '../hooks';
import { Confidence, ErrorBox, fmtDate, Modal, PageLoading, Spinner, Status, toInputDate, useLoad, useToast } from '../ui';

export default function MeetingDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { can, user } = useAuth();
  const users = useUsers();
  const { data: m, error, loading, reload } = useLoad<any>(() => api.get(`/meetings/${id}`), [id]);
  const [items, setItems] = useState<any[]>([]);
  const [summary, setSummary] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  useEffect(() => {
    if (!m) return;
    setItems(
      (m.actionItems || []).map((a: any) => ({
        ...a,
        ownerUserId: a.ownerUserId || '',
        dueDate: toInputDate(a.dueDate),
      })),
    );
    setSummary(m.summary || '');
    setDirty(false);
  }, [m]);

  // keep polling while the background job runs
  useEffect(() => {
    if (!m || !['uploaded', 'processing'].includes(m.status)) return;
    const h = setInterval(reload, 2000);
    return () => clearInterval(h);
  }, [m, reload]);

  if (loading && !m) return <PageLoading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;

  const editable = m.status === 'review' && user?.role !== 'auditor';
  const update = (i: number, patch: any) => {
    setItems(items.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
    setDirty(true);
  };

  const save = async (silent = false) => {
    setSaving(true);
    try {
      await api.patch(`/meetings/${id}`, {
        summary,
        actionItems: items.map((a) => ({
          _id: a._id,
          text: a.text,
          ownerUserId: a.ownerUserId || null,
          dueDate: a.dueDate || null,
          status: a.status,
          confidence: a.confidence,
          uncertain: a.uncertain,
          sourceQuote: a.sourceQuote,
        })),
      });
      setDirty(false);
      if (!silent) toast('Changes saved', 'success');
    } catch (e: any) {
      toast(e.message, 'error');
      throw e;
    } finally {
      setSaving(false);
    }
  };

  const active = items.filter((a) => a.status !== 'rejected');
  const needsAttention = active.filter((a) => !a.ownerUserId || !a.dueDate).length;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="page-head">
        <div>
          <div className="small muted">
            <Link to="/meetings">Meetings</Link> /
          </div>
          <h1>{m.title}</h1>
          <p>
            {fmtDate(m.meetingDate)} · {m.attendees?.map((a: any) => a.name).join(', ') || 'No attendees listed'} · <Status value={m.status} />
            {m.aiProvider && <span className="small muted"> · extracted by {m.aiProvider}</span>}
          </p>
        </div>
        <div className="row">
          <Link className="btn" to={`/trace/meeting/${m._id}`}>
            <GitFork size={16} /> Trace
          </Link>
          {m.status === 'failed' && (
            <button className="btn" onClick={async () => (await api.post(`/meetings/${id}/reprocess`), reload())}>
              <RotateCcw size={16} /> Try again
            </button>
          )}
        </div>
      </div>

      {['uploaded', 'processing'].includes(m.status) && (
        <div className="alert info">
          <Spinner /> Reading the meeting and extracting decisions and action items. This page updates on its own.
        </div>
      )}
      {m.status === 'failed' && <ErrorBox error={`Processing failed: ${m.processingError}`} />}
      {m.status === 'confirmed' && (
        <div className="alert success">
          <CheckCircle2 size={18} /> Confirmed {fmtDate(m.confirmedAt)}. Tasks were created in{' '}
          <Link to={`/projects/${m.projectId?._id}`}>{m.projectId?.name}</Link>.
        </div>
      )}

      {m.status !== 'uploaded' && m.status !== 'processing' && (
        <div className="split">
          <div className="stack">
            <div className="card">
              <h2>Summary</h2>
              {editable ? (
                <textarea rows={6} value={summary} onChange={(e) => (setSummary(e.target.value), setDirty(true))} />
              ) : (
                <p style={{ whiteSpace: 'pre-wrap' }}>{m.summary || '-'}</p>
              )}
            </div>

            <div className="card">
              <div className="card-head">
                <h2>Action items ({active.length})</h2>
                {editable && (
                  <button className="btn sm" onClick={() => (setItems([...items, { text: '', ownerUserId: '', dueDate: '', status: 'proposed', confidence: 1, uncertain: false }]), setDirty(true))}>
                    <Plus size={14} /> Add
                  </button>
                )}
              </div>
              {editable && needsAttention > 0 && (
                <div className="alert warn mb">
                  <AlertTriangle size={18} /> {needsAttention} item(s) have no owner or due date. Fill them in or remove the item before confirming.
                </div>
              )}
              <div className="stack">
                {!items.length && <div className="muted">No action items were found. Add them manually if needed.</div>}
                {items.map((a, i) => (
                  <div key={a._id || i} className={`item-row ${a.status === 'rejected' ? 'rejected' : ''} ${editable && a.status !== 'rejected' && (!a.ownerUserId || !a.dueDate) ? 'uncertain' : ''}`}>
                    <div className="spread">
                      <div className="row">
                        <Confidence value={a.confidence} />
                        {a.taskId && <span className="badge green">Task created</span>}
                        {a.status === 'rejected' && <span className="badge">Removed</span>}
                      </div>
                      {editable &&
                        (a.status === 'rejected' ? (
                          <button className="btn sm ghost" onClick={() => update(i, { status: 'proposed' })}>
                            <Undo2 size={14} /> Restore
                          </button>
                        ) : (
                          <button className="btn sm ghost" onClick={() => update(i, { status: 'rejected' })} title="Not a real action item">
                            <Trash2 size={14} /> Remove
                          </button>
                        ))}
                    </div>
                    {editable ? (
                      <>
                        <input value={a.text} onChange={(e) => update(i, { text: e.target.value })} placeholder="What needs to be done?" aria-label="Action item" />
                        <div className="form-grid">
                          <label className="field">
                            Owner
                            <select value={a.ownerUserId} onChange={(e) => update(i, { ownerUserId: e.target.value })}>
                              <option value="">- choose -</option>
                              {users.map((u) => (
                                <option key={u._id} value={u._id}>
                                  {u.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="field">
                            Due date
                            <input type="date" value={a.dueDate} onChange={(e) => update(i, { dueDate: e.target.value })} />
                          </label>
                        </div>
                      </>
                    ) : (
                      <>
                        <strong>{a.text}</strong>
                        <div className="small muted">
                          {users.find((u) => u._id === a.ownerUserId)?.name || a.ownerName || 'No owner'} · due {fmtDate(a.dueDate)}
                        </div>
                      </>
                    )}
                    {a.sourceQuote && <div className="small muted">"{a.sourceQuote}"</div>}
                  </div>
                ))}
              </div>
            </div>

            {!!m.decisions?.length && (
              <div className="card">
                <h2>Decisions</h2>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {m.decisions.map((d: any, i: number) => (
                    <li key={i}>{d.text}</li>
                  ))}
                </ul>
              </div>
            )}
            {!!m.openQuestions?.length && (
              <div className="card">
                <h2>Open questions</h2>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {m.openQuestions.map((q: string, i: number) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </div>
            )}

            {editable && (
              <div className="card row wrap" style={{ position: 'sticky', bottom: 12 }}>
                <span className="muted small grow">Nothing becomes a task until you confirm.</span>
                <button className="btn" disabled={!dirty || saving} onClick={() => save()}>
                  {saving && <Spinner />} Save draft
                </button>
                {can('manager') ? (
                  <button
                    className="btn primary"
                    disabled={!active.length || saving}
                    onClick={async () => {
                      if (dirty) await save(true);
                      setShowConfirm(true);
                    }}
                  >
                    <CheckCircle2 size={16} /> Confirm & create tasks
                  </button>
                ) : (
                  <span className="small muted">A manager confirms meetings.</span>
                )}
              </div>
            )}
          </div>

          <div className="card">
            <h2>Transcript</h2>
            <div className="transcript">{m.transcript || 'No transcript.'}</div>
          </div>
        </div>
      )}

      {showConfirm && (
        <ConfirmMeeting
          meeting={m}
          count={active.filter((a) => !a.taskId).length}
          onClose={() => setShowConfirm(false)}
          onDone={(projectId) => {
            toast('Tasks created and owners notified', 'success');
            nav(`/projects/${projectId}`);
          }}
        />
      )}
    </div>
  );
}

function ConfirmMeeting({ meeting, count, onClose, onDone }: { meeting: any; count: number; onClose: () => void; onDone: (projectId: string) => void }) {
  const projects = useProjects();
  const [choice, setChoice] = useState<'existing' | 'new'>(meeting.projectId ? 'existing' : 'new');
  const [projectId, setProjectId] = useState(meeting.projectId?._id || '');
  const [name, setName] = useState(meeting.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title="Confirm meeting"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy || (choice === 'existing' ? !projectId : !name.trim())}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const res = await api.post(`/meetings/${meeting._id}/confirm`, choice === 'existing' ? { projectId } : { newProjectName: name });
                onDone(res.project._id);
              } catch (e: any) {
                setError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Spinner />} Create {count} task(s)
          </button>
        </>
      }
    >
      {error && <ErrorBox error={error} />}
      <p>Each confirmed action item becomes a task linked back to this meeting. Owners get a notification.</p>
      <label className="row">
        <input type="radio" checked={choice === 'new'} onChange={() => setChoice('new')} /> Create a new project
      </label>
      {choice === 'new' && <input value={name} onChange={(e) => setName(e.target.value)} aria-label="New project name" />}
      <label className="row">
        <input type="radio" checked={choice === 'existing'} onChange={() => setChoice('existing')} /> Add to an existing project
      </label>
      {choice === 'existing' && (
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project">
          <option value="">- choose -</option>
          {projects.map((p) => (
            <option key={p._id} value={p._id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
    </Modal>
  );
}
