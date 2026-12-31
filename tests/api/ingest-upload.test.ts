/* eslint-disable @typescript-eslint/no-explicit-any */
// Course upload through the API: photos of notes and scanned PDFs are read by a model that can see (the scripted
// demo model on port 4020 stands in for it, through the school's own OpenAI-compatible provider), with page numbers,
// tables and formulas kept; and a 100-page text PDF is timed from upload to ready.
// Needs the dev server on 3100 and the demo model (tests/e2e/demo-llm.mjs) on 4020.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, BASE, Client, newInstitution, sql } from "./helpers";
import { bookPages, makePdf, TINY_JPEG } from "../ingest-fixtures";

type Person = Awaited<ReturnType<typeof addPerson>>;
let teacher: Person, student: Person, minor: Person;
let institutionId = "";
let course = "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uid = async (p: Person) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${p.email}`)[0].id;

async function upload(c: Client, spaceId: string, name: string, bytes: Uint8Array, mime: string, title?: string) {
  const form = new FormData();
  form.append("file", new Blob([Buffer.from(bytes)], { type: mime }), name);
  form.append("purpose", "material");
  if (title) form.append("title", title);
  const res = await fetch(`${BASE}/api/spaces/${spaceId}/documents`, {
    method: "POST",
    headers: { origin: BASE, "x-forwarded-for": c.ip, cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
    body: form,
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

async function waitRead(c: Client, docId: string, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  let last: any = null;
  while (Date.now() < end) {
    last = (await c.get(`/api/documents/${docId}`)).body?.document;
    if (last?.status === "ready" || last?.status === "failed") return last;
    await sleep(150);
  }
  throw new Error(`document never read: ${JSON.stringify(last)}`);
}

const chunksOf = (docId: string) =>
  sql<{ pageNo: number; text: string; embedded: boolean }[]>`select page_no, text, embedding is not null as embedded from chunks where document_id = ${docId} order by page_no, para_no`;

beforeAll(async () => {
  await sql`delete from rate_limits`;
  const A = await newInstitution("university", "Vision University");
  institutionId = A.institutionId;
  const saved = await A.owner.req("PUT", "/api/admin/provider", {
    name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "demo" }], defaultModel: "demo", embeddingModel: "demo-embed",
  });
  expect(saved.status).toBe(200);
  teacher = await addPerson(A.owner, "teacher");
  student = await addPerson(A.owner, "student");
  minor = await addPerson(A.owner, "student");
  const r = await A.owner.post("/api/institution/courses", { name: "Biology", courseCode: "BIO2", teacherIds: [await uid(teacher)] });
  course = r.body.id;
  await teacher.client.post(`/api/institution/courses/${course}/students`, { userIds: [await uid(student)] });
});

afterAll(async () => {
  await sql.end();
});

describe("photos of notes", { timeout: 120_000 }, () => {
  it("reads a lecturer's photo into one page, with its table and formula, named from the notes", async () => {
    const up = await upload(teacher.client, course, "IMG_2041.jpg", TINY_JPEG, "image/jpeg");
    expect(up.status).toBe(200);
    const doc = await waitRead(teacher.client, up.body.id);
    expect(doc).toMatchObject({ status: "ready", kind: "image", pageCount: 1, title: "Photosynthesis" });
    const chunks = await chunksOf(up.body.id);
    expect(chunks.every((c) => c.pageNo === 1)).toBe(true);
    const all = chunks.map((c) => c.text).join("\n");
    expect(all).toContain("| Factor | Effect on the rate |\n|---|---|");
    expect(all).toContain("$$6CO_2 + 6H_2O");
    expect(chunks.every((c) => c.embedded)).toBe(true);
    const [file] = await sql<{ mime: string }[]>`select mime from document_files where document_id = ${up.body.id}`;
    expect(file.mime).toBe("image/jpeg");
    const usage = await sql<{ purpose: string; model: string; ok: boolean }[]>`select purpose, model, ok from ai_usage where institution_id = ${institutionId} and purpose = 'read_photo'`;
    expect(usage).toEqual([{ purpose: "read_photo", model: "demo", ok: true }]);
  });

  it("lets a student add a photo to their own library, or says plainly that nothing here can read photos", async () => {
    const spaces = (await student.client.get("/api/spaces")).body.spaces as { id: string; kind: string }[];
    const mine = spaces.find((s) => s.kind === "personal")!;
    const up = await upload(student.client, mine.id, "page.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), "image/png");
    // A personal library uses the server's own model: Gemini reads photos; a dev server without it can't.
    if (up.status === 400) {
      expect(up.body.error).toBe("Photos of notes can't be read here yet: no AI model that can see pictures is set up. Type or paste the notes instead.");
      return;
    }
    expect(up.status).toBe(200);
    expect(await waitRead(student.client, up.body.id)).toMatchObject({ status: "ready", kind: "image" });
  });

  it("refuses a file that only pretends to be a photo", async () => {
    const up = await upload(teacher.client, course, "notes.jpg", new Uint8Array(Buffer.from("%PDF-1.4 not a photo")), "image/jpeg");
    expect(up.status).toBe(400);
    expect(up.body.error).toMatch(/doesn't look like a real JPG/);
    const odd = await upload(teacher.client, course, "notes.heic", TINY_JPEG, "image/heic");
    expect(odd.status).toBe(400);
    expect(odd.body.error).toMatch(/photo of notes/);
  });

  it("keeps a photo from a student under 16 away from the AI until a guardian consents", async () => {
    const id = await uid(minor);
    await sql`update users set needs_guardian_consent = true, guardian_consent_at = null where id = ${id}`;
    const spaces = (await minor.client.get("/api/spaces")).body.spaces as { id: string; kind: string }[];
    const mine = spaces.find((s) => s.kind === "personal")!;
    const up = await upload(minor.client, mine.id, "notes.jpg", TINY_JPEG, "image/jpeg");
    expect(up.status).toBe(400);
    expect(up.body.error).toMatch(/consent/);
    // A scan by the same student is kept, but not read, until consent.
    const scan = await upload(minor.client, mine.id, "scan.pdf", makePdf([null, null]), "application/pdf");
    expect(scan.status).toBe(200);
    const doc = await waitRead(minor.client, scan.body.id);
    expect(doc.status).toBe("failed");
    expect(doc.error).toMatch(/scan.*consent/);
    const calls = await sql<{ n: number }[]>`select count(*)::int as n from ai_usage where user_id = ${id} and purpose in ('read_photo', 'read_scan')`;
    expect(calls[0].n).toBe(0);
  });
});

describe("scanned PDFs", { timeout: 120_000 }, () => {
  it("reads a 20-page scan page by page, so citations keep their page numbers", async () => {
    const up = await upload(teacher.client, course, "scan.pdf", makePdf(Array.from({ length: 20 }, () => null)), "application/pdf", "Scanned week 4");
    expect(up.status).toBe(200);
    const doc = await waitRead(teacher.client, up.body.id);
    expect(doc).toMatchObject({ status: "ready", kind: "pdf", pageCount: 20, title: "Scanned week 4" });
    const chunks = await chunksOf(up.body.id);
    const pagesSeen = [...new Set(chunks.map((c) => c.pageNo))];
    expect(pagesSeen).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    // Each request carries only its own pages (1-15, then 16-20 as a PDF of 5 pages), and the demo model numbers
    // them by their place in that PDF: page 16 comes back as "page 1" and is put on page 16.
    const inPart = (n: number) => ((n - 1) % 15) + 1;
    for (const c of chunks.filter((x) => !x.text.startsWith("Scanned lesson") && !x.text.startsWith("$$"))) expect(c.text).toContain(`scanned page ${inPart(c.pageNo)}.`);
    expect(chunks.some((c) => c.pageNo === 17 && c.text === "$$E_{2} = m c^2$$")).toBe(true);
    // Its pages keep the scan's own size, so the reader still shows the scanned page.
    const [p] = await sql<{ width: number; height: number }[]>`select width, height from pages where document_id = ${up.body.id} and page_no = 1`;
    expect([Number(p.width), Number(p.height)]).toEqual([612, 792]);
    const parts = await sql<{ n: number }[]>`select count(*)::int as n from ai_usage where institution_id = ${institutionId} and purpose = 'read_scan' and ok`;
    expect(parts[0].n).toBe(2); // 20 pages in parts of 15
  });
});

describe("a 100-page PDF", { timeout: 180_000 }, () => {
  it("is ready well within 2 minutes", async () => {
    const bytes = makePdf(bookPages(100), "Biology for S5");
    const [{ t0 }] = await sql<{ t0: Date }[]>`select now() as t0`;
    const started = Date.now();
    const up = await upload(teacher.client, course, "biology.pdf", bytes, "application/pdf");
    expect(up.status).toBe(200);
    const uploadedMs = Date.now() - started;
    const doc = await waitRead(teacher.client, up.body.id);
    const readyMs = Date.now() - started;
    expect(doc).toMatchObject({ status: "ready", pageCount: 100 });
    let chunks = await chunksOf(up.body.id);
    while (chunks.some((c) => !c.embedded) && Date.now() - started < 170_000) {
      await sleep(200);
      chunks = await chunksOf(up.body.id);
    }
    const embeddedMs = Date.now() - started;
    const [emb] = await sql<{ n: number }[]>`select count(*)::int as n from ai_usage where institution_id = ${institutionId} and purpose = 'embed' and created_at >= ${t0}`;
    console.info(
      `[ingest-100] ${(bytes.byteLength / 1024).toFixed(0)} KB, upload ${uploadedMs} ms, upload to ready ${readyMs} ms, to every passage embedded ${embeddedMs} ms; ` +
        `${chunks.length} passages, ${emb.n} embeddings requests`,
    );
    expect(readyMs).toBeLessThan(120_000);
    expect(chunks.every((c) => c.embedded)).toBe(true);
  });
});
