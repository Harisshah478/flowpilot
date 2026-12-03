/**
 * Rule-based extraction used when no AI provider key is configured (or the AI call fails).
 * Handles English and Roman-Urdu / code-mixed phrasing. It is deliberately simple and
 * transparent so it can also act as the baseline in the evaluation chapter.
 */

export interface Person {
  id: string;
  name: string;
}

export interface MeetingExtraction {
  summary: string;
  decisions: { text: string; confidence: number; sourceQuote?: string }[];
  actionItems: {
    text: string;
    ownerName?: string;
    ownerUserId?: string;
    dueDate?: string;
    confidence: number;
    uncertain: boolean;
    sourceQuote?: string;
  }[];
  openQuestions: string[];
}

const DECISION_RX =
  /\b(decided|decision|agreed|approved|finali[sz]ed|we will go with|go ahead|final hai|tay hua|tay ho gaya|faisla|manzoor|done deal)\b/i;
const ACTION_RX =
  /\b(will|'ll|need to|needs to|has to|have to|should|must|please|assign(ed)?|responsible|take care|follow up|send|prepare|check|collect|share|arrange|submit|karega|karegi|karenge|karunga|karungi|kar dena|kar do|kar lo|kar dein|bhej|dekh l|zimmedari|le aa|tayyar|kar ke batao|confirm kar)\b/i;
const QUESTION_RX = /\?\s*$|\b(not sure|unclear|pata nahi|confirm nahi|tbd|to be decided)\b/i;

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const URDU_WEEKDAYS: Record<string, number> = { itwar: 0, peer: 1, pir: 1, mangal: 2, budh: 3, jumerat: 4, jumma: 5, juma: 5, hafta: 6 };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);

export function parseDeadline(sentence: string, base: Date): string | undefined {
  const s = sentence.toLowerCase();
  if (/\b(today|aaj)\b/.test(s)) return iso(base);
  if (/\b(tomorrow|kal tak|kal)\b/.test(s)) return iso(addDays(base, 1));
  if (/\b(day after tomorrow|parson)\b/.test(s)) return iso(addDays(base, 2));
  if (/\b(next week|agle hafte|aglay haftay)\b/.test(s)) return iso(addDays(base, 7));
  if (/\b(end of (the )?month|month end|mahine ke aakhir)\b/.test(s)) {
    return iso(new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)));
  }
  const inDays = s.match(/\b(?:in|within)\s+(\d{1,2})\s+days?\b|\b(\d{1,2})\s+din\b/);
  if (inDays) return iso(addDays(base, Number(inDays[1] || inDays[2])));
  const dm = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
  if (dm) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), MONTHS.indexOf(dm[2]), Number(dm[1])));
    return iso(d < addDays(base, -1) ? new Date(Date.UTC(base.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate())) : d);
  }
  const md = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})\b/);
  if (md) return iso(new Date(Date.UTC(base.getUTCFullYear(), MONTHS.indexOf(md[1]), Number(md[2]))));
  const slash = s.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (slash) {
    const y = slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : base.getUTCFullYear();
    return iso(new Date(Date.UTC(y, Number(slash[2]) - 1, Number(slash[1]))));
  }
  const allDays: [string, number][] = [...WEEKDAYS.map((w, i) => [w, i] as [string, number]), ...Object.entries(URDU_WEEKDAYS)];
  for (const [word, idx] of allDays) {
    if (new RegExp(`\\b${word}\\b`).test(s)) {
      let delta = (idx - base.getUTCDay() + 7) % 7;
      if (delta === 0) delta = 7;
      return iso(addDays(base, delta));
    }
  }
  return undefined;
}

