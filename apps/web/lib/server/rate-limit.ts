interface RateWindow {
  count: number;
  resetAt: number;
}

const requests = new Map<string, RateWindow>();
const WINDOW_MS = 60_000;
const IP_LIMIT = 180;
const TOKEN_LIMIT = 60;

function consume(key: string, limit: number, now: number): boolean {
  let window = requests.get(key);
  if (window === undefined || window.resetAt <= now) {
    window = { count: 0, resetAt: now + WINDOW_MS };
    requests.set(key, window);
  }
  window.count += 1;
  return window.count <= limit;
}

function clientIp(request: Request): string {
  return (
    request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export function checkRateLimit(
  request: Request,
  tokenHash?: string,
  now = Date.now(),
): boolean {
  if (requests.size > 2_000) {
    for (const [key, window] of requests) {
      if (window.resetAt <= now) {
        requests.delete(key);
      }
    }
  }
  const ipAllowed = consume(`ip:${clientIp(request)}`, IP_LIMIT, now);
  const tokenAllowed =
    tokenHash === undefined || consume(`token:${tokenHash}`, TOKEN_LIMIT, now);
  return ipAllowed && tokenAllowed;
}

export function resetRateLimitsForTests(): void {
  requests.clear();
}
