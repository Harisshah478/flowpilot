import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { config } from '../config.js';
import {
  extractDocumentRules,
  extractMeetingRules,
  type DocumentExtraction,
  type MeetingExtraction,
  type Person,
} from './rules.js';

let client: Anthropic | null = null;
const claude = () => (client ??= new Anthropic({ apiKey: config.anthropicKey }));

export const aiStatus = () => ({
  llm: config.anthropicKey ? `claude (${config.anthropicModel})` : 'rule-based fallback',
  stt: config.sttKey ? `whisper-compatible (${config.sttModel})` : 'disabled (paste or upload a transcript)',
  ocr: config.anthropicKey ? 'claude vision' : 'text-layer PDFs and .txt only',
});

// ---------------- Speech to text ----------------

export interface Transcript {
  text: string;
  language?: string;
  segments: { start: number; end: number; text: string }[];
}

/** OpenAI-compatible /audio/transcriptions (works with Groq or OpenAI Whisper). */
/** Hindi (Devanagari) script: Whisper often labels spoken Urdu as Hindi and writes it this way. */
export const DEVANAGARI = /[ऀ-ॿ]/;

/**
 * Whisper copies the writing style of its prompt, so an example in Roman Urdu + English
 * (with the attendees' names) keeps the transcript in Latin script and spells names right.
 */
export function sttPrompt(names: string[] = []) {
  const who = names.length ? `Attendees: ${names.join(', ')}. ` : '';
  return `${who}Assalam o alaikum. Ali, please quotation Friday tak bhej dena. Ji theek hai, main kar dunga. Budget approve ho gaya hai.`;
}

