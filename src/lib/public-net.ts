import dns from "node:dns";
import https from "node:https";
import net from "node:net";

/**
 * Requests to an address someone else typed: a webhook, a client's metadata
 * document. Only https, and only to the public internet. The check runs on
 * the address the connection actually opens, inside the socket's own DNS
 * lookup, so a name that answers with a public address when it's checked and
 * a private one a moment later (DNS rebinding) still can't reach this
 * server's own network.
 *
 * Pure apart from the network: no database, no settings.
 */

/** True for an address that isn't on the public internet: loopback, private, link-local, carrier NAT, unique local, multicast, reserved. */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    // ::ffff:7f00:1 and other mapped or translated forms carry an IPv4 address we can't vouch for.
    if (x.startsWith("::ffff:") || x.startsWith("64:ff9b:") || x.startsWith("2002:")) return true;
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true;
}

/** Whether a host name, as written in a URL, is one this server must never be asked to reach. */
export function isLocalName(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local") || (net.isIP(host) !== 0 && isPrivateAddress(host));
}

export class PrivateAddressError extends Error {
  constructor() {
    super("the host resolves to a private address, so nothing was sent");
  }
}

/**
 * The two calls that touch the network, in one object so tools/probe.mjs can
 * stand in for them and still exercise the address check, which runs inside
 * the lookup this module hands to the request.
 */
export const transport = { lookup: dns.lookup as typeof dns.lookup, request: https.request as typeof https.request };

/** A dns.lookup that refuses any answer on a private network. */
const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  transport.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = addresses as dns.LookupAddress[];
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) return callback(new PrivateAddressError(), "", 4);
    if ((options as dns.LookupOptions).all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

export type PublicResponse = { status: number; text: string };

/**
 * One https request to a public address. Redirects are not followed (a 3xx
 * comes back as it is), the answer is cut off past maxBytes, and the whole
 * thing gives up after timeoutMs.
 */
export function publicRequest(
  raw: string,
  init: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string; timeoutMs?: number; maxBytes?: number } = {},
): Promise<PublicResponse> {
  const url = new URL(raw);
  if (url.protocol !== "https:") return Promise.reject(new Error("only https addresses are allowed"));
  if (url.username || url.password) return Promise.reject(new Error("an address with a user name or password in it isn't allowed"));
  const literal = url.hostname.replace(/^\[|\]$/g, "");
  if (isLocalName(url.hostname)) return Promise.reject(new PrivateAddressError());
  const maxBytes = init.maxBytes ?? 64_000;
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: init.method ?? "GET",
        headers: { ...(init.headers ?? {}), ...(init.body !== undefined ? { "content-length": String(Buffer.byteLength(init.body)) } : {}) },
        // An address literal skips DNS, and was checked above.
        lookup: net.isIP(literal) ? undefined : publicLookup,
        timeout: init.timeoutMs ?? 5000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy(new Error(`the answer was larger than ${maxBytes} bytes`));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("it took too long to answer")));
    req.on("error", reject);
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}
