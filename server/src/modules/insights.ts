import { Router } from 'express';
import { Types } from 'mongoose';
import { Approval, AuditLog, DocumentRec, Meeting, Notification, Project, Task, User, WorkflowInstance } from '../models/index.js';
import { asyncH, HttpError, oid, requireAuth, requireRole, tenant } from '../lib/http.js';

// ---------------- Dashboard & reports ----------------
export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get(
  '/',
  asyncH(async (req, res) => {
    const orgId = new Types.ObjectId(req.auth.orgId);
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 86400000);
    const [
      projects,
      tasksByStatus,
      overdueTasks,
      myOpenTasks,
      pendingApprovals,
      myPendingApprovals,
      instancesByStatus,
      docsByStatus,
      meetings,
      completedThisWeek,
      deptLoad,
      recent,
    ] = await Promise.all([
      Project.countDocuments({ orgId, status: 'active' }),
      Task.aggregate([{ $match: { orgId } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      Task.find({ orgId, status: { $ne: 'done' }, dueDate: { $lt: now } }).populate('assigneeId', 'name').populate('projectId', 'name').sort({ dueDate: 1 }).limit(8).lean(),
      Task.find({ orgId, assigneeId: oid(req.auth.userId), status: { $ne: 'done' } }).populate('projectId', 'name').sort({ dueDate: 1 }).limit(8).lean(),
      Approval.countDocuments({ orgId, status: 'pending' }),
      Approval.find({ orgId, approverId: oid(req.auth.userId), status: 'pending' }).sort({ createdAt: 1 }).limit(8).lean(),
      WorkflowInstance.aggregate([{ $match: { orgId } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      DocumentRec.aggregate([{ $match: { orgId } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      Meeting.find({ orgId, status: 'confirmed' }).select('actionItems').lean(),
      Task.countDocuments({ orgId, status: 'done', completedAt: { $gte: weekAgo } }),
      Task.aggregate([
        { $match: { orgId, status: { $ne: 'done' } } },
        { $lookup: { from: 'users', localField: 'assigneeId', foreignField: '_id', as: 'u' } },
        { $unwind: { path: '$u', preserveNullAndEmptyArrays: true } },
        { $lookup: { from: 'departments', localField: 'u.departmentId', foreignField: '_id', as: 'd' } },
        { $unwind: { path: '$d', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: { $ifNull: ['$d.name', 'Unassigned'] },
            open: { $sum: 1 },
            overdue: { $sum: { $cond: [{ $and: [{ $ne: ['$dueDate', null] }, { $lt: ['$dueDate', now] }] }, 1, 0] } },
          },
        },
        { $sort: { open: -1 } },
      ]),
      AuditLog.find({ orgId }).sort({ createdAt: -1 }).limit(10).populate('actorId', 'name').lean(),
    ]);

    // Meeting action completion rate = done meeting-derived tasks / confirmed action items
    const meetingTaskIds = meetings.flatMap((m) => (m.actionItems || []).filter((a: any) => a.taskId).map((a: any) => a.taskId));
    const meetingDone = meetingTaskIds.length ? await Task.countDocuments({ _id: { $in: meetingTaskIds }, status: 'done' }) : 0;

    // Average approval turnaround (hours) over decided approvals
    const decided = await Approval.find({ orgId, decidedAt: { $ne: null } }).select('createdAt decidedAt').lean();
    const avgApprovalHours = decided.length
      ? Math.round((decided.reduce((s, a) => s + (new Date(a.decidedAt!).getTime() - new Date((a as any).createdAt).getTime()), 0) / decided.length / 3600000) * 10) / 10
      : null;

    const toMap = (rows: { _id: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r._id ?? 'none', r.n]));
    res.json({
      kpis: {
        activeProjects: projects,
        openTasks: tasksByStatus.filter((t) => t._id !== 'done').reduce((s, t) => s + t.n, 0),
        overdueTasks: await Task.countDocuments({ orgId, status: { $ne: 'done' }, dueDate: { $lt: now } }),
        pendingApprovals,
        completedThisWeek,
        meetingActionCompletion: meetingTaskIds.length ? Math.round((meetingDone / meetingTaskIds.length) * 100) : null,
        avgApprovalHours,
      },
      tasksByStatus: toMap(tasksByStatus),
      workflowsByStatus: toMap(instancesByStatus),
      documentsByStatus: toMap(docsByStatus),
      departmentLoad: deptLoad,
      overdueTasks,
      myOpenTasks,
      myPendingApprovals,
      recentActivity: recent,
    });
  }),
);

/** Organization-wide operational report (used by the Reports page and for evaluation). */
dashboardRouter.get(
  '/reports',
  asyncH(async (req, res) => {
    const orgId = new Types.ObjectId(req.auth.orgId);
    const docs = await DocumentRec.find({ orgId, status: 'verified' }).select('extracted verified aiProvider').lean();
    // field-level extraction accuracy: AI value == human-verified value
    const fields = ['supplierName', 'documentNumber', 'documentDate', 'currency', 'totalAmount'];
    const accuracy = Object.fromEntries(
      fields.map((f) => {
        const relevant = docs.filter((d: any) => d.verified?.[f] !== undefined);
        const correct = relevant.filter((d: any) => String(d.extracted?.[f] ?? '').trim().toLowerCase() === String(d.verified?.[f]).trim().toLowerCase());
        return [f, relevant.length ? { correct: correct.length, total: relevant.length, pct: Math.round((correct.length / relevant.length) * 100) } : null];
      }),
    );
    const meetings = await Meeting.find({ orgId, status: 'confirmed' }).select('actionItems aiProvider').lean();
    const items = meetings.flatMap((m) => m.actionItems || []);
    const actionReview = {
      proposed: items.length,
      accepted: items.filter((a: any) => a.status === 'confirmed').length,
      rejected: items.filter((a: any) => a.status === 'rejected').length,
    };
    const instances = await WorkflowInstance.find({ orgId }).select('status createdAt completedAt name').lean();
    const finished = instances.filter((i) => i.completedAt);
    res.json({
      documentExtractionAccuracy: { verifiedDocuments: docs.length, fields: accuracy },
      meetingActionItems: { ...actionReview, precisionProxy: actionReview.proposed ? Math.round((actionReview.accepted / actionReview.proposed) * 100) : null },
      workflows: {
        total: instances.length,
        byStatus: instances.reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.status!]: (acc[i.status!] || 0) + 1 }), {}),
        avgCycleHours: finished.length
          ? Math.round((finished.reduce((s, i) => s + (new Date(i.completedAt!).getTime() - new Date((i as any).createdAt).getTime()), 0) / finished.length / 3600000) * 10) / 10
          : null,
      },
    });
  }),
);

// ---------------- Notifications ----------------
export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get(
  '/',
  asyncH(async (req, res) => {
    const filter = tenant(req, { userId: req.auth.userId, channel: 'in_app' });
    const [items, unread] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).limit(50).lean(),
      Notification.countDocuments({ ...filter, read: false }),
    ]);
    res.json({ items, unread });
  }),
);

