import { Router } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import { DocumentRec, Meeting, Project, Task, User, WorkflowInstance } from '../models/index.js';
import { asyncH, audit, HttpError, oid, requireAuth, requireRole, tenant } from '../lib/http.js';
import { notify } from '../lib/notify.js';
import { criticalPath, findCycle, topologicalSort } from '../lib/dsa.js';
import { runtime } from '../engine/runtime.js';

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

const projectInput = z.object({
  name: z.string().min(2, 'Project name is too short'),
  description: z.string().optional(),
  ownerId: z.string().optional(),
  memberIds: z.array(z.string()).optional(),
  status: z.enum(['active', 'on_hold', 'completed', 'archived']).optional(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  milestones: z.array(z.object({ _id: z.string().optional(), name: z.string(), dueDate: z.string().optional().nullable(), done: z.boolean().optional() })).optional(),
});

projectsRouter.get(
  '/',
  asyncH(async (req, res) => {
    const projects = await Project.find(tenant(req)).sort({ updatedAt: -1 }).limit(500).populate('ownerId', 'name').lean();
    const stats = await Task.aggregate([
      { $match: { orgId: new Types.ObjectId(req.auth.orgId) } },
      {
        $group: {
          _id: '$projectId',
          total: { $sum: 1 },
          done: { $sum: { $cond: [{ $eq: ['$status', 'done'] }, 1, 0] } },
          overdue: { $sum: { $cond: [{ $and: [{ $ne: ['$status', 'done'] }, { $lt: ['$dueDate', new Date()] }, { $ne: ['$dueDate', null] }] }, 1, 0] } },
        },
      },
    ]);
    const byId = new Map(stats.map((s) => [String(s._id), s]));
    res.json(projects.map((p) => ({ ...p, stats: byId.get(String(p._id)) || { total: 0, done: 0, overdue: 0 } })));
  }),
);

projectsRouter.post(
  '/',
  requireRole('manager'),
  asyncH(async (req, res) => {
    const body = projectInput.parse(req.body);
    const project = await Project.create({
      ...body,
      orgId: req.auth.orgId,
      ownerId: body.ownerId ? oid(body.ownerId) : req.auth.userId,
      memberIds: (body.memberIds || [req.auth.userId]).map((m) => oid(m)),
    });
    await audit(req, 'project.created', 'Project', project._id, { name: project.name });
    res.status(201).json(project);
  }),
);

projectsRouter.get(
  '/:id',
  asyncH(async (req, res) => {
    const project = await Project.findOne(tenant(req, { _id: oid(req.params.id) }))
      .populate('ownerId', 'name')
      .populate('memberIds', 'name role')
      .populate('sourceMeetingId', 'title meetingDate')
      .lean();
    if (!project) throw new HttpError(404, 'Project not found');
    const [tasks, documents, meetings, instances] = await Promise.all([
      Task.find(tenant(req, { projectId: project._id })).populate('assigneeId', 'name').sort({ dueDate: 1 }).lean(),
      DocumentRec.find(tenant(req, { projectId: project._id })).select('originalName docType status verified.totalAmount verified.supplierName createdAt').lean(),
      Meeting.find(tenant(req, { projectId: project._id })).select('title meetingDate status').lean(),
      WorkflowInstance.find(tenant(req, { projectId: project._id })).select('name status createdAt version').lean(),
    ]);
    res.json({ project, tasks, documents, meetings, workflowInstances: instances, schedule: schedule(tasks) });
  }),
);

/** Gantt data: tasks in dependency (topological) order plus the critical path. */
function schedule(tasks: any[]) {
  const ids = tasks.map((t) => String(t._id));
  const idSet = new Set(ids);
  const edges = tasks.flatMap((t) => (t.dependsOn || []).filter((d: any) => idSet.has(String(d))).map((d: any) => ({ source: String(d), target: String(t._id) })));
  const order = topologicalSort(ids, edges) || ids;
  const day = 86400000;
  const durations = tasks.map((t) => {
    const start = new Date(t.startDate || t.createdAt).getTime();
    const end = new Date(t.dueDate || t.completedAt || start + day).getTime();
    return { id: String(t._id), durationDays: Math.max(1, Math.round((end - start) / day)) };
  });
  return { order, critical: criticalPath(durations, edges) };
}

projectsRouter.patch(
  '/:id',
  requireRole('manager'),
  asyncH(async (req, res) => {
    const body = projectInput.partial().parse(req.body);
    const project = await Project.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!project) throw new HttpError(404, 'Project not found');
    const { memberIds, ownerId, ...rest } = body;
    Object.assign(project, rest);
    if (memberIds) project.memberIds = memberIds.map((m) => oid(m)) as any;
    if (ownerId) project.ownerId = oid(ownerId);
    await project.save();
    await audit(req, 'project.updated', 'Project', project._id, body);
    res.json(project);
  }),
);

