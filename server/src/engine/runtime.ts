import { Types } from 'mongoose';
import { Approval, Task, User, WorkflowEvent, WorkflowInstance, WorkflowVersion } from '../models/index.js';
import { MinHeap } from '../lib/dsa.js';
import { notify } from '../lib/notify.js';
import { defaultRegistry, NodeRegistry } from './nodes.js';
import type { Outcome, WfGraph, WfNode } from './types.js';

interface Timer {
  instanceId: string;
  nodeId: string;
  at: number;
}

const MAX_STEPS = 500;

/**
 * The workflow execution engine.
 * - Instances run against an immutable WorkflowVersion (version-aware execution).
 * - Every step is appended to WorkflowEvent (execution history + audit trail).
 * - Waiting nodes leave a token on the instance; external events (approval decided,
 *   task done, form submitted, timer elapsed) resume exactly that token.
 * - A per-instance lock serialises concurrent resumes (e.g. two parallel approvals).
 */
export class WorkflowRuntime {
  private locks = new Map<string, Promise<any>>();
  private versionCache = new Map<string, WfGraph>();
  readonly timers = new MinHeap<Timer>((t) => t.at);

  constructor(private readonly registry: NodeRegistry = defaultRegistry) {}

  // ---------- public API ----------

  async start(params: {
    orgId: string | Types.ObjectId;
    definition: { _id: any; name: string; publishedVersionId?: any };
    startedBy: string | Types.ObjectId;
    context?: Record<string, any>;
    projectId?: any;
    documentId?: any;
    meetingId?: any;
    name?: string;
  }) {
    const versionId = params.definition.publishedVersionId;
    if (!versionId) throw new Error('This workflow has not been published yet');
    const version = await WorkflowVersion.findById(versionId);
    if (!version) throw new Error('Published version not found');
    const instance = await WorkflowInstance.create({
      orgId: params.orgId,
      definitionId: params.definition._id,
      versionId: version._id,
      version: version.version,
      name: params.name || params.definition.name,
      context: params.context || {},
      projectId: params.projectId,
      documentId: params.documentId,
      meetingId: params.meetingId,
      startedBy: params.startedBy,
    });
    await this.withLock(String(instance._id), async () => {
      const graph = await this.graphFor(instance.versionId);
      await this.event(instance, null, 'instance_started', `Started "${instance.name}" (v${instance.version})`, { context: instance.context }, params.startedBy);
      const start = graph.nodes.find((n) => n.type === 'start');
      if (!start) throw new Error('Workflow has no start node');
      await this.advance(instance, graph, [start.id]);
    });
    return WorkflowInstance.findById(instance._id);
  }

  /** Resume a waiting node with an outcome. Safe to call concurrently. */
  async resume(instanceId: string, nodeId: string, outcome: Outcome, actorId?: any, data?: Record<string, any>) {
    return this.withLock(instanceId, async () => {
      const instance = await WorkflowInstance.findById(instanceId);
      if (!instance || instance.status !== 'running') return instance;
      const idx = instance.tokens.findIndex((t: any) => t.nodeId === nodeId);
      if (idx < 0) return instance; // already resumed (idempotent)
      instance.tokens.splice(idx, 1);
      if (data) {
        instance.context = { ...instance.context, ...data };
        instance.markModified('context');
      }
      const graph = await this.graphFor(instance.versionId);
      const node = graph.nodes.find((n) => n.id === nodeId)!;
      await this.event(instance, node, 'node_resumed', `${node.data?.label || node.type} -> ${outcome}`, data, actorId);

      let next: string[];
      if (node.type === 'approval') {
        next = this.targets(graph, node, outcome);
        if (outcome === 'rejected' && next.length === 0) {
          await this.finish(instance, 'rejected', `Rejected at "${node.data?.label || 'approval'}"`);
          return instance;
        }
      } else {
        next = this.targets(graph, node);
      }
      await this.advance(instance, graph, next);
      return instance;
    });
  }

