import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { Department, Organization, User } from '../models/index.js';
import { asyncH, audit, HttpError, oid, rateLimit, RateLimiter, requireAuth, requireRole, signToken, tenant } from '../lib/http.js';
import { aiStatus } from '../ai/providers.js';

export const authRouter = Router();

const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

// Brute-force protection: 10 login attempts per email+IP per 15 minutes, 10 sign-ups per IP per hour.
const loginLimiter = new RateLimiter(10, 15 * 60_000);
const registerLimiter = new RateLimiter(10, 60 * 60_000);
const loginKey = (req: any) => `${req.ip}|${String(req.body?.email || '').toLowerCase()}`;

authRouter.post(
  '/register',
  rateLimit(registerLimiter, (req) => String(req.ip)),
  asyncH(async (req, res) => {
    const body = z
      .object({ organizationName: z.string().min(2), name: z.string().min(2), email: z.string().email(), password })
      .parse(req.body);
    if (await User.exists({ email: body.email.toLowerCase() })) throw new HttpError(409, 'An account with this email already exists');
    const org = await Organization.create({ name: body.organizationName });
    const user = await User.create({ orgId: org._id, name: body.name, email: body.email, passwordHash: await bcrypt.hash(body.password, 10), role: 'admin' });
    const ctx = { userId: String(user._id), orgId: String(org._id), role: user.role as any, name: user.name };
    await audit({ auth: ctx }, 'organization.created', 'Organization', org._id, { name: org.name });
    res.status(201).json({ token: signToken(ctx, user.tokenVersion), user: publicUser(user), organization: org });
  }),
);

authRouter.post(
  '/login',
  rateLimit(loginLimiter, loginKey),
  asyncH(async (req, res) => {
    const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const user = await User.findOne({ email: body.email.toLowerCase() }).select('+passwordHash');
    // same message for unknown email and wrong password (no account enumeration)
    if (!user || !user.active || !(await bcrypt.compare(body.password, user.passwordHash))) throw new HttpError(401, 'Email or password is incorrect');
    loginLimiter.reset(loginKey(req));
    const org = await Organization.findById(user.orgId);
    const ctx = { userId: String(user._id), orgId: String(user.orgId), role: user.role as any, name: user.name };
    await audit({ auth: ctx }, 'user.login', 'User', user._id);
    res.json({ token: signToken(ctx, user.tokenVersion), user: publicUser(user), organization: org });
  }),
);

// Logout invalidates every token issued to this user so far (server-side, not just clearing the browser).
authRouter.post(
  '/logout',
  requireAuth,
  asyncH(async (req, res) => {
    await User.updateOne({ _id: req.auth.userId }, { $inc: { tokenVersion: 1 } });
    await audit(req, 'user.logout', 'User', req.auth.userId);
    res.json({ ok: true });
  }),
);

authRouter.get(
  '/me',
  requireAuth,
  asyncH(async (req, res) => {
    const user = await User.findOne(tenant(req, { _id: req.auth.userId }));
    if (!user) throw new HttpError(401, 'Account no longer exists');
    const org = await Organization.findById(req.auth.orgId);
    res.json({ user: publicUser(user), organization: org, ai: aiStatus() });
  }),
);

export function publicUser(u: any) {
  return { _id: u._id, name: u.name, email: u.email, role: u.role, departmentId: u.departmentId, managerId: u.managerId, active: u.active };
}

// ---------------- Admin: users & departments ----------------
export const adminRouter = Router();
adminRouter.use(requireAuth);

adminRouter.get(
  '/users',
  asyncH(async (req, res) => {
    const users = await User.find(tenant(req)).sort({ name: 1 }).lean();
    res.json(users.map(publicUser));
  }),
);

const userInput = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  role: z.enum(['admin', 'manager', 'employee', 'approver', 'auditor']),
  departmentId: z.string().optional().nullable(),
  managerId: z.string().optional().nullable(),
  password: password.optional(),
  active: z.boolean().optional(),
});

adminRouter.post(
  '/users',
  requireRole('admin'),
  asyncH(async (req, res) => {
    const body = userInput.parse(req.body);
    if (!body.password) throw new HttpError(400, 'Password is required for a new user');
    const user = await User.create({
      orgId: req.auth.orgId,
      name: body.name,
      email: body.email,
      role: body.role,
      departmentId: body.departmentId ? oid(body.departmentId) : undefined,
      managerId: body.managerId ? oid(body.managerId) : undefined,
      passwordHash: await bcrypt.hash(body.password, 10),
    });
    await audit(req, 'user.created', 'User', user._id, { email: user.email, role: user.role });
    res.status(201).json(publicUser(user));
  }),
);

adminRouter.patch(
  '/users/:id',
  requireRole('admin'),
  asyncH(async (req, res) => {
    const body = userInput.partial().parse(req.body);
    const user = await User.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!user) throw new HttpError(404, 'User not found');
    const self = String(user._id) === req.auth.userId;
    if (self && body.role && body.role !== 'admin') throw new HttpError(400, 'You cannot remove your own admin role');
    if (self && body.active === false) throw new HttpError(400, 'You cannot deactivate your own account');
    if (body.managerId && body.managerId === String(user._id)) throw new HttpError(400, 'A person cannot report to themself');
    // deactivation, a new password or a role change ends all of this user's current sessions
    if (body.active === false || body.password || (body.role && body.role !== user.role)) user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    if (body.name) user.name = body.name;
    if (body.email) user.email = body.email;
    if (body.role) user.role = body.role;
    if (body.departmentId !== undefined) user.departmentId = body.departmentId ? oid(body.departmentId) : (undefined as any);
    if (body.managerId !== undefined) user.managerId = body.managerId ? oid(body.managerId) : (undefined as any);
    if (body.active !== undefined) user.active = body.active;
    if (body.password) user.passwordHash = await bcrypt.hash(body.password, 10);
    await user.save();
    await audit(req, 'user.updated', 'User', user._id, { ...body, password: body.password ? '***' : undefined });
    res.json(publicUser(user));
  }),
);

adminRouter.get(
  '/departments',
  asyncH(async (req, res) => {
    res.json(await Department.find(tenant(req)).sort({ name: 1 }).lean());
  }),
);

adminRouter.post(
  '/departments',
  requireRole('admin'),
  asyncH(async (req, res) => {
    const body = z.object({ name: z.string().min(2), headUserId: z.string().optional().nullable() }).parse(req.body);
    const dep = await Department.create({ orgId: req.auth.orgId, name: body.name, headUserId: body.headUserId ? oid(body.headUserId) : undefined });
    await audit(req, 'department.created', 'Department', dep._id, { name: dep.name });
    res.status(201).json(dep);
  }),
);

adminRouter.delete(
  '/departments/:id',
  requireRole('admin'),
  asyncH(async (req, res) => {
    const id = oid(req.params.id);
    if (await User.exists(tenant(req, { departmentId: id }))) throw new HttpError(409, 'Move the people in this department first');
    await Department.deleteOne(tenant(req, { _id: id }));
    await audit(req, 'department.deleted', 'Department', id);
    res.status(204).end();
  }),
);
