import { Approval, Project, Task, User } from '../models/index.js';
import { notify } from '../lib/notify.js';
import { evaluateCondition, getPath, interpolate } from './conditions.js';
import type { NodeType, WfGraph, WfNode } from './types.js';

/** What a node tells the runtime to do next. */
export type StepResult =
  | { kind: 'continue'; label?: string }
  | { kind: 'fork' }
  | { kind: 'wait'; waitingFor: 'approval' | 'task' | 'form' | 'timer'; resumeAt?: Date }
  | { kind: 'hold' }
  | { kind: 'stop'; outcome: 'completed' | 'rejected' };

export interface NodeContext {
  instance: any; // hydrated WorkflowInstance document
  node: WfNode;
  graph: WfGraph;
  log: (type: string, message: string, data?: unknown) => Promise<void>;
}

/**
 * Strategy pattern: each node type is a class with one responsibility.
 * Adding a node type = adding a subclass and registering it; the runtime never changes.
 */
export abstract class NodeHandler {
  abstract readonly type: NodeType;
  /** Waiting nodes pause the instance until an outside event resumes them. */
  readonly waits: boolean = false;
  abstract execute(ctx: NodeContext): Promise<StepResult>;

  protected hoursFromNow(hours: unknown) {
    const h = Number(hours);
    return h > 0 ? new Date(Date.now() + h * 3600_000) : undefined;
  }

  /** Resolves who should act: a specific user, the initiator, the initiator's manager, or the least-busy user in a role. */
  protected async resolveAssignee(ctx: NodeContext, kind: string, userId?: string, role?: string): Promise<any> {
    const { instance } = ctx;
    if (kind === 'user' && userId) return User.findOne({ _id: userId, orgId: instance.orgId, active: true });
    if (kind === 'initiator') return User.findById(instance.startedBy);
    if (kind === 'manager') {
      const starter = await User.findById(instance.startedBy);
      if (starter?.managerId) return User.findById(starter.managerId);
      return User.findOne({ orgId: instance.orgId, role: 'manager', active: true });
    }
    if (role) {
      const candidates = await User.find({ orgId: instance.orgId, role: role as any, active: true }).lean<any[]>();
      if (!candidates.length) return null;
      // Greedy load balancing: pick the candidate with the fewest pending items.
      const loads = await Promise.all(
        candidates.map((c) =>
          kind === 'role_task'
            ? Task.countDocuments({ assigneeId: c._id, status: { $ne: 'done' } })
            : Approval.countDocuments({ approverId: c._id, status: 'pending' }),
        ),
      );
      let best = 0;
      for (let i = 1; i < candidates.length; i++) if (loads[i] < loads[best]) best = i;
      return candidates[best];
    }
    return null;
  }
}

class StartHandler extends NodeHandler {
  readonly type = 'start' as const;
  async execute(): Promise<StepResult> {
    return { kind: 'continue' };
  }
}

class EndHandler extends NodeHandler {
  readonly type = 'end' as const;
  async execute({ node }: NodeContext): Promise<StepResult> {
    return { kind: 'stop', outcome: node.data?.outcome === 'rejected' ? 'rejected' : 'completed' };
  }
}

class ConditionHandler extends NodeHandler {
  readonly type = 'condition' as const;
  async execute({ node, instance, log }: NodeContext): Promise<StepResult> {
    const result = evaluateCondition(node.data, instance.context);
    const rules = node.data.rules?.length ? node.data.rules : [node.data];
    const shown = rules.map((r: any) => `${r.field} ${r.op} ${r.value ?? ''} (actual: ${JSON.stringify(getPath(instance.context, r.field))})`);
    await log('condition_evaluated', `${shown.join(node.data.match === 'any' ? ' OR ' : ' AND ')} => ${result}`, { result });
    return { kind: 'continue', label: result ? 'true' : 'false' };
  }
}

