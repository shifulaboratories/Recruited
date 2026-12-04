import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Time-based one-time codes (RFC 6238, SHA-1, six digits, 30-second steps), the
 * kind every authenticator app makes. Pure: no database, so the rules test can
 * check it against the RFC's own vectors. A code is accepted for the step it was
 * made in and one step either side, for a phone whose clock is a little off.
 */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;

export function base32Encode(bytes: Uint8Array) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string) {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new secret: 20 random bytes, base32, as authenticator apps expect. */
export function newSecret() {
  return base32Encode(randomBytes(20));
}

export function stepAt(ms: number) {
  return Math.floor(ms / 1000 / STEP_SECONDS);
}

/** The code for one step, `digits` long (8 only for the RFC's vectors). */
export function codeAt(secret: string | Buffer, step: number, digits = 6) {
  const key = typeof secret === "string" ? base32Decode(secret) : secret;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  const n = ((mac[offset] & 127) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(n % 10 ** digits).padStart(digits, "0");
}

/**
 * The step a code matches, or null. A step at or before `lastStep` doesn't count,
 * so a code that already signed someone in can't be used again.
 */
export function verifyCode(secret: string, code: string, now: number, lastStep = 0) {
  const given = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(given)) return null;
  const here = stepAt(now);
  for (const step of [here - 1, here, here + 1]) {
    if (step <= lastStep) continue;
    const want = codeAt(secret, step);
    if (timingSafeEqual(Buffer.from(want), Buffer.from(given))) return step;
  }
  return null;
}

/** The address an authenticator app reads, as a link or typed in by hand. */
export function otpauthUri(issuer: string, account: string, secret: string) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}

/** Ten one-time recovery codes, like "k7qm-2xfp", for when the phone is gone. */
export function newRecoveryCodes(count = 10) {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: count }, () => {
    const b = randomBytes(8);
    const s = [...b].map((x) => letters[x % letters.length]).join("");
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

/** How a typed recovery code is compared: case and the dash don't matter. */
export function normalizeRecoveryCode(code: string) {
  return code.toLowerCase().replace(/[^a-z0-9]/g, "");
}
