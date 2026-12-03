import fs from 'node:fs';
import { Approval, DocumentRec, Meeting, Task, User, WorkflowDefinition } from '../models/index.js';
import { JobQueue } from '../lib/dsa.js';
import { notify } from '../lib/notify.js';
import { extractDocument, extractMeeting, transcribe } from '../ai/providers.js';
import { validateDocument } from '../ai/rules.js';
import { runtime } from '../engine/runtime.js';
import { config } from '../config.js';

export const queue = new JobQueue(2, 3, 1000);

async function readText(filePath: string, mimeType: string): Promise<string | undefined> {
  if (mimeType === 'application/pdf') {
    // import the inner module directly: pdf-parse's index runs a debug harness on import
    const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js' as string);
    const parsed = await pdfParse(fs.readFileSync(filePath));
    return parsed.text;
  }
  if (mimeType.startsWith('text/') || /\.(txt|csv|md)$/i.test(filePath)) return fs.readFileSync(filePath, 'utf8');
  return undefined;
}

queue.register('meeting.process', async ({ meetingId }: { meetingId: string }) => {
  const meeting = await Meeting.findById(meetingId);
  if (!meeting) return;
  try {
    meeting.status = 'processing';
    meeting.processingError = undefined;
    await meeting.save();
    // attendees if ticked; otherwise everyone in the organisation (names help spelling and owners)
    const who = meeting.attendees?.length ? { _id: { $in: meeting.attendees } } : { orgId: meeting.orgId, active: true };
    const people = (await User.find(who).select('name').lean()).map((u) => ({ id: String(u._id), name: u.name }));
    if (!meeting.transcript && meeting.recordingPath) {
      const t = await transcribe(meeting.recordingPath, people.map((p) => p.name));
      meeting.transcript = t.text;
      meeting.language = t.language;
      meeting.transcriptSegments = t.segments as any;
    }
    if (!meeting.transcript) throw new Error('No transcript available');
    const result = await extractMeeting(meeting.transcript, people, meeting.meetingDate || new Date());
    meeting.summary = result.summary;
    meeting.decisions = result.decisions as any;
    meeting.openQuestions = result.openQuestions;
    meeting.actionItems = result.actionItems.map((a) => ({ ...a, dueDate: a.dueDate ? new Date(a.dueDate) : undefined, status: 'proposed' })) as any;
    meeting.aiProvider = result.provider;
    meeting.status = 'review';
    await meeting.save();
    await notify({
      orgId: meeting.orgId,
      userId: meeting.createdBy,
      type: 'meeting_ready',
      title: `Meeting ready for review: ${meeting.title}`,
      body: `${result.actionItems.length} action item(s) proposed.`,
      link: `/meetings/${meeting._id}`,
    });
  } catch (err) {
    meeting.status = 'failed';
    meeting.processingError = (err as Error).message;
    await meeting.save();
    throw err;
  }
});

queue.register('document.process', async ({ documentId }: { documentId: string }) => {
  const doc = await DocumentRec.findById(documentId);
  if (!doc) return;
  try {
    doc.status = 'processing';
    doc.processingError = undefined;
    await doc.save();
    const text = await readText(doc.storagePath!, doc.mimeType!);
    doc.rawText = text?.slice(0, 50000);
    const result = await extractDocument({ text, filePath: doc.storagePath!, mimeType: doc.mimeType! });
    doc.docType = result.docType;
    doc.extracted = result.fields;
    doc.fieldConfidence = result.fieldConfidence;
    doc.validationWarnings = validateDocument(result.fields);
    doc.aiProvider = result.provider;
    doc.status = 'review';
    await doc.save();
    await notify({
      orgId: doc.orgId,
      userId: doc.uploadedBy,
      type: 'document_ready',
      title: `Document ready for verification: ${doc.originalName}`,
      body: doc.validationWarnings.length ? `${doc.validationWarnings.length} check(s) need attention.` : 'All checks passed.',
      link: `/documents/${doc._id}`,
    });
  } catch (err) {
    doc.status = 'failed';
    doc.processingError = (err as Error).message;
    await doc.save();
    throw err;
  }
});

