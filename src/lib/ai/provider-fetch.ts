import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { assertPublicUrl, providerUrlMustBePublic, publicLookup } from "../web/url";

const MAX_REDIRECTS = 3;

function requestUrl(input: RequestInfo | URL): URL {
  if (typeof input === "string") return new URL(input);
  if (input instanceof URL) return input;
  return new URL(input.url);
}

async function bodyOf(input: RequestInfo | URL, init?: RequestInit): Promise<{ body: Buffer | null; headers: Headers; method: string; signal: AbortSignal | null }> {
  const fromRequest = typeof input === "object" && !(input instanceof URL) ? input : null;
  const headers = new Headers(init?.headers ?? fromRequest?.headers);
  const method = (init?.method ?? fromRequest?.method ?? "GET").toUpperCase();
  const signal = init?.signal ?? fromRequest?.signal ?? null;
  let body: Buffer | null = null;
  const b = init?.body;
  if (b != null) {
    if (typeof b === "string") body = Buffer.from(b);
    else if (b instanceof ArrayBuffer) body = Buffer.from(b);
    else if (ArrayBuffer.isView(b)) body = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
    else if (b instanceof Blob) body = Buffer.from(await b.arrayBuffer());
    else if (b instanceof URLSearchParams) body = Buffer.from(b.toString());
    else body = Buffer.from(await new Response(b).arrayBuffer());
  } else if (fromRequest && fromRequest.body) {
    body = Buffer.from(await fromRequest.clone().arrayBuffer());
  }
  return { body, headers, method, signal };
}

function once(url: URL, method: string, headers: Headers, body: Buffer | null, signal: AbortSignal | null): Promise<{ status: number; statusText: string; headers: Headers; stream: Readable }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === "https:" ? https : http;
    const h: Record<string, string> = {};
    headers.forEach((v, k) => {
      // Let the transport set these itself.
      if (k !== "host" && k !== "content-length" && k !== "connection" && k !== "accept-encoding") h[k] = v;
    });
    if (body) h["content-length"] = String(body.length);
    const req = mod.request(url, { method, headers: h, lookup: publicLookup }, (res) => {
      const out = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (Array.isArray(v)) v.forEach((x) => out.append(k, x));
        else if (v != null) out.set(k, String(v));
      }
      resolve({ status: res.statusCode ?? 0, statusText: res.statusMessage ?? "", headers: out, stream: res });
    });
    req.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "EPRIVATE" ? new Error("That address isn't a public website.") : e));
    if (signal) {
      if (signal.aborted) req.destroy(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
      else signal.addEventListener("abort", () => req.destroy(signal.reason instanceof Error ? signal.reason : new Error("aborted")), { once: true });
    }
    if (body) req.write(body);
    req.end();
  });
}

/**
 * fetch() for institution custom AI providers: the address is checked before connecting and every resolved address
 * is checked again at connection time (DNS rebinding). Redirects are followed only to addresses that pass the same check.
 */
export const guardedFetch: typeof fetch = async (input, init) => {
  let url = requestUrl(input);
  const { body, headers, method, signal } = await bodyOf(input, init);
  let m = method;
  let payload = body;
  for (let hop = 0; ; hop++) {
    await assertPublicUrl(url.toString());
    const res = await once(url, m, headers, payload, signal);
    const location = res.headers.get("location");
    if ([301, 302, 303, 307, 308].includes(res.status) && location && hop < MAX_REDIRECTS) {
      res.stream.resume();
      url = new URL(location, url);
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && m === "POST")) {
        m = "GET";
        payload = null;
      }
      continue;
    }
    const noBody = m === "HEAD" || res.status === 204 || res.status === 205 || res.status === 304;
    return new Response(noBody ? null : (Readable.toWeb(res.stream) as ReadableStream), { status: res.status, statusText: res.statusText, headers: res.headers });
  }
};

/** True when this provider is an institution's custom address that must only reach public hosts. */
export function guardProvider(p: { source: string }): boolean {
  return p.source === "institution" && providerUrlMustBePublic();
}
