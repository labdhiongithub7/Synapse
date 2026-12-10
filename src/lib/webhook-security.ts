import crypto from "crypto";

// Pure helpers for the webhook endpoints. Nothing here touches the database, so
// the signature and rate-limit maths can be unit tested without Postgres.

const STRIPE_TIMESTAMP_TOLERANCE_SECONDS = 300;

// Webhook URLs are public, so each workflow gets a fixed-window budget.
export const WEBHOOK_RATE_LIMIT = {
  MAX_REQUESTS: 60,
  WINDOW_SECONDS: 60,
};

export type SignatureCheck = { ok: true } | { ok: false; reason: string };

export const hmacSha256Hex = (secret: string, payload: string): string =>
  crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");

/**
 * Compare two strings without leaking their contents through timing.
 */
export const safeEqual = (a: string, b: string): boolean => {
  const bufferA = Buffer.from(a, "utf8");
  const bufferB = Buffer.from(b, "utf8");

  if (bufferA.length !== bufferB.length) return false;

  return crypto.timingSafeEqual(bufferA, bufferB);
};

/**
 * Verify the `Stripe-Signature` header: `t=<unix seconds>,v1=<hex hmac>`.
 * The signed payload is "<timestamp>.<raw body>". Rejecting stale timestamps
 * stops a captured request from being replayed later.
 */
export const verifyStripeSignature = ({
  payload,
  header,
  secret,
  now = Date.now(),
  toleranceSeconds = STRIPE_TIMESTAMP_TOLERANCE_SECONDS,
}: {
  payload: string;
  header: string | null | undefined;
  secret: string;
  now?: number;
  toleranceSeconds?: number;
}): SignatureCheck => {
  if (!secret) return { ok: false, reason: "no signing secret configured" };
  if (!header) return { ok: false, reason: "missing Stripe-Signature header" };

  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of header.split(",")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;

    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    if (key === "t") {
      const parsed = Number(value);
      timestamp = Number.isFinite(parsed) ? parsed : null;
    } else if (key === "v1") {
      signatures.push(value);
    }
  }

  if (timestamp === null) return { ok: false, reason: "missing timestamp" };
  if (signatures.length === 0)
    return { ok: false, reason: "missing v1 signature" };

  const ageSeconds = Math.abs(Math.floor(now / 1000) - timestamp);
  if (ageSeconds > toleranceSeconds) {
    return { ok: false, reason: "timestamp outside the tolerance window" };
  }

  const expected = hmacSha256Hex(secret, `${timestamp}.${payload}`);
  const matched = signatures.some((signature) =>
    safeEqual(signature, expected),
  );

  return matched ? { ok: true } : { ok: false, reason: "signature mismatch" };
};

/**
 * Start of the fixed window that `now` falls in. Windows are aligned to the
 * epoch so every instance computes the same bucket.
 */
export const windowStart = (now: number, windowSeconds: number): Date =>
  new Date(Math.floor(now / 1000 / windowSeconds) * windowSeconds * 1000);

/**
 * Seconds until the current window closes, for the Retry-After header.
 */
export const retryAfterSeconds = (
  now: number,
  windowSeconds: number,
): number => {
  const windowEndsAt =
    windowStart(now, windowSeconds).getTime() + windowSeconds * 1000;
  return Math.max(1, Math.ceil((windowEndsAt - now) / 1000));
};
