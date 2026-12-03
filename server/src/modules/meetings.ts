import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import { Meeting, Project, Task, User, WorkflowDefinition } from '../models/index.js';
import { asyncH, audit, HttpError, oid, requireAuth, requireRole, tenant } from '../lib/http.js';
import { audioUpload } from '../lib/upload.js';
import { notify } from '../lib/notify.js';
import { queue } from '../jobs/index.js';
import { runtime } from '../engine/runtime.js';

export const meetingsRouter = Router();
meetingsRouter.use(requireAuth);

meetingsRouter.get(
  '/',
  asyncH(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const filter: Record<string, unknown> = tenant(req);
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ title: rx }, { transcript: rx }, { summary: rx }];
    }
    const meetings = await Meeting.find(filter)
      .select('-transcript -transcriptSegments')
      .sort({ meetingDate: -1 })
      .limit(Math.min(Number(req.query.limit) || 200, 500))
      .populate('attendees', 'name')
      .populate('projectId', 'name')
      .lean();
    res.json(meetings);
  }),
);

meetingsRouter.post(
  '/',
  audioUpload.single('recording') as any,
  asyncH(async (req, res) => {
    const body = z
      .object({
        title: z.string().min(2, 'Give the meeting a title'),
        meetingDate: z.string().optional(),
        attendees: z.union([z.string(), z.array(z.string())]).optional(),
        transcript: z.string().optional(),
        projectId: z.string().optional(),
      })
      .parse(req.body);
    const attendees = (Array.isArray(body.attendees) ? body.attendees : (body.attendees || '').split(',')).filter(Boolean).map((a) => oid(a, 'attendee'));
    let transcript = body.transcript?.trim();
    let recordingPath: string | undefined;
    if (req.file) {
      if (/\.txt$/i.test(req.file.originalname)) {
        transcript = fs.readFileSync(req.file.path, 'utf8');
      } else {
        recordingPath = req.file.path;
      }
    }
    if (!transcript && !recordingPath) throw new HttpError(400, 'Upload a recording or paste a transcript');
    const meeting = await Meeting.create({
      orgId: req.auth.orgId,
      title: body.title,
      meetingDate: body.meetingDate ? new Date(body.meetingDate) : new Date(),
      attendees,
      projectId: body.projectId ? oid(body.projectId) : undefined,
      transcript,
      recordingPath,
      recordingName: req.file?.originalname,
      createdBy: req.auth.userId,
    });
    await audit(req, 'meeting.created', 'Meeting', meeting._id, { title: meeting.title, hasRecording: !!recordingPath });
    queue.add('meeting.process', { meetingId: String(meeting._id) });
    res.status(201).json(meeting);
  }),
);

meetingsRouter.get(
  '/:id',
  asyncH(async (req, res) => {
    const meeting = await Meeting.findOne(tenant(req, { _id: oid(req.params.id) }))
      .populate('attendees', 'name role')
      .populate('projectId', 'name')
      .lean();
    if (!meeting) throw new HttpError(404, 'Meeting not found');
    res.json(meeting);
  }),
);

meetingsRouter.post(
  '/:id/reprocess',
  asyncH(async (req, res) => {
    const meeting = await Meeting.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!meeting) throw new HttpError(404, 'Meeting not found');
    if (meeting.status === 'confirmed') throw new HttpError(409, 'Already confirmed');
    meeting.status = 'uploaded';
    // audio meetings are transcribed again (e.g. after a speech-to-text fix); pasted text is kept
    if (meeting.recordingPath) {
      meeting.transcript = undefined;
      meeting.transcriptSegments = [] as any;
    }
    await meeting.save();
    queue.add('meeting.process', { meetingId: String(meeting._id) });
    res.json({ ok: true });
  }),
);

