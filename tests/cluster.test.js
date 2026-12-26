import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const WebSocket = require('../server/node_modules/ws');

import { connectDb, closeDb } from '../server/src/db.js';
import { seedDefaults } from '../server/src/seed.js';
import { pubsub } from '../server/src/services/pubsub.js';
import { attachWebSocketHub } from '../server/src/ws/hub.js';
import { deliverBall } from '../server/src/services/matchService.js';
import { startMiniRedisServer, startTestMongo } from './testHelper.js';

describe('G1: Two-instance WebSocket hub scaling over Redis Pub/Sub', () => {
  let mongo;
  let miniRedis;
  let serverA;
  let serverB;
  let hubA;
  let hubB;
  let secondarySubClient;

  before(async () => {
    mongo = await startTestMongo();
    miniRedis = await startMiniRedisServer();

    await connectDb(mongo.uri);
    const mode = await pubsub.init(miniRedis.url);
    assert.equal(mode.mode, 'redis');
    await seedDefaults();

    serverA = http.createServer();
    hubA = attachWebSocketHub(serverA);
    await new Promise((r) => serverA.listen(0, '127.0.0.1', r));

    // Simulate a second API instance subscribing to the exact same Redis Pub/Sub server
    const Redis = require('../server/node_modules/ioredis');
    secondarySubClient = new Redis(miniRedis.url);
    const secondaryHandlers = new Map();

    secondarySubClient.on('pmessage', (_pat, channel, raw) => {
      if (!channel.startsWith('krikbuzz:match:')) return;
      const matchId = channel.slice('krikbuzz:match:'.length);
      const listeners = secondaryHandlers.get(matchId);
      if (listeners) {
        const parsed = JSON.parse(raw);
        for (const fn of listeners) fn(parsed);
      }
    });
    await secondarySubClient.psubscribe('krikbuzz:match:*');

    // Second WS server hooked directly to secondary Redis subscriber (simulating Instance B)
    const { WebSocketServer } = require('../server/node_modules/ws');
    serverB = http.createServer();
    const wssB = new WebSocketServer({ server: serverB, path: '/ws' });
    wssB.on('connection', (ws, req) => {
      const url = new URL(req.url, 'http://localhost');
      const matchId = url.searchParams.get('matchId') || 'demo';
      if (!secondaryHandlers.has(matchId)) secondaryHandlers.set(matchId, new Set());
      const handler = (ev) => {
        if (ws.readyState === 1) ws.send(JSON.stringify(ev));
      };
      secondaryHandlers.get(matchId).add(handler);
      ws.on('close', () => secondaryHandlers.get(matchId)?.delete(handler));
    });
    hubB = { close: () => new Promise((r) => wssB.close(r)) };

    await new Promise((r) => serverB.listen(0, '127.0.0.1', r));
  });

  after(async () => {
    await hubA?.close();
    await hubB?.close();
    serverA?.closeAllConnections?.();
    serverB?.closeAllConnections?.();
    await new Promise((r) => serverA?.close(r));
    await new Promise((r) => serverB?.close(r));
    secondarySubClient?.disconnect();
    await pubsub.close();
    await closeDb();
    await miniRedis?.stop();
    await mongo?.stop();
  });

  it('G1: Ball published on Instance A reaches WebSocket client connected to Instance B via Redis Pub/Sub', async () => {
    const portA = serverA.address().port;
    const portB = serverB.address().port;

    const wsA = new WebSocket(`ws://127.0.0.1:${portA}/ws?matchId=demo`);
    const wsB = new WebSocket(`ws://127.0.0.1:${portB}/ws?matchId=demo`);

    await Promise.all([
      new Promise((r) => wsA.once('open', r)),
      new Promise((r) => wsB.once('open', r)),
    ]);

    const gotOnA = new Promise((resolve) => {
      wsA.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ball') resolve(msg);
      });
    });
    const gotOnB = new Promise((resolve) => {
      wsB.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ball') resolve(msg);
      });
    });

    const delivered = await deliverBall('demo', { runsOffBat: 6 });

    const [msgA, msgB] = await Promise.all([gotOnA, gotOnB]);
    assert.equal(msgA.seq, delivered.ball.seq);
    assert.equal(msgB.seq, delivered.ball.seq);
    assert.equal(msgB.ball.runsOffBat, 6);

    wsA.close();
    wsB.close();
    await new Promise((r) => setTimeout(r, 120));
  });
});
