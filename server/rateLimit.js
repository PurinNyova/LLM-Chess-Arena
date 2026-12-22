import crypto from 'crypto';

/** Parse TRUST_PROXY env into an Express 'trust proxy' value. Unset/empty/'false' → false. */
export function parseTrustProxy(value) {
  if (value == null || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value; // e.g. 'loopback', '10.0.0.0/8', 'loopback, uniquelocal'
}

/** Constant-time string comparison (digests equalize lengths). */
export function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Milliseconds left in the cooldown for `key`, or 0 if allowed. */
export function rateLimitRemaining(map, key, now, windowMs) {
  const last = map.get(key);
  if (!last) return 0;
  return Math.max(0, windowMs - (now - last));
}

/** Delete map entries whose timestamp (via getTime) is older than maxAgeMs. */
export function pruneOlderThan(map, now, maxAgeMs, getTime = v => v) {
  for (const [key, value] of map) {
    if (now - getTime(value) > maxAgeMs) map.delete(key);
  }
}
