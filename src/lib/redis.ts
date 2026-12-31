import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";

let cachedRedis: Redis | null | undefined;

export function getRedis(): Redis | null {
  if (cachedRedis !== undefined) return cachedRedis;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) {
    cachedRedis = null;
    return null;
  }
  cachedRedis = new Redis({ url, token });
  return cachedRedis;
}

export interface SimpleRateLimiter {
  limit(identifier: string): Promise<{ success: boolean }>;
}

const limiterCache = new Map<string, Ratelimit>();
const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

function windowToMs(window: `${number} ${"s" | "m" | "h" | "d"}`): number {
  const [nStr, unit] = window.split(" ");
  const n = Math.max(1, Number(nStr) || 1);
  if (unit === "s") return n * 1000;
  if (unit === "m") return n * 60 * 1000;
  if (unit === "h") return n * 60 * 60 * 1000;
  return n * 24 * 60 * 60 * 1000;
}

function createMemoryLimiter(
  prefix: string,
  maxRequests: number,
  window: `${number} ${"s" | "m" | "h" | "d"}`
): SimpleRateLimiter {
  const ttlMs = windowToMs(window);
  return {
    async limit(identifier: string) {
      const now = Date.now();
      const k = `${prefix}:${identifier}`;
      const cur = memoryBuckets.get(k);
      if (!cur || now > cur.resetAt) {
        memoryBuckets.set(k, { count: 1, resetAt: now + ttlMs });
        if (memoryBuckets.size > 2000) {
          for (const [mk, mv] of memoryBuckets.entries()) {
            if (now > mv.resetAt) memoryBuckets.delete(mk);
          }
        }
        return { success: true };
      }
      cur.count += 1;
      return { success: cur.count <= maxRequests };
    },
  };
}

/**
 * Sliding-window rate limiter backed by Upstash Redis, with an in-memory
 * fallback limiter when Redis env vars are not configured (never fails open).
 */
export function getRateLimiter(
  prefix: string,
  maxRequests: number,
  window: `${number} ${"s" | "m" | "h" | "d"}`
): SimpleRateLimiter {
  const redis = getRedis();
  if (!redis) {
    return createMemoryLimiter(prefix, maxRequests, window);
  }
  const key = `${prefix}:${maxRequests}:${window}`;
  const existing = limiterCache.get(key);
  if (existing) return existing;
  const rl = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(maxRequests, window),
    prefix: `aurora:rl:${prefix}`,
    analytics: false,
  });
  limiterCache.set(key, rl);
  return rl;
}

/**
 * Extract client IP cleanly from Next.js / Vercel headers.
 */
export function getClientIp(req: Request): string {
  return (
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

/**
 * Atomic idempotency guard using Redis SET NX EX.
 */
export async function claimIdempotencyKey(
  key: string,
  ttlSeconds = 86400
): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return true;
  try {
    const res = await redis.set(`aurora:idem:${key}`, "1", {
      nx: true,
      ex: ttlSeconds,
    });
    return res === "OK";
  } catch (err) {
    console.warn("Redis idempotency check skipped:", err);
    return true;
  }
}
