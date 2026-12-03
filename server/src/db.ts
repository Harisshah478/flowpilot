import fs from 'node:fs';
import mongoose from 'mongoose';
import { config } from './config.js';

let memoryServer: { stop: () => Promise<boolean> } | null = null;

/**
 * Connects to MONGO_URI if set (e.g. MongoDB Atlas); otherwise starts an embedded
 * MongoDB whose data lives in server/data so it survives restarts (no install needed).
 */
export async function connectDb(opts: { ephemeral?: boolean } = {}) {
  let uri = config.mongoUri;
  if (!uri) {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const instance: Record<string, unknown> = {};
    if (!opts.ephemeral) {
      fs.mkdirSync(config.dataDir, { recursive: true });
      instance.dbPath = config.dataDir;
      instance.storageEngine = 'wiredTiger';
      instance.port = 27027;
    }
    try {
      const server = await MongoMemoryServer.create({ instance });
      memoryServer = server;
      uri = server.getUri('flowpilot');
    } catch (err) {
      // If FlowPilot was closed abruptly, its embedded database can still be running and
      // holding the data folder. Reuse that database instead of failing to start.
      if (opts.ephemeral || !/DBPathInUse|lock file/i.test(String((err as Error)?.message))) throw err;
      uri = 'mongodb://127.0.0.1:27027/flowpilot';
      console.warn('[db] The data folder is already in use by a running FlowPilot database - connecting to it on port 27027.');
    }
  }
  await mongoose.connect(uri);
  // build every declared index, including the compound ones declared after the models
  await Promise.all(Object.values(mongoose.models).map((m) => m.createIndexes()));
  return uri.replace(/\/\/[^@]+@/, '//***@');
}

export async function disconnectDb() {
  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop();
}
