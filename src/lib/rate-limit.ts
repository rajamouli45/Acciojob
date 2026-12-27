/**
 * Simple in-memory rate limiter for Next.js API routes.
 * Note: This works per-instance. For multi-instance, use Redis.
 */

interface RateLimitConfig {
  intervalMs: number;
  maxRequests: number;
}

const stores = new Map<string, number[]>();

export function rateLimit(key: string, config: RateLimitConfig): boolean {
  const now = Date.now();
  const requests = stores.get(key) ?? [];
  const validRequests = requests.filter((time) => now - time < config.intervalMs);

  if (validRequests.length >= config.maxRequests) {
    stores.set(key, validRequests);
    return false;
  }

  validRequests.push(now);
  stores.set(key, validRequests);
  return true;
}

export function getClientIp(req: Request): string {
  return req.headers.get("x-forwarded-for") || "127.0.0.1";
}