class ApprovalHandler extends NodeHandler {
  readonly type = 'approval' as const;
  readonly waits = true;
  async execute(ctx: NodeContext): Promise<StepResult> {
    const { node, instance, log } = ctx;
    const d = node.data;
    let approver = await this.resolveAssignee(ctx, d.approverType || 'role', d.approverUserId, d.approverRole);
    // Segregation of duties: nobody approves their own request. Route it one level up instead.
    if (approver && String(approver._id) === String(instance.startedBy)) {
      const self = approver;
      approver = self.managerId ? await User.findOne({ _id: self.managerId, orgId: instance.orgId, active: true }) : null;
      approver ??= await User.findOne({ orgId: instance.orgId, role: 'admin', active: true, _id: { $ne: self._id } });
      approver ??= await User.findOne({ orgId: instance.orgId, role: 'manager', active: true, _id: { $ne: self._id } });
      if (approver) await log('approval_rerouted', `${self.name} started this request, so it was sent to ${approver.name} instead`);
    }
    if (!approver) throw new Error(`No active approver found for "${d.label || 'approval'}"`);
    const title = interpolate(d.title || d.label || 'Approval required', instance.context);
    const approval = await Approval.create({
      orgId: instance.orgId,
      instanceId: instance._id,
      nodeId: node.id,
      title,
      details: { workflow: instance.name, summary: interpolate(d.instructions, instance.context), context: instance.context },
      approverId: approver._id,
      approverRole: approver.role,
      dueAt: this.hoursFromNow(d.dueHours ?? 24),
    });
    await notify({
      orgId: instance.orgId,
      userId: approver._id,
      type: 'approval_requested',
      title: `Approval needed: ${title}`,
      body: `Workflow "${instance.name}" is waiting for your decision.`,
      link: `/approvals?id=${approval._id}`,
      email: true,
    });
    await log('approval_requested', `Waiting for ${approver.name} to approve "${title}"`, { approvalId: approval._id, approverId: approver._id });
    return { kind: 'wait', waitingFor: 'approval' };
  }
}

class TaskHandler extends NodeHandler {
  readonly type = 'task' as const;
  readonly waits = true;
  async execute(ctx: NodeContext): Promise<StepResult> {
    const { node, instance, log } = ctx;
    const d = node.data;
    const kind = d.assigneeType === 'role' ? 'role_task' : d.assigneeType || 'initiator';
    const assignee = await this.resolveAssignee(ctx, kind, d.assigneeUserId, d.assigneeRole);
    const task = await Task.create({
      orgId: instance.orgId,
      projectId: instance.projectId || instance.context?.projectId,
      title: interpolate(d.title, instance.context),
      description: interpolate(d.description, instance.context),
      priority: d.priority || 'medium',
      assigneeId: assignee?._id,
      dueDate: this.hoursFromNow(d.dueHours ?? 48),
      source: {
        kind: 'workflow',
        workflowInstanceId: instance._id,
        nodeId: node.id,
        documentId: instance.documentId,
        meetingId: instance.meetingId,
      },
      documentIds: instance.documentId ? [instance.documentId] : [],
      createdBy: instance.startedBy,
    });
    if (assignee) {
      await notify({
        orgId: instance.orgId,
        userId: assignee._id,
        type: 'task_assigned',
        title: `New task: ${task.title}`,
        body: `Assigned by workflow "${instance.name}".`,
        link: task.projectId ? `/projects/${task.projectId}?task=${task._id}` : `/my-tasks`,
      });
    }
    await log('task_created', `Task "${task.title}" assigned to ${assignee?.name ?? 'nobody'}`, { taskId: task._id });
    return { kind: 'wait', waitingFor: 'task' };
  }
}

class FormHandler extends NodeHandler {
  readonly type = 'form' as const;
  readonly waits = true;
  async execute(ctx: NodeContext): Promise<StepResult> {
    const { node, instance, log } = ctx;
    const assignee = await this.resolveAssignee(ctx, node.data.assigneeType || 'initiator', node.data.assigneeUserId, node.data.assigneeRole);
    if (assignee) {
      await notify({
        orgId: instance.orgId,
        userId: assignee._id,
        type: 'form_requested',
        title: `Please fill in: ${node.data.label || 'form'}`,
        link: `/workflows/instances/${instance._id}`,
      });
    }
    await log('form_requested', `Waiting for form "${node.data.label || 'form'}"`, { assigneeId: assignee?._id });
    return { kind: 'wait', waitingFor: 'form' };
  }
}