function splitSentences(transcript: string) {
  const out: { speaker?: string; text: string }[] = [];
  for (const rawLine of transcript.split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s*/, '').trim();
    if (!line) continue;
    const m = line.match(/^([A-Z][\w .'-]{1,40}?):\s+(.*)$/);
    const speaker = m?.[1];
    const body = m ? m[2] : line;
    for (const part of body.split(/(?<=[.!?])\s+/)) {
      const t = part.trim();
      if (t.length > 2) out.push({ speaker, text: t });
    }
  }
  return out;
}

/** Levenshtein edit distance (dynamic programming, O(a*b) time, O(b) memory). */
export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * True when a transcript word is a (possibly misspelled) name part. Speech-to-text often
 * misspells names ("Bailal" for Bilal, "Sarah" for Sara), so names of 4+ letters allow
 * a small edit distance; the first letter must match and short names must match exactly
 * so ordinary words ("all", "also") are not mistaken for "Ali".
 */
export function nameMatches(word: string, namePart: string): boolean {
  const w = word.toLowerCase();
  const n = namePart.toLowerCase();
  if (w === n) return true;
  if (n.length < 4 || w[0] !== n[0] || Math.abs(w.length - n.length) > 2) return false;
  return editDistance(w, n) <= (n.length <= 5 ? 1 : 2);
}

const NOT_NAMES = new Set(['admin', 'auditor', 'manager', 'team', 'demo']);

export function findPerson(text: string, people: Person[]): Person | undefined {
  const words = [...text.matchAll(/[A-Za-z][A-Za-z'-]*/g)].map((m) => ({ w: m[0].replace(/'s$/i, ''), idx: m.index ?? 0 }));
  let best: { p: Person; idx: number; exact: boolean } | undefined;
  for (const p of people) {
    const parts = p.name.split(/\s+/).filter((x) => x.length > 2 && !NOT_NAMES.has(x.toLowerCase()));
    for (const part of parts) {
      for (const { w, idx } of words) {
        if (!nameMatches(w, part)) continue;
        const exact = w.toLowerCase() === part.toLowerCase();
        // earliest mention wins; at the same position an exact match beats a fuzzy one
        if (!best || idx < best.idx || (idx === best.idx && exact && !best.exact)) best = { p, idx, exact };
        break;
      }
    }
  }
  return best?.p;
}

const STOP = new Set(
  'a an the and or to for of on in at by is are be will would can could should must please okay ok sure i you we he she they it this that them their our your my me us also just then so with as from yes theek hai ji haan acha'.split(' '),
);

function keyTokens(text: string, people: Person[]): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().match(/[a-z0-9]+/g) || []) {
    if (STOP.has(raw)) continue;
    if (people.some((p) => p.name.split(/\s+/).some((part) => nameMatches(raw, part)))) continue;
    out.add(raw.length > 3 ? raw.replace(/(ies)$/, 'y').replace(/s$/, '') : raw);
  }
  return out;
}

type ActionItem = MeetingExtraction['actionItems'][number];

/**
 * Merges action items that describe the same task, e.g. the request ("Ali, please collect
 * quotations by Friday") and the acceptance ("I will collect the quotations by Friday").
 * Two items are the same task when their owners and due dates don't conflict and they
 * share at least 3 key words covering 60%+ of the shorter one (overlap coefficient).
 */
export function mergeDuplicateActions(items: ActionItem[], people: Person[]): ActionItem[] {
  const out: (ActionItem & { tokens: Set<string> })[] = [];
  for (const item of items) {
    const tokens = keyTokens(item.text, people);
    const twin = out.find((o) => {
      if (o.ownerUserId && item.ownerUserId && o.ownerUserId !== item.ownerUserId) return false;
      if (o.dueDate && item.dueDate && o.dueDate !== item.dueDate) return false;
      let shared = 0;
      for (const t of tokens) if (o.tokens.has(t)) shared++;
      return shared >= 3 && shared / Math.max(1, Math.min(tokens.size, o.tokens.size)) >= 0.6;
    });
    if (!twin) {
      out.push({ ...item, tokens });
      continue;
    }
    twin.ownerName ??= item.ownerName;
    twin.ownerUserId ??= item.ownerUserId;
    twin.dueDate ??= item.dueDate;
    for (const t of tokens) twin.tokens.add(t);
    // the task was both asked for and accepted, so we are more sure about it
    twin.confidence = Math.round(Math.min(0.9, Math.max(twin.confidence, item.confidence) + 0.1) * 100) / 100;
    twin.uncertain = !twin.ownerUserId || !twin.dueDate;
    twin.sourceQuote = [twin.sourceQuote, item.sourceQuote].filter(Boolean).join(' / ');
  }
  return out.map(({ tokens: _t, ...rest }) => rest);
}

function cleanAction(text: string) {
  return text
    .replace(/^(ok(ay)?|so|and|acha|theek hai|haan|ji)[,\s]+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.]+$/, '')
    .trim();
}