notificationsRouter.post(
  '/read',
  asyncH(async (req, res) => {
    const ids: string[] = Array.isArray(req.body.ids) ? req.body.ids : [];
    const filter: Record<string, unknown> = tenant(req, { userId: req.auth.userId });
    if (ids.length) filter._id = { $in: ids.map((i) => oid(i)) };
    await Notification.updateMany(filter, { read: true });
    res.json({ ok: true });
  }),
);

// ---------------- Audit log ----------------
export const auditRouter = Router();
auditRouter.use(requireAuth, requireRole('manager', 'auditor'));
auditRouter.get(
  '/',
  asyncH(async (req, res) => {
    const filter: Record<string, unknown> = tenant(req);
    if (req.query.entityType) filter.entityType = String(req.query.entityType);
    if (req.query.entityId) filter.entityId = oid(req.query.entityId);
    res.json(await AuditLog.find(filter).sort({ createdAt: -1 }).limit(300).populate('actorId', 'name').lean());
  }),
);

// ---------------- Traceability graph ----------------
export const traceRouter = Router();
traceRouter.use(requireAuth);

type Kind = 'meeting' | 'task' | 'document' | 'workflow' | 'approval' | 'project';
interface TraceNode {
  id: string;
  kind: Kind;
  label: string;
  status?: string;
  date?: Date;
  link: string;
}

