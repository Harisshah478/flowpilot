import { Router } from 'express';
import { z } from 'zod';
import { Approval, Task, WorkflowDefinition, WorkflowEvent, WorkflowInstance, WorkflowVersion } from '../models/index.js';
import { asyncH, audit, HttpError, oid, requireAuth, requireRole, tenant } from '../lib/http.js';
import { validateWorkflow } from '../engine/validator.js';
import { runtime } from '../engine/runtime.js';
import { NODE_TYPES } from '../engine/types.js';

export const workflowsRouter = Router();
workflowsRouter.use(requireAuth);

const graphSchema = z.object({
  nodes: z.array(z.object({ id: z.string(), type: z.enum(NODE_TYPES), position: z.object({ x: z.number(), y: z.number() }).optional(), data: z.record(z.string(), z.any()).default({}) })),
  edges: z.array(z.object({ id: z.string().optional(), source: z.string(), target: z.string(), label: z.string().optional().nullable() })),
});

const defInput = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
  trigger: z.enum(['manual', 'document_verified', 'meeting_confirmed']).optional(),
  triggerDocType: z.string().optional().nullable(),
  draft: graphSchema.optional(),
});

workflowsRouter.get(
  '/',
  asyncH(async (req, res) => {
    const defs = await WorkflowDefinition.find(tenant(req)).sort({ updatedAt: -1 }).lean();
    const counts = await WorkflowInstance.aggregate([{ $match: { orgId: oid(req.auth.orgId) } }, { $group: { _id: { d: '$definitionId', s: '$status' }, n: { $sum: 1 } } }]);
    res.json(
      defs.map((d) => ({
        ...d,
        stats: Object.fromEntries(counts.filter((c) => String(c._id.d) === String(d._id)).map((c) => [c._id.s, c.n])),
      })),
    );
  }),
);

workflowsRouter.post(
  '/',
  requireRole('admin'),
  asyncH(async (req, res) => {
    const body = defInput.parse(req.body);
    const def = await WorkflowDefinition.create({
      ...body,
      orgId: req.auth.orgId,
      createdBy: req.auth.userId,
      draft: body.draft || {
        nodes: [
          { id: 'start', type: 'start', position: { x: 250, y: 0 }, data: { label: 'Start' } },
          { id: 'end', type: 'end', position: { x: 250, y: 300 }, data: { label: 'End', outcome: 'completed' } },
        ],
        edges: [{ id: 'e-start-end', source: 'start', target: 'end' }],
      },
    });
    await audit(req, 'workflow.created', 'WorkflowDefinition', def._id, { name: def.name });
    res.status(201).json(def);
  }),
);

workflowsRouter.get(
  '/:id',
  asyncH(async (req, res) => {
    const def = await WorkflowDefinition.findOne(tenant(req, { _id: oid(req.params.id) })).lean();
    if (!def) throw new HttpError(404, 'Workflow not found');
    const versions = await WorkflowVersion.find(tenant(req, { definitionId: def._id })).select('version createdAt publishedBy').sort({ version: -1 }).populate('publishedBy', 'name').lean();
    res.json({ ...def, versions, validation: validateWorkflow(def.draft as any) });
  }),
);

workflowsRouter.put(
  '/:id',
  requireRole('admin'),
  asyncH(async (req, res) => {
    const body = defInput.partial().parse(req.body);
    const def = await WorkflowDefinition.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!def) throw new HttpError(404, 'Workflow not found');
    Object.assign(def, body);
    if (body.draft) def.markModified('draft');
    await def.save();
    res.json({ ...def.toObject(), validation: validateWorkflow(def.draft as any) });
  }),
);

workflowsRouter.post(
  '/validate',
  asyncH(async (req, res) => {
    res.json(validateWorkflow(graphSchema.parse(req.body) as any));
  }),
);

/** Freezes the current draft as a new immutable version. Running instances keep their version. */
workflowsRouter.post(
  '/:id/publish',
  requireRole('admin'),
  asyncH(async (req, res) => {
    const def = await WorkflowDefinition.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!def) throw new HttpError(404, 'Workflow not found');
    const result = validateWorkflow(def.draft as any);
    if (!result.valid) return res.status(422).json({ error: 'Fix these problems before publishing', ...result });
    const version = await WorkflowVersion.create({
      orgId: req.auth.orgId,
      definitionId: def._id,
      version: (def.latestVersion || 0) + 1,
      nodes: def.draft!.nodes,
      edges: def.draft!.edges,
      publishedBy: req.auth.userId,
    });
    def.latestVersion = version.version!;
    def.publishedVersionId = version._id;
    await def.save();
    await audit(req, 'workflow.published', 'WorkflowDefinition', def._id, { version: version.version });
    res.json({ definition: def, version, warnings: result.warnings });
  }),
);

