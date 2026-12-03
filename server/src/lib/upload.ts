import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { config } from '../config.js';

const AUDIO = /\.(mp3|wav|m4a|ogg|webm|mp4|mpeg|mpga|flac)$/i;
const DOCS = /\.(pdf|png|jpe?g|webp|gif|txt)$/i;

function storage() {
  return multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(config.uploadDir, req.auth.orgId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    // random file names: never trust client file names on disk
    filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  });
}

export const audioUpload = multer({
  storage: storage(),
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, AUDIO.test(file.originalname) || /\.txt$/i.test(file.originalname)),
});

export const docUpload = multer({
  storage: storage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, DOCS.test(file.originalname)),
});

export function mimeFor(name: string, fallback: string) {
  const ext = path.extname(name).toLowerCase();
  const map: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.txt': 'text/plain',
  };
  return map[ext] || fallback;
}