/**
 * Builds the source-to-completion chain around any record with a bounded BFS over
 * the relationships (meeting -> action item task -> document -> workflow -> approvals).
 */
traceRouter.get(
  '/:kind/:id',
  asyncH(async (req, res) => {
    const kind = req.params.kind as Kind;
    if (!['meeting', 'task', 'document', 'workflow', 'project'].includes(kind)) throw new HttpError(400, 'Unknown record type');
    const orgId = req.auth.orgId;
    const nodes = new Map<string, TraceNode>();
    const edges: { from: string; to: string; label: string }[] = [];
    const edgeKeys = new Set<string>();
    const queue: { kind: Kind; id: string; depth: number }[] = [{ kind, id: String(oid(req.params.id)), depth: 0 }];
    const key = (k: Kind, id: unknown) => `${k}:${id}`;
    const link = (from: string, to: string, label: string) => {
      const k = `${from}|${to}`;
      if (!edgeKeys.has(k) && !edgeKeys.has(`${to}|${from}`)) {
        edgeKeys.add(k);
        edges.push({ from, to, label });
      }
    };
    const enqueue = (k: Kind, id: unknown, depth: number) => {
      if (id && !nodes.has(key(k, id)) && depth <= 4) queue.push({ kind: k, id: String(id), depth });
    };

    while (queue.length && nodes.size < 80) {
      const cur = queue.shift()!;
      const me = key(cur.kind, cur.id);
      if (nodes.has(me)) continue;
      const d = cur.depth + 1;
      if (cur.kind === 'meeting') {
        const m = await Meeting.findOne({ _id: cur.id, orgId }).lean();
        if (!m) continue;
        nodes.set(me, { id: me, kind: 'meeting', label: m.title, status: m.status, date: m.meetingDate || (m as any).createdAt, link: `/meetings/${m._id}` });
        const tasks = await Task.find({ orgId, 'source.meetingId': m._id }).select('_id').lean();
        tasks.forEach((t) => (enqueue('task', t._id, d), link(me, key('task', t._id), 'action item')));
        if (m.projectId) (enqueue('project', m.projectId, d), link(me, key('project', m.projectId), 'project'));
        const wfs = await WorkflowInstance.find({ orgId, meetingId: m._id }).select('_id').lean();
        wfs.forEach((w) => (enqueue('workflow', w._id, d), link(me, key('workflow', w._id), 'started')));
      } else if (cur.kind === 'task') {
        const t = await Task.findOne({ _id: cur.id, orgId }).populate('assigneeId', 'name').lean();
        if (!t) continue;
        nodes.set(me, { id: me, kind: 'task', label: `${t.title}${(t.assigneeId as any)?.name ? ` (${(t.assigneeId as any).name})` : ''}`, status: t.status, date: (t.completedAt || t.dueDate || (t as any).createdAt) as any, link: t.projectId ? `/projects/${t.projectId}?task=${t._id}` : '/my-tasks' });
        if (t.source?.meetingId) (enqueue('meeting', t.source.meetingId, d), link(key('meeting', t.source.meetingId), me, 'action item'));
        if (t.source?.workflowInstanceId) (enqueue('workflow', t.source.workflowInstanceId, d), link(key('workflow', t.source.workflowInstanceId), me, 'assigned'));
        for (const docId of [t.source?.documentId, ...(t.documentIds || [])].filter(Boolean)) (enqueue('document', docId, d), link(me, key('document', docId), 'document'));
        const docs = await DocumentRec.find({ orgId, taskId: t._id }).select('_id').lean();
        docs.forEach((x) => (enqueue('document', x._id, d), link(me, key('document', x._id), 'uploaded')));
        if (t.projectId && cur.depth === 0) (enqueue('project', t.projectId, d), link(me, key('project', t.projectId), 'project'));
      } else if (cur.kind === 'document') {
        const doc = await DocumentRec.findOne({ _id: cur.id, orgId }).lean();
        if (!doc) continue;
        const v: any = doc.verified || doc.extracted || {};
        const amount = v.totalAmount ? ` - ${v.currency || ''} ${Number(v.totalAmount).toLocaleString('en-PK')}` : '';
        nodes.set(me, { id: me, kind: 'document', label: `${v.supplierName || doc.originalName}${amount}`, status: doc.status, date: doc.verifiedAt || (doc as any).createdAt, link: `/documents/${doc._id}` });
        if (doc.taskId) (enqueue('task', doc.taskId, d), link(key('task', doc.taskId), me, 'uploaded'));
        const wfs = await WorkflowInstance.find({ orgId, documentId: doc._id }).select('_id').lean();
        wfs.forEach((w) => (enqueue('workflow', w._id, d), link(me, key('workflow', w._id), 'triggered')));
        if (doc.projectId && cur.depth === 0) (enqueue('project', doc.projectId, d), link(me, key('project', doc.projectId), 'project'));
      } else if (cur.kind === 'workflow') {
        const w = await WorkflowInstance.findOne({ _id: cur.id, orgId }).lean();
        if (!w) continue;
        nodes.set(me, { id: me, kind: 'workflow', label: `${w.name} (v${w.version})`, status: w.status, date: w.completedAt || (w as any).createdAt, link: `/workflows/instances/${w._id}` });
        if (w.documentId) (enqueue('document', w.documentId, d), link(key('document', w.documentId), me, 'triggered'));
        if (w.meetingId) (enqueue('meeting', w.meetingId, d), link(key('meeting', w.meetingId), me, 'started'));
        const approvals = await Approval.find({ orgId, instanceId: w._id }).populate('approverId', 'name').lean();
        for (const a of approvals) {
          const ak = key('approval', a._id);
          nodes.set(ak, { id: ak, kind: 'approval', label: `${a.title} - ${(a.approverId as any)?.name ?? ''}`, status: a.status, date: a.decidedAt || (a as any).createdAt, link: `/approvals?id=${a._id}` });
          link(me, ak, 'approval');
        }
        const tasks = await Task.find({ orgId, 'source.workflowInstanceId': w._id }).select('_id').lean();
        tasks.forEach((t) => (enqueue('task', t._id, d), link(me, key('task', t._id), 'assigned')));
      } else if (cur.kind === 'project') {
        const p = await Project.findOne({ _id: cur.id, orgId }).lean();
        if (!p) continue;
        nodes.set(me, { id: me, kind: 'project', label: p.name, status: p.status, date: (p as any).createdAt, link: `/projects/${p._id}` });
        if (cur.depth === 0) {
          const [ms, ds, ws] = await Promise.all([
            Meeting.find({ orgId, projectId: p._id }).select('_id').lean(),
            DocumentRec.find({ orgId, projectId: p._id }).select('_id').lean(),
            WorkflowInstance.find({ orgId, projectId: p._id }).select('_id').lean(),
          ]);
          ms.forEach((m) => (enqueue('meeting', m._id, d), link(me, key('meeting', m._id), 'meeting')));
          ds.forEach((x) => (enqueue('document', x._id, d), link(me, key('document', x._id), 'document')));
          ws.forEach((w) => (enqueue('workflow', w._id, d), link(me, key('workflow', w._id), 'workflow')));
        }
      }
    }
    const list = [...nodes.values()];
    res.json({
      nodes: list,
      edges: edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)),
      timeline: list.filter((n) => n.date).sort((a, b) => new Date(a.date!).getTime() - new Date(b.date!).getTime()),
    });
  }),
);

export { User };
