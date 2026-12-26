import { pubsub } from './pubsub.js';

const memoryBuckets = new Map();

/**
 * Sliding window rate limiter: max `limit` events within `windowMs`.
 * Supports `{ consume: false }` to peek without incrementing the quota
 * (e.g., before running moderation so 422 rejections do not consume message quota).
 */
export async function checkRateLimit(key, limit = 5, windowMs = 10_000, { consume = true } = {}) {
  const now = Date.now();
  const windowStart = now - windowMs;
  const redis = pubsub.getRedisClient();

  if (redis) {
    const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;
    const tx = redis.multi();
    tx.zremrangebyscore(key, 0, windowStart);
    tx.zcard(key);
    const results = await tx.exec();
    const count = Number(results?.[1]?.[1] || 0);
    if (count >= limit) {
      const oldest = await redis.zrange(key, 0, 0, 'WITHSCORES');
      const oldestTs = Number(oldest?.[1] || now);
      const retryAfterMs = Math.max(100, windowMs - (now - oldestTs));
      return { allowed: false, remaining: 0, retryAfterMs };
    }
    if (consume) {
      await redis
        .multi()
        .zadd(key, now, member)
        .pexpire(key, windowMs + 1000)
        .exec();
    }
    return {
      allowed: true,
      remaining: Math.max(0, limit - (count + (consume ? 1 : 0))),
      retryAfterMs: 0,
    };
  }

  const timestamps = (memoryBuckets.get(key) || []).filter((ts) => ts > windowStart);
  if (timestamps.length >= limit) {
    const oldestTs = timestamps[0];
    const retryAfterMs = Math.max(100, windowMs - (now - oldestTs));
    memoryBuckets.set(key, timestamps);
    return { allowed: false, remaining: 0, retryAfterMs };
  }

  if (consume) {
    timestamps.push(now);
  }
  memoryBuckets.set(key, timestamps);
  return { allowed: true, remaining: Math.max(0, limit - timestamps.length), retryAfterMs: 0 };
}

export function clearRateLimitMemory() {
  memoryBuckets.clear();
}
