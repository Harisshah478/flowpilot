# FlowPilot: Architecture

## 1. Overview

FlowPilot is a **modular monolith**: one Node.js/Express API process, one React single-page app and one MongoDB database. Each business capability is its own module with its own router and models, so a module can later be split into its own service without rewriting the others.

```
┌──────────────────────── React SPA (Vite) ────────────────────────┐
│ Dashboard · Meetings · Documents · Projects (Kanban/Gantt) ·     │
│ Workflow builder (React Flow) · Approvals · Trace · Reports      │
└───────────────────────────────┬──────────────────────────────────┘
                                │ JSON over HTTPS, JWT bearer token
┌───────────────────────────────▼──────────────────────────────────┐
│ Express API                                                      │
│  middleware: security headers → auth (JWT) → auditor read-only → │
│              role checks → zod validation → error handler        │
│  modules:  auth/admin · meetings · documents · projects/tasks ·  │
│            workflows/instances/approvals · dashboard/trace/audit │
│                                                                  │
│  ┌─────────────── Workflow engine ───────────────┐               │
│  │ WorkflowRuntime ── NodeRegistry ── NodeHandler subclasses     │
│  │ per-instance lock · tokens · append-only event log            │
│  └───────────────────────────────────────────────┘               │
│  Background: JobQueue (AI processing, retries) · MinHeap timers  │
│              · scheduler tick (reminders, escalation)            │
│  AI layer:  Claude (structured output) ─fallback→ rule engine    │
└───────────────────────────────┬──────────────────────────────────┘
                                │ Mongoose
                      MongoDB (embedded or Atlas)
```

## 2. Key design decisions

| Decision | Why | Trade-off |
|---|---|---|
| Modular monolith, not microservices | A 2–3 person team; one deploy, one DB transaction scope, easy debugging | A module can't be scaled on its own (yet) |
| **Human-in-the-loop** before anything is created | AI on Urdu/English speech is imperfect (WER ≈ 0.3–0.5). No task or workflow is created from unverified AI output | One extra click for users |
| **Immutable published workflow versions** | Editing a live workflow must never break runs in flight; each instance is pinned to `versionId` | Old versions are kept forever (small) |
| **Append-only event log** (`WorkflowEvent`, `AuditLog`) | Auditability and the traceability view; history can't be rewritten | More documents |
| Tokens model for execution | Supports waiting, parallel branches and joins uniformly; a token = "this branch is waiting at node X" | More complex than a single "current step" field |
| **Per-instance lock** (promise chain) | Two approvers clicking at the same time must not lose a join arrival | In-process only; multi-node needs a DB lock (see §7) |
| Rule-based fallback for every AI call | Works offline and with no cost; also the **baseline** for the evaluation chapter | Lower accuracy than the LLM |
| Embedded MongoDB (`mongodb-memory-server` with a data dir) | Zero-install setup for examiners and teammates | Not for production; set `MONGO_URI` |
| Multi-tenant by `orgId` on every document and query | Many SMEs on one deployment; tested by the tenant-isolation test | Every query must remember the filter (centralised in `tenant()` helper) |

## 3. Data model (main collections)

```
Organization 1─* User (role, departmentId, managerId)        Department
Organization 1─* Meeting ── actionItems[] ──(taskId)──► Task
Organization 1─* Document ── extracted / verified fields ──► WorkflowInstance
Project 1─* Task (dependsOn[] → Task, source{kind, meetingId, actionItemId, documentId, workflowInstanceId})
WorkflowDefinition 1─* WorkflowVersion (immutable graph) 1─* WorkflowInstance
WorkflowInstance 1─* WorkflowEvent (append-only) · 1─* Approval · 1─* Task
AuditLog, Notification
```

The `Task.source` sub-document plus back-links (`actionItem.taskId`, `instance.documentId`) give **source-to-completion traceability**. `/api/trace/:kind/:id` walks these links with a bounded **breadth-first search** to build the trace graph.

## 4. Workflow engine

### 4.1 Node types (Strategy pattern)

`engine/nodes.ts` defines an abstract class `NodeHandler` with `execute(ctx): StepResult`. Each node type is a subclass:

