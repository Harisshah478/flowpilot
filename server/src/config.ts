import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  isProd,
  // comma-separated list of browser origins allowed to call the API (the Vite dev server by default)
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((s) => s.trim()).filter(Boolean),
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || 'flowpilot-dev-secret',
  mongoUri: process.env.MONGO_URI || '',
  dataDir: path.join(SERVER_ROOT, 'data'),
  uploadDir: path.join(SERVER_ROOT, 'uploads'),
  anthropicKey: process.env.ANTHROPIC_API_KEY || '',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  sttKey: process.env.STT_API_KEY || '',
  sttBaseUrl: process.env.STT_BASE_URL || 'https://api.groq.com/openai/v1',
  sttModel: process.env.STT_MODEL || 'whisper-large-v3',
  /** Optional: force a language code (e.g. 'ur' for Urdu script, 'en'). Empty = auto, Roman Urdu/English preferred. */
  sttLanguage: process.env.STT_LANGUAGE || '',
  /** Chat model on the same OpenAI-compatible endpoint, used to write Urdu speech in Roman letters. */
  romanizeModel: process.env.STT_ROMANIZE_MODEL || 'openai/gpt-oss-120b',
  schedulerIntervalSec: Number(process.env.SCHEDULER_INTERVAL_SEC || 30),
};

// Fail fast instead of running production with a guessable signing key.
if (isProd && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
  throw new Error('JWT_SECRET must be set to a random string of at least 32 characters in production');
}
