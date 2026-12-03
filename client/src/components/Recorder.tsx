import { useEffect, useRef, useState } from 'react';
import { Mic, RotateCcw, Square } from 'lucide-react';

/** Records from the browser microphone (MediaRecorder) and hands back an audio File. */
export default function Recorder({ onRecorded }: { onRecorded: (file: File | null) => void }) {
  const [state, setState] = useState<'idle' | 'recording' | 'done'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const stopTracks = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    window.clearInterval(timer.current);
  };

  // release the microphone if the dialog closes mid-recording
  useEffect(
    () => () => {
      if (rec.current?.state === 'recording') {
        rec.current.onstop = null;
        rec.current.stop();
      }
      stopTracks();
    },
    [],
  );
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const start = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('This browser cannot record audio. Use Chrome, Edge or Firefox, or upload a file instead.');
      return;
    }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError('Microphone access was blocked. Allow the microphone (icon in the address bar), then try again.');
      return;
    }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const r = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    r.onstop = () => {
      stopTracks();
      const mime = r.mimeType || 'audio/webm';
      const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
      const blob = new Blob(chunks, { type: mime });
      setUrl(URL.createObjectURL(blob));
      setState('done');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      onRecorded(new File([blob], `recording-${stamp}.${ext}`, { type: mime }));
    };
    rec.current = r;
    r.start(1000);
    setSeconds(0);
    setState('recording');
    onRecorded(null);
    timer.current = window.setInterval(() => setSeconds((s) => s + 1), 1000);
  };

  const stop = () => {
    if (rec.current?.state === 'recording') rec.current.stop();
  };
  const reset = () => {
    setUrl(null);
    setState('idle');
    setSeconds(0);
    onRecorded(null);
  };
  const mmss = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <div className="field">
      <span className="hint">
        Speak in English, Urdu or both. Say names clearly, e.g. "Ali, please send the quotation by Friday". Needs a speech-to-text key.
      </span>
      {error && (
        <div className="badge red" role="alert" style={{ padding: '6px 10px', whiteSpace: 'normal' }}>
          {error}
        </div>
      )}
      <div className="row wrap" style={{ gap: 12, alignItems: 'center' }}>
        {state === 'idle' && (
          <button type="button" className="btn primary" onClick={start}>
            <Mic size={16} /> Start recording
          </button>
        )}
        {state === 'recording' && (
          <>
            <button type="button" className="btn danger" onClick={stop}>
              <Square size={14} /> Stop
            </button>
            <span className="badge red" aria-live="polite">
              ● Recording {mmss}
            </span>
          </>
        )}
        {state === 'done' && url && (
          <>
            <audio controls src={url} style={{ height: 36 }} />
            <span className="small muted">{mmss}</span>
            <button type="button" className="btn" onClick={reset}>
              <RotateCcw size={14} /> Record again
            </button>
          </>
        )}
      </div>
    </div>
  );
}
