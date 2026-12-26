import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import { spawn } from 'child_process';

const DEFAULT_MONGOD_PATH = 'C:\\Program Files\\MongoDB\\Server\\8.3\\bin\\mongod.exe';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function waitForPort(port, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    function tryConnect() {
      const sock = net.createConnection({ host: '127.0.0.1', port });
      sock.once('connect', () => {
        sock.destroy();
        resolve();
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for port ${port}`));
        } else {
          setTimeout(tryConnect, 150);
        }
      });
    }
    tryConnect();
  });
}

export async function startTestMongo() {
  if (process.env.MONGO_URI) {
    return {
      uri: process.env.MONGO_URI,
      stop: async () => {},
    };
  }

  const mongodBin = process.env.MONGOD_BIN || DEFAULT_MONGOD_PATH;
  if (!fs.existsSync(mongodBin)) {
    throw new Error(`mongod binary not found at ${mongodBin}. Set MONGO_URI or MONGOD_BIN.`);
  }

  const port = await getFreePort();
  const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-test-mongo-'));
  const proc = spawn(mongodBin, ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1'], {
    stdio: 'ignore',
  });

  await waitForPort(port, 15000);

  return {
    uri: `mongodb://127.0.0.1:${port}/krikbuzz_test_${port}`,
    stop: async () => {
      try {
        proc.kill();
      } catch {
        // Ignore already-exited
      }
      await new Promise((r) => setTimeout(r, 400));
      try {
        fs.rmSync(dbPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
      } catch {
        // Best-effort temp cleanup
      }
    },
  };
}

/**
 * Lightweight RESP2 server implementing PING, INFO, QUIT, PSUBSCRIBE, PUBLISH, SET, GET, PEXPIRE
 * so tests can exercise real ioredis PubSub across two server instances even without external Redis.
 */
export async function startMiniRedisServer() {
  const port = await getFreePort();
  const kv = new Map();
  const pSubscribers = new Set(); // { socket, pattern }

  function encodeBulk(str) {
    if (str === null || str === undefined) return '$-1\r\n';
    const buf = Buffer.from(String(str));
    return `$${buf.length}\r\n${buf.toString()}\r\n`;
  }

  function encodeArray(items) {
    return `*${items.length}\r\n${items
      .map((item) => (typeof item === 'number' ? `:${item}\r\n` : encodeBulk(item)))
      .join('')}`;
  }

  function parseRespCommands(buffer) {
    const cmds = [];
    let idx = 0;
    const str = buffer.toString('utf8');
    while (idx < str.length) {
      if (str[idx] !== '*') break;
      const lineEnd = str.indexOf('\r\n', idx);
      if (lineEnd === -1) break;
      const count = Number.parseInt(str.slice(idx + 1, lineEnd), 10);
      let cursor = lineEnd + 2;
      const args = [];
      let incomplete = false;
      for (let i = 0; i < count; i++) {
        if (str[cursor] !== '$') {
          incomplete = true;
          break;
        }
        const lenEnd = str.indexOf('\r\n', cursor);
        if (lenEnd === -1) {
          incomplete = true;
          break;
        }
        const len = Number.parseInt(str.slice(cursor + 1, lenEnd), 10);
        const valStart = lenEnd + 2;
        if (valStart + len + 2 > str.length) {
          incomplete = true;
          break;
        }
        args.push(str.slice(valStart, valStart + len));
        cursor = valStart + len + 2;
      }
      if (incomplete) break;
      cmds.push(args);
      idx = cursor;
    }
    return { cmds, rest: buffer.subarray(idx) };
  }

  const activeSockets = new Set();
  const server = net.createServer((socket) => {
    activeSockets.add(socket);
    let pending = Buffer.alloc(0);

    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      const { cmds, rest } = parseRespCommands(pending);
      pending = rest;

      for (const args of cmds) {
        const cmd = (args[0] || '').toUpperCase();
        if (cmd === 'PING') {
          socket.write('+PONG\r\n');
        } else if (cmd === 'QUIT') {
          socket.write('+OK\r\n');
          socket.end();
        } else if (cmd === 'INFO') {
          socket.write(encodeBulk('# Server\r\nredis_version:7.0.0\r\n'));
        } else if (cmd === 'PSUBSCRIBE') {
          const pattern = args[1] || '*';
          pSubscribers.add({ socket, pattern });
          socket.write(encodeArray(['psubscribe', pattern, pSubscribers.size]));
        } else if (cmd === 'PUBLISH') {
          const channel = args[1];
          const message = args[2];
          let delivered = 0;
          for (const sub of pSubscribers) {
            if (sub.socket.destroyed) continue;
            const prefix = sub.pattern.replace(/\*$/, '');
            if (channel.startsWith(prefix)) {
              sub.socket.write(encodeArray(['pmessage', sub.pattern, channel, message]));
              delivered += 1;
            }
          }
          socket.write(`:${delivered}\r\n`);
        } else if (cmd === 'SET') {
          const key = args[1];
          const val = args[2];
          const hasNx = args.some((a) => a.toUpperCase() === 'NX');
          if (hasNx && kv.has(key)) {
            socket.write('$-1\r\n');
          } else {
            kv.set(key, val);
            socket.write('+OK\r\n');
          }
        } else if (cmd === 'GET') {
          socket.write(encodeBulk(kv.get(args[1]) ?? null));
        } else if (cmd === 'PEXPIRE') {
          socket.write(':1\r\n');
        } else {
          socket.write('+OK\r\n');
        }
      }
    });

    socket.on('close', () => {
      activeSockets.delete(socket);
      for (const sub of [...pSubscribers]) {
        if (sub.socket === socket) pSubscribers.delete(sub);
      }
    });
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

  return {
    url: `redis://127.0.0.1:${port}`,
    stop: () =>
      new Promise((resolve) => {
        for (const s of activeSockets) s.destroy();
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
}
