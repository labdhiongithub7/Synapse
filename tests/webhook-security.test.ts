import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  hmacSha256Hex,
  retryAfterSeconds,
  safeEqual,
  verifyStripeSignature,
  windowStart,
} from "../src/lib/webhook-security";

const SECRET = "whsec_test_secret";
const PAYLOAD = JSON.stringify({
  id: "evt_1",
  type: "payment_intent.succeeded",
});
const NOW = 1_800_000_000_000;
const TIMESTAMP = Math.floor(NOW / 1000);

const sign = (payload: string, secret: string, timestamp: number) =>
  `t=${timestamp},v1=${hmacSha256Hex(secret, `${timestamp}.${payload}`)}`;

describe("verifyStripeSignature", () => {
  test("accepts a valid signature", () => {
    assert.deepEqual(
      verifyStripeSignature({
        payload: PAYLOAD,
        header: sign(PAYLOAD, SECRET, TIMESTAMP),
        secret: SECRET,
        now: NOW,
      }),
      { ok: true },
    );
  });

  test("accepts when the header carries several v1 signatures", () => {
    const header = `t=${TIMESTAMP},v1=${"0".repeat(64)},v1=${hmacSha256Hex(
      SECRET,
      `${TIMESTAMP}.${PAYLOAD}`,
    )}`;

    assert.deepEqual(
      verifyStripeSignature({
        payload: PAYLOAD,
        header,
        secret: SECRET,
        now: NOW,
      }),
      { ok: true },
    );
  });

  test("rejects a signature made with a different secret", () => {
    const result = verifyStripeSignature({
      payload: PAYLOAD,
      header: sign(PAYLOAD, "whsec_other", TIMESTAMP),
      secret: SECRET,
      now: NOW,
    });

    assert.equal(result.ok, false);
  });

  test("rejects a tampered payload", () => {
    const result = verifyStripeSignature({
      payload: `${PAYLOAD} `,
      header: sign(PAYLOAD, SECRET, TIMESTAMP),
      secret: SECRET,
      now: NOW,
    });

    assert.equal(result.ok, false);
  });

  test("rejects a timestamp outside the tolerance window", () => {
    const result = verifyStripeSignature({
      payload: PAYLOAD,
      header: sign(PAYLOAD, SECRET, TIMESTAMP - 3600),
      secret: SECRET,
      now: NOW,
    });

    assert.equal(result.ok, false);
  });

  test("rejects a missing header", () => {
    assert.equal(
      verifyStripeSignature({
        payload: PAYLOAD,
        header: null,
        secret: SECRET,
        now: NOW,
      }).ok,
      false,
    );
  });

  test("rejects when no secret is configured", () => {
    const result = verifyStripeSignature({
      payload: PAYLOAD,
      header: sign(PAYLOAD, "", TIMESTAMP),
      secret: "",
      now: NOW,
    });

    assert.equal(result.ok, false);
  });

  test("rejects a header with no v1 signature", () => {
    const result = verifyStripeSignature({
      payload: PAYLOAD,
      header: `t=${TIMESTAMP}`,
      secret: SECRET,
      now: NOW,
    });

    assert.equal(result.ok, false);
  });
});

describe("safeEqual", () => {
  test("compares equal and unequal strings", () => {
    assert.equal(safeEqual("abc", "abc"), true);
    assert.equal(safeEqual("abc", "abd"), false);
    assert.equal(safeEqual("abc", "abcd"), false);
  });
});

describe("rate limit windows", () => {
  test("windowStart aligns to the epoch", () => {
    const start = windowStart(NOW, 60).getTime();

    assert.equal(start % 60_000, 0);
    assert.equal(start, Math.floor(NOW / 60_000) * 60_000);
  });

  test("retryAfterSeconds counts down to the end of the window", () => {
    const expected = Math.ceil(
      (windowStart(NOW, 60).getTime() + 60_000 - NOW) / 1000,
    );

    assert.equal(retryAfterSeconds(NOW, 60), expected);
    assert.ok(retryAfterSeconds(NOW, 60) > 0);
  });
});
