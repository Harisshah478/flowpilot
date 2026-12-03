# FlowPilot: Background Research Report

**Prepared for:** FlowPilot Final Year Project team (2-3 students, 9-12 months)
**Date:** 3 December 2026
**Scope:** Competitor landscape, Urdu/code-mixed speech-to-text, document extraction, workflow engine design, related academic work, risks, phased scope, and evaluation plan.

> **How to read the citations.** Every factual claim has a URL. This research used web search result snippets only. No full pages were opened, so all numbers should be checked against the source before they go into the final thesis. Items marked **[unverified]** could not be confirmed. Items marked **[vendor claim]** come from a company's own marketing. Items marked **[estimate]** are my own calculations, and the assumptions are stated next to them.

---

## 0. Executive summary

1. **The individual features are not new.** Meeting-to-task extraction (ClickUp AI Notetaker, Fathom, Notion, Lark), approval engines (Kissflow, Power Automate, monday.com, Lark Approval) and invoice OCR (Azure, Google, vision LLMs) are all available commercially. One product, **Lark**, already bundles meeting minutes, tasks and a no-code approval module from about $6-12 per user per month.
2. **The real gap is narrower, and you can defend it.** We found no product that combines all three of the following:
   - (a) **Urdu and Urdu-English code-mixed** meeting audio, handled reliably;
   - (b) a **human verification step** before AI output becomes a task or starts a workflow;
   - (c) a **single source-to-completion trace graph** linking meeting → decision → task → document → approval → outcome, aimed at Pakistani SMEs.

   Google Meet's note-taker supports 8 languages and no mixed-language meetings. Microsoft's recap features do not list Urdu. A Fireflies user reports Urdu meetings being transcribed as Hindi. Frame the thesis contribution as **"traceable, human-verified AI execution for Urdu-speaking SMEs"**, not as "first all-in-one platform".
3. **Speech-to-text: benchmark 2-3 APIs, do not train a model.** Run a bake-off on your own 2-3 hours of recordings with **ElevenLabs Scribe v2** (about $0.20/hr), **Gemini** (cheapest, and the best of three systems on a 2026 code-switched Urdu benchmark), and **Groq-hosted Whisper large-v3** (about $0.04-0.11/hr, but weak on code-switching). Whisper-large-v3 reaches WER of about 0.29 on plain Urdu and about 0.53 on code-switched Urdu.
4. **Documents: use a vision LLM with a strict JSON schema, then human review.** A cheap model costs well under $1 per 1,000 pages **[estimate]**. Azure and Google invoice parsers cost about $10 per 1,000 pages. Keep Tesseract only as an offline fallback.
5. **Workflow engine: build a small one yourselves, but do not try to reach full BPMN or Temporal.** A graph JSON definition with immutable published versions, instances pinned to a version, an append-only event log, and BullMQ delayed jobs for timers and escalations is enough. Running instances never migrate to a new version.
6. **Biggest risk: scope.** The proposal lists 8 modules and about 50 features. Cut Gantt, parallel joins, and AI workflow generation until the core loop works end to end.

---

## 1. Competitor landscape

### 1.1 Meeting intelligence tools

