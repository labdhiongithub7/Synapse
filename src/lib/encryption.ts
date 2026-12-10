import crypto from "crypto";

// Credentials are encrypted with AES-256-GCM, which authenticates the ciphertext:
// a tampered or truncated value fails to decrypt instead of silently returning
// garbage. New values are written as "v2.<iv>.<authTag>.<ciphertext>", all
// base64url.
//
// Values written before this change used AES-256-CBC and the format
// "<ivHex>:<ciphertextHex>". They are still readable here so existing
// credentials keep working, but everything new is GCM.

const ALGORITHM = "aes-256-gcm";
const LEGACY_ALGORITHM = "aes-256-cbc";
const IV_LENGTH = 12;
const LEGACY_IV_LENGTH = 16;
const PREFIX = "v2";
const KEY_HEX_LENGTH = 64;

const loadKey = (): Buffer => {
  const raw = process.env.ENCRYPTION_KEY?.trim();

  if (!raw) {
    throw new Error(
      "ENCRYPTION_KEY is not set. Generate one with `openssl rand -hex 32` and add it to your environment.",
    );
  }

  if (raw.length !== KEY_HEX_LENGTH || !/^[0-9a-fA-F]+$/.test(raw)) {
    throw new Error(
      "ENCRYPTION_KEY must be 32 bytes written as 64 hex characters. Generate one with `openssl rand -hex 32`.",
    );
  }

  return Buffer.from(raw, "hex");
};

export const isEncryptedValue = (text: string): boolean =>
  text.startsWith(`${PREFIX}.`);

export function encrypt(text: string): string {
  if (!text) return text;

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, loadKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(text, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    PREFIX,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

const decryptGcm = (text: string): string => {
  const [, ivPart, authTagPart, ...ciphertextParts] = text.split(".");
  const ciphertext = ciphertextParts.join(".");

  if (!ivPart || !authTagPart || !ciphertext) {
    throw new Error(
      "Stored credential is not in the expected encrypted format",
    );
  }

  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    loadKey(),
    Buffer.from(ivPart, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(authTagPart, "base64url"));

  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
};

const decryptLegacyCbc = (text: string): string => {
  const [ivHex, ...ciphertextParts] = text.split(":");
  const ciphertext = ciphertextParts.join(":");
  const iv = Buffer.from(ivHex, "hex");

  if (iv.length !== LEGACY_IV_LENGTH || !ciphertext) {
    throw new Error(
      "Stored credential is not in the expected encrypted format",
    );
  }

  const decipher = crypto.createDecipheriv(LEGACY_ALGORITHM, loadKey(), iv);

  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "hex")),
    decipher.final(),
  ]).toString("utf8");
};

export function decrypt(text: string): string {
  if (!text) return text;

  // Values saved before encryption was introduced are stored in plain text.
  if (!isEncryptedValue(text) && !text.includes(":")) return text;

  try {
    return isEncryptedValue(text) ? decryptGcm(text) : decryptLegacyCbc(text);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("ENCRYPTION_KEY")) {
      throw error;
    }
    throw new Error(
      "Could not decrypt the stored credential. ENCRYPTION_KEY may have changed since it was saved, so re-enter the value.",
    );
  }
}
