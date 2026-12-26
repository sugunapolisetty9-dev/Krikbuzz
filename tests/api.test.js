import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const path = require('path');

// Point imports into server package
import { connectDb, closeDb, collections } from '../server/src/db.js';
import { createApp } from '../server/src/app.js';
import { seedDefaults } from '../server/src/seed.js';
import { config } from '../server/src/config.js';
import { pubsub } from '../server/src/services/pubsub.js';
import { clearRateLimitMemory } from '../server/src/services/rateLimiter.js';
import { startTestMongo } from './testHelper.js';

describe('Krikbuzz Live REST API Contract & Requirements (M1, M2, M4, M5, M6, G2)', () => {
  let mongo;
  let httpServer;
  let wsHub;
  let baseUrl;
  let fanToken;
  let fan2Token;
  let adminToken;

  before(async () => {
    mongo = await startTestMongo();
    await connectDb(mongo.uri);
    await pubsub.init('');
    await seedDefaults();
    clearRateLimitMemory();

    const created = createApp();
    httpServer = created.httpServer;
    wsHub = created.wsHub;

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });
    const { port } = httpServer.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await wsHub?.close();
    httpServer?.closeAllConnections?.();
    await new Promise((resolve) => httpServer?.close(resolve));
    await pubsub.close();
    await closeDb();
    await mongo?.stop();
  });

  async function apiFetch(endpoint, { method = 'GET', body, token } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  it('GET /api/health returns { status: "ok" }', async () => {
    const { status, data } = await apiFetch('/api/health');
    assert.equal(status, 200);
    assert.equal(data.status, 'ok');
  });

  it('M1: Signup enforces role=fan even when role=admin is passed, and admin-only simulate enforces roles', async () => {
    const s1 = await apiFetch('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'password123', name: 'Fan One', role: 'admin' },
    });
    assert.equal(s1.status, 201);
    assert.ok(s1.data.token);
    assert.equal(s1.data.user.role, 'fan');
    fanToken = s1.data.token;

    const s2 = await apiFetch('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan2@test.com', password: 'password123', name: 'Fan Two' },
    });
    assert.equal(s2.status, 201);
    fan2Token = s2.data.token;

    // Duplicate signup returns 409
    const dup = await apiFetch('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'password123', name: 'Fan One' },
    });
    assert.equal(dup.status, 409);

    // Admin login
    const adminLogin = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: { email: config.adminEmail, password: config.adminPassword },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    adminToken = adminLogin.data.token;

    // Simulate rejects unauthenticated (401) and fan (403)
    const unauth = await apiFetch('/api/matches/demo/simulate', { method: 'POST', body: {} });
    assert.equal(unauth.status, 401);

    const forbidden = await apiFetch('/api/matches/demo/simulate', {
      method: 'POST',
      body: {},
      token: fanToken,
    });
    assert.equal(forbidden.status, 403);
  });

  it('M2 & M6a: Legal vs extra ball scoring, overs math, since=<seq>, and non-blocking AI commentary', async () => {
    // 1) Wide ball: adds 1 run, legalBalls stays 0, overs stays 0.0
    const wideRes = await apiFetch('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { outcome: { extraType: 'wide', extraRuns: 1 } },
    });
    assert.equal(wideRes.status, 200);
    assert.equal(wideRes.data.ball.seq, 1);
    assert.equal(wideRes.data.match.scoreboard.runs, 1);
    assert.equal(wideRes.data.match.scoreboard.overs, '0.0');

    // 2) Legal 4 runs: runs=5, overs=0.1, runRate=30.0
    const fourRes = await apiFetch('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { outcome: { runsOffBat: 4 } },
    });
    assert.equal(fourRes.status, 200);
    assert.equal(fourRes.data.ball.seq, 2);
    assert.equal(fourRes.data.match.scoreboard.runs, 5);
    assert.equal(fourRes.data.match.scoreboard.overs, '0.1');
    assert.equal(fourRes.data.match.scoreboard.runRate, 30);

    // Wait briefly for setImmediate non-blocking commentary persistence
    await new Promise((r) => setTimeout(r, 120));

    const ballsAfter1 = await apiFetch('/api/matches/demo/balls?since=1');
    assert.equal(ballsAfter1.status, 200);
    assert.equal(ballsAfter1.data.balls.length, 1);
    assert.equal(ballsAfter1.data.balls[0].seq, 2);
    assert.ok(ballsAfter1.data.balls[0].commentary && ballsAfter1.data.balls[0].commentary.length > 5);
  });

  it('M4: Over predictions lock once over starts, allow 1 per fan per over, and score 10/3/0 pts on leaderboard', async () => {
    // Over 1 has already started (2 balls bowled) -> predicting over 1 must fail (locked)
    const lockedPred = await apiFetch('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    assert.equal(lockedPred.status, 409);

    // Over 2 has NOT started -> fan1 picks '6-10', fan2 picks '0-5'
    const p1 = await apiFetch('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(p1.status, 201);

    // Duplicate prediction by fan1 for over 2 fails (409)
    const dupP1 = await apiFetch('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '11+' },
    });
    assert.equal(dupP1.status, 409);

    const p2 = await apiFetch('/api/matches/demo/predictions', {
      method: 'POST',
      token: fan2Token,
      body: { innings: 1, over: 2, bucket: '0-5' },
    });
    assert.equal(p2.status, 201);

    // Finish over 1 (5 more legal balls since 1 legal ball bowled so far)
    await apiFetch('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'over' },
    });

    // Simulate Over 2 with exact total = 8 runs (bucket '6-10'): 4 + 2 + 1 + 1 + 0 + 0 = 8
    const outcomes = [
      { runsOffBat: 4 },
      { runsOffBat: 2 },
      { runsOffBat: 1 },
      { runsOffBat: 1 },
      { runsOffBat: 0 },
      { runsOffBat: 0 },
    ];
    for (const outcome of outcomes) {
      await apiFetch('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { outcome },
      });
    }

    const lb = await apiFetch('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.leaderboard.length, 2);
    // Fan One predicted '6-10' (exact match = 10 pts); Fan Two predicted '0-5' (adjacent = 3 pts)
    assert.equal(lb.data.leaderboard[0].name, 'Fan One');
    assert.equal(lb.data.leaderboard[0].points, 10);
    assert.equal(lb.data.leaderboard[1].name, 'Fan Two');
    assert.equal(lb.data.leaderboard[1].points, 3);
  });

  it('M5: Fan chat enforces AI moderation (HTTP 422) and rate limit (5 messages per 10 seconds -> 429)', async () => {
    // Abuse blocked with HTTP 422
    const abuse = await apiFetch('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are an idiot and fucking trash!' },
    });
    assert.equal(abuse.status, 422);

    // Leetspeak abuse also blocked with HTTP 422
    const leetAbuse = await apiFetch('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'sh1t b1tch' },
    });
    assert.equal(leetAbuse.status, 422);

    // 5 valid messages succeed, 6th within 10s hits 429
    for (let i = 1; i <= 5; i++) {
      const ok = await apiFetch('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `Great shot number ${i}!` },
      });
      assert.equal(ok.status, 201);
    }

    const sixth = await apiFetch('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'Message six should rate limit' },
    });
    assert.equal(sixth.status, 429);
  });

  it('M6b & G2: Ask the match answers strictly from stored data, refuses unstored questions, and generates 3-highlight innings summary', async () => {
    // Finish remaining overs of Innings 1 (6 overs total; currently 2.0 overs bowled -> 24 legal balls left)
    for (let i = 0; i < 4; i++) {
      await apiFetch('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { action: 'over' },
      });
    }

    await new Promise((r) => setTimeout(r, 200));

    const matchState = await apiFetch('/api/matches/demo');
    assert.equal(matchState.status, 200);
    assert.equal(matchState.data.match.status, 'innings_break');
    const summary = matchState.data.match.inningsData[0].summary;
    assert.ok(summary, 'Expected G2 innings summary to be generated');
    assert.equal(summary.highlights.length, 3);

    // Ask grounded question: top scorer
    const topRes = await apiFetch('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' },
    });
    assert.equal(topRes.status, 200);
    assert.match(topRes.data.answer, /top scorer|tied/i);
    assert.match(topRes.data.answer, /\d+ run/);

    // Ask unstored external question -> must refuse cleanly
    const weatherRes = await apiFetch('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the weather and humidity in Mumbai right now?' },
    });
    assert.equal(weatherRes.status, 200);
    assert.match(weatherRes.data.answer, /cannot answer/i);
  });
});
