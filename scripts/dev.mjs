// Starts the API and the web app together on Windows, macOS and Linux.
// (A shell "a & b" runs them one after the other on Windows, so the app never starts.)
import { spawn } from 'node:child_process';

const procs = [
  ['api', 'npm run dev --workspace server'],
  ['web', 'npm run dev --workspace client'],
].map(([name, command]) => {
  // one fixed command string (no user input) run through the shell, which Windows needs for npm.cmd
  const p = spawn(command, { stdio: ['inherit', 'pipe', 'pipe'], shell: true });
  const prefix = (chunk) =>
    chunk
      .toString()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => `[${name}] ${line}`)
      .join('\n') + '\n';
  p.stdout.on('data', (c) => process.stdout.write(prefix(c)));
  p.stderr.on('data', (c) => process.stderr.write(prefix(c)));
  p.on('exit', (code) => {
    console.log(`[${name}] stopped (exit ${code}). Stopping the other process.`);
    shutdown(code ?? 0);
  });
  return p;
});

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (!p.killed) p.kill();
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('FlowPilot starting: API on http://localhost:4000, app on http://localhost:5173 (Ctrl+C to stop)');
