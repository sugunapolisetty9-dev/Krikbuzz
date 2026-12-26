import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const WebSocket = require('../server/node_modules/ws');

import { connectDb, closeDb } from '../server/src/db.js';
import { createApp } from '../server/src/app.js';
import { seedDefaults } from '../server/src/seed.js';
import { pubsub } from '../server/src/services/pubsub.js';
import { deliverBall } from '../server/src/services/matchService.js';
import { startDemoSimulator } from '../server/src/services/simulator.js';
import { config } from '../server/src/config.js';
import { startTestMongo } from './testHelper.js';

function waitForMessages(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const collected = [];
    const timer = setTimeout(() => {
      reject(new Error(`WS timeout. Received ${collected.length} messages: ${JSON.stringify(collected.map((m) => m.type))}`));
    }, timeoutMs);

    function onMsg(raw) {
      const parsed = JSON.parse(String(raw));
      collected.push(parsed);
      if (predicate(collected)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(collected);
      }
    }
    ws.on('message', onMsg);
  });
}

describe('WebSocket Hub Realtime Fan-out, Catch-up Replay & Simulator Loop (M3)', () => {
  let mongo;
  let httpServer;
  let wsHub;
  let wsBaseUrl;

  before(async () => {
    mongo = await startTestMongo();
    await connectDb(mongo.uri);
    await pubsub.init('');
    await seedDefaults();

    const created = createApp();
    httpServer = created.httpServer;
    wsHub = created.wsHub;

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });
    const { port } = httpServer.address();
    wsBaseUrl = `ws://127.0.0.1:${port}`;
  });

  after(async () => {
    await wsHub?.close();
    httpServer?.closeAllConnections?.();
    await new Promise((resolve) => httpServer?.close(resolve));
    await pubsub.close();
    await closeDb();
    await mongo?.stop();
  });

  it('M3: Live fan-out delivers ball within 1s and reconnect with ?since=<seq> replays missed balls in strict order before live ones', async () => {
    const clientLive = new WebSocket(`${wsBaseUrl}/ws?matchId=demo`);
    await new Promise((resolve) => clientLive.once('open', resolve));

    const startTime = Date.now();
    const waitFirstTwo = waitForMessages(
      clientLive,
      (msgs) => msgs.filter((m) => m.type === 'ball').length >= 2
    );

    await deliverBall('demo', { runsOffBat: 1 });
    await deliverBall('demo', { runsOffBat: 4 });

    const received = await waitFirstTwo;
    const elapsedMs = Date.now() - startTime;
    assert.ok(elapsedMs < 1000, `Expected <1000ms fan-out, got ${elapsedMs}ms`);

    const ballMsgs = received.filter((m) => m.type === 'ball');
    assert.deepEqual(
      ballMsgs.map((b) => b.seq),
      [1, 2]
    );

    // Client disconnects at seq=1, balls 3 & 4 occur while disconnected,
    // then client reconnects with ?since=1 while ball 5 is also bowled!
    clientLive.close();

    await deliverBall('demo', { runsOffBat: 6 }); // seq 3
    await deliverBall('demo', { runsOffBat: 0 }); // seq 4

    const reconnecting = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=1`);
    await new Promise((resolve) => reconnecting.once('open', resolve));

    const waitCatchupAndLive = waitForMessages(
      reconnecting,
      (msgs) => msgs.filter((m) => m.type === 'ball').length >= 4
    );
    await deliverBall('demo', { runsOffBat: 2 }); // seq 5 live

    const replayed = await waitCatchupAndLive;
    const replayedSeqs = replayed.filter((m) => m.type === 'ball').map((m) => m.seq);
    assert.deepEqual(replayedSeqs, [2, 3, 4, 5]);
    reconnecting.close();
  });

  it('Simulator drives demo match automatically within <= 3 seconds per ball', async () => {
    const origInterval = config.simulatorIntervalMs;
    config.simulatorIntervalMs = 500;

    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo`);
    await new Promise((resolve) => ws.once('open', resolve));

    const waitSimBalls = waitForMessages(
      ws,
      (msgs) => msgs.filter((m) => m.type === 'ball').length >= 2,
      3000
    );

    const sim = startDemoSimulator();
    try {
      const msgs = await waitSimBalls;
      const seqs = msgs.filter((m) => m.type === 'ball').map((m) => m.seq);
      assert.equal(seqs.length, 2);
      assert.ok(seqs[1] > seqs[0]);
    } finally {
      sim.stop();
      config.simulatorIntervalMs = origInterval;
      ws.close();
    }
  });
});