export function extractMeetingRules(transcript: string, people: Person[], meetingDate: Date): MeetingExtraction {
  const sentences = splitSentences(transcript);
  const decisions: MeetingExtraction['decisions'] = [];
  const actionItems: MeetingExtraction['actionItems'] = [];
  const openQuestions: string[] = [];

  for (const { speaker, text } of sentences) {
    if (DECISION_RX.test(text)) {
      decisions.push({ text: cleanAction(text), confidence: 0.6, sourceQuote: text });
    }
    if (ACTION_RX.test(text) && !/\?\s*$/.test(text)) {
      let owner = findPerson(text, people);
      // "I will / main karunga" -> the speaker owns it
      if (!owner && speaker && /\b(i will|i'll|i can|main|mai|mein)\b/i.test(text)) {
        owner = findPerson(speaker, people);
      }
      const due = parseDeadline(text, meetingDate);
      const uncertain = !owner || !due;
      actionItems.push({
        text: cleanAction(text),
        ownerName: owner?.name,
        ownerUserId: owner?.id,
        dueDate: due,
        confidence: owner && due ? 0.7 : owner || due ? 0.5 : 0.3,
        uncertain,
        sourceQuote: speaker ? `${speaker}: ${text}` : text,
      });
    } else if (QUESTION_RX.test(text)) {
      openQuestions.push(text);
    }
  }

  const merged = mergeDuplicateActions(actionItems, people);
  const topical = sentences.slice(0, 3).map((s) => s.text).join(' ');
  const summary =
    `${topical.slice(0, 400)}${topical.length > 400 ? '...' : ''}\n\n` +
    `Rule-based summary: ${decisions.length} decision(s), ${merged.length} proposed action item(s), ` +
    `${openQuestions.length} open question(s) detected. Review before confirming.`;

  return { summary, decisions, actionItems: merged, openQuestions: openQuestions.slice(0, 10) };
}

// ---------------- Documents ----------------

export interface LineItem {
  description: string;
  quantity?: number;
  unitPrice?: number;
  amount?: number;
}

export interface DocumentFields {
  supplierName?: string;
  documentNumber?: string;
  documentDate?: string;
  currency?: string;
  subtotal?: number;
  taxAmount?: number;
  totalAmount?: number;
  ntn?: string;
  buyerName?: string;
  validUntil?: string;
  lineItems: LineItem[];
}

export interface DocumentExtraction {
  docType: string;
  fields: DocumentFields;
  fieldConfidence: Record<string, number>;
}

const num = (s?: string) => (s ? Number(s.replace(/,/g, '')) : undefined);

export function classifyDocument(text: string) {
  const t = text.toLowerCase();
  if (/purchase (request|requisition)|\bpr\s*(no|#)/.test(t)) return 'purchase_request';
  if (/quotation|\bquote\b|proforma/.test(t)) return 'quotation';
  if (/invoice|sales tax invoice/.test(t)) return 'invoice';
  if (/receipt|cash memo/.test(t)) return 'receipt';
  if (/report/.test(t)) return 'report';
  return 'unknown';
}

function findDate(text: string, labelRx: RegExp) {
  const m = text.match(new RegExp(`${labelRx.source}[\\s:#-]*([0-9]{1,2}[\\/.-][0-9]{1,2}[\\/.-][0-9]{2,4}|[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\\s+[A-Za-z]{3,9},?\\s+[0-9]{4})`, 'i'));
  if (!m) return undefined;
  return normaliseDate(m[1]);
}

export function normaliseDate(s: string): string | undefined {
  const isoM = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoM) return s;
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmy) {
    const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${y}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const long = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})$/);
  if (long) {
    const mi = MONTHS.indexOf(long[2].slice(0, 3).toLowerCase());
    if (mi >= 0) return `${long[3]}-${String(mi + 1).padStart(2, '0')}-${long[1].padStart(2, '0')}`;
  }
  return undefined;
}

