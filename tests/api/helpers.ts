/* eslint-disable @typescript-eslint/no-explicit-any */
// Helpers for API integration tests against a running Algojua server (BASE_URL) and its database (DATABASE_URL).
import postgres from "postgres";

export const BASE = process.env.ELIMORA_TEST_URL || "http://localhost:3100";
export const sql = postgres(process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora", {
  max: 2, transform: postgres.camel, onnotice: () => {},
});

let ipSeq = Math.floor(Math.random() * 200);
const uid = () => Math.random().toString(36).slice(2, 9);
export const email = (tag: string) => `${tag}-${uid()}@test.elimora.rw`;

export interface Res<T = any> { status: number; body: T; headers: Headers }

/** A browser-like client: keeps cookies, sends Origin, and comes from its own IP so rate limits don't collide. */
export class Client {
  cookies = new Map<string, string>();
  // Addresses outside the private ranges, which the auth layer treats as our own proxies and would fold into one
  // address: each test client then has its own sign-in and email-check limits, as real visitors do.
  ip = `198.${18 + (Math.floor(ipSeq / 250) % 2)}.${Math.floor(ipSeq / 500) % 250}.${(ipSeq++ % 250) + 1}`;
  async req<T = any>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Res<T>> {
    const headers: Record<string, string> = { origin: BASE, "x-forwarded-for": this.ip, ...extra };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const k = pair.slice(0, i), v = pair.slice(i + 1);
      if (!v || /max-age=0/i.test(c)) this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
    const text = await res.text();
    let parsed: unknown = text;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* not json */ }
    return { status: res.status, body: parsed as T, headers: res.headers };
  }
  get = <T = any>(p: string) => this.req<T>("GET", p);
  post = <T = any>(p: string, b: unknown = {}) => this.req<T>("POST", p, b);
  patch = <T = any>(p: string, b: unknown) => this.req<T>("PATCH", p, b);
  del = <T = any>(p: string) => this.req<T>("DELETE", p);
}

export async function lastMail(to: string, kind: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const [m] = await sql<{ bodyText: string }[]>`select body_text from mail_outbox where lower(to_email) = ${to.toLowerCase()} and kind = ${kind} order by created_at desc limit 1`;
    if (m) return m.bodyText;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`no ${kind} mail for ${to}`);
}

export const linkIn = (text: string) => {
  const m = text.match(new RegExp(`${BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/\\S+`));
  if (!m) throw new Error("no link in mail");
  return m[0];
};

/** Opens an emailed link like a browser would (cookies kept, one redirect hop recorded). */
export async function openLink(c: Client, url: string) {
  const u = new URL(url);
  return c.get(u.pathname + u.search);
}

export async function registerVerified(c: Client, body: Record<string, unknown>) {
  const e = (body.email as string) ?? email("u");
  const r = await c.post("/api/register", { password: "correct horse 1", name: "Test Person", ...body, email: e });
  if (r.status !== 200) throw new Error(`register failed ${r.status} ${JSON.stringify(r.body)}`);
  const v = await openLink(c, linkIn(await lastMail(e, "verify_email")));
  if (v.status >= 400) throw new Error(`verify failed ${v.status}`);
  return e;
}

export async function signIn(c: Client, e: string, password = "correct horse 1") {
  return c.post("/api/auth/sign-in/email", { email: e, password });
}

/** A fresh institution with its verified owner signed in. */
export async function newInstitution(kind = "university", name = `Inst ${uid()}`) {
  const owner = new Client();
  const e = await registerVerified(owner, { mode: "institution", institutionName: name, kind });
  const me = await owner.get("/api/institution/overview");
  return { owner, ownerEmail: e, institutionId: me.body.institution.id as string, name };
}

/** Invites someone and has them register + accept. Returns their signed-in client. */
export async function addPerson(admin: Client, role: string, extra: Record<string, unknown> = {}) {
  const c = new Client();
  const e = email(role);
  const inv = await admin.post("/api/institution/members", { emails: [e], role, ...extra });
  if (inv.status !== 200 || !inv.body.results[0].ok) throw new Error(`invite failed ${JSON.stringify(inv.body)}`);
  const id = linkIn(await lastMail(e, "invitation")).split("/invite/")[1];
  await registerVerified(c, { mode: "personal", email: e });
  const acc = await c.post(`/api/invitations/${id}`, extra.birthYear ? { birthYear: extra.birthYear } : {});
  if (acc.status !== 200) throw new Error(`accept failed ${acc.status} ${JSON.stringify(acc.body)}`);
  return { client: c, email: e, invitationId: id };
}