workflowsRouter.post(
  '/:id/start',
  asyncH(async (req, res) => {
    const body = z.object({ context: z.record(z.string(), z.any()).default({}), projectId: z.string().optional(), name: z.string().optional() }).parse(req.body);
    const def = await WorkflowDefinition.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!def) throw new HttpError(404, 'Workflow not found');
    if (!def.publishedVersionId) throw new HttpError(409, 'Publish this workflow before starting it');
    const inst = await runtime.start({
      orgId: req.auth.orgId,
      definition: def,
      startedBy: req.auth.userId,
      context: { ...body.context, projectId: body.projectId },
      projectId: body.projectId ? oid(body.projectId) : undefined,
      name: body.name,
    });
    await audit(req, 'workflow.started', 'WorkflowInstance', inst?._id, { definition: def.name });
    res.status(201).json(inst);
  }),
);

// ---------------- Instances ----------------
export const instancesRouter = Router();
instancesRouter.use(requireAuth);

instancesRouter.get(
  '/',
  asyncH(async (req, res) => {
    const filter: Record<string, unknown> = tenant(req);
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.definitionId) filter.definitionId = oid(req.query.definitionId);
    res.json(await WorkflowInstance.find(filter).sort({ createdAt: -1 }).limit(200).populate('startedBy', 'name').lean());
  }),
);

instancesRouter.get(
  '/:id',
  asyncH(async (req, res) => {
    const inst = await WorkflowInstance.findOne(tenant(req, { _id: oid(req.params.id) }))
      .populate('startedBy', 'name')
      .populate('projectId', 'name')
      .populate('documentId', 'originalName')
      .lean();
    if (!inst) throw new HttpError(404, 'Workflow run not found');
    const [version, events, approvals, tasks] = await Promise.all([
      WorkflowVersion.findById(inst.versionId).lean(),
      WorkflowEvent.find({ instanceId: inst._id }).sort({ createdAt: 1, _id: 1 }).populate('actorId', 'name').lean(),
      Approval.find({ instanceId: inst._id }).populate('approverId', 'name').populate('decidedBy', 'name').lean(),
      Task.find({ 'source.workflowInstanceId': inst._id }).populate('assigneeId', 'name').lean(),
    ]);
    res.json({ instance: inst, graph: { nodes: version?.nodes || [], edges: version?.edges || [] }, events, approvals, tasks });
  }),
);

instancesRouter.post(
  '/:id/forms/:nodeId',
  asyncH(async (req, res) => {
    const values = z.record(z.string(), z.any()).parse(req.body.values || {});
    const inst = await WorkflowInstance.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!inst) throw new HttpError(404, 'Workflow run not found');
    if (!inst.tokens.some((t: any) => t.nodeId === req.params.nodeId && t.waitingFor === 'form')) throw new HttpError(409, 'This form is not waiting for input');
    const updated = await runtime.submitForm(String(inst._id), req.params.nodeId, values, req.auth.userId);
    await audit(req, 'workflow.form_submitted', 'WorkflowInstance', inst._id, { nodeId: req.params.nodeId });
    res.json(updated);
  }),
);

instancesRouter.post(
  '/:id/cancel',
  requireRole('manager'),
  asyncH(async (req, res) => {
    const inst = await WorkflowInstance.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!inst) throw new HttpError(404, 'Workflow run not found');
    const updated = await runtime.cancel(String(inst._id), req.auth.userId);
    await audit(req, 'workflow.cancelled', 'WorkflowInstance', inst._id);
    res.json(updated);
  }),
);

// ---------------- Approvals ----------------
export const approvalsRouter = Router();
approvalsRouter.use(requireAuth);

approvalsRouter.get(
  '/',
  asyncH(async (req, res) => {
    const filter: Record<string, unknown> = tenant(req);
    const scope = String(req.query.scope || 'mine');
    if (scope === 'mine') filter.approverId = req.auth.userId;
    if (req.query.status) filter.status = String(req.query.status);
    const approvals = await Approval.find(filter)
      .sort({ status: -1, createdAt: -1 })
      .limit(200)
      .populate('approverId', 'name')
      .populate('decidedBy', 'name')
      .populate({ path: 'instanceId', select: 'name status documentId projectId', populate: { path: 'documentId', select: 'originalName' } })
      .lean();
    res.json(approvals);
  }),
);

approvalsRouter.post(
  '/:id/decide',
  asyncH(async (req, res) => {
    const body = z.object({ decision: z.enum(['approved', 'rejected']), comment: z.string().max(1000).optional() }).parse(req.body);
    if (body.decision === 'rejected' && !body.comment?.trim()) throw new HttpError(400, 'Please give a reason when rejecting');
    try {
      const approval = await runtime.decideApproval(oid(req.params.id).toString(), req.auth.orgId, req.auth, body.decision, body.comment);
      await audit(req, `approval.${body.decision}`, 'Approval', approval._id, { comment: body.comment });
      res.json(approval);
    } catch (err: any) {
      if (err.status) throw new HttpError(err.status, err.message);
      throw err;
    }
  }),
);