export function extractDocumentRules(text: string): DocumentExtraction {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const conf: Record<string, number> = {};
  const f: DocumentFields = { lineItems: [] };

  const supplierLine = text.match(/(?:supplier|vendor|from|seller|company)\s*(?:name)?\s*[:\-]\s*(.+)/i);
  f.supplierName = supplierLine?.[1]?.trim() || lines.find((l) => /[a-z]/i.test(l) && !/quotation|invoice|receipt/i.test(l));
  conf.supplierName = supplierLine ? 0.8 : f.supplierName ? 0.4 : 0;

  const numM = text.match(/(?:invoice|inv|quotation|quote|ref(?:erence)?|bill|pr)\s*(?:no\.?|number|#)\s*[:#\-]?\s*([A-Z0-9][A-Z0-9\-/]{2,})/i);
  f.documentNumber = numM?.[1];
  conf.documentNumber = numM ? 0.8 : 0;

  f.documentDate = findDate(text, /(?:invoice date|quotation date|date)/);
  conf.documentDate = f.documentDate ? 0.75 : 0;
  f.validUntil = findDate(text, /(?:valid until|validity|valid till|expiry)/);

  if (/\b(pkr|rs\.?|rupees)\b/i.test(text)) f.currency = 'PKR';
  else if (/\$|usd/i.test(text)) f.currency = 'USD';
  conf.currency = f.currency ? 0.9 : 0;

  const ntn = text.match(/\b(?:ntn|strn|tax id)\s*(?:no\.?|#)?\s*[:\-]?\s*([0-9][0-9\-]{5,})/i);
  f.ntn = ntn?.[1];

  const buyer = text.match(/(?:bill to|buyer|customer|to)\s*[:\-]\s*(.+)/i);
  f.buyerName = buyer?.[1]?.trim();

  const money = (labelRx: RegExp) => {
    const rx = new RegExp(`${labelRx.source}[^0-9\\n]{0,25}([0-9][0-9,]*(?:\\.[0-9]{1,2})?)`, 'gi');
    let last: string | undefined;
    for (const m of text.matchAll(rx)) last = m[1];
    return num(last);
  };
  f.subtotal = money(/sub\s*-?\s*total/);
  // an optional rate such as "18%" or "(17 %)" may sit between the label and the amount
  f.taxAmount = money(/(?:sales tax|gst|tax|vat)(?!\s*(?:id|no|#|invoice))(?:\s*@?\s*\(?\s*[0-9.]+\s*%\s*\)?)?/);
  f.totalAmount = money(/(?:grand total|total amount|net payable|amount due|total payable|\btotal\b)/);
  conf.totalAmount = f.totalAmount ? 0.75 : 0;

  // "Description  Qty  Unit Price  Amount" style rows
  const rowRx = /^(?:\d+[.)]?\s+)?(.+?)\s+(\d+(?:\.\d+)?)\s*(?:x|pcs|units|nos|@)?\s+([0-9][0-9,]*(?:\.\d+)?)\s+([0-9][0-9,]*(?:\.\d+)?)$/i;
  for (const line of lines) {
    const m = line.replace(/\s*\|\s*/g, '  ').match(rowRx);
    if (m && !/total|tax|qty|quantity/i.test(m[1])) {
      f.lineItems.push({ description: m[1].trim(), quantity: Number(m[2]), unitPrice: num(m[3]), amount: num(m[4]) });
    }
  }
  conf.lineItems = f.lineItems.length ? 0.6 : 0;

  return { docType: classifyDocument(text), fields: f, fieldConfidence: conf };
}

/** Arithmetic and format checks run on every extraction (AI or rules). */
export function validateDocument(f: DocumentFields): string[] {
  const w: string[] = [];
  if (!f.supplierName) w.push('Supplier name missing');
  if (!f.totalAmount) w.push('Total amount missing');
  if (!f.documentDate) w.push('Document date missing');
  const lineSum = f.lineItems.reduce((s, li) => s + (li.amount ?? (li.quantity ?? 0) * (li.unitPrice ?? 0)), 0);
  for (const li of f.lineItems) {
    if (li.quantity && li.unitPrice && li.amount && Math.abs(li.quantity * li.unitPrice - li.amount) > 1) {
      w.push(`Line "${li.description}": ${li.quantity} x ${li.unitPrice} != ${li.amount}`);
    }
  }
  if (lineSum && f.subtotal && Math.abs(lineSum - f.subtotal) > 1) w.push(`Line items sum to ${lineSum} but subtotal is ${f.subtotal}`);
  if (f.subtotal && f.totalAmount && f.taxAmount !== undefined && Math.abs(f.subtotal + (f.taxAmount || 0) - f.totalAmount) > 1) {
    w.push(`Subtotal + tax (${f.subtotal + (f.taxAmount || 0)}) does not equal total ${f.totalAmount}`);
  }
  if (lineSum && !f.subtotal && f.totalAmount && lineSum > f.totalAmount + 1) w.push(`Line items (${lineSum}) exceed total ${f.totalAmount}`);
  if (f.ntn && !/^\d{7}-?\d?$|^\d{13}$/.test(f.ntn.replace(/\s/g, ''))) w.push(`NTN "${f.ntn}" does not match the usual 7-digit (+check digit) format`);
  return w;
}
