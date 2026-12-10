import prisma from "@/lib/db";
import { retryAfterSeconds, windowStart } from "./webhook-security";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window rate limit stored in Postgres. An in-memory counter would not
 * work here: serverless instances do not share memory, so every instance would
 * get its own budget.
 *
 * If the counter cannot be written the request is allowed through. A run needs
 * the database anyway, and dropping real webhooks because a counter failed is
 * worse than a missed limit for a few seconds.
 */
export const consumeRateLimit = async ({
  key,
  limit,
  windowSeconds,
  now = Date.now(),
}: {
  key: string;
  limit: number;
  windowSeconds: number;
  now?: number;
}): Promise<RateLimitResult> => {
  const start = windowStart(now, windowSeconds);
  const bucket = `${key}:${start.getTime()}`;

  try {
    const row = await prisma.webhookRateLimit.upsert({
      where: { key: bucket },
      create: { key: bucket, windowStart: start, count: 1 },
      update: { count: { increment: 1 } },
      select: { count: true },
    });

    return {
      allowed: row.count <= limit,
      remaining: Math.max(0, limit - row.count),
      retryAfterSeconds: retryAfterSeconds(now, windowSeconds),
    };
  } catch (error) {
    console.error(
      "[RATE_LIMIT] counter write failed, allowing the request",
      error,
    );
    return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
  }
};
