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

const limiterCache = new Map<string, Ratelimit>();

/**
 * Sliding-window rate limiter backed by Upstash Redis.
 * Returns null if Redis env vars are not configured yet.
 */
export function getRateLimiter(
  prefix: string,
  maxRequests: number,
  window: `${number} ${"s" | "m" | "h" | "d"}`
): Ratelimit | null {
  const redis = getRedis();
  if (!redis) return null;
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
 * Returns true if this is the FIRST time the key is seen (safe to process),
 * or false if it was already processed within ttlSeconds.
 * Always returns true if Redis is not configured.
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
