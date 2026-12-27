import dns from "node:dns/promises";
import net from "node:net";
import type { LookupFunction } from "node:net";

/**
 * SSRF guard shared by anything that fetches an address a user or an institution admin typed in.
 * An address counts as private when it is loopback, link-local, unique-local, carrier-grade NAT, multicast,
 * reserved, unspecified, or an IPv4 address embedded in IPv6 (mapped, compatible, NAT64, 6to4, Teredo) that is.
 */

function isPrivateV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 || // 10.0.0.0/8
    a === 127 || // 127.0.0.0/8
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10
    (a === 169 && b === 254) || // 169.254.0.0/16 (cloud metadata)
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
    (a === 192 && b === 168) || // 192.168.0.0/16
    a >= 224 // multicast, reserved, broadcast
  );
}

/** Expands an IPv6 address into its 8 hextets, or null when it isn't valid IPv6. */
function hextets(ip: string): number[] | null {
  let v = ip;
  // Dotted IPv4 tail, e.g. ::ffff:127.0.0.1
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (dotted) {
    if (!net.isIPv4(dotted[1])) return null;
    const [a, b, c, d] = dotted[1].split(".").map(Number);
    v = v.slice(0, -dotted[1].length) + ((a << 8) | b).toString(16) + ":" + ((c << 8) | d).toString(16);
  }
  if (!net.isIPv6(v)) return null;
  const halves = v.split("::");
  const parse = (s: string) => (s ? s.split(":").map((h) => parseInt(h, 16)) : []);
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const out = [...head, ...Array<number>(Math.max(0, fill)).fill(0), ...tail];
  return out.length === 8 && out.every((h) => Number.isInteger(h) && h >= 0 && h <= 0xffff) ? out : null;
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

export function isPrivateAddress(ip: string): boolean {
  let v = String(ip ?? "").trim().toLowerCase();
  // URL hostnames keep IPv6 brackets, and link-local addresses may carry a zone id.
  if (v.startsWith("[") && v.endsWith("]")) v = v.slice(1, -1);
  const zone = v.indexOf("%");
  if (zone >= 0) v = v.slice(0, zone);
  if (net.isIPv4(v)) return isPrivateV4(v);
  const h = hextets(v);
  if (!h) return true; // not an IP address we understand: refuse
  const zeros = (n: number) => h.slice(0, n).every((x) => x === 0);
  if (zeros(8)) return true; // ::
  if (zeros(7) && h[7] === 1) return true; // ::1
  // IPv4-mapped (::ffff:a.b.c.d) and deprecated IPv4-compatible (::a.b.c.d)
  if (zeros(5) && (h[5] === 0xffff || h[5] === 0)) return isPrivateV4(v4From(h[6], h[7]));
  // IPv4-translated ::ffff:0:a.b.c.d
  if (zeros(4) && h[4] === 0xffff && h[5] === 0) return isPrivateV4(v4From(h[6], h[7]));
  // NAT64 well-known prefix 64:ff9b::/96
  if (h[0] === 0x64 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) return isPrivateV4(v4From(h[6], h[7]));
  // 6to4 2002:V4ADDR::/48
  if (h[0] === 0x2002) return isPrivateV4(v4From(h[1], h[2]));
  // Teredo 2001:0::/32 hides the client IPv4 (inverted) in the last 32 bits; the server IPv4 is in hextets 2-3.
  if (h[0] === 0x2001 && h[1] === 0) return true;
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link local (fe80-febf)
  if ((h[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site local
  if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (h[0] === 0x100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
  if (h[0] === 0x2001 && h[1] === 0xdb8) return true; // 2001:db8::/32 documentation
  return false;
}

/** Strips brackets from an IPv6 URL hostname. */
export function bareHost(hostname: string): string {
  const h = hostname.trim();
  return h.startsWith("[") && h.endsWith("]") ? h.slice(1, -1) : h;
}

const NOT_PUBLIC = "That address isn't a public website.";

/** Only allow public http(s) addresses; refuse internal ones (SSRF guard). */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("That doesn't look like a web address.");
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error("Only http and https addresses are supported.");
  const host = bareHost(url.hostname).replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new Error(NOT_PUBLIC);
  let addrs: string[];
  if (net.isIP(host)) addrs = [host];
  else {
    try {
      addrs = (await dns.lookup(host, { all: true })).map((a) => a.address);
    } catch {
      throw new Error("That address couldn't be found.");
    }
  }
  if (!addrs.length || addrs.some(isPrivateAddress)) throw new Error(NOT_PUBLIC);
  return url;
}

/**
 * DNS lookup for the actual connection: every address is checked again here, so a name that resolved to a
 * public address during assertPublicUrl can't be switched to an internal one before connecting (DNS rebinding).
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true }).then(
    (addrs) => {
      const bad = !addrs.length || addrs.some((a) => isPrivateAddress(a.address));
      if (bad) return callback(Object.assign(new Error(NOT_PUBLIC), { code: "EPRIVATE" }), "", 4);
      if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: typeof addrs) => void)(null, addrs);
      callback(null, addrs[0].address, addrs[0].family);
    },
    (err) => callback(err, "", 4),
  );
};

/**
 * Whether an institution's custom AI provider address must be public. Always in production. Outside production the
 * local demo/mock model on localhost (e.g. :4020) is allowed unless ALLOW_PRIVATE_PROVIDER_URL=off forces the check.
 */
export function providerUrlMustBePublic(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV === "production") return true;
  return /^(off|0|false|no)$/i.test((env.ALLOW_PRIVATE_PROVIDER_URL ?? "").trim());
}
