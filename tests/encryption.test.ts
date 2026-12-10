import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, test } from "node:test";

import { decrypt, encrypt, isEncryptedValue } from "../src/lib/encryption";

const KEY = "a".repeat(64);

beforeEach(() => {
  process.env.ENCRYPTION_KEY = KEY;
});

afterEach(() => {
  delete process.env.ENCRYPTION_KEY;
});

describe("encryption", () => {
  test("round-trips a value", () => {
    const value = "sk-test-1234567890";
    const encrypted = encrypt(value);

    assert.ok(isEncryptedValue(encrypted));
    assert.notEqual(encrypted, value);
    assert.equal(decrypt(encrypted), value);
  });

  test("produces a different ciphertext each time", () => {
    assert.notEqual(encrypt("same value"), encrypt("same value"));
  });

  test("rejects a tampered ciphertext", () => {
    const parts = encrypt("secret").split(".");
    const ciphertext = parts[3];
    const flipped = [
      parts[0],
      parts[1],
      parts[2],
      (ciphertext[0] === "A" ? "B" : "A") + ciphertext.slice(1),
    ].join(".");

    assert.throws(() => decrypt(flipped), /Could not decrypt/);
  });

  test("rejects a ciphertext with a swapped auth tag", () => {
    const [first, second] = [
      encrypt("one").split("."),
      encrypt("two").split("."),
    ];

    assert.throws(
      () => decrypt([first[0], first[1], second[2], first[3]].join(".")),
      /Could not decrypt/,
    );
  });

  test("decrypts values written with the old AES-256-CBC format", () => {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(
      "aes-256-cbc",
      Buffer.from(KEY, "hex"),
      iv,
    );
    const legacy = `${iv.toString("hex")}:${Buffer.concat([
      cipher.update("legacy-secret", "utf8"),
      cipher.final(),
    ]).toString("hex")}`;

    assert.equal(decrypt(legacy), "legacy-secret");
  });

  test("passes plain values through", () => {
    assert.equal(decrypt("plain-value"), "plain-value");
  });

  test("throws when ENCRYPTION_KEY is missing instead of using a default key", () => {
    delete process.env.ENCRYPTION_KEY;

    assert.throws(() => encrypt("value"), /ENCRYPTION_KEY is not set/);
  });

  test("throws when ENCRYPTION_KEY is not 64 hex characters", () => {
    process.env.ENCRYPTION_KEY = "too-short";

    assert.throws(() => encrypt("value"), /64 hex characters/);
  });
});
