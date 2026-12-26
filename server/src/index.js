import { config } from './config.js';
import { connectDb, closeDb } from './db.js';
import { createApp } from './app.js';
import { pubsub } from './services/pubsub.js';
import { seedDefaults } from './seed.js';
import { startDemoSimulator } from './services/simulator.js';

async function main() {
  await connectDb();
  const pubsubStatus = await pubsub.init();
  await seedDefaults();

  const { httpServer, wsHub } = createApp();
  const simulator = startDemoSimulator();

  await new Promise((resolve) => {
    httpServer.listen(config.port, resolve);
  });

  console.log(
    `[krikbuzz] ${config.instanceId} listening on http://localhost:${config.port} (pubsub=${pubsubStatus.mode}, simulator=${config.enableSimulator})`
  );

  const shutdown = async () => {
    console.log(`[krikbuzz] Shutting down ${config.instanceId}...`);
    simulator.stop();
    await wsHub.close();
    await new Promise((resolve) => httpServer.close(resolve));
    await pubsub.close();
    await closeDb();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[krikbuzz] Fatal startup error:', err);
  process.exit(1);
});
