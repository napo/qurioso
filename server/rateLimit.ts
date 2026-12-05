import type { IncomingMessage } from 'node:http';

/** Fixed-window counter per key. `hit` returns 0 when the request may go on, otherwise the seconds to wait. */
export function createLimiter(max: number, windowMs: number) {
  const windows = new Map<string, { start: number; count: number }>();
  return function hit(key: string, now = Date.now()): number {
    if (windows.size > 5000) for (const [other, w] of windows) if (now - w.start >= windowMs) windows.delete(other);
    const current = windows.get(key);
    if (!current || now - current.start >= windowMs) { windows.set(key, { start: now, count: 1 }); return 0; }
    if (current.count < max) { current.count++; return 0; }
    return Math.max(1, Math.ceil((current.start + windowMs - now) / 1000));
  };
}

/**
 * Who is asking. Through the tunnel every request comes from loopback, so the visitor is the address Cloudflare reports;
 * that header is trusted only on requests that carry the native app's secret Host name, which only cloudflared uses.
 * A whole class behind one school address shares a key, so the limits below are per class, not per student.
 */
export function clientKey(request: IncomingMessage, isPublic: boolean): string {
  const forwarded = request.headers['cf-connecting-ip'];
  return isPublic ? `public:${typeof forwarded === 'string' ? forwarded.slice(0, 64) : 'unknown'}` : `lan:${request.socket.remoteAddress ?? 'unknown'}`;
}
