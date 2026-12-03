export const NODE_TYPES = [
  'start',
  'form',
  'condition',
  'approval',
  'task',
  'action',
  'delay',
  'parallel',
  'join',
  'end',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export interface WfNode {
  id: string;
  type: NodeType;
  position?: { x: number; y: number };
  data: Record<string, any>;
}

export interface WfEdge {
  id?: string;
  source: string;
  target: string;
  /** Branch label: 'true'/'false' for conditions, 'approved'/'rejected' for approvals. */
  label?: string;
}

export interface WfGraph {
  nodes: WfNode[];
  edges: WfEdge[];
}

/** Outcome labels a waiting node can resume with. */
export type Outcome = 'approved' | 'rejected' | 'done' | 'submitted' | 'elapsed';