| Class | Behaviour | Result |
|---|---|---|
| `StartHandler`, `EndHandler` | entry / finish (completed or rejected) | continue / stop |
| `ConditionHandler` | evaluates rules (`>`, `contains`, all/any…) against the run's data | continue on `true`/`false` edge |
| `ApprovalHandler` | resolves approver (user, role (least busy), manager), creates `Approval`, notifies | wait |
| `TaskHandler` | creates a `Task` linked to the run | wait until done |
| `FormHandler` | asks a person for values | wait |
| `DelayHandler` | sets `resumeAt`, timer goes into the MinHeap | wait |
| `ParallelHandler` / `JoinHandler` | fork into all branches / wait for all incoming | fork / hold |
| `ActionHandler` | notify, set field, create project, update project status | continue |

`NodeRegistry` maps type → handler (**open/closed principle**: add a node type by registering a class, without touching the runtime).

### 4.2 Runtime

`WorkflowRuntime.advance()` runs a work-queue loop: pop a node, execute its handler, push the targets of the chosen edge. Waiting nodes become **tokens** stored on the instance. External events (`decideApproval`, `onTaskCompleted`, `submitForm`, timer fire) call `resume(instanceId, nodeId, outcome)`, which removes the token and continues. All calls for one instance run under `withLock(instanceId)` so they are serialised. A `MAX_STEPS` guard stops runaway loops, and the **validator** rejects loops made only of instant nodes before publishing.

### 4.3 Validation before publish
BFS reachability, exactly one start, at least one end, required branches (`true`/`false`, `approved`), required settings per node, and DFS cycle detection restricted to instant nodes (a rework loop through an approval is allowed).

## 5. OOP and DSA map (for the viva)

| Concept | Where |
|---|---|
| Abstraction, inheritance, polymorphism | `NodeHandler` + 10 subclasses; runtime only calls `handler.execute()` |
| Encapsulation | `WorkflowRuntime` (private `advance`, `withLock`, graph cache), `JobQueue`, `MinHeap` |
| Strategy + Registry patterns | `NodeRegistry`; AI provider with rule-based fallback |
| **Min-heap priority queue** | `lib/dsa.ts` `MinHeap`: delay timers ordered by `resumeAt`, O(log n) insert/pop |
| **BFS** | workflow reachability check; trace graph |
| **DFS with colouring** | cycle detection in task dependencies and workflow loops; returns the cycle path for a readable error |
| **Topological sort (Kahn)** | Gantt ordering of tasks by dependency |
| **Longest path in a DAG** | critical path on the Gantt chart |
| **Queue with concurrency + exponential backoff** | `JobQueue` for AI processing |
| Greedy load balancing | role-based approver/assignee = member with fewest open items |
| Hash maps | adjacency lists, join arrival counters, registry |

## 6. Security
- Passwords hashed with bcrypt; JWT expiry 7 days; generic login error (no account enumeration).
- Role checks on the **server** (`requireRole`); auditors blocked from every write by middleware.
- Tenant isolation: every query is filtered by `orgId`; foreign ids return 404.
- Validation with zod on every write; malformed ids give 400; uploads limited by type and size and stored under random names; files are only served after a tenant check.
- Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).

## 7. Scaling path (what changes for 1,000 companies)

| Today | At scale |
|---|---|
| Embedded MongoDB | MongoDB Atlas replica set, indexes on `orgId` + status fields (already declared) |
| In-process `JobQueue` | BullMQ + Redis; the job handlers stay the same |
| In-process `MinHeap` timers + 30 s scheduler tick | Redis sorted set or delayed jobs, one scheduler leader |
| Promise-chain lock per instance | Optimistic concurrency (`version` field) or a Redis lock |
| Uploads on local disk | S3-compatible object storage with signed URLs |
| Single API process | Several stateless API replicas behind a load balancer (JWT is stateless already) |
| Simulated email | SMTP / SendGrid adapter behind `notify()` |

## 8. AI pipeline
1. **Meetings:** audio → Whisper-compatible STT (`verbose_json` segments) → Claude with a JSON schema (summary, decisions, action items with owner, due date, confidence, source quote) → **review screen** → confirm → tasks.
2. **Documents:** PDF/image → Claude document/image input with a JSON schema (supplier, numbers, dates, totals, line items, per-field confidence); text files and offline mode → rule extractor. Arithmetic and format checks run live while the user edits.
3. Every AI result is stored next to the human-verified result, so `/dashboard/reports` can compute **field accuracy** and **action-item precision** directly from real use.
