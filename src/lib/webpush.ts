import { createCipheriv, createDecipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";

/**
 * Web Push by hand, as src/lib/s3.ts signs S3 by hand: the message encryption
 * of RFC 8291 (aes128gcm, RFC 8188) and the VAPID signature of RFC 8292, with
 * node:crypto and nothing else. Pure: no database, so tools/rules.test.mjs can
 * check a round trip.
 *
 * A browser that subscribes hands over its push service's endpoint, a P-256
 * public key (p256dh) and a 16-byte secret (auth). Only that browser can read
 * what we send; the push service sees ciphertext and our signed claim of who
 * we are.
 */

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url");

function hkdf(salt: Buffer, ikm: Buffer, info: Buffer, length: number) {
  const prk = createHmac("sha256", salt).update(ikm).digest();
  return createHmac("sha256", prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, length);
}

/** A new VAPID key pair: the private key as a JWK to keep, the public key as the browser wants it. */
export function newVapidKeys() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  return { privateJwk: JSON.stringify(jwk), publicKey: vapidPublicFromJwk(JSON.stringify(jwk)) };
}

/** The uncompressed public point (0x04 || x || y), base64url: applicationServerKey for subscribe(). */
export function vapidPublicFromJwk(privateJwk: string) {
  const j = JSON.parse(privateJwk) as { x: string; y: string };
  return b64u(Buffer.concat([Buffer.from([4]), unb64u(j.x), unb64u(j.y)]));
}

/** RFC 8291: encrypt one message for one subscription, as a single aes128gcm record. */
export function encryptPayload(sub: { p256dh: string; auth: string }, plaintext: string, test?: { salt: Buffer; ecdh: ReturnType<typeof createECDH> }) {
  const uaPublic = unb64u(sub.p256dh);
  const authSecret = unb64u(sub.auth);
  const ecdh = test?.ecdh ?? createECDH("prime256v1");
  if (!test) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = test?.salt ?? randomBytes(16);
  const ikm = hkdf(authSecret, shared, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  // 0x02 marks the last (and only) record; no padding.
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** The browser's side, for the rules test: decrypt with the subscription's private key. */
export function decryptPayload(ua: { privateKey: Buffer; publicKey: Buffer; auth: Buffer }, message: Buffer) {
  const salt = message.subarray(0, 16);
  const idlen = message[20];
  const asPublic = message.subarray(21, 21 + idlen);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(ua.privateKey);
  const shared = ecdh.computeSecret(asPublic);
  const ikm = hkdf(ua.auth, shared, Buffer.concat([Buffer.from("WebPush: info\0"), ua.publicKey, asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const data = message.subarray(21 + idlen);
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString();
}

/** RFC 8292: the Authorization header for one push service, good for twelve hours. */
export function vapidAuthorization(endpoint: string, privateJwk: string, subject: string, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = createPrivateKey({ key: JSON.parse(privateJwk), format: "jwk" });
  const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${vapidPublicFromJwk(privateJwk)}`;
}
