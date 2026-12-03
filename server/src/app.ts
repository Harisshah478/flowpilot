import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { errorHandler, HttpError, requireAuth } from './lib/http.js';
import { adminRouter, authRouter } from './modules/auth.js';
import { meetingsRouter } from './modules/meetings.js';
import { documentsRouter } from './modules/documents.js';
import { projectsRouter, tasksRouter } from './modules/projects.js';
import { approvalsRouter, instancesRouter, workflowsRouter } from './modules/workflows.js';
import { auditRouter, dashboardRouter, notificationsRouter, traceRouter } from './modules/insights.js';
import { config, SERVER_ROOT } from './config.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // correct client IPs for rate limiting behind a local reverse proxy
  // Only our own web app may call the API from a browser. Same-origin requests (production build) carry no Origin header.
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin)),
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN'); // clickjacking
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    // CSP: scripts only from our origin; inline styles are needed by the canvas library.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; " +
        "font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
    );
    // Private business app: keep it out of search engines.
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true, time: new Date() }));
  app.use('/api/auth', authRouter);

  // Auditors are read-only everywhere (server-side, not just hidden buttons).
  app.use('/api', requireAuth, (req, _res, next) => {
    if (req.auth.role === 'auditor' && req.method !== 'GET' && !req.path.startsWith('/notifications')) {
      return next(new HttpError(403, 'Auditors have read-only access'));
    }
    next();
  });

  app.use('/api/admin', adminRouter);
  app.use('/api/meetings', meetingsRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/projects', projectsRouter);
  app.use('/api/tasks', tasksRouter);
  app.use('/api/workflows', workflowsRouter);
  app.use('/api/instances', instancesRouter);
  app.use('/api/approvals', approvalsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/trace', traceRouter);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  // Serve the built React app in production (npm run build && npm start)
  const clientDist = path.resolve(SERVER_ROOT, '../client/dist');
  if (fs.existsSync(clientDist)) {
    // hashed build assets never change -> cache for a year; index.html is always revalidated
    app.use('/assets', express.static(path.join(clientDist, 'assets'), { immutable: true, maxAge: '365d' }));
    app.use(express.static(clientDist, { index: false, maxAge: 0 }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