projectsRouter.get(
  '/:id/report',
  asyncH(async (req, res) => {
    const project = await Project.findOne(tenant(req, { _id: oid(req.params.id) })).lean();
    if (!project) throw new HttpError(404, 'Project not found');
    const tasks = await Task.find(tenant(req, { projectId: project._id })).populate('assigneeId', 'name').lean();
    const now = Date.now();
    const byStatus = Object.fromEntries(['todo', 'in_progress', 'blocked', 'done'].map((s) => [s, tasks.filter((t) => t.status === s).length]));
    const byAssignee: Record<string, { total: number; done: number; overdue: number }> = {};
    for (const t of tasks) {
      const name = (t.assigneeId as any)?.name || 'Unassigned';
      byAssignee[name] ??= { total: 0, done: 0, overdue: 0 };
      byAssignee[name].total++;
      if (t.status === 'done') byAssignee[name].done++;
      else if (t.dueDate && new Date(t.dueDate).getTime() < now) byAssignee[name].overdue++;
    }
    res.json({
      project: { name: project.name, status: project.status },
      generatedAt: new Date(),
      totals: { tasks: tasks.length, ...byStatus, completion: tasks.length ? Math.round((byStatus.done / tasks.length) * 100) : 0 },
      overdue: tasks.filter((t) => t.status !== 'done' && t.dueDate && new Date(t.dueDate).getTime() < now).map((t) => ({ title: t.title, dueDate: t.dueDate, assignee: (t.assigneeId as any)?.name })),
      byAssignee,
      milestones: project.milestones,
    });
  }),
);

// ---------------- Tasks ----------------
export const tasksRouter = Router();
tasksRouter.use(requireAuth);

const taskInput = z.object({
  projectId: z.string().optional().nullable(),
  parentTaskId: z.string().optional().nullable(),
  title: z.string().min(2, 'Task title is too short'),
  description: z.string().optional(),
  status: z.enum(['todo', 'in_progress', 'blocked', 'done']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  assigneeId: z.string().optional().nullable(),
  startDate: z.string().optional().nullable(),
  dueDate: z.string().optional().nullable(),
  dependsOn: z.array(z.string()).optional(),
  milestoneId: z.string().optional().nullable(),
});

tasksRouter.get(
  '/',
  asyncH(async (req, res) => {
    const filter: Record<string, unknown> = tenant(req);
    if (req.query.mine === 'true') filter.assigneeId = req.auth.userId;
    if (req.query.projectId) filter.projectId = oid(req.query.projectId);
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.overdue === 'true') Object.assign(filter, { status: { $ne: 'done' }, dueDate: { $lt: new Date() } });
    const tasks = await Task.find(filter).populate('assigneeId', 'name').populate('projectId', 'name').sort({ dueDate: 1 }).limit(500).lean();
    res.json(tasks);
  }),
);