  async decideApproval(approvalId: string, orgId: string, actor: { userId: string; role: string }, decision: 'approved' | 'rejected', comment?: string) {
    const approval = await Approval.findOne({ _id: approvalId, orgId });
    if (!approval) throw Object.assign(new Error('Approval not found'), { status: 404 });
    if (approval.status !== 'pending') throw Object.assign(new Error(`Already ${approval.status}`), { status: 409 });
    if (String(approval.approverId) !== actor.userId && actor.role !== 'admin') {
      throw Object.assign(new Error('Only the assigned approver can decide this request'), { status: 403 });
    }
    const inst = await WorkflowInstance.findById(approval.instanceId).select('startedBy').lean();
    if (inst && String(inst.startedBy) === actor.userId) {
      throw Object.assign(new Error('You cannot approve or reject a request you started'), { status: 403 });
    }
    approval.status = decision;
    approval.comment = comment;
    approval.decidedBy = new Types.ObjectId(actor.userId);
    approval.decidedAt = new Date();
    await approval.save();
    const field = `approval_${approval.nodeId}`;
    await this.resume(String(approval.instanceId), approval.nodeId!, decision, actor.userId, {
      [field]: { decision, comment: comment || '', by: actor.userId },
    });
    return approval;
  }

  /** Hook: called whenever a task moves to done. */
  async onTaskCompleted(task: any) {
    const src = task.source;
    if (src?.kind === 'workflow' && src.workflowInstanceId && src.nodeId) {
      await this.resume(String(src.workflowInstanceId), src.nodeId, 'done', task.assigneeId, { [`task_${src.nodeId}`]: 'done' });
    }
  }

  async submitForm(instanceId: string, nodeId: string, values: Record<string, any>, actorId: string) {
    return this.resume(instanceId, nodeId, 'submitted', actorId, values);
  }

  async cancel(instanceId: string, actorId: string) {
    return this.withLock(instanceId, async () => {
      const instance = await WorkflowInstance.findById(instanceId);
      if (!instance || instance.status !== 'running') return instance;
      await this.finish(instance, 'cancelled', 'Cancelled by user', actorId);
      return instance;
    });
  }

  /** Called by the scheduler: resumes every delay node whose time has come. */
  async fireDueTimers(now = Date.now()) {
    for (const t of this.timers.popUntil(now)) {
      await this.resume(t.instanceId, t.nodeId, 'elapsed');
    }
  }

  /** On boot, rebuild the in-memory timer heap from persisted tokens (crash recovery). */
  async restoreTimers() {
    const running = await WorkflowInstance.find({ status: 'running', 'tokens.waitingFor': 'timer' }).lean();
    for (const inst of running) {
      for (const t of inst.tokens as any[]) {
        if (t.waitingFor === 'timer' && t.resumeAt) this.timers.push({ instanceId: String(inst._id), nodeId: t.nodeId, at: new Date(t.resumeAt).getTime() });
      }
    }
    return this.timers.size;
  }

  // ---------- internals ----------