class DelayHandler extends NodeHandler {
  readonly type = 'delay' as const;
  readonly waits = true;
  async execute({ node, log }: NodeContext): Promise<StepResult> {
    const ms = (Number(node.data.hours) || 0) * 3600_000 + (Number(node.data.minutes) || 0) * 60_000;
    const resumeAt = new Date(Date.now() + ms);
    await log('timer_started', `Waiting until ${resumeAt.toISOString()}`);
    return { kind: 'wait', waitingFor: 'timer', resumeAt };
  }
}

class ParallelHandler extends NodeHandler {
  readonly type = 'parallel' as const;
  async execute(): Promise<StepResult> {
    return { kind: 'fork' };
  }
}

class JoinHandler extends NodeHandler {
  readonly type = 'join' as const;
  async execute({ node, instance, graph, log }: NodeContext): Promise<StepResult> {
    const expected = graph.edges.filter((e) => e.target === node.id).length;
    const arrivals = { ...(instance.joinArrivals || {}) };
    arrivals[node.id] = (arrivals[node.id] || 0) + 1;
    const arrived = arrivals[node.id];
    if (arrived >= expected) arrivals[node.id] = 0;
    instance.joinArrivals = arrivals;
    instance.markModified('joinArrivals');
    if (arrived < expected) {
      await log('join_waiting', `${arrived} of ${expected} branches arrived`);
      return { kind: 'hold' };
    }
    await log('join_completed', `All ${expected} branches arrived`);
    return { kind: 'continue' };
  }
}

class ActionHandler extends NodeHandler {
  readonly type = 'action' as const;
  async execute(ctx: NodeContext): Promise<StepResult> {
    const { node, instance, log } = ctx;
    const d = node.data;
    switch (d.action) {
      case 'notify': {
        const target = await this.resolveAssignee(ctx, d.recipientType || 'initiator', d.recipientUserId, d.recipientRole);
        const message = interpolate(d.message || 'Workflow update', instance.context);
        if (target) await notify({ orgId: instance.orgId, userId: target._id, type: 'workflow_notice', title: message, link: `/workflows/instances/${instance._id}`, email: !!d.email });
        await log('action', `Notified ${target?.name ?? 'nobody'}: ${message}`);
        break;
      }
      case 'set_field': {
        instance.context = { ...instance.context, [d.key]: d.value };
        instance.markModified('context');
        await log('action', `Set ${d.key} = ${JSON.stringify(d.value)}`);
        break;
      }
      case 'create_project': {
        const name = interpolate(d.projectName || '{{title}}', instance.context) || instance.name;
        const project = await Project.create({ orgId: instance.orgId, name, ownerId: instance.startedBy, memberIds: [instance.startedBy] });
        instance.projectId = project._id;
        instance.context = { ...instance.context, projectId: String(project._id) };
        instance.markModified('context');
        await log('action', `Created project "${name}"`, { projectId: project._id });
        break;
      }
      case 'update_project_status': {
        const pid = instance.projectId || instance.context?.projectId;
        if (pid) await Project.updateOne({ _id: pid, orgId: instance.orgId }, { status: d.status || 'completed' });
        await log('action', `Project status set to ${d.status || 'completed'}`);
        break;
      }
      default:
        await log('action', `Unknown action "${d.action}" skipped`);
    }
    return { kind: 'continue' };
  }
}

/** Registry (lookup by type) - open for extension, closed for modification. */
export class NodeRegistry {
  private handlers = new Map<NodeType, NodeHandler>();
  constructor(handlers: NodeHandler[]) {
    for (const h of handlers) this.handlers.set(h.type, h);
  }
  get(type: NodeType): NodeHandler {
    const h = this.handlers.get(type);
    if (!h) throw new Error(`No handler registered for node type "${type}"`);
    return h;
  }
}

export const defaultRegistry = new NodeRegistry([
  new StartHandler(),
  new EndHandler(),
  new ConditionHandler(),
  new ApprovalHandler(),
  new TaskHandler(),
  new FormHandler(),
  new DelayHandler(),
  new ParallelHandler(),
  new JoinHandler(),
  new ActionHandler(),
]);