async function assertNoCycle(orgId: string, taskId: string, dependsOn: string[]) {
  if (dependsOn.includes(taskId)) throw new HttpError(400, 'A task cannot depend on itself');
  const all = await Task.find({ orgId, dependsOn: { $exists: true, $ne: [] } }).select('dependsOn title').lean();
  const edges = all.filter((t) => String(t._id) !== taskId).flatMap((t) => (t.dependsOn || []).map((d) => ({ source: String(d), target: String(t._id) })));
  edges.push(...dependsOn.map((d) => ({ source: d, target: taskId })));
  const nodes = [...new Set(edges.flatMap((e) => [e.source, e.target]))];
  const cycle = findCycle(nodes, edges);
  if (cycle) {
    const titles = await Task.find({ _id: { $in: cycle } }).select('title').lean();
    const name = (id: string) => titles.find((t) => String(t._id) === id)?.title || 'this task';
    throw new HttpError(400, `Circular dependency: ${cycle.map(name).join(' -> ')}`);
  }
}

const toDate = (v?: string | null) => (v ? new Date(v) : v === null ? null : undefined);

tasksRouter.post(
  '/',
  asyncH(async (req, res) => {
    const body = taskInput.parse(req.body);
    const task = new Task({
      orgId: req.auth.orgId,
      title: body.title,
      description: body.description,
      status: body.status,
      priority: body.priority,
      projectId: body.projectId ? oid(body.projectId) : undefined,
      parentTaskId: body.parentTaskId ? oid(body.parentTaskId) : undefined,
      assigneeId: body.assigneeId ? oid(body.assigneeId) : undefined,
      startDate: toDate(body.startDate),
      dueDate: toDate(body.dueDate),
      milestoneId: body.milestoneId ? oid(body.milestoneId) : undefined,
      dependsOn: (body.dependsOn || []).map((d) => oid(d)),
      createdBy: req.auth.userId,
    });
    if (body.dependsOn?.length) await assertNoCycle(req.auth.orgId, String(task._id), body.dependsOn);
    await task.save();
    await audit(req, 'task.created', 'Task', task._id, { title: task.title });
    if (task.assigneeId && String(task.assigneeId) !== req.auth.userId) {
      await notify({ orgId: req.auth.orgId, userId: task.assigneeId, type: 'task_assigned', title: `New task: ${task.title}`, link: task.projectId ? `/projects/${task.projectId}?task=${task._id}` : '/my-tasks' });
    }
    res.status(201).json(task);
  }),
);

tasksRouter.get(
  '/:id',
  asyncH(async (req, res) => {
    const task = await Task.findOne(tenant(req, { _id: oid(req.params.id) }))
      .populate('assigneeId', 'name')
      .populate('dependsOn', 'title status')
      .populate('comments.userId', 'name')
      .populate('documentIds', 'originalName status')
      .lean();
    if (!task) throw new HttpError(404, 'Task not found');
    res.json(task);
  }),
);

