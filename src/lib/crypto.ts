import crypto from "node:crypto";

function appSecret(): Buffer {
  const secret = process.env.APP_SECRET || process.env.SECRET_KEY;
  if (!secret || secret.length < 16) {
    if (process.env.NODE_ENV === "production") throw new Error("APP_SECRET must be set (at least 16 characters).");
    return crypto.createHash("sha256").update("elimora-dev-secret-not-for-production").digest();
  }
  return crypto.createHash("sha256").update(secret).digest();
}

/** AES-256-GCM encryption for secrets at rest (provider API keys). */
export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", appSecret(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), enc.toString("base64url")].join(".");
}

export function decryptSecret(blob: string): string {
  const [v, iv, tag, enc] = blob.split(".");
  if (v !== "v1") throw new Error("Unknown secret format");
  const decipher = crypto.createDecipheriv("aes-256-gcm", appSecret(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(enc, "base64url")), decipher.final()]).toString("utf8");
}

const SCRYPT_N = 16384;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32, { N: SCRYPT_N });
  return `scrypt$${SCRYPT_N}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, n, salt, hash] = stored.split("$");
  if (alg !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = crypto.scryptSync(password, Buffer.from(salt, "base64url"), expected.length, { N: Number(n) });
  return crypto.timingSafeEqual(expected, actual);
}

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

/** Short human-friendly join code without look-alike characters. */

/** Keyed signature (HMAC-SHA256, base64url) with the app secret, for links the server hands out and checks later. */
export function signValue(value: string): string {
  return crypto.createHmac("sha256", appSecret()).update(value).digest("base64url");
}

export function checkSignature(value: string, sig: string): boolean {
  const want = Buffer.from(signValue(value));
  const got = Buffer.from(String(sig));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

