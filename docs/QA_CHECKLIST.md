# FlowPilot: Development, Security & QA Checklist (verified)

Verified on **3 December 2026** against the code in this repository. This is the generic website checklist plus the FlowPilot-specific checklist (`FlowPilot — Development, Security & QA Checklist.pdf`), rewritten for what FlowPilot actually is: a **private, multi-tenant, AI-assisted workflow web app**. It is not a public marketing site.

**Legend:** ✅ Pass (with evidence) · 🟡 Partial (works, with a stated limit) · ❌ Not done (open item) · ➖ N/A (doesn't apply to this kind of app, with the reason)

**How it was verified:** 79 automated tests (`npm test`: white-, black- and grey-box), `tsc` typechecks for server and client, a production build, an HTTP smoke test of the production server (`NODE_ENV=production`), `npm audit`, and code review. Items that need a real browser or a real device are marked **manual**. They were not run by automation in this session (the browser extension was unavailable) and are listed in §19.

### Fixes made while verifying this checklist
| Found during the check | Fix |
|---|---|
| Workflow engine dropped every node after the first (a `queue.shift()` inside `find()`), so runs "completed" right after Start | Fixed in `engine/runtime.ts`; the grey-box scenario tests caught it |
| Tax amount read as the rate ("Sales Tax **18**%") | Rule extractor fixed; white-box test added |
| Deactivated users kept working until their 7-day token expired | `requireAuth` re-reads the user on every request; `tokenVersion` revocation |
| Logout only cleared the browser | `POST /api/auth/logout` revokes all of the user's tokens |
| No brute-force protection | Sliding-window rate limiter: 10 login attempts per 15 min per email+IP; sign-ups limited per IP |
| Weak passwords accepted (`12345678`) | Must contain a letter and a number, 8–128 characters |
| A requester could approve their own request | Engine re-routes self-approvals one level up; server refuses self-decisions (also for admins) |
| No CSP; CORS open to every site | CSP, Referrer-Policy, Permissions-Policy, COOP, HSTS (production), noindex; CORS restricted to the app's origin |
| Production could start with the default JWT secret | Server refuses to start in production without a 32+ character `JWT_SECRET` |
| `react-router` high-severity advisories (open redirect, ReDoS) and a Vite dev-server esbuild advisory | Upgraded to react-router 7.18.7 and Vite 6 |
| `npm run dev` started only the API on Windows (`a & b` runs sequentially in cmd) | Cross-platform launcher `scripts/dev.mjs` |
| One 700 kB JavaScript bundle | Route-level code splitting (64 kB gzip initial bundle) |
| Some list endpoints unbounded | Limits on every list endpoint; compound indexes on hot queries |
| No 404 page, no privacy page, unclear modal focus | 404 page, Privacy & data page, focus-trapped modals, skip link, `:focus-visible`, reduced motion |
| Builder allowed nonsense wiring until publish | Invalid connections blocked while drawing (self-loops, into Start, out of End, duplicates, too many exits) |
| Trace timeline dropped tasks without due dates | Falls back to the creation date |

---

## 1. Planning and architecture
| Item | Status | Evidence / note |
|---|---|---|
| Purpose, audience, core features, scope | ✅ | Proposal PDF + `README.md`; core = meetings, documents, projects, workflows |
| User roles & permission matrix (action by action) | ✅ | `docs/TEST_PLAN.md` §2.3 decision table; enforced by `requireRole` |
| Sitemap / navigation hierarchy | ✅ | Sidebar grouped Capture / Execute / Insight (`client/src/App.tsx`) |
| Frontend/backend architecture, module boundaries, module contracts | ✅ | `docs/ARCHITECTURE.md` §1–2: modular monolith, one router per module |
| Workflow node set specified before the builder | ✅ | `engine/types.ts` `NODE_TYPES` (start, form, condition, approval, task, action, delay, parallel, join, end) |
| Execution state model documented | ✅ | ARCHITECTURE §4.2 (instance status, tokens, events) |
| Cross-module relationship model (`meetingId`, `documentId`, `projectId`, `taskId`, `workflowInstanceId`) | ✅ | ARCHITECTURE §3; `Task.source`; `/api/trace` |
| Database requirements | ✅ | MongoDB; schemas in `server/src/models` |
| AI/OCR provider selection + fallback per dependency | ✅ | `ai/providers.ts`: Claude → rule engine; STT optional; documented in README |
| Urdu-English test set defined | 🟡 | One code-mixed sample + evaluation method in TEST_PLAN §4; the 15–20 labelled real meetings still need collecting |
| Background workers deployable independently of the API | 🟡 | `JobQueue` is in-process (handlers already isolated); BullMQ/Redis path in ARCHITECTURE §7 |
| Dev / staging / production environments | 🟡 | Dev (embedded DB) and production mode (`NODE_ENV`, `MONGO_URI`) exist; no hosted staging yet |
| Coding standards, lint/format enforced in CI | ❌ | TypeScript `strict` is enforced; **ESLint/Prettier and CI not set up yet** (recommended next step: GitHub Actions running `npm run typecheck && npm test`) |
| Backup & recovery plan | 🟡 | Documented for Atlas (point-in-time backups); embedded DB = copy `server/data`. Restore not rehearsed |
| Data retention policy | ✅ | Privacy page: 90-day recommendation for raw recordings |
| Non-functional targets as numbers | 🟡 | AI accuracy targets in TEST_PLAN §4 (precision ≥ 0.80, fields ≥ 0.90); latency targets not measured yet |

## 2. Multi-tenancy, roles and access control (release-blocking)
| Item | Status | Evidence |
|---|---|---|
| Every tenant-scoped collection carries `orgId` | ✅ | Shared `orgRef` (required + indexed) in every model |
| Scoping at one enforced layer | 🟡 | One helper, `tenant(req)`, used by every handler; still applied per handler (a Mongoose plugin would make it automatic) |
| Tenant derived from the session, never from the client | ✅ | `requireAuth` reads `orgId` and role **from the DB user**, not from the request or token claims |
| Cross-tenant ID probing → 404 | ✅ | Test "Tenant isolation": list, GET, PATCH and trace all return 404 or empty |
| Aggregations and reports tenant-scoped | ✅ | Every `$match` starts with `orgId` (insights, projects, workflows) |
| Object storage namespaced and authorised per request | ✅ | Uploads in `uploads/<orgId>/<uuid>`; `/documents/:id/file` checks the tenant first |
| Background jobs carry tenant context | ✅ | Jobs load the record by id, then act with the record's own `orgId` |
| Socket.IO rooms per org | ➖ | No sockets; the UI polls tenant-scoped endpoints |
| Search tenant-scoped (and regex-safe) | ✅ | Meeting search filters by `orgId` and escapes regex input |
| Super Admin access logged/blocked | ➖ | No cross-tenant super-admin role exists (organization admin is the top role) |
| Permissions enforced server-side on every endpoint | ✅ | `requireRole` + auditor middleware; 10-row decision-table test |
| Employees cannot approve their own requests | ✅ | New: re-routing + server refusal; grey-box test "segregation of duties" |
| Approvers cannot alter what they approve | ✅ | Verified documents are locked (409); the approval API accepts only decision + comment |
| Auditor read-only everywhere (incl. downloads) | ✅ | Middleware blocks every non-GET; downloads are GET (read) |
| Managers limited to department/project scope | ➖ | By design, managers see the whole organization (small SMEs); documented |
| Only authorised roles confirm AI output | ✅ | Meeting confirm = manager/admin (test: employee → 403) |
| Only admins publish workflows | ✅ | Test "manager CANNOT create workflow" |
| Privilege escalation tested | ✅ | Test: employee PATCHing own role → 403; admin can't demote or deactivate self |
| Invitations can't attach users to other orgs | ✅ | Users are created only by an admin inside their own org |
| Deactivation immediately revokes access | ✅ | New test: active session → 401 right after deactivation |

## 3. UI/UX design and user-friendliness
| Item | Status | Evidence |
|---|---|---|
| Consistent palette, type, spacing, radius, shadows | ✅ | Single design system in `styles.css` with CSS variables; one component set in `ui.tsx` |
| Consistent buttons and forms across modules | ✅ | `.btn` / `.field` classes everywhere |
| Status colour language consistent | ✅ | One `<Status>` component maps every status to one colour |
| Loading, empty and error states on every list | ✅ | `PageLoading`, `Empty`, `ErrorBox` used on all list pages |
| AI proposals separated from confirmed records | ✅ | Meeting review screen; nothing is created until "Confirm & create tasks" |
| Low-confidence AI output flagged | ✅ | Confidence chips; uncertain items highlighted |
| Extracted value next to the source document | ✅ | Split view in `DocumentDetail.tsx` |
| Corrections without re-upload | ✅ | Editable fields + live checks |
| Kanban drag-and-drop forgiving, with visual confirmation | ✅ | Drop target highlight; blocked moves show the reason ("Blocked by: …") |
| Builder prevents invalid connections | ✅ | New `isValidConnection` |
| Run position visible on the instance view | ✅ | Active/visited nodes highlighted on the graph |
| Approval shows what, who requested, deadline | ✅ | Approvals page cards |
| Task origin in one click | ✅ | Task drawer "Created from a meeting/workflow" link + Trace |
| Confirmation before destructive actions | ✅ | `Confirm` dialog for delete task, cancel run; reject needs a reason |
| Long AI jobs show progress | ✅ | Processing status + polling every 4–5 s |
| Notifications link to the exact item | ✅ | Every notification has a deep link |
| Error and success messages, labelled buttons | ✅ | Toasts + readable server errors (first validation issue shown) |
| Search works | ✅ | Meeting search; document status filters |
| Contact info / footer | 🟡 | Privacy & data link in the sidebar; no public footer (private app) |
| Return to home | ✅ | Dashboard link + 404 page buttons |
| Images / illustrations | ➖ | App UI uses icons (lucide); no content imagery |

### Responsive design
| Item | Status | Evidence |
|---|---|---|
| Desktop / laptop | ✅ | Primary target |
| Tablet / mobile layouts, navigation adapts | 🟡 | Collapsible sidebar with backdrop at ≤ 900 px, grids collapse; **manual device check pending** |
| Kanban on tablet; list fallback on mobile | ✅ | Board scrolls horizontally; List tab available |
| Tables on small screens | ✅ | `.table-wrap` scroll containers |
| Modals and forms fit mobile | ✅ | Modal max-width + padding; drawer is `min(520px, 100vw)` |
| Approve/verify on mobile | 🟡 | Pages are responsive; manual phone test pending |
| Builder desktop-only notice | ✅ | New notice under 900 px |
| Audio upload from mobile browser | 🟡 | File input accepts `audio/*` (opens the phone's audio/recorder picker); manual test pending |
| Portrait / landscape, zoom levels | 🟡 | Manual test pending |

## 4. Frontend development
| Item | Status | Evidence |
|---|---|---|
| Semantic HTML and landmarks (`aside`, `header`, `main`, `nav` role) | ✅ | `App.tsx` shell |
| Heading hierarchy | ✅ | One `h1` per page, `h2`/`h3` for sections |
| Descriptive page titles | ✅ | New per-route `document.title` |
| Form labels | ✅ | Inputs wrapped in `<label>` |
| Alt text | ➖ | No content images; icon-only buttons have `aria-label` |
| Metadata | ✅ | Description, theme-color, robots `noindex`, `lang="en"` |
| Valid structure, no duplicate IDs | 🟡 | React-generated; one fixed id (`send-comment`) per drawer. Run the W3C validator manually |
| CSS variables, reusable classes, few `!important` | ✅ | Only in the reduced-motion rule |
| Responsive units, layout shift, z-index scale | ✅ | Documented z-index layers (topbar 20, sidebar 50, drawer 90, modal 100, toasts 200) |
| Errors handled; async handled; input validated | ✅ | `ApiError`, `ErrorBox`, server validation is authoritative |
| Duplicate submission prevented | ✅ | Submit buttons disabled while `busy` |
| No sensitive info exposed | ✅ | No secrets in the client; token only in localStorage (see §5 note) |
| Memory leaks / listeners | ✅ | Effects clean up listeners and intervals (`useLoad` polling, modal keys) |
| Cross-browser and console errors | 🟡 | Modern evergreen browsers; **manual console check pending** (§19) |

## 5. Backend and server-side security
| Item | Status | Evidence |
|---|---|---|
| Secure registration and login | ✅ | zod validation, generic login error (no enumeration) |
| Strong password rules | ✅ | 8–128 characters, letter + number |
| Password hashing (bcrypt) | ✅ | bcryptjs, cost 10 |
| Logout (server-side), session expiry | ✅ | Token revocation via `tokenVersion`; 7-day expiry |
| MFA | ❌ | Not implemented (future work) |
| Password reset | ❌ | Admins reset passwords from People & roles; **no self-service email reset yet** |
| Cookies: HttpOnly / Secure / SameSite | ➖/🟡 | Uses a Bearer token, not cookies (so CSRF doesn't apply). Trade-off: localStorage is readable by XSS, mitigated by the strict CSP (`script-src 'self'`) |
| Rate limiting on login, throttling | ✅ | `RateLimiter`; test: 10th attempt allowed, 11th → 429 |
| RBAC, server-side checks, no unauthorised access or escalation | ✅ | §2 tests |
| SQL injection | ➖ | No SQL. NoSQL operator injection blocked by zod (test sends `{ "$ne": null }` → 400); ids are cast |
| XSS | ✅ | React escapes output; no `dangerouslySetInnerHTML`; CSP |
| CSRF | ➖ | Bearer-token auth; browsers don't attach it automatically |
| SSRF | ✅ | Server only calls fixed AI provider URLs from config, never user-supplied URLs |
| IDOR / broken access control | ✅ | Tenant + role checks; approver-only decisions (test) |
| RCE / command injection / insecure deserialization | ✅ | No `eval`, no shell calls, JSON only |
| Directory traversal / file uploads | ✅ | Random UUID filenames, type and size limits, files served by id after a tenant check, `nosniff` |
| Clickjacking | ✅ | `X-Frame-Options: SAMEORIGIN` + `frame-ancestors 'self'` |
| Open redirects | ✅ | No server redirects; react-router upgraded past the redirect CVEs |
| Sensitive data exposure | ✅ | `passwordHash` is `select:false`; test checks it never leaves the server; generic 500 messages |
| HTTPS | 🟡 | HSTS header in production; TLS is terminated by the host/proxy at deployment |
| CSP and security headers | ✅ | Smoke-tested on the production server |
| Secrets in env, never exposed | ✅ | `.env` gitignored; `.env.example` has no secrets; prod refuses the default JWT secret |
| Debug mode off in prod | ✅ | No stack traces in responses; `x-powered-by` disabled |
| Admin routes restricted | ✅ | `/api/admin` writes need admin |
| Dependencies updated and scanned | 🟡 | `npm audit`: 0 high; 1 moderate accepted (Ed25519 webhook verifier inside the Anthropic SDK, a code path FlowPilot never calls) |
| Security logs | ✅ | AuditLog for logins, logouts, user changes, approvals, verifications |

## 6. Database (MongoDB) security and integrity
| Item | Status | Evidence |
|---|---|---|
| Appropriate DB, schemas, keys, relationships, types | ✅ | Mongoose schemas with ObjectId refs and enums |
| Required / unique constraints | ✅ | `required`, unique email |
| Indexes | ✅ | `orgId` on all collections + 11 compound indexes for hot queries, built at startup |
| Normalisation / duplication | ✅ | References, not copies; the AI value vs verified value is kept on purpose for evaluation |
| Cascading rules | ✅ | Deleting a department with people is refused (409); task delete unlinks dependencies |
| Injection prevention / ORM used safely | ✅ | Validated input, cast ids, escaped regex |
| Duplicate records prevented | ✅ | Unique email; meeting confirm/verify are one-shot (409 on repeat) |
| Concurrent requests | ✅ | Per-instance lock; test "concurrent decisions … join fired exactly once" |
| Transactions / partial updates | 🟡 | Single-document writes are atomic; multi-document steps are idempotent but not wrapped in transactions (needs a replica set) |
| Backups, restore test, monitoring, encryption at rest, network restriction | 🟡 | Provided by MongoDB Atlas in production (documented); not rehearsed locally |
| Retention policy | ✅ | Privacy page |

## 7. API security and integrations
| Item | Status | Evidence |
|---|---|---|
| Authenticate and authorise every endpoint | ✅ | Global `requireAuth` on `/api`; public routes are only health, login, register |
| Validate input | ✅ | zod on every write |
| Validate AI responses | ✅ | Claude structured output with zod schemas; refusals and empty output fall back to rules |
| Rate limiting | 🟡 | Login and register; no global API limiter (add at the reverse proxy) |
| CORS | ✅ | Allow-list; test: unknown origin gets no CORS header |
| No internal errors exposed | ✅ | Test: malformed JSON → 400 without a stack |
| Timeouts / failed requests / retries | ✅ | `JobQueue` retries with exponential backoff; AI failures fall back |
| Pagination | 🟡 | Hard limits on every list (200–500); cursor pagination is future work |
| Versioning | ❌ | Single `/api` version (acceptable for one first-party client) |
| API documented | 🟡 | Routes summarised in ARCHITECTURE; no OpenAPI file yet |
| Unauthorised and malformed requests tested | ✅ | Black-box suite |
| Usage monitoring | ❌ | Not set up (needs hosting) |

## 8. Performance
| Item | Status | Evidence |
|---|---|---|
| Minified CSS/JS, unused code removed | ✅ | Vite production build |
| Code splitting / lazy loading | ✅ | Each page is its own chunk; initial JS ~64 kB gzip |
| Images (WebP, lazy, dimensions) | ➖ | No content images; inline SVG favicon |
| Browser caching | ✅ | Hashed assets `max-age=31536000, immutable`; `index.html` `no-cache` |
| GZIP/Brotli, CDN | 🟡 | Delegate to the host/CDN (Render, Vercel or Nginx); not in Node |
| Query optimisation / server caching | ✅ | Indexes, `.lean()`, projections; immutable workflow versions cached in memory |
| Core Web Vitals (LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1) | 🟡 | Run Lighthouse manually (§19) |
| Load / stress testing | ❌ | Recommended: k6 script against `/api/dashboard` and approvals |

## 9. SEO
**➖ Mostly N/A by design.** FlowPilot is a login-protected business app; search engines must not index customer workspaces. It deliberately sends `X-Robots-Tag: noindex, nofollow` and `<meta name="robots" content="noindex">`. Applicable items: unique page titles ✅, one `h1` per page ✅, meta description ✅, HTTPS 🟡 (deployment), no broken internal links ✅ (404 page for unknown routes). Sitemap, robots.txt for crawling, schema.org, Open Graph, keywords, Search Console and GA4 are ➖. They belong to a future public marketing site, not to the app.

## 10. Accessibility (target WCAG 2.2 AA)
| Item | Status | Evidence |
|---|---|---|
| Keyboard navigation, visible focus | ✅ | Native controls, `:focus-visible` outline, Enter on task cards |
| Skip link and landmarks | ✅ | New "Skip to content" link, `main#main` |
| Modals manage focus | ✅ | New focus trap + restore + Escape |
| Form labels / accessible button names | ✅ | Labels; `aria-label` on icon buttons |
| No colour-only status | ✅ | Status badges always include text |
| Reduced motion, no flashing | ✅ | `prefers-reduced-motion` rule |
| Text resize | ✅ | rem/percentage layout |
| Contrast | 🟡 | Palette chosen for AA; verify with WAVE or axe (§19) |
| Screen-reader pass | 🟡 | Manual NVDA check pending; the workflow canvas is visual-first (a list of steps is in the inspector and run history) |

## 11. Functional testing
| Area | Status | Evidence |
|---|---|---|
| Navigation, deep links, 404 | ✅ | Smoke test: deep link → 200 (SPA), unknown route → 404 page |
| Forms: required, email, invalid, empty, success, errors, duplicates | ✅ | Black-box suite + disabled-while-busy buttons |
| Phone validation, spam protection | ➖ | No phone fields; no public forms (sign-up is rate-limited) |
| Search, filters, tabs, modals, notifications, downloads | ✅/🟡 | Covered by API tests; click-through is manual (§19) |
| End-to-end business journeys | ✅ | Grey-box warehouse scenario (meeting → tasks → quotation → approvals → parallel tasks → done) |

## 12. Cross-browser and device testing
🟡 **Manual.** Chrome, Edge and Firefox on Windows plus Android Chrome are the realistic targets for Pakistani SMEs; Safari/iOS next. Use the §19 script on each.

## 13. Error handling and reliability
| Item | Status | Evidence |
|---|---|---|
| 404 page / 500 handling / friendly messages / no leaks | ✅ | Client 404 page; central `errorHandler` |
| DB connection failure | 🟡 | The server fails fast on start; Mongoose reconnects automatically at runtime |
| API, network and AI failures | ✅ | `ErrorBox` with Retry; AI fallback; job retries |
| Loading and empty states | ✅ | Everywhere |
| Crash recovery | ✅ | On restart: stuck jobs re-queued, timers restored |
| Server-side error logging | ✅ | `console.error` with method and URL (ship to a log service when hosted) |

## 14. Privacy and data protection
| Item | Status | Evidence |
|---|---|---|
| Privacy notice | ✅ | New `/privacy` page (have it reviewed before real customers use it) |
| Terms and conditions | ❌ | Needed before commercial use |
| Cookie consent | ➖ | No cookies, no trackers |
| Data minimisation, purpose explained, access restricted | ✅ | Only work data; AI use explained; RBAC |
| Retention periods | ✅ | Privacy page |
| Account / data deletion | 🟡 | Admin can deactivate users; full org data export/delete is manual (future feature) |
| Local law (Pakistan PECA / draft PDPB) | 🟡 | To review with the supervisor |

## 15. Testing and QA
| Type | Status | Where |
|---|---|---|
| Unit (white-box) | ✅ | `whitebox.dsa.test.ts`, `whitebox.rules.test.ts` (35 tests) |
| Integration / API (black-box) | ✅ | `blackbox.api.test.ts` (33 tests) |
| End-to-end scenario (grey-box) | ✅ | `greybox.scenario.test.ts` (11 tests) |
| Security testing | ✅ | Auth, RBAC, tenant isolation, injection, headers, CORS, rate limit, session revocation |
| Regression | ✅ | `npm test` on every change (put it in CI) |
| Coverage | ✅ | `npm run test:coverage` |
| Penetration (OWASP ZAP), load (k6), Lighthouse, WAVE, usability (SUS) | ❌/🟡 | Planned in TEST_PLAN §5; manual |

## 16. Deployment and hosting
🟡 **Ready to deploy, not yet deployed.** Done: `npm run build` (the server serves the built app), production mode with HSTS, prod secret guard, env-based config, Atlas support via `MONGO_URI`. To do at deploy time: hosting (Render/Railway/VPS), domain + TLS, `JWT_SECRET`, `CORS_ORIGIN`, Atlas with backups, and object storage for uploads (local disk is not durable on most hosts).

## 17. Monitoring and maintenance
❌ **Not set up yet (needs hosting).** Recommended: UptimeRobot on `/api/health`, Atlas monitoring, Dependabot or a monthly `npm audit`, and a review of the audit log for unusual logins.

## 18. AI and code-quality checks
| Item | Status | Evidence |
|---|---|---|
| No duplication, reusable components, clear responsibilities | ✅ | Shared `ui.tsx`, `TaskDrawer`, engine handler classes |
| Consistent naming; no unused or broken imports | ✅ | `tsc` strict on server and client |
| No hard-coded credentials | ✅ | Demo password exists only in the seed, for the demo org |
| No fake functionality or fabricated success | 🟡 | In-app notifications are real. **Email is simulated**: stored and printed to the server console, stated in the README and in `lib/notify.ts`, and the UI never claims an email was delivered. STT/OCR are shown as "disabled" in People & roles when no key is set. Add an SMTP adapter before real use |
| Security logic on the server, not the client | ✅ | UI hides; server enforces |
| Documentation | ✅ | README, ARCHITECTURE, TEST_PLAN, this checklist |
| Lint in CI | ❌ | See §1 |

## 19. Manual checks still to do (≈ 1 hour, before the demo)
1. `npm run dev`, open http://localhost:5173 in **Chrome DevTools → Console**: confirm no red errors on every page, especially Workflows → Edit (canvas) and Reports (charts) under the CSP.
2. DevTools device toolbar: iPhone SE, iPad, 1366×768 (portrait and landscape). Check the sidebar, Kanban, Approvals and Document verify.
3. Lighthouse (Performance, Accessibility, Best practices) on Dashboard and Projects; record the scores in the report.
4. WAVE or axe on Login, Dashboard and Approvals.
5. Keyboard only: log in, open a meeting, confirm it, approve a request.
6. Real phone: upload an audio file from the mobile browser.
7. Optional: OWASP ZAP baseline scan against `http://localhost:4000`.

## Summary
| | Count (approx.) |
|---|---|
| ✅ Pass | majority, including **every release-blocking multi-tenancy and access-control item** |
| 🟡 Partial | deployment-dependent items (HTTPS, backups, CDN), manual device/browser checks, transactions |
| ❌ Open | CI + lint, MFA, self-service password reset, terms of service, API versioning, load testing, monitoring |
| ➖ N/A | SEO/marketing, cookies/consent, SQL-specific items, sockets, content images |

None of the open items block an FYP demo. CI + lint and self-service password reset are the most valuable next steps.
