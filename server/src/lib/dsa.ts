/**
 * Data structures & algorithms used across FlowPilot.
 * Kept dependency-free and pure so they can be unit tested (white-box) in isolation.
 */

// ---------------- Min-heap priority queue ----------------
/** Binary min-heap. push/pop O(log n), peek O(1). Used for timer/deadline scheduling. */
export class MinHeap<T> {
  private items: T[] = [];
  constructor(private readonly priority: (item: T) => number) {}

  get size() {
    return this.items.length;
  }

  peek(): T | undefined {
    return this.items[0];
  }

  push(item: T) {
    this.items.push(item);
    this.siftUp(this.items.length - 1);
  }

  pop(): T | undefined {
    if (!this.items.length) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  /** Pops every item whose priority is <= limit (e.g. all timers due by now). */
  popUntil(limit: number): T[] {
    const out: T[] = [];
    while (this.items.length && this.priority(this.items[0]) <= limit) out.push(this.pop()!);
    return out;
  }

  private siftUp(i: number) {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.priority(this.items[i]) >= this.priority(this.items[parent])) break;
      [this.items[i], this.items[parent]] = [this.items[parent], this.items[i]];
      i = parent;
    }
  }

  private siftDown(i: number) {
    const n = this.items.length;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let smallest = i;
      if (l < n && this.priority(this.items[l]) < this.priority(this.items[smallest])) smallest = l;
      if (r < n && this.priority(this.items[r]) < this.priority(this.items[smallest])) smallest = r;
      if (smallest === i) break;
      [this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]];
      i = smallest;
    }
  }
}

// ---------------- Directed graph algorithms ----------------
export type Edge = { source: string; target: string };

export function adjacency(nodeIds: string[], edges: Edge[]) {
  const adj = new Map<string, string[]>(nodeIds.map((id) => [id, []]));
  for (const e of edges) adj.get(e.source)?.push(e.target);
  return adj;
}

/** Breadth-first search: every node reachable from `start`. O(V + E). */
export function reachableFrom(start: string, nodeIds: string[], edges: Edge[]): Set<string> {
  const adj = adjacency(nodeIds, edges);
  const seen = new Set<string>([start]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    for (const next of adj.get(queue[head]) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/**
 * Kahn's algorithm. Returns a topological order, or null when the graph has a cycle.
 * Used to order dependent tasks (Gantt) and to reject circular task dependencies.
 */
export function topologicalSort(nodeIds: string[], edges: Edge[]): string[] | null {
  const indeg = new Map(nodeIds.map((id) => [id, 0]));
  for (const e of edges) if (indeg.has(e.target) && indeg.has(e.source)) indeg.set(e.target, indeg.get(e.target)! + 1);
  const adj = adjacency(nodeIds, edges);
  const queue = nodeIds.filter((id) => indeg.get(id) === 0);
  const order: string[] = [];
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head];
    order.push(id);
    for (const next of adj.get(id) ?? []) {
      indeg.set(next, indeg.get(next)! - 1);
      if (indeg.get(next) === 0) queue.push(next);
    }
  }
  return order.length === nodeIds.length ? order : null;
}

/** DFS with colouring: returns one cycle path if present (for helpful error messages). */
export function findCycle(nodeIds: string[], edges: Edge[]): string[] | null {
  const adj = adjacency(nodeIds, edges);
  const colour = new Map<string, 0 | 1 | 2>(nodeIds.map((id) => [id, 0]));
  const parent = new Map<string, string>();
  for (const root of nodeIds) {
    if (colour.get(root) !== 0) continue;
    const stack: [string, number][] = [[root, 0]];
    colour.set(root, 1);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const [node, idx] = frame;
      const nexts = adj.get(node) ?? [];
      if (idx >= nexts.length) {
        colour.set(node, 2);
        stack.pop();
        continue;
      }
      frame[1]++;
      const next = nexts[idx];
      if (colour.get(next) === 1) {
        const cycle = [next];
        for (let cur = node; cur !== next; cur = parent.get(cur)!) cycle.push(cur);
        cycle.push(next);
        return cycle.reverse();
      }
      if (colour.get(next) === 0) {
        colour.set(next, 1);
        parent.set(next, node);
        stack.push([next, 0]);
      }
    }
  }
  return null;
}

/**
 * Critical path (longest path by duration) over a DAG of tasks.
 * Returns the task ids on the critical path and the total length in days.
 */
export function criticalPath(
  tasks: { id: string; durationDays: number }[],
  edges: Edge[],
): { path: string[]; length: number } {
  const ids = tasks.map((t) => t.id);
  const order = topologicalSort(ids, edges);
  if (!order) return { path: [], length: 0 };
  const dur = new Map(tasks.map((t) => [t.id, Math.max(0, t.durationDays)]));
  const best = new Map(ids.map((id) => [id, dur.get(id)!]));
  const prev = new Map<string, string>();
  const adj = adjacency(ids, edges);
  for (const id of order) {
    for (const next of adj.get(id) ?? []) {
      const cand = best.get(id)! + dur.get(next)!;
      if (cand > best.get(next)!) {
        best.set(next, cand);
        prev.set(next, id);
      }
    }
  }
  let end = ids[0];
  for (const id of ids) if (best.get(id)! > best.get(end)!) end = id;
  if (end === undefined) return { path: [], length: 0 };
  const path = [end];
  while (prev.has(path[0])) path.unshift(prev.get(path[0])!);
  return { path, length: best.get(end)! };
}

// ---------------- Async job queue ----------------
export interface Job {
  id: string;
  type: string;
  payload: unknown;
  attempts: number;
}

/**
 * FIFO job queue with bounded concurrency and exponential-backoff retries.
 * In-process stand-in for BullMQ/Redis so the project runs on a laptop; the
 * interface (add / handler per type) mirrors BullMQ so it can be swapped later.
 */
export class JobQueue {
  private queue: Job[] = [];
  private running = 0;
  private handlers = new Map<string, (payload: any) => Promise<void>>();
  private seq = 0;

  constructor(private readonly concurrency = 2, private readonly maxAttempts = 3, private readonly baseDelayMs = 500) {}

  register(type: string, handler: (payload: any) => Promise<void>) {
    this.handlers.set(type, handler);
  }

  add(type: string, payload: unknown) {
    this.queue.push({ id: `${type}-${++this.seq}`, type, payload, attempts: 0 });
    this.drain();
  }

  get pending() {
    return this.queue.length + this.running;
  }

  /** Resolves when the queue is empty (useful in tests). */
  async idle() {
    while (this.pending) await new Promise((r) => setTimeout(r, 20));
  }

  private drain() {
    while (this.running < this.concurrency && this.queue.length) {
      const job = this.queue.shift()!;
      this.running++;
      this.run(job).finally(() => {
        this.running--;
        this.drain();
      });
    }
  }

  private async run(job: Job) {
    const handler = this.handlers.get(job.type);
    if (!handler) return console.error(`[queue] no handler for ${job.type}`);
    try {
      job.attempts++;
      await handler(job.payload);
    } catch (err) {
      if (job.attempts < this.maxAttempts) {
        const delay = this.baseDelayMs * 2 ** (job.attempts - 1);
        console.warn(`[queue] ${job.id} failed (attempt ${job.attempts}), retrying in ${delay}ms`);
        this.running++;
        setTimeout(() => {
          this.running--;
          this.queue.push(job);
          this.drain();
        }, delay);
      } else {
        console.error(`[queue] ${job.id} failed permanently:`, (err as Error).message);
      }
    }
  }
}