/** Save reviewer edits to the AI proposal (summary, decisions, action items). */
meetingsRouter.patch(
  '/:id',
  asyncH(async (req, res) => {
    const body = z
      .object({
        title: z.string().optional(),
        summary: z.string().optional(),
        transcript: z.string().optional(),
        decisions: z.array(z.object({ text: z.string(), confidence: z.number().optional(), sourceQuote: z.string().optional() })).optional(),
        actionItems: z
          .array(
            z.object({
              _id: z.string().optional(),
              text: z.string().min(1),
              ownerUserId: z.string().nullable().optional(),
              dueDate: z.string().nullable().optional(),
              status: z.enum(['proposed', 'confirmed', 'rejected']).optional(),
              confidence: z.number().optional(),
              uncertain: z.boolean().optional(),
              sourceQuote: z.string().optional(),
            }),
          )
          .optional(),
      })
      .parse(req.body);
    const meeting = await Meeting.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!meeting) throw new HttpError(404, 'Meeting not found');
    if (meeting.status === 'confirmed') throw new HttpError(409, 'This meeting is already confirmed');
    if (body.title) meeting.title = body.title;
    if (body.summary !== undefined) meeting.summary = body.summary;
    if (body.transcript !== undefined) meeting.transcript = body.transcript;
    if (body.decisions) meeting.decisions = body.decisions as any;
    if (body.actionItems) {
      const owners = await User.find(tenant(req)).select('name').lean();
      meeting.actionItems = body.actionItems.map((a) => ({
        ...a,
        _id: a._id ? oid(a._id) : undefined,
        ownerUserId: a.ownerUserId ? oid(a.ownerUserId) : undefined,
        ownerName: owners.find((o) => String(o._id) === a.ownerUserId)?.name,
        dueDate: a.dueDate ? new Date(a.dueDate) : undefined,
      })) as any;
    }
    await meeting.save();
    await audit(req, 'meeting.reviewed', 'Meeting', meeting._id);
    res.json(meeting);
  }),
);

/**
 * Human verification step: confirmed action items become project tasks that keep a
 * link back to the meeting and the exact action item (source-to-completion traceability).
 */
meetingsRouter.post(
  '/:id/confirm',
  requireRole('manager'),
  asyncH(async (req, res) => {
    const body = z
      .object({ projectId: z.string().optional(), newProjectName: z.string().optional(), startWorkflowId: z.string().optional() })
      .parse(req.body);
    const meeting = await Meeting.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!meeting) throw new HttpError(404, 'Meeting not found');
    if (meeting.status !== 'review') throw new HttpError(409, `Meeting is ${meeting.status}, not ready for confirmation`);

    let project = body.projectId ? await Project.findOne(tenant(req, { _id: oid(body.projectId) })) : null;
    if (!project && body.newProjectName) {
      project = await Project.create({
        orgId: req.auth.orgId,
        name: body.newProjectName,
        ownerId: req.auth.userId,
        memberIds: [req.auth.userId, ...meeting.attendees],
        sourceMeetingId: meeting._id,
        startDate: new Date(),
      });
      await audit(req, 'project.created', 'Project', project._id, { fromMeeting: meeting._id });
    }
    if (!project && meeting.projectId) project = await Project.findById(meeting.projectId);
    if (!project) throw new HttpError(400, 'Choose a project or name a new one for the tasks');

    const created: any[] = [];
    for (const item of meeting.actionItems as any[]) {
      if (item.status === 'rejected' || item.taskId) continue;
      const task = await Task.create({
        orgId: req.auth.orgId,
        projectId: project._id,
        title: item.text.length > 140 ? `${item.text.slice(0, 137)}...` : item.text,
        description: `From meeting "${meeting.title}" (${meeting.meetingDate?.toISOString().slice(0, 10)}).\nQuote: ${item.sourceQuote ?? ''}`,
        assigneeId: item.ownerUserId,
        dueDate: item.dueDate,
        source: { kind: 'meeting', meetingId: meeting._id, actionItemId: item._id },
        createdBy: req.auth.userId,
      });
      item.status = 'confirmed';
      item.taskId = task._id;
      created.push(task);
      if (item.ownerUserId) {
        await notify({
          orgId: req.auth.orgId,
          userId: item.ownerUserId,
          type: 'task_assigned',
          title: `New task from meeting: ${task.title}`,
          link: `/projects/${project._id}?task=${task._id}`,
          email: true,
        });
      }
    }
    meeting.projectId = project._id;
    meeting.status = 'confirmed';
    meeting.confirmedBy = req.auth.userId as any;
    meeting.confirmedAt = new Date();
    await meeting.save();
    await audit(req, 'meeting.confirmed', 'Meeting', meeting._id, { tasksCreated: created.length, projectId: project._id });

    let instance: any = null;
    const def = body.startWorkflowId
      ? await WorkflowDefinition.findOne(tenant(req, { _id: oid(body.startWorkflowId) }))
      : await WorkflowDefinition.findOne(tenant(req, { trigger: 'meeting_confirmed', publishedVersionId: { $exists: true } }));
    if (def?.publishedVersionId) {
      instance = await runtime.start({
        orgId: req.auth.orgId,
        definition: def,
        startedBy: req.auth.userId,
        meetingId: meeting._id,
        projectId: project._id,
        context: { meetingTitle: meeting.title, projectId: String(project._id), projectName: project.name },
      });
    }
    res.json({ meeting, project, tasks: created, workflowInstance: instance });
  }),
);
