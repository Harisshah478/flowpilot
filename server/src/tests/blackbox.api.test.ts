/**
 * BLACK-BOX tests: only the public HTTP API is used, with no knowledge of the code.
 * Techniques: equivalence partitioning, boundary value analysis, decision tables
 * for role permissions, and negative testing.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestServer>>;
before(async () => {
  t = await startTestServer();
});
after(async () => {
  await t.stop();
});

describe('Authentication', () => {
  test('valid credentials -> 200 with a token', async () => {
    const r = await t.call('POST', '/auth/login', undefined, { email: 'admin@flowpilot.demo', password: 'Password123!' });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);
    assert.equal(r.body.user.passwordHash, undefined, 'password hash never leaves the server');
  });

  test('wrong password and unknown email give the SAME 401 message (no account enumeration)', async () => {
    const a = await t.call('POST', '/auth/login', undefined, { email: 'admin@flowpilot.demo', password: 'nope' });
    const b = await t.call('POST', '/auth/login', undefined, { email: 'ghost@flowpilot.demo', password: 'nope' });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.body.error, b.body.error);
  });

  test('email is case-insensitive', async () => {
    const r = await t.call('POST', '/auth/login', undefined, { email: 'ADMIN@FlowPilot.Demo', password: 'Password123!' });
    assert.equal(r.status, 200);
  });

  test('registration: password length boundary (7 rejected, 8 accepted)', async () => {
    const base = { organizationName: 'Boundary Co', name: 'Tester', email: 'b7@test.dev' };
    const seven = await t.call('POST', '/auth/register', undefined, { ...base, password: 'abc1234' });
    assert.equal(seven.status, 400);
    const eight = await t.call('POST', '/auth/register', undefined, { ...base, email: 'b8@test.dev', password: 'abcd1234' });
    assert.equal(eight.status, 201);
  });

  test('registration: weak passwords (no number / no letter) are rejected', async () => {
    const base = { organizationName: 'Weak Co', name: 'Tester', email: 'weak@test.dev' };
    const noDigit = await t.call('POST', '/auth/register', undefined, { ...base, password: 'abcdefgh' });
    const noLetter = await t.call('POST', '/auth/register', undefined, { ...base, password: '12345678' });
    assert.equal(noDigit.status, 400);
    assert.match(noDigit.body.error, /number/);
    assert.equal(noLetter.status, 400);
    assert.match(noLetter.body.error, /letter/);
  });

  test('registration: invalid email and duplicate email are rejected', async () => {
    assert.equal((await t.call('POST', '/auth/register', undefined, { organizationName: 'X Co', name: 'Xavier', email: 'not-an-email', password: 'abcd1234' })).status, 400);
    assert.equal((await t.call('POST', '/auth/register', undefined, { organizationName: 'X Co', name: 'Xavier', email: 'admin@flowpilot.demo', password: 'abcd1234' })).status, 409);
  });

  test('no token / garbage token -> 401 on protected routes', async () => {
    assert.equal((await t.call('GET', '/projects')).status, 401);
    assert.equal((await t.call('GET', '/projects', 'garbage.token.value')).status, 401);
  });
});

describe('Role permissions (decision table)', () => {
  // role x action -> expected status class
  const table: { role: string; action: string; method: string; path: string; body?: any; allowed: boolean }[] = [
    { role: 'admin', action: 'create workflow', method: 'POST', path: '/workflows', body: { name: 'RBAC test' }, allowed: true },
    { role: 'manager', action: 'create workflow', method: 'POST', path: '/workflows', body: { name: 'RBAC test' }, allowed: false },
    { role: 'ali', action: 'create workflow', method: 'POST', path: '/workflows', body: { name: 'RBAC test' }, allowed: false },
    { role: 'manager', action: 'create project', method: 'POST', path: '/projects', body: { name: 'RBAC project' }, allowed: true },
    { role: 'ali', action: 'create project', method: 'POST', path: '/projects', body: { name: 'RBAC project' }, allowed: false },
    { role: 'ali', action: 'create user', method: 'POST', path: '/admin/users', body: { name: 'Eve', email: 'eve@x.dev', role: 'admin', password: 'abcd1234' }, allowed: false },
    { role: 'auditor', action: 'create task', method: 'POST', path: '/tasks', body: { title: 'sneaky' }, allowed: false },
    { role: 'auditor', action: 'read audit log', method: 'GET', path: '/audit', allowed: true },
    { role: 'ali', action: 'read audit log', method: 'GET', path: '/audit', allowed: false },
  ];
  for (const row of table) {
    test(`${row.role} ${row.allowed ? 'CAN' : 'CANNOT'} ${row.action}`, async () => {
      const token = await t.login(row.role);
      const r = await t.call(row.method, row.path, token, row.body);
      if (row.allowed) assert.ok(r.status < 300, `expected success, got ${r.status} ${JSON.stringify(r.body)}`);
      else assert.equal(r.status, 403);
    });
  }

  test('an employee cannot privilege-escalate by editing their own role', async () => {
    const token = await t.login('ali');
    const me = await t.call('GET', '/auth/me', token);
    const r = await t.call('PATCH', `/admin/users/${me.body.user._id}`, token, { role: 'admin' });
    assert.equal(r.status, 403);
  });
});

describe('Tenant isolation', () => {
  test('a second organization cannot see or touch the first one\'s records', async () => {
    const reg = await t.call('POST', '/auth/register', undefined, { organizationName: 'Rival Ltd', name: 'Rival Admin', email: 'rival@rival.dev', password: 'Password123!' });
    const rival = reg.body.token;
    const admin = await t.login('admin');

    const projects = await t.call('GET', '/projects', admin);
    const victim = projects.body[0]._id;

    assert.equal((await t.call('GET', '/projects', rival)).body.length, 0, 'list is empty for the other org');
    assert.equal((await t.call('GET', `/projects/${victim}`, rival)).status, 404, 'direct id access is not found');
    assert.equal((await t.call('PATCH', `/projects/${victim}`, rival, { name: 'hacked' })).status, 404);
    assert.equal((await t.call('GET', '/admin/users', rival)).body.length, 1, 'only sees own users');
    assert.equal((await t.call('GET', `/trace/project/${victim}`, rival)).body.nodes.length, 0, 'trace leaks nothing');
  });
});

describe('Input validation (negative tests)', () => {
  test('malformed ids -> 400, not a crash', async () => {
    const admin = await t.login('admin');
    assert.equal((await t.call('GET', '/projects/not-an-id', admin)).status, 400);
    assert.equal((await t.call('GET', '/meetings/123', admin)).status, 400);
  });

  test('meeting without transcript or recording -> 400', async () => {
    const admin = await t.login('admin');
    const fd = new FormData();
    fd.append('title', 'Empty meeting');
    assert.equal((await t.call('POST', '/meetings', admin, fd)).status, 400);
  });

  test('task title too short -> 400 with a readable message', async () => {
    const admin = await t.login('admin');
    const r = await t.call('POST', '/tasks', admin, { title: 'x' });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.body), /too short/);
  });

  test('rejecting an approval without a reason -> 400', async () => {
    const mgr = await t.login('manager');
    const r = await t.call('POST', '/approvals/000000000000000000000000/decide', mgr, { decision: 'rejected', comment: '' });
    assert.equal(r.status, 400);
  });

  test('unknown API route -> 404 JSON', async () => {
    const admin = await t.login('admin');
    const r = await t.call('GET', '/does-not-exist', admin);
    assert.equal(r.status, 404);
  });
});

describe('Task dependencies', () => {
  test('a circular dependency is refused; a blocked task cannot be completed', async () => {
    const mgr = await t.login('manager');
    const p = (await t.call('POST', '/projects', mgr, { name: 'Dependency test' })).body;
    const a = (await t.call('POST', '/tasks', mgr, { title: 'Task A', projectId: p._id })).body;
    const b = (await t.call('POST', '/tasks', mgr, { title: 'Task B', projectId: p._id, dependsOn: [a._id] })).body;

    const cyc = await t.call('PATCH', `/tasks/${a._id}`, mgr, { dependsOn: [b._id] });
    assert.equal(cyc.status, 400);
    assert.match(cyc.body.error, /Circular dependency/);

    const blocked = await t.call('PATCH', `/tasks/${b._id}`, mgr, { status: 'done' });
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.error, /Blocked by: Task A/);

    assert.equal((await t.call('PATCH', `/tasks/${a._id}`, mgr, { status: 'done' })).status, 200);
    assert.equal((await t.call('PATCH', `/tasks/${b._id}`, mgr, { status: 'done' })).status, 200, 'unblocked once A is done');
  });
});

describe('Sessions and brute-force protection', () => {
  test('logout revokes the token on the server', async () => {
    const token = await t.login('bilal');
    assert.equal((await t.call('GET', '/auth/me', token)).status, 200);
    assert.equal((await t.call('POST', '/auth/logout', token)).status, 200);
    assert.equal((await t.call('GET', '/auth/me', token)).status, 401, 'old token no longer works');
  });

  test('deactivating a user cuts off their existing session immediately', async () => {
    const admin = await t.login('admin');
    const created = await t.call('POST', '/admin/users', admin, { name: 'Temp Worker', email: 'temp@flowpilot.demo', role: 'employee', password: 'Password123!' });
    assert.equal(created.status, 201);
    const temp = await t.login('temp');
    assert.equal((await t.call('GET', '/tasks?mine=true', temp)).status, 200);
    await t.call('PATCH', `/admin/users/${created.body._id}`, admin, { active: false });
    assert.equal((await t.call('GET', '/tasks?mine=true', temp)).status, 401);
    const relogin = await t.call('POST', '/auth/login', undefined, { email: 'temp@flowpilot.demo', password: 'Password123!' });
    assert.equal(relogin.status, 401, 'and cannot sign in again');
  });

  test('an admin cannot deactivate their own account (no lock-out)', async () => {
    const admin = await t.login('admin');
    const me = await t.call('GET', '/auth/me', admin);
    assert.equal((await t.call('PATCH', `/admin/users/${me.body.user._id}`, admin, { active: false })).status, 400);
  });

  test('login is throttled after 10 failed attempts (boundary: 10th allowed, 11th blocked)', async () => {
    const attempt = () => t.call('POST', '/auth/login', undefined, { email: 'finance@flowpilot.demo', password: 'wrong-password1' });
    for (let i = 1; i <= 10; i++) assert.equal((await attempt()).status, 401, `attempt ${i}`);
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.error, /Too many attempts/);
  });
});

describe('HTTP hardening', () => {
  test('security headers are sent on every response', async () => {
    const res = await fetch(`${t.base}/health`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.match(res.headers.get('content-security-policy') || '', /frame-ancestors 'self'/);
    assert.equal(res.headers.get('x-powered-by'), null, 'framework is not advertised');
  });

  test('CORS: the app origin is allowed, an unknown website is not', async () => {
    const ok = await fetch(`${t.base}/health`, { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    const evil = await fetch(`${t.base}/health`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
  });

  test('malformed JSON body -> 400 with a clear message, no stack trace', async () => {
    const admin = await t.login('admin');
    const res = await fetch(`${t.base}/tasks`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: '{"title": ' });
    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.stack, undefined);
  });

  test('NoSQL operator injection in login is rejected by validation', async () => {
    const r = await t.call('POST', '/auth/login', undefined, { email: { $ne: null }, password: { $ne: null } });
    assert.equal(r.status, 400);
  });

  test('a token is not accepted in the query string for write requests', async () => {
    const admin = await t.login('admin');
    const r = await t.call('POST', `/tasks?token=${admin}`, undefined, { title: 'via query' });
    assert.equal(r.status, 401);
  });
});