tasksRouter.patch(
  '/:id',
  asyncH(async (req, res) => {
    const body = taskInput.partial().parse(req.body);
    const task = await Task.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!task) throw new HttpError(404, 'Task not found');
    const canEdit = ['admin', 'manager'].includes(req.auth.role) || String(task.assigneeId) === req.auth.userId || String(task.createdBy) === req.auth.userId;
    if (!canEdit) throw new HttpError(403, 'Only the assignee, the creator or a manager can change this task');

    if (body.dependsOn) {
      await assertNoCycle(req.auth.orgId, String(task._id), body.dependsOn);
      task.dependsOn = body.dependsOn.map((d) => oid(d)) as any;
    }
    // Dependency rule: cannot start or finish while a prerequisite is still open
    if (body.status && ['in_progress', 'done'].includes(body.status) && task.dependsOn?.length) {
      const open = await Task.find({ _id: { $in: task.dependsOn }, status: { $ne: 'done' } }).select('title').lean();
      if (open.length) throw new HttpError(409, `Blocked by: ${open.map((o) => o.title).join(', ')}`);
    }
    const wasDone = task.status === 'done';
    const prevAssignee = String(task.assigneeId || '');
    if (body.title) task.title = body.title;
    if (body.description !== undefined) task.description = body.description;
    if (body.priority) task.priority = body.priority;
    if (body.status) task.status = body.status;
    if (body.assigneeId !== undefined) task.assigneeId = body.assigneeId ? oid(body.assigneeId) : (undefined as any);
    if (body.startDate !== undefined) task.startDate = toDate(body.startDate) as any;
    if (body.dueDate !== undefined) {
      task.dueDate = toDate(body.dueDate) as any;
      task.reminderSentAt = undefined;
      task.escalatedAt = undefined;
    }
    if (body.projectId !== undefined) task.projectId = body.projectId ? oid(body.projectId) : (undefined as any);
    if (task.status === 'done' && !wasDone) task.completedAt = new Date();
    if (task.status !== 'done') task.completedAt = undefined;
    await task.save();
    await audit(req, 'task.updated', 'Task', task._id, body);

    if (task.assigneeId && String(task.assigneeId) !== prevAssignee && String(task.assigneeId) !== req.auth.userId) {
      await notify({ orgId: req.auth.orgId, userId: task.assigneeId, type: 'task_assigned', title: `Task assigned to you: ${task.title}`, link: task.projectId ? `/projects/${task.projectId}?task=${task._id}` : '/my-tasks' });
    }
    if (task.status === 'done' && !wasDone) {
      await runtime.onTaskCompleted(task);
      // unblock dependants
      const dependants = await Task.find({ orgId: req.auth.orgId, dependsOn: task._id, status: { $ne: 'done' } });
      for (const d of dependants) {
        const open = await Task.countDocuments({ _id: { $in: d.dependsOn }, status: { $ne: 'done' } });
        if (!open && d.assigneeId) await notify({ orgId: req.auth.orgId, userId: d.assigneeId, type: 'task_unblocked', title: `Ready to start: ${d.title}`, link: d.projectId ? `/projects/${d.projectId}?task=${d._id}` : '/my-tasks' });
      }
    }
    res.json(task);
  }),
);

tasksRouter.post(
  '/:id/comments',
  asyncH(async (req, res) => {
    const { text } = z.object({ text: z.string().min(1).max(2000) }).parse(req.body);
    const task = await Task.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!task) throw new HttpError(404, 'Task not found');
    task.comments.push({ userId: req.auth.userId as any, text, at: new Date() });
    await task.save();
    const mentionTarget = task.assigneeId && String(task.assigneeId) !== req.auth.userId ? task.assigneeId : null;
    if (mentionTarget) await notify({ orgId: req.auth.orgId, userId: mentionTarget, type: 'task_comment', title: `${req.auth.name} commented on "${task.title}"`, body: text, link: task.projectId ? `/projects/${task.projectId}?task=${task._id}` : '/my-tasks' });
    res.status(201).json(task.comments[task.comments.length - 1]);
  }),
);

tasksRouter.delete(
  '/:id',
  requireRole('manager'),
  asyncH(async (req, res) => {
    const id = oid(req.params.id);
    const task = await Task.findOne(tenant(req, { _id: id }));
    if (!task) throw new HttpError(404, 'Task not found');
    if (task.source?.kind === 'workflow' && task.status !== 'done') throw new HttpError(409, 'This task belongs to a running workflow; cancel the workflow instead');
    await Task.updateMany(tenant(req, { dependsOn: id }), { $pull: { dependsOn: id } });
    await task.deleteOne();
    await audit(req, 'task.deleted', 'Task', id, { title: task.title });
    res.status(204).end();
  }),
);

export async function usersById(orgId: string) {
  const users = await User.find({ orgId }).select('name').lean();
  return new Map(users.map((u) => [String(u._id), u.name]));
}
