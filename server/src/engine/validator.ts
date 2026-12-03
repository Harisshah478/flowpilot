import { findCycle, reachableFrom } from '../lib/dsa.js';
import { OPS } from './conditions.js';
import { NODE_TYPES, type WfGraph } from './types.js';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Static checks run before a workflow can be published. Uses BFS for reachability
 * and DFS cycle detection (cycles are allowed only if they pass through a waiting
 * node, otherwise the engine could loop forever).
 */
export function validateWorkflow(graph: WfGraph): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { nodes, edges } = graph;
  const ids = new Set(nodes.map((n) => n.id));
  const label = (id: string) => {
    const n = nodes.find((x) => x.id === id);
    return n ? `"${n.data?.label || n.type}"` : id;
  };

  if (ids.size !== nodes.length) errors.push('Two nodes share the same id');
  for (const n of nodes) if (!NODE_TYPES.includes(n.type)) errors.push(`Unknown node type "${n.type}"`);

  const starts = nodes.filter((n) => n.type === 'start');
  if (starts.length !== 1) errors.push(`A workflow needs exactly one Start node (found ${starts.length})`);
  if (!nodes.some((n) => n.type === 'end')) errors.push('A workflow needs at least one End node');

  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) errors.push(`A connection points to a missing node (${e.source} -> ${e.target})`);
  }

  const out = (id: string) => edges.filter((e) => e.source === id);
  const inc = (id: string) => edges.filter((e) => e.target === id);

  for (const n of nodes) {
    const outs = out(n.id);
    const labels = outs.map((e) => (e.label || '').toLowerCase());
    if (n.type !== 'end' && outs.length === 0) errors.push(`${label(n.id)} has no outgoing connection`);
    if (n.type === 'end' && outs.length) errors.push(`End node ${label(n.id)} cannot have outgoing connections`);
    if (n.type === 'start' && inc(n.id).length) errors.push('Start node cannot have incoming connections');
    if (n.type === 'condition') {
      if (!labels.includes('true') || !labels.includes('false')) errors.push(`Condition ${label(n.id)} needs both a "true" and a "false" branch`);
      const rules = n.data?.rules?.length ? n.data.rules : n.data?.field ? [n.data] : [];
      if (!rules.length) errors.push(`Condition ${label(n.id)} has no rule`);
      for (const r of rules) if (!OPS.includes(r.op)) errors.push(`Condition ${label(n.id)} uses unknown operator "${r.op}"`);
    }
    if (n.type === 'approval') {
      if (!labels.includes('approved')) errors.push(`Approval ${label(n.id)} needs an "approved" branch`);
      if (!labels.includes('rejected')) warnings.push(`Approval ${label(n.id)} has no "rejected" branch; rejection will end the workflow as rejected`);
      const t = n.data?.approverType || 'role';
      if (t === 'user' && !n.data?.approverUserId) errors.push(`Approval ${label(n.id)} has no approver selected`);
      if (t === 'role' && !n.data?.approverRole) errors.push(`Approval ${label(n.id)} has no approver role`);
    }
    if (n.type === 'task' && !n.data?.title) errors.push(`Task node ${label(n.id)} needs a title`);
    if (n.type === 'delay' && !(Number(n.data?.minutes) > 0 || Number(n.data?.hours) > 0)) errors.push(`Delay ${label(n.id)} needs a duration`);
    if (n.type === 'parallel' && outs.length < 2) warnings.push(`Parallel ${label(n.id)} has fewer than 2 branches`);
    if (n.type === 'join' && inc(n.id).length < 2) warnings.push(`Join ${label(n.id)} has fewer than 2 incoming branches`);
    if (n.type === 'form' && !(n.data?.fields?.length > 0)) errors.push(`Form ${label(n.id)} needs at least one field`);
  }

  if (starts.length === 1) {
    const reach = reachableFrom(starts[0].id, [...ids], edges);
    for (const n of nodes) if (!reach.has(n.id)) errors.push(`${label(n.id)} cannot be reached from Start`);
  }

  // A cycle made only of instant nodes would spin forever.
  const waiting = new Set(nodes.filter((n) => ['approval', 'task', 'delay', 'form'].includes(n.type)).map((n) => n.id));
  const instantIds = nodes.filter((n) => !waiting.has(n.id)).map((n) => n.id);
  const instantEdges = edges.filter((e) => !waiting.has(e.source) && !waiting.has(e.target));
  const cycle = findCycle(instantIds, instantEdges);
  if (cycle) errors.push(`Infinite loop: ${cycle.map(label).join(' -> ')}. Loops must pass through an approval, task, form or delay.`);

  return { valid: errors.length === 0, errors, warnings };
}
