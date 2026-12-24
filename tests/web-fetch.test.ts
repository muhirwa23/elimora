import http from "node:http";
import dns from "node:dns";
import type { AddressInfo, LookupFunction } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertPublicUrl, getOnce } from "@/lib/ingest/web";

let server: http.Server;
let port = 0;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/big") { res.writeHead(200, { "content-type": "text/html" }); res.end("x".repeat(4_000_000)); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<html><body><p>Hello cells</p></body></html>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());

// Stands in for a normal resolver in the happy-path tests (the real one refuses this local server, as it should).
const anyLookup: LookupFunction = (host, opts, cb) => dns.lookup(host, opts as dns.LookupAllOptions, cb as never);

describe("web page import transport", () => {
  it("reads a page and caps the body at 3 MB", async () => {
    const ok = await getOnce(new URL(`http://localhost:${port}/`), anyLookup);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("Hello cells");
    const big = await getOnce(new URL(`http://localhost:${port}/big`), anyLookup);
    expect((await big.text()).length).toBeLessThanOrEqual(3_000_000);
  });

  it("refuses to connect to an internal address at connection time, not only in the first check", async () => {
    // This is what a DNS-rebinding attack looks like after assertPublicUrl has passed: the name now points inside.
    await expect(getOnce(new URL(`http://localhost:${port}/`))).rejects.toThrow(/isn't a public website/);
  });

  it("refuses internal and non-web addresses up front", async () => {
    for (const u of ["http://127.0.0.1/", "http://10.1.2.3/", "http://169.254.169.254/latest/meta-data", "http://[::1]/", "file:///etc/passwd", "ftp://example.org/"]) {
      await expect(assertPublicUrl(u)).rejects.toThrow();
    }
  });
});
