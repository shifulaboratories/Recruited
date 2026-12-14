import { createHash, createHmac } from "node:crypto";

/**
 * Just enough of S3 to put one file in a bucket: AWS Signature Version 4,
 * written out rather than pulled in with an SDK of several megabytes, because
 * an upload is the only call Recruited makes. Path-style addresses
 * (endpoint/bucket/key), which AWS S3, Cloudflare R2, Backblaze B2 and MinIO
 * all answer. Pure apart from fetch; the signer is checked against AWS's
 * published example in tools/rules.test.mjs.
 */

export type S3Target = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string };

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();

/** RFC 3986 encoding, as SigV4 wants it; slashes kept in a path. */
function encode(s: string, keepSlash: boolean) {
  return encodeURIComponent(s)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(keepSlash ? /%2F/g : /$^/, "/");
}

/**
 * The Authorization header for one request. headers must include host,
 * x-amz-date and x-amz-content-sha256; every header given is signed.
 */
export function signV4(input: {
  method: string;
  path: string;
  query?: Record<string, string>;
  headers: Record<string, string>;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  service?: string;
}) {
  const service = input.service ?? "s3";
  const lower = Object.fromEntries(Object.entries(input.headers).map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, " ")]));
  const names = Object.keys(lower).sort();
  const amzDate = lower["x-amz-date"];
  const day = amzDate.slice(0, 8);
  const query = Object.entries(input.query ?? {})
    .map(([k, v]) => [encode(k, false), encode(v, false)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonical = [
    input.method,
    encode(input.path, true),
    query,
    names.map((n) => `${n}:${lower[n]}\n`).join(""),
    names.join(";"),
    lower["x-amz-content-sha256"],
  ].join("\n");
  const scope = `${day}/${input.region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region), service), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`;
}

/** "20261214T170000Z" */
export function amzDate(d = new Date()) {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** Put one object. Resolves on a 2xx; otherwise throws with the bucket's own error code and message. */
export async function putObject(t: S3Target, key: string, body: Buffer, contentType = "application/json", now = new Date()) {
  const base = new URL(t.endpoint);
  const path = `${base.pathname.replace(/\/$/, "")}/${t.bucket}/${key}`;
  const headers: Record<string, string> = {
    host: base.host,
    "x-amz-date": amzDate(now),
    "x-amz-content-sha256": sha256(body),
    "content-type": contentType,
  };
  const authorization = signV4({ method: "PUT", path, headers, region: t.region, accessKeyId: t.accessKeyId, secretAccessKey: t.secretAccessKey });
  const url = `${base.protocol}//${base.host}${encode(path, true)}`;
  // fetch sets Host itself, from the URL, to the same value that was signed.
  const sent = Object.fromEntries(Object.entries(headers).filter(([k]) => k !== "host"));
  const r = await fetch(url, { method: "PUT", headers: { ...sent, authorization }, body: new Uint8Array(body), signal: AbortSignal.timeout(120_000) });
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1];
    const message = /<Message>([^<]+)<\/Message>/.exec(text)?.[1];
    throw new Error(`${r.status}${code ? ` ${code}` : ""}${message ? `: ${message}` : ""}`);
  }
}
