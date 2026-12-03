import { config } from './config.js';
import { connectDb } from './db.js';
import { createApp } from './app.js';
import { startBackground } from './jobs/index.js';
import { aiStatus } from './ai/providers.js';
import { Organization } from './models/index.js';
import { seedDemo } from './seed.js';

async function main() {
  const uri = await connectDb();
  console.log(`[db] connected ${uri}`);
  if (!(await Organization.exists({}))) {
    console.log('[seed] empty database - loading demo organization');
    await seedDemo();
  }
  const bg = await startBackground();
  console.log(`[jobs] scheduler every ${config.schedulerIntervalSec}s, recovered ${bg.recovered} job(s), ${bg.timers} timer(s)`);
  console.log('[ai]', aiStatus());
  createApp().listen(config.port, () => console.log(`[api] FlowPilot API on http://localhost:${config.port}`));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
