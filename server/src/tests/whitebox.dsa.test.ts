/**
 * WHITE-BOX unit tests for lib/dsa.ts.
 * Written with knowledge of the implementation: each test targets a specific branch
 * (empty heap, sift-down with one/two children, cycle back-edge, unreachable nodes...).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criticalPath, findCycle, JobQueue, MinHeap, reachableFrom, topologicalSort } from '../lib/dsa.js';
import { RateLimiter } from '../lib/http.js';

test('MinHeap: pop on empty heap returns undefined (empty branch)', () => {
  const h = new MinHeap<number>((x) => x);
  assert.equal(h.pop(), undefined);
  assert.equal(h.peek(), undefined);
  assert.equal(h.size, 0);
});

test('MinHeap: always pops the smallest priority first (heap property)', () => {
  const h = new MinHeap<number>((x) => x);
  const input = [42, 7, 19, 3, 3, 88, 1, 56, 23, 0, -4];
  input.forEach((n) => h.push(n));
  const out: number[] = [];
  while (h.size) out.push(h.pop()!);
  assert.deepEqual(out, [...input].sort((a, b) => a - b));
});

test('MinHeap: popUntil returns only items due by the limit (timer use-case)', () => {
  const h = new MinHeap<{ at: number; id: string }>((t) => t.at);
  [50, 10, 30, 20, 40].forEach((at) => h.push({ at, id: `t${at}` }));
  assert.deepEqual(h.popUntil(30).map((t) => t.id), ['t10', 't20', 't30']);
  assert.equal(h.size, 2);
  assert.equal(h.peek()!.at, 40);
});

test('MinHeap: single element push/pop (no sift needed)', () => {
  const h = new MinHeap<number>((x) => x);
  h.push(5);
  assert.equal(h.pop(), 5);
  assert.equal(h.size, 0);
});

test('reachableFrom: BFS finds reachable nodes and skips disconnected ones', () => {
  const edges = [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'c' },
    { source: 'x', target: 'y' },
  ];
  const r = reachableFrom('a', ['a', 'b', 'c', 'x', 'y'], edges);
  assert.deepEqual([...r].sort(), ['a', 'b', 'c']);
});

test('reachableFrom: handles cycles without looping forever', () => {
  const r = reachableFrom('a', ['a', 'b'], [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }]);
  assert.equal(r.size, 2);
});

test('topologicalSort: respects every dependency edge', () => {
  const nodes = ['quotes', 'order', 'router', 'install', 'dispose'];
  const edges = [
    { source: 'quotes', target: 'order' },
    { source: 'order', target: 'install' },
    { source: 'router', target: 'install' },
  ];
  const order = topologicalSort(nodes, edges)!;
  assert.equal(order.length, nodes.length);
  for (const e of edges) assert.ok(order.indexOf(e.source) < order.indexOf(e.target), `${e.source} before ${e.target}`);
});

test('topologicalSort: returns null when a cycle exists', () => {
  assert.equal(topologicalSort(['a', 'b', 'c'], [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'c', target: 'a' }]), null);
});

test('findCycle: reports the cycle path for a clear error message', () => {
  const cycle = findCycle(['a', 'b', 'c', 'd'], [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'c' },
    { source: 'c', target: 'b' },
    { source: 'c', target: 'd' },
  ]);
  assert.ok(cycle);
  assert.equal(cycle![0], cycle![cycle!.length - 1], 'path starts and ends on the same node');
  assert.ok(cycle!.includes('b') && cycle!.includes('c'));
});

test('findCycle: self-loop is a cycle', () => {
  assert.ok(findCycle(['a'], [{ source: 'a', target: 'a' }]));
});

test('findCycle: DAG has no cycle (diamond shape is not a cycle)', () => {
  assert.equal(
    findCycle(['a', 'b', 'c', 'd'], [
      { source: 'a', target: 'b' },
      { source: 'a', target: 'c' },
      { source: 'b', target: 'd' },
      { source: 'c', target: 'd' },
    ]),
    null,
  );
});

test('criticalPath: picks the longest-duration chain', () => {
  const tasks = [
    { id: 'a', durationDays: 2 },
    { id: 'b', durationDays: 5 },
    { id: 'c', durationDays: 1 },
    { id: 'd', durationDays: 3 },
  ];
  const edges = [
    { source: 'a', target: 'b' },
    { source: 'a', target: 'c' },
    { source: 'b', target: 'd' },
    { source: 'c', target: 'd' },
  ];
  assert.deepEqual(criticalPath(tasks, edges), { path: ['a', 'b', 'd'], length: 10 });
});

test('criticalPath: empty and cyclic inputs return an empty path', () => {
  assert.deepEqual(criticalPath([], []), { path: [], length: 0 });
  assert.deepEqual(criticalPath([{ id: 'a', durationDays: 1 }, { id: 'b', durationDays: 1 }], [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }]), { path: [], length: 0 });
});

test('JobQueue: retries a failing job and succeeds on a later attempt', async () => {
  const q = new JobQueue(1, 3, 5);
  let attempts = 0;
  q.register('flaky', async () => {
    attempts++;
    if (attempts < 3) throw new Error('temporary');
  });
  q.add('flaky', {});
  await q.idle();
  assert.equal(attempts, 3);
});

test('JobQueue: gives up after maxAttempts', async () => {
  const q = new JobQueue(1, 2, 5);
  let attempts = 0;
  q.register('broken', async () => {
    attempts++;
    throw new Error('always');
  });
  q.add('broken', {});
  await q.idle();
  assert.equal(attempts, 2);
});

test('JobQueue: never runs more jobs at once than its concurrency', async () => {
  const q = new JobQueue(2, 1, 5);
  let running = 0;
  let peak = 0;
  q.register('slow', async () => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, 15));
    running--;
  });
  for (let i = 0; i < 6; i++) q.add('slow', {});
  await q.idle();
  assert.equal(peak, 2);
});

test('RateLimiter: sliding window allows N hits, blocks N+1, frees up as old hits expire', () => {
  const rl = new RateLimiter(3, 1000);
  assert.equal(rl.hit('k', 0), 0);
  assert.equal(rl.hit('k', 100), 0);
  assert.equal(rl.hit('k', 200), 0);
  assert.ok(rl.hit('k', 300) > 0, '4th hit inside the window is blocked');
  assert.equal(rl.hit('other', 300), 0, 'keys are independent');
  assert.equal(rl.hit('k', 1001), 0, 'first hit expired -> one slot free');
  rl.reset('k');
  assert.equal(rl.hit('k', 1002), 0, 'reset clears the window');
});
