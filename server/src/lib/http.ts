import type { Request, Response, NextFunction, RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { config } from '../config.js';
import { AuditLog, User, type Role } from '../models/index.js';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface AuthCtx {
  userId: string;
  orgId: string;
  role: Role;
  name: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth: AuthCtx;
    }
  }
}

export const asyncH =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<any>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

export function signToken(ctx: AuthCtx, tokenVersion = 0) {
  return jwt.sign({ ...ctx, tv: tokenVersion }, config.jwtSecret, { expiresIn: '7d' });
}

/**
 * Verifies the JWT, then re-reads the user so that deactivation, role changes and
 * logout take effect on the very next request (the token alone is not trusted for that).
 * Tenant (orgId) and role always come from the database, never from the request.
 */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization || '';
  // ?token= is only accepted for GET file downloads opened in a new tab / iframe
  const queryToken = req.method === 'GET' ? (req.query.token as string | undefined) : undefined;
  const token = header.startsWith('Bearer ') ? header.slice(7) : queryToken;
  if (!token) return next(new HttpError(401, 'Not signed in'));
  let payload: AuthCtx & { tv?: number };
  try {
    payload = jwt.verify(token, config.jwtSecret) as AuthCtx & { tv?: number };
  } catch {
    return next(new HttpError(401, 'Session expired, please sign in again'));
  }
  if (!Types.ObjectId.isValid(payload.userId)) return next(new HttpError(401, 'Session expired, please sign in again'));
  User.findById(payload.userId)
    .select('orgId role name active tokenVersion')
    .lean()
    .then((u: any) => {
      if (!u || !u.active || (u.tokenVersion ?? 0) !== (payload.tv ?? 0)) {
        return next(new HttpError(401, 'Your session has ended, please sign in again'));
      }
      req.auth = { userId: String(u._id), orgId: String(u.orgId), role: u.role, name: u.name };
      next();
    })
    .catch(next);
};

/**
 * Sliding-window rate limiter (DSA: per-key queue of timestamps, O(1) amortised).
 * In-memory is enough for one process; swap for Redis when running several replicas.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit: number, private windowMs: number) {}
  /** Returns seconds to wait, or 0 if the call is allowed. */
  hit(key: string, now = Date.now()): number {
    const q = this.hits.get(key) ?? [];
    while (q.length && q[0] <= now - this.windowMs) q.shift();
    if (q.length >= this.limit) {
      this.hits.set(key, q);
      return Math.ceil((q[0] + this.windowMs - now) / 1000);
    }
    q.push(now);
    this.hits.set(key, q);
    if (this.hits.size > 10_000) this.hits.delete(this.hits.keys().next().value as string); // bound memory
    return 0;
  }
  reset(key: string) {
    this.hits.delete(key);
  }
}

export const rateLimit =
  (limiter: RateLimiter, keyOf: (req: Request) => string): RequestHandler =>
  (req, res, next) => {
    const wait = limiter.hit(keyOf(req));
    if (!wait) return next();
    res.setHeader('Retry-After', String(wait));
    next(new HttpError(429, `Too many attempts. Please wait ${Math.ceil(wait / 60)} minute(s) and try again.`));
  };

/** Server-side role check. Admin passes every check. */
export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (req.auth.role === 'admin' || roles.includes(req.auth.role)) return next();
    next(new HttpError(403, `This action requires role: ${roles.join(' or ')}`));
  };

/** Every query is scoped to the caller's organization (tenant isolation). */
export const tenant = (req: Request, extra: Record<string, any> = {}) => ({ orgId: req.auth.orgId, ...extra });

export function oid(id: any, label = 'id'): Types.ObjectId {
  const s = String(id ?? '');
  if (!Types.ObjectId.isValid(s)) throw new HttpError(400, `Invalid ${label}`);
  return new Types.ObjectId(s);
}

export function optOid(id: any, label = 'id') {
  return id ? oid(id, label) : undefined;
}

export async function audit(
  actor: { auth: AuthCtx },
  action: string,
  entityType: string,
  entityId: any,
  details?: any,
) {
  await AuditLog.create({
    orgId: actor.auth.orgId,
    actorId: actor.auth.userId,
    action,
    entityType,
    entityId,
    details,
  });
}

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.name === 'ZodError') {
    const first = err.issues?.[0];
    const where = first?.path?.length ? `${first.path.join('.')}: ` : '';
    return res.status(400).json({ error: first ? `${where}${first.message}` : 'Invalid input', issues: err.issues });
  }
  if (err?.name === 'ValidationError' || err?.name === 'CastError') return res.status(400).json({ error: 'Some fields are invalid' });
  if (err?.code === 11000) return res.status(409).json({ error: 'Already exists' });
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
  if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
  // server-side detail for us, generic message for the user (no stack traces leak)
  console.error(`[error] ${_req.method} ${_req.originalUrl}`, err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
}
