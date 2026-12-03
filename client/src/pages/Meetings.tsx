import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mic, Plus, Search, Upload } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useProjects, useUsers } from '../hooks';
import Recorder from '../components/Recorder';
import { Empty, ErrorBox, fmtDate, Modal, PageLoading, Spinner, Status, toInputDate, useLoad, useToast } from '../ui';

export default function Meetings() {
  const [q, setQ] = useState('');
  const [showNew, setShowNew] = useState(false);
  const nav = useNavigate();
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad<any[]>(() => api.get(`/meetings${q ? `?q=${encodeURIComponent(q)}` : ''}`), [q], 5000);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Meetings</h1>
          <p>Upload a recording or paste notes. FlowPilot proposes decisions and action items for you to confirm.</p>
        </div>
        {user?.role !== 'auditor' ? (
          <button className="btn primary" onClick={() => setShowNew(true)}>
            <Plus size={16} /> New meeting
          </button>
        ) : null}
      </div>
      <div className="row mb" style={{ maxWidth: 420 }}>
        <Search size={16} className="muted" />
        <input placeholder="Search titles, summaries and transcripts" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search meetings" />
      </div>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data ? (
        <PageLoading />
      ) : !data?.length ? (
        <div className="card">
          <Empty icon={<Mic />} title={q ? 'No meetings match your search' : 'No meetings yet'} action={!q && <button className="btn primary" onClick={() => setShowNew(true)}>Add your first meeting</button>}>
            Try the sample transcript in <span className="mono">server/samples/warehouse-meeting-transcript.txt</span>.
          </Empty>
        </div>
      ) : (
        <div className="card flush table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Meeting</th>
                <th>Date</th>
                <th>Attendees</th>
                <th>Action items</th>
                <th>Project</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.map((m) => (
                <tr key={m._id} className="clickable" onClick={() => nav(`/meetings/${m._id}`)}>
                  <td>
                    <strong>{m.title}</strong>
                  </td>
                  <td>{fmtDate(m.meetingDate)}</td>
                  <td className="small">{m.attendees?.map((a: any) => a.name).join(', ') || '-'}</td>
                  <td>{m.actionItems?.length ?? 0}</td>
                  <td>{m.projectId?.name || '-'}</td>
                  <td>
                    {m.status === 'processing' || m.status === 'uploaded' ? (
                      <span className="row">
                        <Spinner /> Processing
                      </span>
                    ) : (
                      <Status value={m.status} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {showNew && (
        <NewMeeting
          onClose={() => setShowNew(false)}
          onCreated={(id) => {
            setShowNew(false);
            nav(`/meetings/${id}`);
          }}
        />
      )}
    </div>
  );
}

function NewMeeting({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const users = useUsers();
  const projects = useProjects();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(toInputDate(new Date()));
  const [attendees, setAttendees] = useState<string[]>([]);
  const [projectId, setProjectId] = useState('');
  const [mode, setMode] = useState<'paste' | 'file' | 'record'>('paste');
  const [recording, setRecording] = useState<File | null>(null);
  const [transcript, setTranscript] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!title.trim()) return setError('Give the meeting a title.');
    if (mode === 'paste' && !transcript.trim()) return setError('Paste the meeting notes or transcript.');
    if (mode === 'file' && !file) return setError('Choose an audio file or a .txt transcript.');
    if (mode === 'record' && !recording) return setError('Record the meeting first, then press Stop.');
    const fd = new FormData();
    fd.append('title', title);
    fd.append('meetingDate', date);
    attendees.forEach((a) => fd.append('attendees', a));
    if (projectId) fd.append('projectId', projectId);
    if (mode === 'paste') fd.append('transcript', transcript);
    if (mode === 'file' && file) fd.append('recording', file);
    if (mode === 'record' && recording) fd.append('recording', recording);
    setBusy(true);
    try {
      const m = await api.post('/meetings', fd);
      toast('Meeting uploaded. Extracting action items...', 'success');
      onCreated(m._id);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New meeting"
      onClose={onClose}
      wide
      footer={
        <>
          {error && (
            <span className="badge red" role="alert" style={{ marginRight: 'auto', whiteSpace: 'normal', padding: '6px 10px' }}>
              {error}
            </span>
          )}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={submit} disabled={busy}>
            {busy && <Spinner />} Upload & analyse
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Lahore warehouse expansion" autoFocus />
        </label>
        <label className="field">
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          Project (optional)
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Decide later</option>
            {projects.map((p) => (
              <option key={p._id} value={p._id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field">
        <strong className="small">Who attended?</strong>
        <span className="hint small muted">Owners of action items are matched against these names.</span>
        <div className="row wrap">
          {users.map((u) => (
            <label key={u._id} className={`badge ${attendees.includes(u._id) ? 'blue' : ''}`} style={{ cursor: 'pointer', padding: '5px 10px' }}>
              <input type="checkbox" checked={attendees.includes(u._id)} onChange={(e) => setAttendees(e.target.checked ? [...attendees, u._id] : attendees.filter((a) => a !== u._id))} style={{ marginRight: 4 }} />
              {u.name}
            </label>
          ))}
        </div>
      </div>
      <div className="tabs" style={{ marginBottom: 0 }}>
        <button className={`tab ${mode === 'paste' ? 'active' : ''}`} onClick={() => setMode('paste')}>
          Paste notes / transcript
        </button>
        <button className={`tab ${mode === 'file' ? 'active' : ''}`} onClick={() => setMode('file')}>
          Upload audio or .txt
        </button>
        <button className={`tab ${mode === 'record' ? 'active' : ''}`} onClick={() => setMode('record')}>
          <Mic size={14} /> Record now
        </button>
      </div>
      {mode === 'record' ? (
        <Recorder onRecorded={setRecording} />
      ) : mode === 'paste' ? (
        <label className="field">
          <span className="hint">English, Urdu or Roman Urdu are all fine. "Name: text" lines help match speakers.</span>
          <textarea rows={10} value={transcript} onChange={(e) => setTranscript(e.target.value)} placeholder={'Sara: Ali, please collect three quotations by Friday.\nAli: Ji, main kar dunga.'} />
        </label>
      ) : (
        <label className="field">
          <span className="hint">MP3, WAV, M4A, OGG or WEBM (needs a speech-to-text key), or a .txt transcript.</span>
          <div className="row">
            <Upload size={16} />
            <input type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm,.mp4,.flac,.txt" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>
        </label>
      )}
    </Modal>
  );
}
