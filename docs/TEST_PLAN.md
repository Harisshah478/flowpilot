# FlowPilot: Test Plan

Run everything with `npm test`, or `npm run test:coverage --workspace server` for coverage. Tests use Node's built-in `node:test` runner. API tests start a **fresh in-memory database and server on a random port** per file, so they never touch your demo data.

| Level | Box | File | What it proves |
|---|---|---|---|
| Unit | **White-box** | `server/src/tests/whitebox.dsa.test.ts` | Each branch of the heap, BFS, DFS cycle detection, topological sort, critical path, job queue retries/concurrency |
| Unit | **White-box** | `server/src/tests/whitebox.rules.test.ts` | Deadline parser branches, meeting/document extractors, validators, condition operators, workflow validator |
| System / API | **Black-box** | `server/src/tests/blackbox.api.test.ts` | Auth, role decision table, tenant isolation, input validation, dependency rules, using only HTTP |
| Integration / E2E | **Grey-box** | `server/src/tests/greybox.scenario.test.ts` | The proposal's warehouse scenario through the API, checking DB state and the event log |
| Acceptance | Manual | §5 below | Usability walk-through with real users |

## 1. White-box testing (structure-based)

Written by reading the code, aiming for **branch coverage**: every `if`/`switch` path has at least one test.

| ID | Unit | Branch / path targeted | Expected |
|---|---|---|---|
| WB-01 | `MinHeap.pop` | empty heap | `undefined` |
| WB-02 | `MinHeap` sift-up/sift-down | duplicates and negatives | sorted output |
| WB-03 | `MinHeap.popUntil` | stops at the first item past the limit | only due timers returned |
| WB-04 | `reachableFrom` | cycle in graph | terminates, visits each node once |
| WB-05 | `topologicalSort` | in-degree never reaches 0 | `null` (cycle) |
| WB-06 | `findCycle` | back-edge (grey node) | path that starts and ends on the same node |
| WB-07 | `findCycle` | diamond (black node revisited) | **no** cycle |
| WB-08 | `criticalPath` | two paths of different length | the longer one, with its length |
| WB-09 | `JobQueue` | failure then success | retried with backoff |
| WB-10 | `JobQueue` | permanent failure | stops after `maxAttempts` |
| WB-11 | `parseDeadline` | each phrase branch (today, kal, next week, N din, weekday, dd Mon, Mon dd, dd/mm/yyyy, year rollover) | correct ISO date |
| WB-12 | `extractMeetingRules` | "I will" (speaker owner) vs no owner | owner set / flagged `uncertain` |
| WB-13 | `validateDocument` | each warning branch | the matching warning text |
| WB-14 | `evaluateRule` | every operator | as table §3 |
| WB-15 | `validateWorkflow` | each error rule; rework loop via approval | errors listed; loop allowed |

## 2. Black-box testing (specification-based)

The tester only knows the requirements and the API, not the code.

### 2.1 Equivalence partitioning

| Input | Valid classes | Invalid classes | Tests |
|---|---|---|---|
| Login | correct email+password (any case) | wrong password; unknown email | same 401 message for both invalid classes |
| Password at registration | length ≥ 8 | length < 8 | 7 → 400, 8 → 201 |
| Email at registration | new, well-formed | malformed; already used | 400; 409 |
| Record id in URL | existing id in own org | malformed id; other org's id | 400; 404 |
| Quotation total | ≤ 500,000 (manager only) | n/a | ShelfLine (228,920) → 1 approval |
|  | > 500,000 (manager + CEO) |  | RackMasters (815,380) → 2 approvals |
| Meeting input | transcript text or file | neither | 400 |

### 2.2 Boundary value analysis

| Rule | Values tested | Expected |
|---|---|---|
| CEO approval when total **> 500,000** | 499,999 · **500,000** · 500,001 | false · **false** · true |
| Password minimum 8 | 7 · 8 | rejected · accepted |
| Task title minimum 2 chars | 1 | rejected with "too short" |
| Expense finance approval when amount > 20,000 | 25,000 | finance approval created |
| Weekday deadline on the same weekday | "Wednesday" said on a Wednesday | **next** Wednesday (+7) |

