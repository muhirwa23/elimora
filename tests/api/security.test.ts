import { afterAll, describe, expect, it } from "vitest";
import { BASE, newInstitution, sql } from "./helpers";

afterAll(() => sql.end());

describe("security baseline", () => {
  it("refuses state-changing requests from another site, even with a valid session", async () => {
    const A = await newInstitution();
    const evil = await A.owner.req("POST", "/api/institution/codes", { label: "Planted" }, { origin: "https://evil.example" });
    expect(evil.status).toBe(403);
    expect(evil.body.code).toBe("cross_site");
    const nullOrigin = await A.owner.req("PATCH", "/api/institution/settings", { name: "Hijacked" }, { origin: "null" });
    expect(nullOrigin.status).toBe(403);
    const codes = (await A.owner.get("/api/institution/codes")).body.codes;
    expect(codes.some((c: { label: string }) => c.label === "Planted")).toBe(false);
    // Same-site requests still work, and reads are unaffected.
    expect((await A.owner.post("/api/institution/codes", { label: "Real" })).status).toBe(200);
    expect((await A.owner.req("GET", "/api/institution/codes", undefined, { origin: "https://evil.example" })).status).toBe(200);
  });

  it("sends protective headers on pages and API responses", async () => {
    for (const path of ["/login", "/api/health"]) {
      const res = await fetch(BASE + path);
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(res.headers.get("x-powered-by")).toBeNull();
    }
  });

  it("keeps session cookies out of reach of page scripts", async () => {
    const A = await newInstitution();
    const raw = await fetch(BASE + "/api/auth/sign-in/email", {
      method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "10.98.0.1" },
      body: JSON.stringify({ email: A.ownerEmail, password: "correct horse 1" }),
    });
    const cookie = raw.headers.getSetCookie().find((c) => c.startsWith("elimora.session_token"));
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });
});
