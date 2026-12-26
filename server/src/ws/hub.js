import { WebSocketServer } from 'ws';
import { collections } from '../db.js';
import { pubsub } from '../services/pubsub.js';

/**
 * Attaches native WebSocket hub at /ws?matchId=<id>&since=<seq>
 * Guarantees strictly ordered catch-up of missed balls (seq > since)
 * before live balls, with zero gaps or duplicates during transition.
 */
export function attachWebSocketHub(httpServer) {
  const wss = new WebSocketServer({ noServer: true });
  const matchSubscriptions = new Map(); // matchId -> { sockets: Set<wsState>, unsubscribe: fn }

  function ensureMatchSubscription(matchId) {
    if (matchSubscriptions.has(matchId)) return matchSubscriptions.get(matchId);

    const sockets = new Set();
    const unsubscribe = pubsub.subscribe(matchId, (event) => {
      for (const clientState of sockets) {
        if (clientState.ws.readyState !== 1) continue;

        if (event.type === 'ball') {
          const seq = Number(event.seq);
          if (!clientState.liveReady) {
            clientState.pendingBalls.push(event);
            continue;
          }
          if (seq <= clientState.lastSentSeq) {
            continue;
          }
          clientState.lastSentSeq = seq;
          safeSend(clientState.ws, event);
          continue;
        }

        // Non-ball events (commentary, chat, over_completed, innings_summary, match_state)
        if (clientState.liveReady) {
          safeSend(clientState.ws, event);
        } else {
          clientState.pendingEvents.push(event);
        }
      }
    });

    const entry = { sockets, unsubscribe };
    matchSubscriptions.set(matchId, entry);
    return entry;
  }

  function safeSend(ws, payload) {
    if (ws.readyState !== 1) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore closed socket errors
    }
  }

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request, url);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws, _request, url) => {
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const sinceSeq = hasSince ? Math.max(0, Number.parseInt(sinceParam, 10) || 0) : null;

    const sub = ensureMatchSubscription(matchId);
    const clientState = {
      ws,
      matchId,
      liveReady: !hasSince,
      lastSentSeq: sinceSeq || 0,
      pendingBalls: [],
      pendingEvents: [],
    };
    sub.sockets.add(clientState);

    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg?.type === 'ping') {
          safeSend(ws, { type: 'pong', ts: Date.now() });
        }
      } catch {
        // Ignore malformed client messages
      }
    });

    ws.on('close', () => {
      sub.sockets.delete(clientState);
      if (sub.sockets.size === 0) {
        sub.unsubscribe();
        matchSubscriptions.delete(matchId);
      }
    });

    // If since=<seq> was requested, replay missed balls in strict ascending order first
    if (hasSince) {
      try {
        const { balls } = collections();
        const missed = await balls
          .find({ matchId, seq: { $gt: sinceSeq } })
          .sort({ seq: 1 })
          .toArray();

        for (const ball of missed) {
          if (ws.readyState !== 1) return;
          if (ball.seq > clientState.lastSentSeq) {
            safeSend(ws, {
              type: 'ball',
              matchId,
              seq: ball.seq,
              ball,
            });
            clientState.lastSentSeq = ball.seq;
          }
        }

        // Drain any live balls buffered while querying MongoDB
        clientState.pendingBalls.sort((a, b) => Number(a.seq) - Number(b.seq));
        for (const ev of clientState.pendingBalls) {
          if (ws.readyState !== 1) return;
          if (Number(ev.seq) > clientState.lastSentSeq) {
            safeSend(ws, ev);
            clientState.lastSentSeq = Number(ev.seq);
          }
        }
        clientState.pendingBalls = [];

        for (const ev of clientState.pendingEvents) {
          if (ws.readyState !== 1) return;
          safeSend(ws, ev);
        }
        clientState.pendingEvents = [];
        clientState.liveReady = true;
      } catch (err) {
        console.error('[ws] Catch-up error:', err.message);
        clientState.liveReady = true;
      }
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, 25000);
  heartbeat.unref();

  return {
    wss,
    getClientCount: () => wss.clients.size,
    close: () =>
      new Promise((resolve) => {
        clearInterval(heartbeat);
        wss.close(() => resolve());
      }),
  };
}