/** Starts any published workflow whose trigger matches a verified document. */
export async function triggerDocumentWorkflows(doc: any, actorId: string) {
  const defs = await WorkflowDefinition.find({
    orgId: doc.orgId,
    trigger: 'document_verified',
    publishedVersionId: { $exists: true },
    $or: [{ triggerDocType: doc.docType }, { triggerDocType: { $in: [null, ''] } }],
  });
  const started: any[] = [];
  for (const def of defs) {
    const inst = await runtime.start({
      orgId: doc.orgId,
      definition: def,
      startedBy: actorId,
      documentId: doc._id,
      projectId: doc.projectId,
      name: `${def.name}: ${doc.verified?.supplierName || doc.originalName}`,
      context: { document: doc.verified, docType: doc.docType, projectId: doc.projectId ? String(doc.projectId) : undefined },
    });
    if (inst) {
      started.push(inst);
      if (!doc.workflowInstanceId) {
        doc.workflowInstanceId = inst._id;
        await doc.save();
      }
    }
  }
  return started;
}

// ---------------- Scheduler: reminders, escalations, timers ----------------

const HOUR = 3600_000;

export async function schedulerTick(now = new Date()) {
  await runtime.fireDueTimers(now.getTime());

  // Approvals past due: remind once, then escalate to the approver's manager 24h later.
  const overdueApprovals = await Approval.find({ status: 'pending', dueAt: { $lt: now } });
  for (const a of overdueApprovals) {
    if (!a.reminderSentAt) {
      await notify({ orgId: a.orgId, userId: a.approverId, type: 'approval_reminder', title: `Reminder: ${a.title} is overdue`, link: `/approvals?id=${a._id}`, email: true });
      a.reminderSentAt = now;
      await a.save();
    } else if (!a.escalatedAt && now.getTime() - a.reminderSentAt.getTime() > 24 * HOUR) {
      const approver = await User.findById(a.approverId);
      const target = approver?.managerId || (await User.findOne({ orgId: a.orgId, role: 'admin' }))?._id;
      await notify({ orgId: a.orgId, userId: target, type: 'approval_escalated', title: `Escalation: ${a.title} pending with ${approver?.name}`, link: `/approvals?id=${a._id}`, email: true });
      a.escalatedAt = now;
      await a.save();
    }
  }

  // Tasks past due: notify assignee, then escalate to their manager after 24h.
  const overdueTasks = await Task.find({ status: { $ne: 'done' }, dueDate: { $lt: now } });
  for (const t of overdueTasks) {
    const link = t.projectId ? `/projects/${t.projectId}?task=${t._id}` : '/my-tasks';
    if (!t.reminderSentAt) {
      await notify({ orgId: t.orgId, userId: t.assigneeId, type: 'task_overdue', title: `Overdue: ${t.title}`, link, email: true });
      t.reminderSentAt = now;
      await t.save();
    } else if (!t.escalatedAt && now.getTime() - t.reminderSentAt.getTime() > 24 * HOUR) {
      const assignee = await User.findById(t.assigneeId);
      const target = assignee?.managerId || (await User.findOne({ orgId: t.orgId, role: 'manager' }))?._id;
      await notify({ orgId: t.orgId, userId: target, type: 'task_escalated', title: `Escalation: "${t.title}" overdue (${assignee?.name ?? 'unassigned'})`, link, email: true });
      t.escalatedAt = now;
      await t.save();
    }
  }

  // Tasks due within 24h get a single heads-up.
  const soon = await Task.find({ status: { $ne: 'done' }, dueDate: { $gte: now, $lt: new Date(now.getTime() + 24 * HOUR) }, reminderSentAt: null });
  for (const t of soon) {
    await notify({ orgId: t.orgId, userId: t.assigneeId, type: 'task_due_soon', title: `Due soon: ${t.title}`, link: t.projectId ? `/projects/${t.projectId}?task=${t._id}` : '/my-tasks' });
    t.reminderSentAt = now;
    await t.save();
  }
}

export async function startBackground() {
  // Crash recovery: anything left mid-processing gets re-queued.
  const stuckMeetings = await Meeting.find({ status: { $in: ['uploaded', 'processing'] } }).select('_id');
  stuckMeetings.forEach((m) => queue.add('meeting.process', { meetingId: String(m._id) }));
  const stuckDocs = await DocumentRec.find({ status: { $in: ['uploaded', 'processing'] } }).select('_id');
  stuckDocs.forEach((d) => queue.add('document.process', { documentId: String(d._id) }));
  const timers = await runtime.restoreTimers();
  const handle = setInterval(() => {
    schedulerTick().catch((e) => console.error('[scheduler]', e));
  }, config.schedulerIntervalSec * 1000);
  return { handle, recovered: stuckMeetings.length + stuckDocs.length, timers };
}