- **Otter.ai.** Pro costs about $16.99/user/month billed monthly, or $8.33 billed annually ([Claap](https://www.claap.io/blog/otter-pricing)). In November 2026 Otter announced an expansion to 31 languages ([Unite.AI](https://unite.ai/otter-ai-adds-13-languages-and-previews-automatic-language-switching)). Whether Urdu is included is **[unverified]**.
- **Fireflies.ai.**
  - Claims 100+ transcription languages, and its Multi-Language Mode (beta) covers 60+ ([Fireflies guide](https://guide.fireflies.ai/articles/2973706448-learn-about-fireflies-supported-languages), [multi-language mode](https://guide.fireflies.ai/articles/2585231364-transcribe-fireflies-meetings-in-multiple-languages-with-multi-language-mode-beta)).
  - A public feature request says Urdu meetings "show up notes in Hindi" ([ClickUp feedback board](https://feedback.clickup.com/ai-notetaker/p/ai-notetaker-in-urdu)). This is one user's report, not a test.
- **Fathom.** Free tier available; Premium about $16/user/month billed annually. It extracts action items with assignees and syncs them to Asana. Its language coverage is reported as narrow ([Circleback comparison](https://circleback.ai/compare/fathom-vs-read-ai.md), [tl;dv review](https://tldv.io/blog/fathom-ai-notetaker)). The pricing figures come from competitor sites.
- **tl;dv.** Claims 30-40+ languages; Pro about $25/user/month ([tl;dv](https://tldv.io/ko/blog/free-ai-note-taking/)) **[vendor claim]**.
- **Read.ai.** Produces summaries and action items for Zoom, Meet and Teams; free tier of about 5 meetings per month ([Read.ai](https://www.read.ai/ru/articles/best-fathom-ai-alternatives-for-ai-meeting-assistants-and-note-takers)). Urdu support is **[unverified]**.
- **Microsoft Teams Copilot / intelligent recap.**
  - Multilingual recap translates into 9 languages, and Urdu is not among them ([MC RM481144](https://mc.merill.net/message/RM481144)).
  - Video recap supports 23 languages, again without Urdu ([MC1479506](https://mc.merill.net/message/MC1479506)).
  - Transcript translation into "100+ languages" exists ([Microsoft support](https://support.microsoft.com/en-us/topic/650cb6d2-8a33-40e7-840d-36bb90216aa4)), but whether Urdu is included is **[unverified]**.
- **Google Meet "Take notes for me" (Gemini).** Supports only English, French, German, Italian, Japanese, Korean, Portuguese and Spanish, one language per meeting. Mixed-language meetings are not supported ([Google support](https://support.google.com/meet/answer/14754931)).
- **HappyScribe.** Explicitly markets an Urdu AI notetaker that produces decisions and next steps ([HappyScribe](https://www.happyscribe.com/ai-meeting-notetaker/ur)). This is the closest Urdu meeting competitor. Its accuracy on code-mixed speech is **[unverified]**.

### 1.2 Project management tools

- **ClickUp.**
  - The AI Notetaker turns action items into assigned tasks "as soon as the meeting ends" ([ClickUp](https://clickup.com/features/ai-notetaker)).
  - It covers about 100 languages, but transcribes a whole call in the detected primary language ([ClickUp help](https://help.clickup.com/hc/en-us/articles/28928137493015-Use-AI-Notetaker-to-take-notes-and-record-meetings)). That behaviour is a problem for code-mixed meetings.
  - Paid plans from about $12/user/month ([ClickUp blog](https://clickup.com/blog/ai-tools-for-meeting-notes/)).
- **Notion.** AI Meeting Notes identifies action items and needs the Business or Enterprise plan ([Notion help](https://www.notion.com/help/ai-meeting-notes)).
- **monday.com.** Has an AI "Approvals Agent" on paid plans ([monday.com](https://monday.com/w/ai-templates/ai-agents/approvals-agent)). Invoice extraction appears mainly through Zapier or Make add-ons ([Zapier template](https://zapier.com/templates/details/238dd34758eab41fafd0bada3e1b8717ede31d575d0f287c0ef5b3e342c6e9fe)).
- **Asana and Jira.** We did not research these in depth. Both are strong at tasks and rules but have no native Urdu meeting intelligence **[unverified]**.

### 1.3 Workflow and approval tools

- **Power Automate.**
  - Premium costs $15/user/month and includes AI Builder credits ([Microsoft](https://powerautomate.microsoft.com/pricing)).
  - One analysis estimates the included credits cover about 1,000 invoices ([o365hq](https://o365hq.com/md/blog/power-automate-with-rpa)).
  - A September 2026 article says the bundled ("seeded") credits were removed on 1 November 2026 ([Flowforma](https://www.flowforma.com/blog/power-automate-pricing)) **[unverified with Microsoft]**.
- **Kissflow.** Approval workflows, forms and a drag-and-drop editor ([Capterra](https://www.capterra.com/p/149470/KiSSFLOW/)). Annual contracts only, with no public price ([Rework](https://resources.rework.com/ms/tools/business-process/best-kissflow-alternatives)).
- **Process Street.** Checklist-style processes. Pricing reports conflict, ranging from a startup plan to quote-only ([G2](https://g2.com/compare/kissflow-vs-process-street)).
- **n8n, Zapier and Make.** Integration and automation tools. Human approval in n8n uses a Wait node that resumes on a webhook or form ([n8n community](https://community.n8n.io/t/how-to-add-real-human-approval-to-an-n8n-ai-workflow/303584)). These are not tools for managing tasks.

### 1.4 All-in-one suites (the most important competitors)

- **Lark Suite.**
  - Approval is included in every plan.
  - Pricing: Starter is free for up to 20 users, Basic is $6, and Pro is $12 per user per month.
  - Lark advertises "AI meeting assistance" with action-item tracking linked to Docs and Tasks, but Minutes and AI Meeting Notes are listed as add-ons ([Lark pricing](https://www.larksuite.com/en_us/plans)).
  - This is the closest existing product to the FlowPilot concept. Its Urdu support is **[unverified]**.
- **Zoho One.** Bundles Projects, Creator (which has approvals) and more, at about $37/employee/month in the US ([Capterra](https://www.capterra.com/p/166175/Zoho-One/pricing/)). One third-party calculator estimates about $18 in Pakistan ([ecosire](https://ecosire.com/tools/erp-cost-calculator/zoho)) **[unverified]**.

### 1.5 Pakistani and regional players

- **Uplift AI** (YC S25, raised a $3.5M seed). Builds Urdu, Sindhi and Balochi voice models ([Dawn](https://www.dawn.com/news/1969895/uplift-ai-announces-35m-funding)). Its "Scribe" Urdu speech-to-text API appears in Pipecat's documentation ([Pipecat](https://docs.pipecat.ai/api-reference/server/services/stt/upliftai)). Worth testing as a local speech provider. Pricing is **[unverified]**.
- **MeetSense AI.** Records meetings, converts Urdu speech to Roman Urdu, extracts decisions and action items, and requires human verification ([LinkedIn post](https://pk.linkedin.com/in/itx-afaqahmad)). Very close to FlowPilot's meeting module. It appears to be a student or individual project **[self-reported]**.
- **Myyna** (Karachi). An AI assistant inside WhatsApp business groups ([ProPakistani](https://propakistani.pk/2026/08/04/karachi-startup-launches-ai-assistant-that-works-inside-whatsapp-business-groups/)). Relevant because Pakistani SMEs coordinate heavily on WhatsApp.
- **Name collision.** At least two unrelated products already use the name "FlowPilot" for SME workflows or approvals ([Product Hunt](https://www.producthunt.com/products/flowpilot-3/reviews), [SaaS landing page](https://andromeda.easydnnthemes.com/examples/services-tehnology/saas)). Consider renaming before you publish.

### 1.6 Feature comparison

Legend: **Y** = yes, **P** = partial or add-on, **N** = no, **?** = unverified.

| Product | Meeting → task | Urdu / code-mixed | Document extraction | Approval engine | Source-to-completion trace | SME price (per user/month) |
|---|---|---|---|---|---|---|
| Otter | P (action items) | ? | N | N | N | ~$8-17 |
| Fireflies | P (integrations) | P? (reported as Hindi) | N | N | N | ? |
| Fathom | Y (to Asana) | N (narrow coverage) | N | N | P (link to moment) | ~$16 |
| tl;dv / Read.ai | P | ? | N | N | N | ~$25 / ? |
| Teams Copilot | P | N for recap | P (via Power Automate) | P (Approvals app) | N | Microsoft 365 + Copilot |
| Google Meet Gemini | P ("next steps") | N (8 languages, no mixing) | N | N | N | Workspace tier |
| ClickUp | Y | P (one primary language) | N | P (automations) | P | ~$12 |
| Notion | Y | ? | N | N | P | Business plan |
| monday.com | P | ? | P (third-party) | Y (Approvals Agent) | P | ? |
| Lark | Y (add-on) | ? | ? | Y (included) | P | $0-12 |
| Power Automate | N | N | Y (AI Builder) | Y | P | $15 |
| Kissflow / Process Street | N | N | N | Y | P (audit trail) | quote / ? |
| n8n / Zapier / Make | P (DIY) | Depends on API | P (DIY) | P (Wait/approval steps) | N | Free self-host / tiered |
| HappyScribe | P | Y (Urdu) | N | N | N | ? |
| **FlowPilot (proposed)** | **Y, human-verified** | **Y (core goal)** | **Y, human-verified** | **Y** | **Y (first-class)** | Target: low |

### 1.7 Where FlowPilot's novelty honestly lies

- **Not novel:** the meeting-to-task feature, Kanban boards, approval chains, or invoice OCR on their own.
- **Defensible contributions:**
  1. Meeting extraction tuned and **evaluated on Urdu/English code-mixed SME meetings**, for which public benchmarks barely exist (see Section 2).
  2. A **data model where every task, approval and document carries its provenance**: `meetingId`, transcript span, `documentId`, `workflowInstanceId`. Users can then answer "why does this task exist?" with one click, which is stronger than Fathom's "link to moment".
  3. **Human-in-the-loop gating, measured.** Report how much reviewer correction the AI needs, for example the edit rate on extracted fields.
  4. **Localisation for Pakistani SMEs:** PKR amounts, NTN/STRN fields on invoices, and the FBR context.

---

## 2. Urdu and code-mixed speech-to-text

### 2.1 Evidence on accuracy

- **"WER We Stand" (COLING 2025).**
  - Benchmarks Whisper, MMS and Seamless-M4T on Urdu read speech and on a new conversational dataset.
  - **Whisper-large performed best on conversational speech**, and Seamless-large on read speech ([ACL Anthology](https://aclanthology.org/2025.coling-main.397), [arXiv](https://arxiv.org/abs/2409.11252)).
  - The paper also stresses that Urdu text normalisation is needed for a fair WER.
  - Exact figures were **[not retrieved]**.
- **UrduSpeech (arXiv 2605.17846, 2026).**
  - A 156-hour corpus that includes a **code-switched subset (US-CS)** and a 9-hour gold benchmark corrected by humans.
  - Whisper-large-v3 scored **WER of about 0.289 without code-switching versus about 0.532 with it**. It often transliterated or translated English words into Urdu script.
  - **Gemini 2.5 Pro had the lowest WER** of the three systems tested ([arXiv PDF](https://arxiv.org/pdf/2605.17846), [HF papers](https://huggingface.co/papers/2605.17846)).
  - **This is your most relevant benchmark, and its gold set can serve as an external test set (CC-BY-4.0).**
- **"Script collapse" (2026 preprint).** Some models, mostly Whisper, output fluent text in the wrong script (for example Hindi instead of Urdu) while still receiving a finite WER ([arXiv 2604.08786](https://arxiv.org/html/2604.08786)). Your evaluation should therefore include a script check.
- **ElevenLabs Scribe [vendor claim].** ElevenLabs' Urdu pages give conflicting figures: an older table shows 14.4% WER on FLEURS, and newer pages claim 3.1% ([ElevenLabs FR](https://elevenlabs.io/fr/speech-to-text/urdu), [ElevenLabs EN](https://elevenlabs.io/speech-to-text/urdu)). The older table also lists Whisper large-v3 at 46.6% and Gemini Flash 2 at 12.5% on FLEURS Urdu.
- **Open-source Whisper fine-tunes on Common Voice Urdu.** Reported WER ranges from about 16% to 36%, and the splits are not comparable ([whisper-small-urdu](https://huggingface.co/Fasih779/whisper-small-urdu), [whisper-small-ur](https://huggingface.co/anuragshas/whisper-small-ur), [whisper-tiny-urdu](https://huggingface.co/sharjeel103/whisper-tiny-urdu/raw/main/README.md)). These sets are read speech, not meetings.
- **Older code-switched Urdu work.** One paper covers call-centre Urdu-English ASR with a hybrid HMM/TDNN system ([arXiv 2307.12759](https://arxiv.org/abs/2307.12759)). Code-switching reviews list very few Urdu-English resources ([arXiv 2507.07741](https://arxiv.org/pdf/2507.07741)).

### 2.2 Options and pricing (per hour of audio)

| Option | Urdu | Code-mixed evidence | Price per hour | Notes |
|---|---|---|---|---|
| Groq Whisper large-v3-turbo / large-v3 | Yes | Weak (WER about 0.53 code-switched, for large-v3) | **$0.04 / $0.111** ([Groq](https://console.groq.com/docs/model/whisper-large-v3-turbo), [Groq blog](https://groq.com/whisper-large-v3-turbo-now-available-on-groq-combining-speed-quality-for-speech-recognition/)) | Fast and very cheap; good baseline |
| OpenAI gpt-4o-transcribe / mini | Yes | No public Urdu numbers | About $0.36 / $0.18 (about 0.6 / 0.3 cents per minute) ([Neowin](https://www.neowin.net/news/openai-announces-next-generation-audio-models-to-power-voice-agents/)) | Token-based billing |
| ElevenLabs Scribe v2 | Yes | Vendor claims only | **$0.20** batch ([ElevenLabs pricing](https://elevenlabs.io/pricing/api)) | Diarization; 90+ languages |
| AssemblyAI Universal | Has an Urdu page | None public | About $0.15-0.21 ([AssemblyAI](https://www.assemblyai.com/languages/urdu), [Dupple](https://dupple.com/learn/assemblyai-pricing)) | Diarization is an add-on |
| Google Chirp 3 (Speech v2) | Urdu support **[unverified]** | None | About $0.96 (≈$0.016/min) ([Google](https://cloud.google.com/speech-to-text/pricing/)) | Most expensive; batch discount exists |
| Gemini (as audio LLM) | Yes | **Best in UrduSpeech benchmark** | About $0.03-0.05 for Flash-Lite **[estimate]**: $0.30/M audio tokens × about 115k tokens/hour (32 tokens/s, figure not verified here) ([Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing)) | No guaranteed timestamps or diarization; risk of hallucination on long audio |
| Azure Speech (ur-PK) | Yes (locale exists) | None | **[unverified]**: price not shown in snippet ([Azure](https://azure.microsoft.com/en-us/pricing/details/speech/)) | Diarization included in batch |
| Deepgram | Older Nova-2 shown at 100% WER on FLEURS Urdu in the ElevenLabs table; Nova-3 support **[unverified]** | None | ? | Avoid unless verified |
| Uplift AI Scribe | Urdu-optimised | Unknown | ? | Local Pakistani provider |
| Self-hosted fine-tuned Whisper | Yes | Can fine-tune on US-CS | GPU time | Too heavy for this team |

### 2.3 Recommendation for a student budget

- **Design a provider-agnostic adapter.** A single interface such as `transcribe(audio) → segments[]` lets you change provider without touching the rest of the system.
- **Run a two-week bake-off** on about 2 hours of your own recorded SME-style meetings plus the UrduSpeech code-switched gold slice. Candidates:
  - ElevenLabs Scribe v2;
  - Gemini (Flash or Pro tier);
  - Groq Whisper large-v3 as the baseline;
  - optionally gpt-4o-transcribe and Uplift.
- **Cost of the bake-off:** at these prices, 20 hours of audio costs under about $10 per provider **[estimate]**.
- **Likely winner:** Scribe v2 for timestamps and diarization, or Gemini on raw accuracy. Choose on measured WER/CER, not on marketing.
- **Do not fine-tune** unless every API exceeds a code-mixed WER of about 40% and someone on the team has ML experience.

---

## 3. Document OCR and extraction (quotations and invoices)

### 3.1 Accuracy evidence

- **AIMultiple benchmark.** Tested Claude Sonnet 3.5 against Azure Document Intelligence, AWS Textract and Google Document AI. **The Claude model had the highest overall key-value accuracy**, and accuracy for all tools dropped on low-quality scans ([AIMultiple](https://aimultiple.com/invoice-ocr)). This benchmark uses older models and a small sample.
- **Small HackerNoon test (about 20 invoices).** Gemini reached about 90% field accuracy. Azure handled standard fields but mislabelled tax fields and line items ([HackerNoon](https://hackernoon.com/the-best-ai-models-for-invoice-processing-benchmark-comparisons)).
- **arXiv 2509.04469.** Benchmarks GPT-5, Gemini 2.5 and Gemma 3 on three invoice datasets, comparing direct image input with text-then-parse ([arXiv](https://arxiv.org/html/2509.04469v1)).
- **Overall:** the evidence is thin and inconsistent. **You must run your own field-level test** (Section 6).

### 3.2 Cost comparison (per 1,000 pages)

| Option | Approximate cost | Source / note |
|---|---|---|
| Azure Document Intelligence, prebuilt invoice | About $10 (Read OCR about $1.50) | [Microsoft Q&A](https://learn.microsoft.com/en-us/answers/a/12439288) (community answer) |
| Google Document AI invoice parser | About $10 (billing unit ambiguous) | [Google pricing](https://cloud.google.com/document-ai/pricing), [forum](https://discuss.google.dev/t/document-ai-pricing-for-invoices/147740) |
| Claude Haiku 5.5 vision | **About $0.40 [estimate]**: about 2k input tokens per page image + 0.5k output, at $0.10/$0.50 per million tokens | Anthropic API pricing table (SDK reference cached 2026-11-03, [anthropic.com/pricing](https://www.anthropic.com/pricing)) |
| Claude Sonnet 5.5 vision | **About $9 [estimate]**: same assumptions, at $2/$10 per million tokens | Same |
| Gemini Flash-Lite / Flash | **About $1-3 [estimate]** at $0.30-0.75 per million input tokens | [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing) |
| Tesseract (open source) | Free, but no field extraction and weak on Urdu script and poor scans | Use only for text pre-extraction |

### 3.3 Recommended pipeline

1. Convert the PDF to page images.
2. Send the images to a vision LLM with a **JSON schema** (structured outputs) covering: supplier, NTN/STRN, document number, date, currency, line items, subtotal, sales tax, and total.
3. Run **deterministic validators**:
   - line items sum to the subtotal;
   - subtotal plus tax equals the total;
   - dates are in a valid format;
   - NTN matches the expected pattern.
4. Show fields with confidence scores and validation failures highlighted in a side-by-side review UI.
5. The human corrects and confirms. Store both the AI value and the human value, which gives you your evaluation data for free.

Optionally use Azure prebuilt invoice as a second opinion and flag any field where the two disagree.

### 3.4 FBR digital invoicing context (brief)

- FBR requires sales-tax-registered persons to report invoices in real time through its API, in JSON, via licensed integrators such as PRAL. FBR returns an invoice number and a QR code ([dev.to guide](https://dev.to/tallied/integrating-pakistani-businesses-with-the-fbr-digital-invoicing-api-1glk), [Dawn](https://www.dawn.com/news/1906237), [EDICOM](https://edicomgroup.com/electronic-invoicing/pakistan)).
- Phase dates and SRO numbers conflict between sources (2025 phases; extensions in 2026) **[verify on fbr.gov.pk]**.
- **Implications for FlowPilot:**
  - Supplier invoices may carry FBR invoice numbers and QR codes. Extract them as fields, and decoding the QR is a cheap, high-accuracy win.
  - **Do not** become an FBR integrator. That is out of scope and regulated.

---

## 4. Workflow engine design

### 4.1 How existing engines model the key concepts

| Concept | BPMN engines (Camunda) | n8n | Temporal |
|---|---|---|---|
| Nodes | User, service and script tasks; gateways (XOR, AND); events | Nodes plus a `connections` map in workflow JSON | Code: workflow functions plus activities |
| Approvals | User task; completed through the API | Wait node resumed by webhook or form, or Slack "send and wait" ([n8n docs](https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.slack/approvals.md)) | Workflow waits for a Signal |
| Timers / escalations | Timer boundary event on a task. A **non-interrupting** timer escalates while leaving the task open ([IBM BAW docs](https://www.ibm.com/docs/en/baw/SS8JB4_26.0.x/com.ibm.wbpm.wle.editor.doc/topics/modeling_timer_events.html), [Camunda timers](https://docs.camunda.org/manual/reference/bpmn20/events/timer-events)) | Wait node with time resume; timeout branch | Durable timers lasting minutes to months; adjustable through signals ([Temporal patterns](https://docs.temporal.io/design-patterns)) |
| State / durability | Database-persisted tokens and jobs | Execution records | Event History plus deterministic replay ([Temporal](https://docs.temporal.io/evaluate/understanding-temporal)) |
| Versioning | Deployed versions; running instances stay on their version; migration is limited (for example, adding boundary events blocks migration) ([Camunda forum](https://forum.camunda.io/t/process-instance-migration-with-boundary-events/41725)) | Workflow edits affect new runs | Worker Versioning pins each execution to its starting version |

Classic background: the van der Aalst et al. **workflow control-flow patterns** started as 20 patterns and were revised to 43 ([TU/e](https://research.tue.nl/en/publications/5312cc11-e11d-466a-b9a4-0bee0fd9d25d), [revised view](https://wfm.ec.tuwien.ac.at/node/46)). In the thesis, cite which patterns you support: sequence, exclusive choice, simple merge, parallel split, synchronization, deferred choice for timeouts, and possibly multi-instance approvals.

### 4.2 Recommended minimal design (Node/Express + MongoDB + BullMQ)

**Definition: `workflowVersions`**

- Stores immutable JSON `{nodes:[{id,type,config}], edges:[{from,to,condition?}]}`.
- Publishing validates the graph (one start, all nodes reachable, no dangling edges) and **freezes** that version.
- Edits create a new draft version.

**Node types for the MVP:** `start`, `form`, `condition` (simple expression on instance variables, for example `amount > 500000`), `approval`, `task`, `action` (send notification, update a record), `delay`, `end`.

Postpone `parallel/join` to phase 3. If you do add it, implement the join as a counter of arrived branches on the instance.

**Instance: `workflowInstances`**

- Fields: `{versionId (pinned), status, variables, activeTokens:[nodeId], sourceRefs:{meetingId, documentId, taskId}}`.
- **Never migrate running instances.** This is the same rule Temporal and Camunda follow by default.

**Event log: `workflowEvents`**

- Append-only events such as `NODE_ENTERED`, `APPROVAL_REQUESTED`, `APPROVED`, `TIMER_FIRED`, `ESCALATED`, `FAILED`, and so on.
- This collection doubles as your audit trail and traceability source, and it can be replayed for debugging.

**Executor**

- A single function `advance(instanceId, event)`:
  1. Loads the instance.
  2. Applies the event.
  3. Walks the graph until it reaches a node that must wait (approval, task, form, delay).
  4. Saves the instance with an **optimistic version field** to avoid race conditions.
- Execute steps inside BullMQ jobs, with retries and backoff for `action` nodes.

**Timers, deadlines and escalation**

- When an approval or task starts, schedule a BullMQ **delayed job** (for example "remind at +24h", "escalate at +48h"). BullMQ documents delayed jobs and parent-child flows; the old repeatable-jobs API is replaced by Job Schedulers ([BullMQ flows](https://docs.bullmq.io/guide/flows/), [repeatable](https://docs.bullmq.io/guide/jobs/repeatable)).
- When the job fires, it checks whether the approval is still pending (idempotency), then reassigns or notifies the manager. This is equivalent to a non-interrupting boundary timer.
- Also run a cron "sweeper" every few minutes that re-checks overdue items, in case Redis loses jobs.

**Approvals**

- Approvals collection: `{instanceId, nodeId, level, assignee/role, decision, comment, decidedAt}`.
- Multi-level approval means sequential approval nodes, or one node with `levels[]`.
- Threshold routing is a `condition` node in front of the approval.

**Builder UI:** React Flow, serialising directly to the JSON definition.

**Do not adopt Temporal or Camunda.** Both add heavy infrastructure (a Java or Go cluster) for a 2-3 person team. Reading their concepts, as above, is enough to justify your design choices in the thesis.

---

## 5. Related academic work

1. **Liu et al. (2023), "Meeting Action Item Detection with Regularized Context Modeling."** ICASSP 2023 venue **[unverified]**. AMI has only 381 action items over 101 meetings, too few for deep models; the authors release a Chinese corpus. [arXiv 2303.16763](https://arxiv.org/abs/2303.16763)
2. **Murray & Renals (2008), "Detecting Action Items in Meetings."** Classic supervised approach using prosodic, lexical and structural features. [PDF](https://www.cstr.ed.ac.uk/downloads/publications/2008/murray2008b.pdf)
3. **Golia & Kalita (2023), "Action-Item-Driven Summarization of Long Meeting Transcripts."** [arXiv 2312.17581](https://arxiv.org/abs/2312.17581)
4. **Hu et al. (2023), "MeetingBank: A Benchmark Dataset for Meeting Summarization," ACL 2023.** [ACL Anthology](https://aclanthology.org/2023.acl-long.906)
5. **Zhong et al. (2021), "QMSum: Query-based Multi-domain Meeting Summarization," NAACL 2021.** [arXiv 2104.05938](https://arxiv.org/abs/2104.05938) **[citation from background knowledge, not re-verified in search]**
6. **Xu et al. (2020), "LayoutLM," KDD 2020** ([arXiv 1912.13318](https://arxiv.org/abs/1912.13318)) and **Huang et al. (2022), "LayoutLMv3"** ([arXiv 2204.08387](https://arxiv.org/abs/2204.08387)). **[IDs from background knowledge, not re-verified]**
7. **Kim et al. (2022), "OCR-free Document Understanding Transformer (Donut)," ECCV 2022.** Reports 91.3 on CORD for the released model. [arXiv 2111.15664](https://arxiv.org/abs/2111.15664), [GitHub](https://github.com/clovaai/donut)
8. **Arif et al. (2025), "WER We Stand: Benchmarking Urdu ASR Models," COLING 2025.** [ACL Anthology](https://aclanthology.org/2025.coling-main.397)
9. **UrduSpeech (2026), 156-hour Urdu corpus with a code-switched subset.** [arXiv 2605.17846](https://arxiv.org/pdf/2605.17846)
10. **Radford et al. (2022), "Robust Speech Recognition via Large-Scale Weak Supervision" (Whisper).** [arXiv 2212.04356](https://arxiv.org/abs/2212.04356) **[ID from background knowledge]**
11. **van der Aalst et al. (2003), "Workflow Patterns," Distributed and Parallel Databases**, and **Russell et al. (2006), "Workflow Control-Flow Patterns: A Revised View."** [TU/e](https://research.tue.nl/en/publications/5312cc11-e11d-466a-b9a4-0bee0fd9d25d), [TU Wien](https://wfm.ec.tuwien.ac.at/node/46)
12. **Multi-modal vs text-based LLM invoice parsing (2025).** [arXiv 2509.04469](https://arxiv.org/html/2509.04469v1)

The positioning these papers give you: action-item detection is under-resourced even in English, and Urdu code-switched ASR is an active 2025-2026 research gap. An applied, evaluated system on Urdu SME meetings is therefore a credible FYP contribution.

---

## 6. Risks, phased scope, and evaluation

### 6.1 Key risks and mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Scope explosion (8 modules) | High | Phase plan below; freeze scope after Phase 2 |
| Code-mixed ASR quality is poor (WER over 40%) | Medium-High | Provider bake-off; let users edit the transcript; extract from the edited transcript |
| LLM invents owners or deadlines | Medium | Require an evidence quote (transcript span) for each item; mandatory human confirmation |
| Workflow engine race conditions or lost timers | Medium | Optimistic locking, idempotent jobs, sweeper cron |
| API cost or availability, international card payments from Pakistan | Medium | Use free tiers and credits; keep the adapter so a provider can be swapped |
| Privacy of recordings and invoices | Medium | Tenant isolation tests, signed URLs, retention setting; state that data is sent to third-party AI |
| Name collision ("FlowPilot") | Low-Medium | Check before publishing |
| Little or no real SME data | High | Role-played meetings plus public datasets (UrduSpeech, CORD, SROIE) plus a few real quotations, with consent |

### 6.2 Realistic phased scope (about 10 months)

- **Phase 0 (weeks 1-4).** Bake-offs for ASR and document extraction; build the test sets; design the data model and traceability graph.
- **Phase 1 (months 2-4): MVP.**
  - Authentication, multi-tenant setup and role-based access.
  - Projects, tasks and Kanban (no Gantt).
  - Meeting upload → transcript → extracted items → review → create tasks with a `meetingId` link.
- **Phase 2 (months 4-6).**
  - Document upload → extraction → review UI → validated record.
  - Workflow engine v1: start, form, condition, approval, task, action, delay, end. No parallel nodes.
  - Notifications, reminders and escalations.
- **Phase 3 (months 6-8).**
  - React Flow builder.
  - Versioning, which has a small cost if designed in from the start.
  - Trace view (meeting → task → document → approval).
  - Dashboard.
- **Phase 4 (months 8-10).** Evaluation, user study, thesis writing, and buffer time.
- **Stretch goals:** parallel/join, Gantt, AI workflow generation, task dependencies beyond simple blocking.

### 6.3 Measurable evaluation targets

| Metric | How to measure | Suggested target |
|---|---|---|
| ASR WER / CER | Normalised Urdu text (unify characters, strip diacritics, handle numerals); report the code-mixed subset separately; add a script-correctness check | WER ≤ 30% on monolingual Urdu, ≤ 40% on code-mixed (state as goals, not promises) |
| Action-item precision / recall / F1 | Match predicted to gold items (same commitment, judged by 2 annotators); separately score owner accuracy and deadline accuracy | Precision ≥ 0.80, recall ≥ 0.70 on human-corrected transcripts |
| Decision extraction F1 | Same method as action items | ≥ 0.70 |
| Document field-level F1 / exact match | Per field (supplier, date, number, total, tax); line items matched by row | Header fields ≥ 0.90 exact match on clean scans, ≥ 0.80 on phone photos |
| Human correction rate | Percentage of AI fields or items edited in review | Report it; the trend matters more than the absolute value |
| Workflow correctness | Scripted scenario tests: routing, threshold approval, timer escalation fires, idempotency | 100% of scenario tests pass |
| Tenant isolation | Cross-tenant access attempts on every endpoint | 0 leaks |
| Process efficiency | Time and manual steps for the procurement scenario, with vs without FlowPilot (5-8 participants) | Report the percentage reduction plus SUS score ≥ 68 |

### 6.4 Building small test sets cheaply

- **Meetings.**
  - Script 10-15 role-played SME meetings of 5-10 minutes each, about 2 hours in total. Include procurement, HR and sales topics, a natural Urdu-English mix, and 3-6 planted action items with owners and deadlines per meeting.
  - The scripts give you gold action items for free. Gold transcripts come from manual correction.
  - Add the UrduSpeech code-switched gold slice for external validity.
- **Documents.**
  - Collect 50-100 Pakistani quotations and invoices: anonymised real ones, plus synthetic ones generated from templates with varied layouts, phone photos and scans.
  - Annotate fields in a spreadsheet. Two annotators label 20% of the set to report agreement.
  - Add public receipt sets (CORD, SROIE) as an external benchmark.
- **Workflows.** Write 15-20 scenario test cases as automated integration tests, using fake clocks for timers.

---

## References

**Competitors**
- Otter pricing: https://www.claap.io/blog/otter-pricing ; Otter languages: https://unite.ai/otter-ai-adds-13-languages-and-previews-automatic-language-switching
- Fireflies languages: https://guide.fireflies.ai/articles/2973706448-learn-about-fireflies-supported-languages ; Multi-language mode: https://guide.fireflies.ai/articles/2585231364-transcribe-fireflies-meetings-in-multiple-languages-with-multi-language-mode-beta ; Urdu-as-Hindi report: https://feedback.clickup.com/ai-notetaker/p/ai-notetaker-in-urdu
- Fathom / Read.ai / tl;dv: https://circleback.ai/compare/fathom-vs-read-ai.md ; https://tldv.io/blog/fathom-ai-notetaker ; https://tldv.io/ko/blog/free-ai-note-taking/ ; https://www.read.ai/ru/articles/best-fathom-ai-alternatives-for-ai-meeting-assistants-and-note-takers
- Microsoft Teams recap: https://mc.merill.net/message/RM481144 ; https://mc.merill.net/message/MC1479506 ; https://support.microsoft.com/en-us/topic/650cb6d2-8a33-40e7-840d-36bb90216aa4
- Google Meet take notes: https://support.google.com/meet/answer/14754931
- HappyScribe Urdu: https://www.happyscribe.com/ai-meeting-notetaker/ur
- ClickUp: https://clickup.com/features/ai-notetaker ; https://help.clickup.com/hc/en-us/articles/28928137493015-Use-AI-Notetaker-to-take-notes-and-record-meetings ; https://clickup.com/blog/ai-tools-for-meeting-notes/
- Notion: https://www.notion.com/help/ai-meeting-notes ; monday.com: https://monday.com/w/ai-templates/ai-agents/approvals-agent
- Power Automate: https://powerautomate.microsoft.com/pricing ; https://o365hq.com/md/blog/power-automate-with-rpa ; https://www.flowforma.com/blog/power-automate-pricing
- Kissflow / Process Street: https://www.capterra.com/p/149470/KiSSFLOW/ ; https://g2.com/compare/kissflow-vs-process-street ; https://resources.rework.com/ms/tools/business-process/best-kissflow-alternatives
- Lark: https://www.larksuite.com/en_us/plans ; Zoho One: https://www.capterra.com/p/166175/Zoho-One/pricing/ ; https://ecosire.com/tools/erp-cost-calculator/zoho
- Pakistan: https://www.dawn.com/news/1969895/uplift-ai-announces-35m-funding ; https://docs.pipecat.ai/api-reference/server/services/stt/upliftai ; https://pk.linkedin.com/in/itx-afaqahmad ; https://propakistani.pk/2026/08/04/karachi-startup-launches-ai-assistant-that-works-inside-whatsapp-business-groups/
- Name collision: https://www.producthunt.com/products/flowpilot-3/reviews ; https://andromeda.easydnnthemes.com/examples/services-tehnology/saas

**Speech**
- https://aclanthology.org/2025.coling-main.397 ; https://arxiv.org/abs/2409.11252 ; https://arxiv.org/pdf/2605.17846 ; https://huggingface.co/papers/2605.17846 ; https://arxiv.org/html/2604.08786 ; https://arxiv.org/abs/2307.12759 ; https://arxiv.org/pdf/2507.07741
- ElevenLabs: https://elevenlabs.io/speech-to-text/urdu ; https://elevenlabs.io/fr/speech-to-text/urdu ; https://elevenlabs.io/pricing/api
- Groq: https://console.groq.com/docs/model/whisper-large-v3-turbo ; https://groq.com/whisper-large-v3-turbo-now-available-on-groq-combining-speed-quality-for-speech-recognition/
- OpenAI: https://developers.openai.com/api/docs/models/gpt-4o-transcribe ; https://www.neowin.net/news/openai-announces-next-generation-audio-models-to-power-voice-agents/
- AssemblyAI: https://www.assemblyai.com/languages/urdu ; https://dupple.com/learn/assemblyai-pricing
- Google: https://cloud.google.com/speech-to-text/pricing/ ; https://ai.google.dev/gemini-api/docs/pricing ; Azure: https://azure.microsoft.com/en-us/pricing/details/speech/
- HF fine-tunes: https://huggingface.co/Fasih779/whisper-small-urdu ; https://huggingface.co/anuragshas/whisper-small-ur ; https://huggingface.co/sharjeel103/whisper-tiny-urdu/raw/main/README.md

**Documents**
- https://aimultiple.com/invoice-ocr ; https://hackernoon.com/the-best-ai-models-for-invoice-processing-benchmark-comparisons ; https://arxiv.org/html/2509.04469v1
- https://learn.microsoft.com/en-us/answers/a/12439288 ; https://cloud.google.com/document-ai/pricing ; https://discuss.google.dev/t/document-ai-pricing-for-invoices/147740 ; https://www.anthropic.com/pricing
- FBR: https://dev.to/tallied/integrating-pakistani-businesses-with-the-fbr-digital-invoicing-api-1glk ; https://www.dawn.com/news/1906237 ; https://edicomgroup.com/electronic-invoicing/pakistan

**Workflow**
- https://docs.camunda.org/manual/reference/bpmn20/events/timer-events ; https://www.ibm.com/docs/en/baw/SS8JB4_26.0.x/com.ibm.wbpm.wle.editor.doc/topics/modeling_timer_events.html ; https://forum.camunda.io/t/process-instance-migration-with-boundary-events/41725
- https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.slack/approvals.md ; https://community.n8n.io/t/how-to-add-real-human-approval-to-an-n8n-ai-workflow/303584
- https://docs.temporal.io/evaluate/understanding-temporal ; https://docs.temporal.io/design-patterns
- https://docs.bullmq.io/guide/flows/ ; https://docs.bullmq.io/guide/jobs/repeatable
- https://research.tue.nl/en/publications/5312cc11-e11d-466a-b9a4-0bee0fd9d25d ; https://wfm.ec.tuwien.ac.at/node/46

**Academic**: see the papers listed in Section 5.