### 2.3 Decision table: role permissions

| Action ↓ / Role → | Admin | Manager | Employee | Approver | Auditor |
|---|---|---|---|---|---|
| Create/edit workflow | ✅ | ❌ | ❌ | ❌ | ❌ |
| Create project | ✅ | ✅ | ❌ | ❌ | ❌ |
| Confirm meeting → tasks | ✅ | ✅ | ❌ | ❌ | ❌ |
| Create task / upload | ✅ | ✅ | ✅ | ✅ | ❌ |
| Decide own approval | ✅ | ✅ | ✅ | ✅ | ❌ |
| Read audit log | ✅ | ✅ | ❌ | ❌ | ✅ |
| Manage users | ✅ | ❌ | ❌ | ❌ | ❌ |

The automated tests cover the rows that are most security-sensitive, including an employee trying to make themself admin.

### 2.4 Negative and security tests
Missing or forged JWT → 401 · cross-tenant read/update/trace → 404 or empty · rejection without a reason → 400 · unknown route → 404 JSON · circular task dependency → 400 · completing a blocked task → 409.

## 3. Grey-box testing

The tester drives the system **as a user would (API)** but also **inspects internal state** (DB documents, event log) that the API does not show directly.

| ID | Step (API) | Internal check (DB) |
|---|---|---|
| GB-01 | Upload the code-mixed meeting transcript | Status reaches `review` via the background job queue |
| GB-02 | Employee confirms → 403; manager confirms | Every task has `source.meetingId` + `source.actionItemId`, and each action item has `taskId` pointing back; `AuditLog` has `meeting.confirmed` |
| GB-03 | Verify RackMasters quotation | `condition_evaluated` event says `=> true`; after CEO approval the instance holds **2 tokens** (parallel) and 2 tasks carry `documentId` |
| GB-04 | Complete one parallel task | Instance still `running` (join waits) |
| GB-05 | Complete the other | Instance `completed`; event log starts `instance_started`, ends `instance_completed`, includes `join_waiting` and `join_completed` |
| GB-06 | Verify ShelfLine quotation | Only 1 `Approval`; condition event `=> false` |
| GB-07 | Trace the project | Graph contains project, meeting, task, document, workflow, approval |
| GB-08 | Reject with no rejected branch | Instance `rejected`, no tokens left |
| GB-09 | Wrong user decides → 403; decide twice → 409 | Approval status unchanged by the bad calls |
| GB-10 | Expense claim: form → manager → finance role | Finance approver chosen by role; timer token; `fireDueTimers` completes run |
| GB-11 | Complete two parallel tasks **at the same instant** | Instance `completed`, `join_completed` recorded **exactly once** (lock works) |

## 4. Evaluating the AI (for the report)

Automated tests check the rule-based baseline. For the LLM, build a small labelled set and measure:

| Metric | How | Target (from research) |
|---|---|---|
| Action-item precision | kept items ÷ proposed items (Reports page computes this live) | ≥ 0.80 |
| Action-item recall | items found ÷ items in a hand-written answer key for 15–20 real meetings | ≥ 0.70 |
| Owner / due-date accuracy | correct ÷ found items | ≥ 0.80 |
| Document field accuracy | AI value = verified value, per field (Reports page) | header fields ≥ 0.90 |
| STT word error rate | `jiwer` on 10 transcribed clips vs a manual transcript | report as found (expect 0.3–0.5 on code-mixed speech) |
| Time saved | stopwatch: manual minutes-to-tasks vs FlowPilot | ≥ 50 % less |

Compare **rule baseline vs Claude** on the same set; that comparison is a strong results table.

## 5. Usability / acceptance testing
With 5 users from an SME (or classmates acting as staff): give the five-minute demo tasks from the README with no help, record task success, time and errors, then a **SUS questionnaire** (target score ≥ 70). Note every place a user hesitates; those are UI fixes.

## 6. Defect log template
| ID | Found by (test id) | Steps | Expected | Actual | Severity | Status |
|---|---|---|---|---|---|---|
