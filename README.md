# FlowPilot

**AI-assisted business execution for SMEs:** turn meetings and documents into verified tasks, approvals and tracked projects, with every step traceable back to its source.

```
Meeting (Urdu/English audio or transcript) ─┐
                                            ├─► human review ─► tasks / projects ─► workflows ─► approvals ─► done
Quotation / invoice (PDF, image, text)  ────┘                         ▲                                         │
                                                                      └──────────── full traceability ◄─────────┘
```

## Quick start (Windows / macOS / Linux)

Requirements: **Node.js 20+** (tested on Node 24). Nothing else: the database runs embedded.

```bash
npm install          # installs server + client
npm run dev          # API on http://localhost:4000, app on http://localhost:5173
```

Open **http://localhost:5173**. On first start the database is created in `server/data/` and filled with a demo company. Click any demo account on the login page (password `Password123!`):

| Account | Role | Try this |
|---|---|---|
| hamza / `admin@flowpilot.demo` | Admin | Workflow builder, people & roles |
| sara / `manager@flowpilot.demo` | Manager | Confirm meetings, approve purchases |
| usman / `ceo@flowpilot.demo` | Approver (CEO) | Approve purchases over PKR 500,000 |
| ali / `ali@flowpilot.demo` | Employee | Upload quotations, finish tasks |
| zainab / `auditor@flowpilot.demo` | Auditor | Read-only, audit log |

### Five-minute demo script
1. **Meetings → New meeting**, attach `server/samples/warehouse-meeting-transcript.txt` (or the audio recording `server/samples/warehouse-meeting.wav` once `STT_API_KEY` is set). Review the proposed action items (owners, dates, confidence), then **Confirm & create tasks** into a new project.
2. **Documents → Upload** `server/samples/quotation-rackmasters.txt` (Rs 815,380). Check the fields beside the original and press **Verify**. The *Procurement Approval* workflow starts automatically.
3. Log in as **Sara** and approve. Because the amount is over 500,000, the run goes to **Usman (CEO)**. Approve again.
4. Two tasks are now running in parallel (purchase order and storage). Complete both, and the run finishes.
5. Open any record and click **Trace** to see the meeting → project → task → document → workflow → approval chain.

## Optional: switch on the real AI

Without keys, FlowPilot uses its built-in rule-based extractor, so the whole app works offline. To use real models, copy `server/.env.example` to `server/.env` and set:

| Variable | What it enables |
|---|---|
| `ANTHROPIC_API_KEY` | Claude extracts meeting summaries/actions and reads PDFs and **scanned images** of documents |
| `STT_API_KEY` (+ `STT_BASE_URL`, `STT_MODEL`) | Speech-to-text for audio recordings, via any OpenAI-compatible Whisper endpoint (e.g. Groq `whisper-large-v3`) |
| `MONGO_URI` | Use MongoDB Atlas or your own server instead of the embedded database |
| `JWT_SECRET`, `CORS_ORIGIN` | **Required in production** (`NODE_ENV=production`): a 32+ character random secret, and the URL your app is served from |

> Email notifications are **simulated** in this version: they are stored and printed in the API console (`[email] to=…`). In-app notifications are real. Plug an SMTP provider into `server/src/lib/notify.ts` before real use.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API + web app with live reload |
| `npm run seed` | Reset the database to the demo data |
| `npm test` | All automated tests (white-box, black-box, grey-box) |
| `npm run test:coverage --workspace server` | Tests with a code-coverage report |
| `npm run typecheck` | TypeScript checks for server and client |
| `npm run build` then `npm start --workspace server` | Production build; the API also serves the app on port 4000 |

## Documentation
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): system design, data model, workflow engine, OOP and DSA used, and how it would scale
- [docs/TEST_PLAN.md](docs/TEST_PLAN.md): test strategy with black-box, white-box and grey-box test cases, boundary and equivalence tables, and how to evaluate the AI
- [docs/QA_CHECKLIST.md](docs/QA_CHECKLIST.md): the development, security and QA checklist verified item by item (pass / partial / open / N/A), plus the manual checks left to do

## Project layout
```
server/src
  ai/          rule-based extractors + Claude / Whisper providers (with fallback)
  engine/      workflow engine: node handlers (OOP), runtime, validator, conditions
  lib/         DSA (heap, graph algorithms, job queue), HTTP helpers, uploads
  modules/     REST API routers: auth, meetings, documents, projects, workflows, insights
  jobs/        background queue + scheduler (timers, reminders, escalations)
  models/      Mongoose schemas
  tests/       node:test suites
client/src
  pages/       one file per screen
  components/  task drawer, workflow node renderer
```