  private async advance(instance: any, graph: WfGraph, startIds: string[]) {
    const queue = [...startIds];
    let steps = 0;
    try {
      while (queue.length && instance.status === 'running') {
        if (++steps > MAX_STEPS) throw new Error('Step limit exceeded - possible infinite loop');
        const nextId = queue.shift();
        const node = graph.nodes.find((n) => n.id === nextId);
        if (!node) continue;
        const handler = this.registry.get(node.type);
        await this.event(instance, node, 'node_entered', `Entered ${node.data?.label || node.type}`);
        const result = await handler.execute({
          instance,
          node,
          graph,
          log: (type, message, data) => this.event(instance, node, type, message, data),
        });
        switch (result.kind) {
          case 'continue':
            queue.push(...this.targets(graph, node, result.label));
            break;
          case 'fork':
            queue.push(...graph.edges.filter((e) => e.source === node.id).map((e) => e.target));
            break;
          case 'wait':
            instance.tokens.push({ nodeId: node.id, waitingFor: result.waitingFor, resumeAt: result.resumeAt });
            if (result.resumeAt) this.timers.push({ instanceId: String(instance._id), nodeId: node.id, at: result.resumeAt.getTime() });
            break;
          case 'hold':
            break;
          case 'stop':
            await this.finish(instance, result.outcome, `Reached end (${result.outcome})`);
            break;
        }
      }
      if (instance.status === 'running' && instance.tokens.length === 0 && queue.length === 0 && !this.holdingJoin(instance)) {
        await this.finish(instance, 'completed', 'No remaining work');
      }
      await instance.save();
    } catch (err) {
      instance.status = 'failed';
      instance.error = (err as Error).message;
      await instance.save();
      await this.event(instance, null, 'instance_failed', (err as Error).message);
      await notify({ orgId: instance.orgId, userId: instance.startedBy, type: 'workflow_failed', title: `Workflow failed: ${instance.name}`, body: instance.error, link: `/workflows/instances/${instance._id}` });
    }
  }

  private holdingJoin(instance: any) {
    return Object.values(instance.joinArrivals || {}).some((v) => Number(v) > 0);
  }

  /** Outgoing targets; a label picks a branch, otherwise follow unlabeled edges (or all). */
  private targets(graph: WfGraph, node: WfNode, label?: string): string[] {
    const outs = graph.edges.filter((e) => e.source === node.id);
    if (label) {
      const matching = outs.filter((e) => (e.label || '').toLowerCase() === label);
      if (matching.length || node.type === 'condition' || node.type === 'approval') return matching.map((e) => e.target);
    }
    const unlabeled = outs.filter((e) => !e.label);
    return (unlabeled.length ? unlabeled : outs).map((e) => e.target);
  }

  private async finish(instance: any, status: 'completed' | 'rejected' | 'cancelled' | 'failed', message: string, actorId?: any) {
    instance.status = status;
    instance.completedAt = new Date();
    instance.tokens = [];
    await Approval.updateMany({ instanceId: instance._id, status: 'pending' }, { status: 'cancelled' });
    await instance.save();
    await this.event(instance, null, `instance_${status}`, message, undefined, actorId);
    const starter = await User.findById(instance.startedBy).lean();
    if (starter) {
      await notify({
        orgId: instance.orgId,
        userId: starter._id,
        type: `workflow_${status}`,
        title: `Workflow ${status}: ${instance.name}`,
        body: message,
        link: `/workflows/instances/${instance._id}`,
      });
    }
    // open workflow tasks become irrelevant if the instance was rejected/cancelled
    if (status !== 'completed') {
      await Task.updateMany(
        { 'source.workflowInstanceId': instance._id, status: { $ne: 'done' } },
        { $push: { comments: { text: `Workflow ${status}; task no longer required.`, at: new Date() } } },
      );
    }
  }

  private async event(instance: any, node: WfNode | null, type: string, message: string, data?: any, actorId?: any) {
    await WorkflowEvent.create({
      orgId: instance.orgId,
      instanceId: instance._id,
      nodeId: node?.id,
      nodeType: node?.type,
      type,
      message,
      data,
      actorId,
    });
  }

  private async graphFor(versionId: any): Promise<WfGraph> {
    const key = String(versionId);
    const hit = this.versionCache.get(key);
    if (hit) return hit; // versions are immutable, so caching is safe
    const v = await WorkflowVersion.findById(versionId).lean();
    if (!v) throw new Error('Workflow version missing');
    const graph = { nodes: v.nodes as WfNode[], edges: v.edges as any[] };
    this.versionCache.set(key, graph);
    return graph;
  }

  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    this.locks.set(key, run);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === run) this.locks.delete(key);
    }
  }
}

export const runtime = new WorkflowRuntime();
