/**
 * WHITE-BOX tests for the rule-based extractors (the no-API-key fallback and the
 * evaluation baseline) and for the engine's condition evaluator and validator.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyDocument,
  editDistance,
  extractDocumentRules,
  extractMeetingRules,
  findPerson,
  mergeDuplicateActions,
  nameMatches,
  normaliseDate,
  parseDeadline,
  validateDocument,
} from '../ai/rules.js';
import { evaluateCondition, evaluateRule, interpolate } from '../engine/conditions.js';
import { validateWorkflow } from '../engine/validator.js';
import { expenseGraph, procurementGraph } from '../seed.js';
import { SERVER_ROOT } from '../config.js';

const sample = (f: string) => fs.readFileSync(path.join(SERVER_ROOT, 'samples', f), 'utf8');
// Thursday 3 Dec 2026
const BASE = new Date(Date.UTC(2026, 11, 3));

// ---------- deadline parsing: one test per branch ----------
test('parseDeadline: relative English and Roman-Urdu phrases', () => {
  assert.equal(parseDeadline('do it today', BASE), '2026-12-03');
  assert.equal(parseDeadline('send by tomorrow', BASE), '2026-12-04');
  assert.equal(parseDeadline('kal tak bhej do', BASE), '2026-12-04');
  assert.equal(parseDeadline('next week please', BASE), '2026-12-10');
  assert.equal(parseDeadline('agle hafte tak', BASE), '2026-12-10');
  assert.equal(parseDeadline('within 3 days', BASE), '2026-12-06');
  assert.equal(parseDeadline('5 din mein', BASE), '2026-12-08');
  assert.equal(parseDeadline('by end of month', BASE), '2026-12-31');
});

test('parseDeadline: weekday resolves to the NEXT occurrence (same day -> +7)', () => {
  assert.equal(parseDeadline('by Friday', BASE), '2026-12-04');
  assert.equal(parseDeadline('on Wednesday', BASE), '2026-12-09');
  assert.equal(parseDeadline('on Thursday', BASE), '2026-12-10', 'same weekday as today means next week');
  assert.equal(parseDeadline('jumma tak', BASE), '2026-12-04');
});

test('parseDeadline: absolute dates in three formats, and year rollover', () => {
  assert.equal(parseDeadline('floor plan by 15 Dec', BASE), '2026-12-15');
  assert.equal(parseDeadline('by Jan 10', BASE), '2026-01-10');
  assert.equal(parseDeadline('deadline 20/12/2026', BASE), '2026-12-20');
  assert.equal(parseDeadline('by 5 Jan', BASE), '2027-01-05', 'a past day-month rolls into next year');
});

test('parseDeadline: no date -> undefined', () => {
  assert.equal(parseDeadline('we should discuss this', BASE), undefined);
});

test('extractMeetingRules: finds owners, deadlines and decisions in the code-mixed sample', () => {
  const people = [
    { id: '1', name: 'Sara Ahmed' },
    { id: '2', name: 'Ali Raza' },
    { id: '3', name: 'Bilal Khan' },
    { id: '4', name: 'Ayesha Malik' },
    { id: '5', name: 'Usman Tariq' },
  ];
  const r = extractMeetingRules(sample('warehouse-meeting-transcript.txt'), people, BASE);
  const byOwner = (name: string) => r.actionItems.find((a) => a.ownerName === name);
  assert.ok(byOwner('Ali Raza'), 'Ali owns the quotation task');
  assert.equal(byOwner('Ali Raza')!.dueDate, '2026-12-04', 'by Friday');
  assert.equal(byOwner('Bilal Khan')!.dueDate, '2026-12-15', 'by 15 Dec');
  assert.equal(byOwner('Ayesha Malik')!.dueDate, '2026-12-10', 'next week');
  assert.ok(r.decisions.some((d) => /expand/i.test(d.text)), 'expansion decision found');
  assert.ok(r.openQuestions.some((q) => /installation/i.test(q)), 'open question about installation');
});

test('extractMeetingRules: "I will" assigns the speaker; missing owner is flagged uncertain', () => {
  const people = [{ id: '1', name: 'Bilal Khan' }];
  const r = extractMeetingRules('Bilal: I will measure the racks tomorrow.\nSomeone should call the landlord.', people, BASE);
  assert.equal(r.actionItems[0].ownerName, 'Bilal Khan');
  assert.equal(r.actionItems[0].uncertain, false);
  assert.equal(r.actionItems[1].ownerName, undefined);
  assert.equal(r.actionItems[1].uncertain, true);
});

test('extractDocumentRules: reads header fields, totals and line items from a quotation', () => {
  const r = extractDocumentRules(sample('quotation-rackmasters.txt'));
  assert.equal(r.docType, 'quotation');
  assert.equal(r.fields.supplierName, 'RackMasters Pvt Ltd');
  assert.equal(r.fields.documentNumber, 'RM-2026-118');
  assert.equal(r.fields.documentDate, '2026-12-01');
  assert.equal(r.fields.validUntil, '2026-12-31');
  assert.equal(r.fields.currency, 'PKR');
  assert.equal(r.fields.subtotal, 691000);
  assert.equal(r.fields.totalAmount, 815380);
  assert.equal(r.fields.lineItems.length, 3);
  assert.deepEqual(validateDocument(r.fields), [], 'sample arithmetic is consistent');
});

test('extractDocumentRules: "Supplier:" label wins over first line', () => {
  const r = extractDocumentRules(sample('quotation-shelfline.txt'));
  assert.equal(r.fields.supplierName, 'ShelfLine Traders');
  assert.equal(r.fields.totalAmount, 228920);
});

test('classifyDocument: each type branch', () => {
  assert.equal(classifyDocument('PURCHASE REQUISITION form'), 'purchase_request');
  assert.equal(classifyDocument('Proforma quotation'), 'quotation');
  assert.equal(classifyDocument('Sales Tax Invoice'), 'invoice');
  assert.equal(classifyDocument('Cash memo'), 'receipt');
  assert.equal(classifyDocument('Monthly report'), 'report');
  assert.equal(classifyDocument('hello'), 'unknown');
});

test('normaliseDate: dd/mm/yy, ISO, long form, invalid', () => {
  assert.equal(normaliseDate('1/2/26'), '2026-02-01');
  assert.equal(normaliseDate('2026-05-09'), '2026-05-09');
  assert.equal(normaliseDate('7 March, 2026'), '2026-03-07');
  assert.equal(normaliseDate('7 Foo 2026'), undefined);
});

test('validateDocument: catches arithmetic and format errors', () => {
  const w = validateDocument({
    supplierName: 'X',
    documentDate: '2026-01-01',
    subtotal: 1000,
    taxAmount: 180,
    totalAmount: 1200,
    ntn: '12AB',
    lineItems: [{ description: 'A', quantity: 2, unitPrice: 300, amount: 500 }],
  });
  assert.ok(w.some((x) => x.includes('2 x 300')), 'line arithmetic');
  assert.ok(w.some((x) => x.includes('subtotal')), 'line sum vs subtotal');
  assert.ok(w.some((x) => x.includes('does not equal total')), 'subtotal + tax vs total');
  assert.ok(w.some((x) => x.includes('NTN')), 'NTN format');
  assert.deepEqual(validateDocument({ lineItems: [] }), ['Supplier name missing', 'Total amount missing', 'Document date missing']);
});

// ---------- conditions: boundary value analysis around the PKR 500,000 rule ----------
test('evaluateRule: boundary values for "> 500000"', () => {
  const rule = { field: 'document.totalAmount', op: '>' as const, value: 500000 };
  assert.equal(evaluateRule(rule, { document: { totalAmount: 499999 } }), false);
  assert.equal(evaluateRule(rule, { document: { totalAmount: 500000 } }), false, 'exactly at the limit does not need CEO approval');
  assert.equal(evaluateRule(rule, { document: { totalAmount: 500001 } }), true);
  assert.equal(evaluateRule(rule, { document: { totalAmount: '815,380' } }), true, 'numeric strings with separators');
  assert.equal(evaluateRule(rule, { document: {} }), false, 'missing value never passes a numeric comparison');
});

test('evaluateRule: every operator branch', () => {
  const ctx = { a: 5, s: 'Lahore Warehouse', e: '' };
  assert.equal(evaluateRule({ field: 'a', op: '>=', value: 5 }, ctx), true);
  assert.equal(evaluateRule({ field: 'a', op: '<', value: 5 }, ctx), false);
  assert.equal(evaluateRule({ field: 'a', op: '<=', value: 5 }, ctx), true);
  assert.equal(evaluateRule({ field: 'a', op: '==', value: '5' }, ctx), true);
  assert.equal(evaluateRule({ field: 's', op: '==', value: 'lahore warehouse' }, ctx), true, 'case-insensitive string equality');
  assert.equal(evaluateRule({ field: 's', op: '!=', value: 'Karachi' }, ctx), true);
  assert.equal(evaluateRule({ field: 's', op: 'contains', value: 'WARE' }, ctx), true);
  assert.equal(evaluateRule({ field: 'e', op: 'exists' }, ctx), false);
  assert.equal(evaluateRule({ field: 'zzz', op: 'not_exists' }, ctx), true);
});

test('evaluateCondition: all / any combinations and empty spec', () => {
  const rules = [
    { field: 'a', op: '>' as const, value: 1 },
    { field: 'a', op: '>' as const, value: 10 },
  ];
  assert.equal(evaluateCondition({ rules, match: 'all' }, { a: 5 }), false);
  assert.equal(evaluateCondition({ rules, match: 'any' }, { a: 5 }), true);
  assert.equal(evaluateCondition({}, { a: 5 }), false);
});

test('interpolate: fills placeholders and formats numbers', () => {
  assert.equal(interpolate('Pay {{who}} PKR {{amt}}', { who: 'Ali', amt: 1500000 }), 'Pay Ali PKR 1,500,000');
  assert.equal(interpolate('{{missing}}!', {}), '!');
});

// ---------- workflow validator ----------
const ids = { manager: 'm', ceo: 'c', procurement: 'p', warehouse: 'w' };
test('validateWorkflow: both seeded workflows are valid', () => {
  assert.equal(validateWorkflow(procurementGraph(ids)).valid, true);
  assert.equal(validateWorkflow(expenseGraph()).valid, true);
});

test('validateWorkflow: catches structural mistakes', () => {
  const r = validateWorkflow({
    nodes: [
      { id: 's', type: 'start', data: {} },
      { id: 'c', type: 'condition', data: { field: 'x', op: '>', value: 1 } },
      { id: 'a', type: 'action', data: {} },
      { id: 'orphan', type: 'task', data: {} },
    ],
    edges: [
      { source: 's', target: 'c' },
      { source: 'c', target: 'a', label: 'true' },
      { source: 'a', target: 'c' },
    ],
  });
  assert.equal(r.valid, false);
  const all = r.errors.join(' | ');
  assert.match(all, /End node/);
  assert.match(all, /"false" branch/);
  assert.match(all, /cannot be reached/);
  assert.match(all, /needs a title/);
  assert.match(all, /Infinite loop/);
});

test('validateWorkflow: a loop through an approval is allowed (rework loop)', () => {
  const r = validateWorkflow({
    nodes: [
      { id: 's', type: 'start', data: {} },
      { id: 'ap', type: 'approval', data: { approverType: 'role', approverRole: 'manager' } },
      { id: 'fix', type: 'action', data: { action: 'notify' } },
      { id: 'e', type: 'end', data: {} },
    ],
    edges: [
      { source: 's', target: 'ap' },
      { source: 'ap', target: 'e', label: 'approved' },
      { source: 'ap', target: 'fix', label: 'rejected' },
      { source: 'fix', target: 'ap' },
    ],
  });
  assert.equal(r.valid, true, r.errors.join(', '));
});

// ---------- name matching and duplicate merging ----------
const TEAM = [
  { id: 'u1', name: 'Sara Ahmed' },
  { id: 'u2', name: 'Ali Raza' },
  { id: 'u3', name: 'Bilal Khan' },
  { id: 'u4', name: 'Ayesha Malik' },
  { id: 'u5', name: 'Hamza Admin' },
];

test('editDistance: classic cases', () => {
  assert.equal(editDistance('bilal', 'bailal'), 1);
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('', 'abc'), 3);
  assert.equal(editDistance('same', 'same'), 0);
});

test('nameMatches: speech-to-text misspellings match, ordinary words do not (boundaries)', () => {
  assert.equal(nameMatches('Bailal', 'Bilal'), true); // 1 edit, 5 letters
  assert.equal(nameMatches('Sarah', 'Sara'), true); // 1 edit
  assert.equal(nameMatches('Aisha', 'Ayesha'), true); // 2 edits, 6 letters
  assert.equal(nameMatches('all', 'Ali'), false); // short names must be exact
  assert.equal(nameMatches('also', 'Ali'), false);
  assert.equal(nameMatches('Mara', 'Sara'), false); // first letter differs
  assert.equal(nameMatches('Bilbo', 'Bilal'), false); // 2 edits on a 5-letter name
});

test('findPerson: fuzzy match, earliest mention wins, role words are not names', () => {
  assert.equal(findPerson('Bailal, you will prepare the floor plan', TEAM)?.id, 'u3');
  assert.equal(findPerson('Sarah asked Ali to check', TEAM)?.id, 'u1');
  assert.equal(findPerson('the admin will check it', TEAM), undefined);
  assert.equal(findPerson('we will all meet', TEAM), undefined);
});

test('mergeDuplicateActions: request + acceptance become one task; different owners stay separate', () => {
  const base = { confidence: 0.5, uncertain: true };
  const merged = mergeDuplicateActions(
    [
      { ...base, text: 'Ali, please collect three quotations for the new storage racks by Friday', ownerUserId: 'u2', ownerName: 'Ali Raza', dueDate: '2026-12-04', confidence: 0.7 },
      { ...base, text: 'Okay, I will collect the rack quotations and share them by Friday', dueDate: '2026-12-04' },
      { ...base, text: 'Bilal, you will prepare the floor plan for the new section by 15 December', dueDate: '2026-12-15' },
      { ...base, text: 'I will prepare the floor plan by 15 December', ownerUserId: 'u3', ownerName: 'Bilal Khan', dueDate: '2026-12-15' },
      { ...base, text: 'Ayesha will collect the rack quotations by Friday', ownerUserId: 'u4', dueDate: '2026-12-04' },
    ],
    TEAM,
  );
  assert.equal(merged.length, 3);
  assert.equal(merged[0].ownerUserId, 'u2');
  assert.ok(merged[0].confidence > 0.7, 'confirmed twice -> more confident');
  assert.equal(merged[1].ownerUserId, 'u3', 'owner filled in from the acceptance');
  assert.equal(merged[1].uncertain, false);
  assert.equal(merged[2].ownerUserId, 'u4', 'same words but a different owner is a different task');
});