async function whisper(filePath: string, prompt: string, language?: string) {
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(filePath)]), path.basename(filePath));
  form.append('model', config.sttModel);
  form.append('response_format', 'verbose_json');
  if (prompt) form.append('prompt', prompt);
  if (language) form.append('language', language);
  const res = await fetch(`${config.sttBaseUrl.replace(/\/$/, '')}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.sttKey}` },
    body: form,
  });
  if (!res.ok) throw new Error(`Transcription failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as any;
}

/** Any non-Latin script Whisper may answer in for Urdu speech: Devanagari, or Arabic/Urdu. */
export const NON_LATIN = /[ऀ-ॿ؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;

/**
 * Converts a transcript to Roman Urdu letter by letter in meaning, WITHOUT translating:
 * English words stay English, Urdu words are written in Latin letters. Uses an
 * OpenAI-compatible chat endpoint (the same Groq key as speech-to-text).
 */
export async function romanize(lines: string[], names: string[] = []): Promise<string[] | null> {
  const numbered = lines.map((l, i) => `${i + 1}| ${l}`).join('\n');
  const res = await fetch(`${config.sttBaseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.sttKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.romanizeModel,
      temperature: 0,
      messages: [
        {
          role: 'system',
          content:
            'You transliterate meeting transcripts written in Hindi (Devanagari) or Urdu script into Roman Urdu (Latin letters), the way Pakistanis type Urdu on WhatsApp. ' +
            'Rules: 1) NEVER translate. Change only the alphabet. 2) Words that were spoken in English must be written in normal English spelling (हेलो -> Hello, डाटाबेस -> database, मीटिंग -> meeting, फ्राइडे -> Friday). ' +
            '3) Urdu/Hindi words use common, simple WhatsApp spellings (मेरा नाम -> mera naam, कर देना -> kar dena, होता -> hota, है -> hai, हैं -> hain, शाह -> Shah). 4) Keep numbers, punctuation and the line numbers "N|" exactly. ' +
            '6) If a word sounds like one of the people listed below, write that person\'s name exactly as listed (हारी शाह -> Haris Shah). ' +
            '5) Output only the numbered lines, nothing else.' +
            (names.length ? ` People in this meeting (use these spellings): ${names.join(', ')}.` : ''),
        },
        { role: 'user', content: numbered },
      ],
    }),
  });
  if (!res.ok) {
    console.warn(`[stt] romanize failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return null;
  }
  const data: any = await res.json();
  const out = String(data.choices?.[0]?.message?.content || '');
  const map = new Map<number, string>();
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s*(\d+)\s*\|\s?(.*)$/);
    if (m) map.set(Number(m[1]), m[2].trim());
  }
  if (map.size !== lines.length) return null;
  const result = lines.map((_, i) => map.get(i + 1) ?? '');
  return result.some((l) => NON_LATIN.test(l)) ? null : result;
}

export async function transcribe(filePath: string, names: string[] = []): Promise<Transcript> {
  if (!config.sttKey) {
    throw new Error('No speech-to-text key configured. Set STT_API_KEY, or paste the transcript instead.');
  }
  const prompt = sttPrompt(names);
  let data = await whisper(filePath, prompt, config.sttLanguage || undefined);
  let language: string | undefined = data.language;
  if (!config.sttLanguage && NON_LATIN.test(String(data.text))) {
    // Urdu speech. Whisper's Urdu mode tends to translate English words ("Hello" -> "marhaba");
    // its Hindi mode writes what was actually said, so take that and only change the alphabet.
    // only the names as a hint: a full Roman-letter example makes Hindi mode skip words
    data = await whisper(filePath, names.length ? `${names.join(', ')}.` : '', 'hi');
    language = 'Urdu (Roman)';
    const segs: any[] = data.segments || [];
    const lines = segs.length ? segs.map((s) => String(s.text).trim()) : [String(data.text).trim()];
    const roman = await romanize(lines, names);
    if (roman) {
      const segments = segs.map((s, i) => ({ start: s.start, end: s.end, text: roman[i] }));
      return { text: roman.join(' '), language, segments };
    }
    console.warn('[stt] could not convert to Roman Urdu; keeping the original script');
  }
  const segments = (data.segments || []).map((s: any) => ({ start: s.start, end: s.end, text: String(s.text).trim() }));
  return { text: data.text, language, segments };
}

// ---------------- Meeting extraction ----------------

const MeetingSchema = z.object({
  summary: z.string(),
  decisions: z.array(z.object({ text: z.string(), confidence: z.number(), sourceQuote: z.string() })),
  actionItems: z.array(
    z.object({
      text: z.string(),
      ownerName: z.string().nullable(),
      dueDate: z.string().nullable(),
      confidence: z.number(),
      uncertain: z.boolean(),
      sourceQuote: z.string(),
    }),
  ),
  openQuestions: z.array(z.string()),
});

export async function extractMeeting(
  transcript: string,
  people: Person[],
  meetingDate: Date,
): Promise<MeetingExtraction & { provider: string }> {
  if (!config.anthropicKey) return { ...extractMeetingRules(transcript, people, meetingDate), provider: 'rules' };
  try {
    const res = await claude().messages.parse({
      model: config.anthropicModel,
      max_tokens: 16000,
      system:
        'You turn business meeting transcripts into reviewable records for a project tool used by Pakistani SMEs. ' +
        'Transcripts may be English, Urdu, Roman Urdu, or code-mixed. Write every output field in English. ' +
        'Only include decisions and action items that are actually stated; never invent owners or dates. ' +
        'If the owner or deadline is not clearly stated, set it to null and mark uncertain=true. ' +
        'Resolve relative dates ("Friday", "kal", "next week") against the meeting date and output YYYY-MM-DD. ' +
        'ownerName must be one of the attendee names exactly as given, or null. ' +
        'confidence is 0-1. sourceQuote is the shortest verbatim transcript span supporting the item.',
      messages: [
        {
          role: 'user',
          content:
            `Meeting date: ${meetingDate.toISOString().slice(0, 10)}\n` +
            `Attendees: ${people.map((p) => p.name).join(', ') || 'unknown'}\n\n` +
            `<transcript>\n${transcript}\n</transcript>\n\n` +
            'Produce a 3-6 sentence summary, the decisions, the action items, and any open questions.',
        },
      ],
      output_config: { format: zodOutputFormat(MeetingSchema) },
    });
    if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error(`Model returned ${res.stop_reason}`);
    const out = res.parsed_output;
    const byName = new Map(people.map((p) => [p.name.toLowerCase(), p.id]));
    return {
      summary: out.summary,
      decisions: out.decisions,
      openQuestions: out.openQuestions,
      actionItems: out.actionItems.map((a) => ({
        text: a.text,
        ownerName: a.ownerName ?? undefined,
        ownerUserId: a.ownerName ? byName.get(a.ownerName.toLowerCase()) : undefined,
        dueDate: a.dueDate ?? undefined,
        confidence: a.confidence,
        uncertain: a.uncertain || !a.ownerName || !a.dueDate,
        sourceQuote: a.sourceQuote,
      })),
      provider: `claude:${config.anthropicModel}`,
    };
  } catch (err) {
    console.warn('[ai] meeting extraction fell back to rules:', (err as Error).message);
    return { ...extractMeetingRules(transcript, people, meetingDate), provider: 'rules (ai failed)' };
  }
}

// ---------------- Document extraction ----------------

const DocSchema = z.object({
  docType: z.enum(['quotation', 'invoice', 'purchase_request', 'receipt', 'report', 'unknown']),
  supplierName: z.string().nullable(),
  documentNumber: z.string().nullable(),
  documentDate: z.string().nullable(),
  validUntil: z.string().nullable(),
  currency: z.string().nullable(),
  subtotal: z.number().nullable(),
  taxAmount: z.number().nullable(),
  totalAmount: z.number().nullable(),
  ntn: z.string().nullable(),
  buyerName: z.string().nullable(),
  lineItems: z.array(
    z.object({ description: z.string(), quantity: z.number().nullable(), unitPrice: z.number().nullable(), amount: z.number().nullable() }),
  ),
  fieldConfidence: z.object({
    supplierName: z.number(),
    documentNumber: z.number(),
    documentDate: z.number(),
    totalAmount: z.number(),
    lineItems: z.number(),
  }),
});

const nn = <T>(v: T | null) => (v === null ? undefined : v);

export async function extractDocument(input: {
  text?: string;
  filePath: string;
  mimeType: string;
}): Promise<DocumentExtraction & { provider: string }> {
  const canRules = !!input.text && input.text.trim().length > 20;
  if (!config.anthropicKey) {
    if (!canRules) throw new Error('No text layer found. Configure ANTHROPIC_API_KEY for OCR of scanned images, or enter the fields manually.');
    return { ...extractDocumentRules(input.text!), provider: 'rules' };
  }
  try {
    const content: Anthropic.ContentBlockParam[] = [];
    const data = fs.readFileSync(input.filePath).toString('base64');
    if (input.mimeType === 'application/pdf') {
      content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } });
    } else if (/^image\/(png|jpeg|gif|webp)$/.test(input.mimeType)) {
      content.push({ type: 'image', source: { type: 'base64', media_type: input.mimeType as 'image/png', data } });
    } else {
      content.push({ type: 'text', text: `<document>\n${input.text ?? ''}\n</document>` });
    }
    content.push({
      type: 'text',
      text:
        'Extract the fields of this business document (may be English or Urdu, often from Pakistan). ' +
        'Dates as YYYY-MM-DD. Amounts as plain numbers without separators. Currency as ISO code (PKR for Rs). ' +
        'Use null for anything not present; never guess. fieldConfidence values are 0-1.',
    });
    const res = await claude().messages.parse({
      model: config.anthropicModel,
      max_tokens: 16000,
      messages: [{ role: 'user', content }],
      output_config: { format: zodOutputFormat(DocSchema) },
    });
    if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error(`Model returned ${res.stop_reason}`);
    const o = res.parsed_output;
    return {
      docType: o.docType,
      fields: {
        supplierName: nn(o.supplierName),
        documentNumber: nn(o.documentNumber),
        documentDate: nn(o.documentDate),
        validUntil: nn(o.validUntil),
        currency: nn(o.currency),
        subtotal: nn(o.subtotal),
        taxAmount: nn(o.taxAmount),
        totalAmount: nn(o.totalAmount),
        ntn: nn(o.ntn),
        buyerName: nn(o.buyerName),
        lineItems: o.lineItems.map((l) => ({
          description: l.description,
          quantity: nn(l.quantity),
          unitPrice: nn(l.unitPrice),
          amount: nn(l.amount),
        })),
      },
      fieldConfidence: o.fieldConfidence,
      provider: `claude:${config.anthropicModel}`,
    };
  } catch (err) {
    if (!canRules) throw err;
    console.warn('[ai] document extraction fell back to rules:', (err as Error).message);
    return { ...extractDocumentRules(input.text!), provider: 'rules (ai failed)' };
  }
}
