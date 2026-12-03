import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../db.js';
import { createApp } from '../app.js';
import { seedDemo, DEMO_PASSWORD } from '../seed.js';
import { queue } from '../jobs/index.js';

/** Boots an isolated in-memory database + API on a random port for one test file. */
export async function startTestServer() {
  process.env.MONGO_URI = '';
  const dbg = (m: string) => process.env.TEST_DEBUG && console.error('[helper]', m);
  dbg('connecting');
  await connectDb({ ephemeral: true });
  dbg('connected');
  const demo = await seedDemo();
  dbg('seeded');
  const server: Server = await new Promise((resolve) => {
    const s = createApp().listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  async function call(method: string, path: string, token?: string, body?: unknown) {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload: any;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + path, { method, headers, body: payload });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  }

  async function login(local: string, domain = 'flowpilot.demo') {
    const r = await call('POST', '/auth/login', undefined, { email: `${local}@${domain}`, password: DEMO_PASSWORD });
    if (r.status !== 200) throw new Error(`login failed for ${local}: ${JSON.stringify(r.body)}`);
    return r.body.token as string;
  }

  async function stop() {
    await queue.idle();
    await new Promise((r) => server.close(r));
    await mongoose.connection.dropDatabase().catch(() => {});
    await disconnectDb();
  }

  return { call, login, stop, demo, base };
}

export const waitFor = async (fn: () => Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('waitFor timed out');
};
