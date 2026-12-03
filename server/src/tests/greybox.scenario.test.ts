/**
 * GREY-BOX tests: drive the system through its public API (like a user), then
 * look inside the database / event log (knowledge of internal structure) to check
 * state that the API alone would not reveal.
 *
 * Scenario: the proposal's "Lahore Warehouse Expansion" end to end.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestServer, waitFor } from './helpers.js';
import { Approval, AuditLog, Meeting, Task, WorkflowEvent, WorkflowInstance } from '../models/index.js';
import { SERVER_ROOT } from '../config.js';
import { runtime } from '../engine/runtime.js';

let t: Awaited<ReturnType<typeof startTestServer>>;
let tokens: Record<string, string>;
before(async () => {
  t = await startTestServer();
  tokens = Object.fromEntries(await Promise.all(['admin', 'manager', 'ali', 'bilal', 'ceo', 'finance'].map(async (u) => [u, await t.login(u)])));
});
after(async () => {
  await t.stop();
});

const sampleFile = (name: string) => {
  const buf = fs.readFileSync(path.join(SERVER_ROOT, 'samples', name));
  return new File([buf], name, { type: 'text/plain' });
};

async function uploadAndVerify(fileName: string, projectId: string) {
  const fd = new FormData();
  fd.append('files', sampleFile(fileName));
  fd.append('projectId', projectId);
  const up = await t.call('POST', '/documents', tokens.ali, fd);
  assert.equal(up.status, 201);
  const docId = up.body[0]._id;
  await waitFor(async () => (await t.call('GET', `/documents/${docId}`, tokens.ali)).body.status === 'review');
  const doc = (await t.call('GET', `/documents/${docId}`, tokens.ali)).body;
  const verify = await t.call('POST', `/documents/${docId}/verify`, tokens.ali, { docType: doc.docType, fields: doc.extracted, projectId });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  return { docId, doc, verify: verify.body };
}

async function decide(approver: string, instanceId: string, decision: 'approved' | 'rejected', comment = 'ok') {
  const pending = (await t.call('GET', '/approvals?scope=mine&status=pending', tokens[approver])).body.find((a: any) => a.instanceId._id === instanceId);
  assert.ok(pending, `${approver} should have a pending approval`);
  const r = await t.call('POST', `/approvals/${pending._id}/decide`, tokens[approver], { decision, comment });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

describe('Warehouse expansion scenario', () => {
  let projectId: string;
  let meetingId: string;

  test('1. meeting transcript -> proposed action items with owners and dates', async () => {
    const users = (await t.call('GET', '/admin/users', tokens.manager)).body;
    const fd = new FormData();
    fd.append('title', 'Lahore warehouse expansion');
    fd.append('meetingDate', '2026-12-03');
    for (const u of users.filter((x: any) => ['Sara Ahmed', 'Ali Raza', 'Bilal Khan', 'Ayesha Malik', 'Usman Tariq'].includes(x.name))) fd.append('attendees', u._id);
    fd.append('recording', sampleFile('warehouse-meeting-transcript.txt'));
    const r = await t.call('POST', '/meetings', tokens.manager, fd);
    assert.equal(r.status, 201);
    meetingId = r.body._id;
    await waitFor(async () => (await t.call('GET', `/meetings/${meetingId}`, tokens.manager)).body.status === 'review');
    const m = (await t.call('GET', `/meetings/${meetingId}`, tokens.manager)).body;
    assert.ok(m.actionItems.length >= 3);
    assert.ok(m.actionItems.some((a: any) => a.ownerName === 'Ali Raza'));
  });

  test('2. an employee cannot confirm; the manager confirms into a new project', async () => {
    assert.equal((await t.call('POST', `/meetings/${meetingId}/confirm`, tokens.ali, { newProjectName: 'x' })).status, 403);
    const r = await t.call('POST', `/meetings/${meetingId}/confirm`, tokens.manager, { newProjectName: 'Lahore Warehouse Expansion' });
    assert.equal(r.status, 200);
    projectId = r.body.project._id;

    // grey-box: every task links back to the meeting AND the exact action item
    const tasks = await Task.find({ projectId });
    const meeting = await Meeting.findById(meetingId);
    assert.ok(tasks.length >= 3);
    for (const task of tasks) {
      assert.equal(String(task.source?.meetingId), meetingId);
      const item = meeting!.actionItems.find((a: any) => String(a._id) === String(task.source?.actionItemId));
      assert.ok(item, 'action item id stored on the task');
      assert.equal(String((item as any).taskId), String(task._id), 'and the item points back at the task');
    }
    assert.ok(await AuditLog.exists({ action: 'meeting.confirmed', entityId: meetingId }), 'audited');
  });

  test('3. quotation ABOVE 500k: manager + CEO approval, then PO and storage tasks run in parallel', async () => {
    const { docId, verify } = await uploadAndVerify('quotation-rackmasters.txt', projectId);
    assert.equal(verify.workflowInstances.length, 1, 'procurement workflow auto-started by the document_verified trigger');
    const instId = verify.workflowInstances[0]._id;

    await decide('manager', instId, 'approved');
    // grey-box: condition evaluated true and CEO approval created
    const condEvent = await WorkflowEvent.findOne({ instanceId: instId, type: 'condition_evaluated' });
    assert.match(condEvent!.message!, /=> true/);
    await decide('ceo', instId, 'approved');

    // parallel branch: two tasks exist at the same time, instance holds two tokens
    const inst = await WorkflowInstance.findById(instId);
    assert.equal(inst!.tokens.length, 2, 'two parallel tokens waiting');
    const wfTasks = await Task.find({ 'source.workflowInstanceId': instId });
    assert.equal(wfTasks.length, 2);
    assert.ok(wfTasks.every((x) => String(x.source?.documentId) === docId), 'tasks carry the source document');

    // finishing ONE branch must not complete the workflow (join waits)
    const po = wfTasks.find((x) => /purchase order/i.test(x.title))!;
    const space = wfTasks.find((x) => /storage space/i.test(x.title))!;
    assert.equal((await t.call('PATCH', `/tasks/${po._id}`, tokens.ali, { status: 'done' })).status, 200);
    assert.equal((await WorkflowInstance.findById(instId))!.status, 'running');
    assert.equal((await t.call('PATCH', `/tasks/${space._id}`, tokens.bilal, { status: 'done' })).status, 200);
    assert.equal((await WorkflowInstance.findById(instId))!.status, 'completed');

    // the event log is in order and complete
    const types = (await WorkflowEvent.find({ instanceId: instId }).sort({ createdAt: 1, _id: 1 })).map((e) => e.type);
    assert.equal(types[0], 'instance_started');
    assert.equal(types[types.length - 1], 'instance_completed');
    assert.ok(types.includes('join_waiting') && types.includes('join_completed'));
  });

  test('4. quotation BELOW 500k: CEO approval is skipped (other equivalence class)', async () => {
    const { verify } = await uploadAndVerify('quotation-shelfline.txt', projectId);
    const instId = verify.workflowInstances[0]._id;
    await decide('manager', instId, 'approved');
    const approvals = await Approval.find({ instanceId: instId });
    assert.equal(approvals.length, 1, 'only the manager approval');
    const condEvent = await WorkflowEvent.findOne({ instanceId: instId, type: 'condition_evaluated' });
    assert.match(condEvent!.message!, /=> false/);
  });

  test('5. traceability: from the meeting we can reach documents, workflows and approvals', async () => {
    const trace = (await t.call('GET', `/trace/project/${projectId}`, tokens.manager)).body;
    const kinds = new Set(trace.nodes.map((n: any) => n.kind));
    for (const k of ['project', 'meeting', 'task', 'document', 'workflow', 'approval']) assert.ok(kinds.has(k), `trace includes ${k}`);
    assert.ok(trace.timeline.length >= trace.nodes.length - 1);
  });

  test('6. dashboard counts reflect the scenario', async () => {
    const d = (await t.call('GET', '/dashboard', tokens.manager)).body;
    assert.ok(d.kpis.activeProjects >= 2);
    assert.ok(d.workflowsByStatus.completed >= 1);
    assert.ok(d.workflowsByStatus.running >= 1);
  });
});

describe('Workflow engine edge cases', () => {
  test('rejection without a rejected-branch ends the run as rejected and cancels nothing else', async () => {
    const { verify } = await uploadAndVerify('quotation-rackmasters.txt', (await t.call('GET', '/projects', tokens.manager)).body[0]._id);
    const instId = verify.workflowInstances[0]._id;
    await decide('manager', instId, 'rejected', 'Too expensive');
    const inst = await WorkflowInstance.findById(instId);
    assert.equal(inst!.status, 'rejected');
    assert.equal(inst!.tokens.length, 0);
  });

  test('only the assigned approver can decide; deciding twice is refused', async () => {
    const { verify } = await uploadAndVerify('quotation-shelfline.txt', (await t.call('GET', '/projects', tokens.manager)).body[0]._id);
    const instId = verify.workflowInstances[0]._id;
    const pending = await Approval.findOne({ instanceId: instId, status: 'pending' });
    assert.equal((await t.call('POST', `/approvals/${pending!._id}/decide`, tokens.ali, { decision: 'approved' })).status, 403);
    assert.equal((await t.call('POST', `/approvals/${pending!._id}/decide`, tokens.manager, { decision: 'approved' })).status, 200);
    assert.equal((await t.call('POST', `/approvals/${pending!._id}/decide`, tokens.manager, { decision: 'approved' })).status, 409);
  });

  test('form + manager approval + finance approval + delay timer (expense claim)', async () => {
    const defs = (await t.call('GET', '/workflows', tokens.ali)).body;
    const expense = defs.find((d: any) => d.name === 'Expense Claim');
    const inst = (await t.call('POST', `/workflows/${expense._id}/start`, tokens.ali, {})).body;
    assert.equal(inst.tokens[0].waitingFor, 'form');

    const sub = await t.call('POST', `/instances/${inst._id}/forms/form`, tokens.ali, { values: { amount: 25000, purpose: 'Client visit to Karachi' } });
    assert.equal(sub.status, 200);
    // Ali's manager is Sara -> "manager" approver resolution
    await decide('manager', inst._id, 'approved');
    // 25,000 > 20,000 -> finance approval by role (least busy approver)
    const finApproval = await Approval.findOne({ instanceId: inst._id, nodeId: 'fin' }).populate('approverId', 'role');
    assert.equal((finApproval!.approverId as any).role, 'approver');
    await t.call('POST', `/approvals/${finApproval!._id}/decide`, tokens.admin, { decision: 'approved', comment: 'admin override' });

    let state = await WorkflowInstance.findById(inst._id);
    assert.equal(state!.tokens[0].waitingFor, 'timer');
    // fire the timer as if a minute had passed (scheduler tick)
    await runtime.fireDueTimers(Date.now() + 61_000);
    state = await WorkflowInstance.findById(inst._id);
    assert.equal(state!.status, 'completed');
  });

  test('segregation of duties: a request started by the approver is re-routed, and self-decision is refused', async () => {
    // Sara (manager) verifies the quotation herself; the first step would normally go to "manager" = Sara.
    const projects = (await t.call('GET', '/projects', tokens.manager)).body;
    const fd = new FormData();
    fd.append('files', sampleFile('quotation-shelfline.txt'));
    const up = await t.call('POST', '/documents', tokens.manager, fd);
    const docId = up.body[0]._id;
    await waitFor(async () => (await t.call('GET', `/documents/${docId}`, tokens.manager)).body.status === 'review');
    const doc = (await t.call('GET', `/documents/${docId}`, tokens.manager)).body;
    const v = await t.call('POST', `/documents/${docId}/verify`, tokens.manager, { docType: doc.docType, fields: doc.extracted, projectId: projects[0]._id });
    const instId = v.body.workflowInstances[0]._id;
    const approval = await Approval.findOne({ instanceId: instId, status: 'pending' }).populate('approverId', 'name');
    assert.notEqual((approval!.approverId as any).name, 'Sara Ahmed', 'not routed back to the requester');
    assert.ok(await WorkflowEvent.exists({ instanceId: instId, type: 'approval_rerouted' }), 'the re-route is logged');
    // even an admin cannot approve a request they started
    const adminRun = (await t.call('POST', `/workflows/${(await t.call('GET', '/workflows', tokens.admin)).body.find((d: any) => d.name === 'Expense Claim')._id}/start`, tokens.admin, {})).body;
    await t.call('POST', `/instances/${adminRun._id}/forms/form`, tokens.admin, { values: { amount: 1000, purpose: 'Stationery' } });
    const own = await Approval.findOne({ instanceId: adminRun._id, status: 'pending' });
    const r = await t.call('POST', `/approvals/${own!._id}/decide`, tokens.admin, { decision: 'approved' });
    assert.equal(r.status, 403);
  });

  test('concurrent decisions on parallel branches are serialised (no lost update)', async () => {
    const projects = (await t.call('GET', '/projects', tokens.manager)).body;
    const { verify } = await uploadAndVerify('quotation-shelfline.txt', projects[0]._id);
    const instId = verify.workflowInstances[0]._id;
    await decide('manager', instId, 'approved');
    const tasks = await Task.find({ 'source.workflowInstanceId': instId });
    assert.equal(tasks.length, 2);
    // complete both parallel tasks at the same moment
    await Promise.all([
      t.call('PATCH', `/tasks/${tasks[0]._id}`, tokens.admin, { status: 'done' }),
      t.call('PATCH', `/tasks/${tasks[1]._id}`, tokens.admin, { status: 'done' }),
    ]);
    const inst = await WorkflowInstance.findById(instId);
    assert.equal(inst!.status, 'completed', 'join saw both arrivals');
    const joins = await WorkflowEvent.countDocuments({ instanceId: instId, type: 'join_completed' });
    assert.equal(joins, 1, 'join fired exactly once');
  });
});
