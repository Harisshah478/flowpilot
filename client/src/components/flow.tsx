import { Handle, Position, type NodeProps } from '@xyflow/react';
import { CheckSquare, Clock, Flag, GitBranch, GitMerge, ListTodo, Play, Split, SquarePen, Zap } from 'lucide-react';
import type { ReactNode } from 'react';

export const NODE_META: Record<string, { label: string; colour: string; icon: ReactNode; help: string }> = {
  start: { label: 'Start', colour: '#138a52', icon: <Play size={14} />, help: 'Where every run begins.' },
  form: { label: 'Form', colour: '#0f7f8c', icon: <SquarePen size={14} />, help: 'Ask someone to fill in fields; values become workflow data.' },
  condition: { label: 'Condition', colour: '#b26a00', icon: <GitBranch size={14} />, help: 'Branch on data, e.g. amount > 500000. Needs "true" and "false" exits.' },
  approval: { label: 'Approval', colour: '#7a3fd1', icon: <CheckSquare size={14} />, help: 'Wait for a person to approve or reject. Exits "approved" / "rejected".' },
  task: { label: 'Task', colour: '#2f5bea', icon: <ListTodo size={14} />, help: 'Create a task and wait until it is done.' },
  action: { label: 'Action', colour: '#475569', icon: <Zap size={14} />, help: 'Do something instantly: notify, set a field, create a project.' },
  delay: { label: 'Delay', colour: '#64748b', icon: <Clock size={14} />, help: 'Wait for a set time before continuing.' },
  parallel: { label: 'Parallel', colour: '#0e7490', icon: <Split size={14} />, help: 'Run all outgoing branches at the same time.' },
  join: { label: 'Join', colour: '#0e7490', icon: <GitMerge size={14} />, help: 'Wait until every incoming branch has arrived.' },
  end: { label: 'End', colour: '#c4314b', icon: <Flag size={14} />, help: 'Finish the run as completed or rejected.' },
};

/** Single React Flow node renderer used by the builder and the run viewer. */
export function WfNodeView({ data, selected, type }: NodeProps) {
  const meta = NODE_META[type as string] || NODE_META.action;
  const d = data as any;
  const state = d.__state as 'active' | 'visited' | 'unvisited' | undefined;
  return (
    <div className={`wf-node ${selected ? 'selected' : ''} ${state || ''}`} style={{ borderColor: meta.colour }}>
      {type !== 'start' && <Handle type="target" position={Position.Top} />}
      <div className="t" style={{ color: meta.colour }}>
        <span className="row" style={{ gap: 4 }}>
          {meta.icon} {meta.label}
        </span>
      </div>
      <div className="l">{d.label || meta.label}</div>
      {type === 'condition' && d.field && (
        <div className="small muted mono">
          {d.field} {d.op} {String(d.value ?? '')}
        </div>
      )}
      {type !== 'end' && <Handle type="source" position={Position.Bottom} />}
    </div>
  );
}

export const nodeTypes = Object.fromEntries(Object.keys(NODE_META).map((k) => [k, WfNodeView]));
