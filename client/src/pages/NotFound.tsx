import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Empty } from '../ui';

export default function NotFound() {
  return (
    <div className="card">
      <Empty icon={<Compass />} title="Page not found">
        The link may be old, or the record was deleted or belongs to another organization.
        <div className="row mt" style={{ justifyContent: 'center' }}>
          <Link className="btn primary" to="/">
            Go to dashboard
          </Link>
          <button className="btn" onClick={() => window.history.back()}>
            Go back
          </button>
        </div>
      </Empty>
    </div>
  );
}
