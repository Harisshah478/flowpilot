import { Link } from 'react-router-dom';

/** Plain-language privacy and data notice. Have it reviewed before real customers use the system. */
export default function Privacy() {
  return (
    <div className="card stack" style={{ lineHeight: 1.6 }}>
      <div className="small muted">
        <Link to="/">FlowPilot</Link> /
      </div>
      <h1>Privacy & data</h1>
      <p className="muted">How FlowPilot handles your organization's information. Last updated 3 December 2026.</p>

      <h2>What we store</h2>
      <ul>
        <li>Account details: name, work email, role, department and a securely hashed password (bcrypt). We never store passwords in readable form.</li>
        <li>Work content your team uploads: meeting recordings and transcripts, quotations, invoices and other documents.</li>
        <li>Work records created from them: tasks, projects, approvals, workflow history and an audit log of who did what.</li>
      </ul>
      <p>We do not use advertising trackers or third-party analytics, and we set no marketing cookies. Your sign-in is kept in your browser's local storage only to keep you signed in.</p>

      <h2>How AI is used</h2>
      <p>
        If your administrator switches on AI services, meeting audio is sent to a speech-to-text provider and transcripts or documents are sent to an AI model (Anthropic Claude) to propose summaries, action items and document fields. AI output is
        always a <strong>proposal</strong>: nothing becomes a task, approval or verified record until a person in your organization reviews and confirms it. Without AI keys, FlowPilot processes everything locally with built-in rules.
      </p>

      <h2>Who can see it</h2>
      <ul>
        <li>Each organization's data is kept separate; people in other organizations cannot see it.</li>
        <li>Inside your organization, access depends on role (admin, manager, employee, approver, auditor). Auditors have read-only access.</li>
        <li>Every important action is recorded in an audit log that cannot be edited.</li>
      </ul>

      <h2>Retention and deletion</h2>
      <ul>
        <li>Records are kept while your organization uses FlowPilot, because approvals and audit history must stay traceable.</li>
        <li>Recommended policy: delete raw meeting recordings 90 days after the meeting is confirmed (the transcript and tasks are kept).</li>
        <li>An administrator can deactivate a person at any time; this ends their sessions immediately. Ask your administrator to export or delete your organization's data.</li>
      </ul>

      <h2>Security</h2>
      <p>Passwords are hashed, sessions expire after 7 days and end immediately on sign-out, sign-in attempts are rate-limited, and all permissions are checked on the server. Use HTTPS in production.</p>

      <h2>Contact</h2>
      <p>Questions about your data: contact your organization's FlowPilot administrator.</p>
    </div>
  );
}
