import { EventEmitter } from 'events';
import Redis from 'ioredis';
import { config } from '../config.js';

const CHANNEL_PREFIX = 'krikbuzz:match:';

class PubSubHub {
  constructor() {
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(0);
    this.pubClient = null;
    this.subClient = null;
    this.redisEnabled = false;
    this.handlers = new Map(); // matchId -> Set<fn>
  }

  async init(redisUrl = config.redisUrl) {
    if (!redisUrl) {
      this.redisEnabled = false;
      return { mode: 'memory' };
    }

    this.pubClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });
    this.subClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });

    this.pubClient.on('error', (err) => {
      console.error('[pubsub] Redis pub error:', err.message);
    });
    this.subClient.on('error', (err) => {
      console.error('[pubsub] Redis sub error:', err.message);
    });

    await this.pubClient.connect();
    await this.subClient.connect();

    this.subClient.on('pmessage', (_pattern, channel, message) => {
      if (!channel.startsWith(CHANNEL_PREFIX)) return;
      const matchId = channel.slice(CHANNEL_PREFIX.length);
      try {
        const parsed = JSON.parse(message);
        this.#dispatchLocal(matchId, parsed);
      } catch (err) {
        console.error('[pubsub] Failed to parse message:', err.message);
      }
    });

    await this.subClient.psubscribe(`${CHANNEL_PREFIX}*`);
    this.redisEnabled = true;
    return { mode: 'redis' };
  }

  #dispatchLocal(matchId, payload) {
    const listeners = this.handlers.get(matchId);
    if (!listeners) return;
    for (const fn of listeners) {
      try {
        fn(payload);
      } catch (err) {
        console.error('[pubsub] Handler error:', err.message);
      }
    }
  }

  async publish(matchId, payload) {
    const message = JSON.stringify(payload);
    if (this.redisEnabled && this.pubClient) {
      await this.pubClient.publish(`${CHANNEL_PREFIX}${matchId}`, message);
      return;
    }
    // In-process fallback when REDIS_URL is not configured
    this.#dispatchLocal(matchId, payload);
  }

  subscribe(matchId, handler) {
    if (!this.handlers.has(matchId)) {
      this.handlers.set(matchId, new Set());
    }
    this.handlers.get(matchId).add(handler);
    return () => {
      const set = this.handlers.get(matchId);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) {
        this.handlers.delete(matchId);
      }
    };
  }

  async acquireLeaderLock(key, ttlMs = 4500) {
    if (!this.redisEnabled || !this.pubClient) return true;
    const res = await this.pubClient.set(key, config.instanceId, 'PX', ttlMs, 'NX');
    if (res === 'OK') return true;
    const holder = await this.pubClient.get(key);
    if (holder === config.instanceId) {
      await this.pubClient.pexpire(key, ttlMs);
      return true;
    }
    return false;
  }

  getRedisClient() {
    return this.redisEnabled ? this.pubClient : null;
  }

  async close() {
    if (this.subClient) {
      this.subClient.disconnect();
      this.subClient = null;
    }
    if (this.pubClient) {
      this.pubClient.disconnect();
      this.pubClient = null;
    }
    this.redisEnabled = false;
  }
}

export const pubsub = new PubSubHub();
