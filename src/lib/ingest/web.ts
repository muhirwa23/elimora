import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import type { ParsedDocument } from "./types";
import { paragraphsFromHtml } from "./docx";
import { paginate } from "./text";
import { assertPublicUrl, publicLookup } from "../web/url";

// The SSRF guard is shared with the institution AI provider checks, so web import gets the same IPv6 hardening
// (fe80::/10 link-local, bracketed [::1], IPv4 embedded in IPv6) and the localhost/.internal hostname refusals.
export { isPrivateAddress, publicLookup } from "../web/url";
export { assertPublicUrl };

interface SimpleResponse { status: number; ok: boolean; headers: { get(name: string): string | null }; text(): Promise<string> }

/** One GET with the checked lookup, a 15 s timeout and a 3 MB body cap. No redirects are followed here. */
export function getOnce(url: URL, lookup: LookupFunction = publicLookup): Promise<SimpleResponse> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.get(url, { lookup, headers: { "user-agent": "AlgojuaBot/1.0 (+study material import)", accept: "text/html,text/plain;q=0.9" }, timeout: 15000 }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size <= 3_000_000) chunks.push(c);
        else res.destroy();
      });
      const done = () => {
        const status = res.statusCode ?? 0;
        resolve({
          status, ok: status >= 200 && status < 300,
          headers: { get: (n) => { const v = res.headers[n.toLowerCase()]; return Array.isArray(v) ? v[0] : v ?? null; } },
          text: async () => Buffer.concat(chunks).toString("utf8"),
        });
      };
      res.on("end", done);
      res.on("close", done);
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("The page took too long to answer.")));
    req.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "EPRIVATE" ? new Error("That address isn't a public website.") : e));
  });
}

export async function fetchWebPage(raw: string): Promise<{ parsed: ParsedDocument; finalUrl: string }> {
  let url = await assertPublicUrl(raw);
  let res: SimpleResponse | null = null;
  for (let hop = 0; hop < 4; hop++) {
    res = await getOnce(url);
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = await assertPublicUrl(new URL(res.headers.get("location")!, url).toString());
      continue;
    }
    break;
  }
  if (!res || !res.ok) throw new Error(`The page answered with status ${res?.status ?? "unknown"}.`);
  const type = res.headers.get("content-type") || "";
  if (!/html|text\/plain/.test(type)) throw new Error("That link isn't a web page. Download the file and upload it instead.");
  const body = await res.text();
  if (type.includes("text/plain")) {
    const { parsePlainText } = await import("./text");
    return { parsed: parsePlainText(body), finalUrl: url.toString() };
  }
  const { document } = parseHTML(body);
  const article = new Readability(document as unknown as Document).parse();
  const html = article?.content || document.body?.innerHTML || "";
  const paragraphs = paragraphsFromHtml(html);
  if (!paragraphs.length) throw new Error("No readable text was found on that page.");
  return { parsed: { title: article?.title || document.title || url.hostname, pages: paginate(paragraphs) }, finalUrl: url.toString() };
}
