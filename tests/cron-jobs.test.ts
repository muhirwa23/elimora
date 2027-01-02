import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/jobs", () => ({
  runJobs: vi.fn(),
}));

import { runJobs } from "@/lib/jobs";
import { GET } from "@/app/api/internal/cron/jobs/route";

const mockedRunJobs = vi.mocked(runJobs);

describe("GET /api/internal/cron/jobs", () => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    mockedRunJobs.mockReset();
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalSecret;
    }
  });

  it("returns 503 when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;
    const res = await GET(new Request("http://localhost/api/internal/cron/jobs"));
    expect(res.status).toBe(503);
    expect(mockedRunJobs).not.toHaveBeenCalled();
  });

  it("returns 401 when Authorization header is missing", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";
    const res = await GET(new Request("http://localhost/api/internal/cron/jobs"));
    expect(res.status).toBe(401);
    expect(mockedRunJobs).not.toHaveBeenCalled();
  });

  it("returns 401 when bearer token is wrong or has different length", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";

    const wrongSameLen = await GET(
      new Request("http://localhost/api/internal/cron/jobs", {
        headers: { authorization: "Bearer xxxxx-xxxxxx-xxxx-xxxxx" },
      }),
    );
    expect(wrongSameLen.status).toBe(401);

    const wrongDiffLen = await GET(
      new Request("http://localhost/api/internal/cron/jobs", {
        headers: { authorization: "Bearer short" },
      }),
    );
    expect(wrongDiffLen.status).toBe(401);

    const wrongScheme = await GET(
      new Request("http://localhost/api/internal/cron/jobs", {
        headers: { authorization: "Basic super-secret-cron-token" },
      }),
    );
    expect(wrongScheme.status).toBe(401);

    expect(mockedRunJobs).not.toHaveBeenCalled();
  });

  it("runs jobs and returns 200 with valid bearer token", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";
    mockedRunJobs.mockResolvedValueOnce(3);

    const res = await GET(
      new Request("http://localhost/api/internal/cron/jobs", {
        headers: { authorization: "Bearer super-secret-cron-token" },
      }),
    );

    expect(res.status).toBe(200);
    // Only jobs that fit this 60-second route: reading documents (minutes long) is left to the longer runs.
    expect(mockedRunJobs).toHaveBeenCalledWith(50_000, { kinds: ["study_set", "exam", "safety_recheck"], stopAt: expect.any(Number) });
    const stopAt = mockedRunJobs.mock.calls[0][1]!.stopAt!;
    expect(stopAt - Date.now()).toBeLessThanOrEqual(55_000);
    const body = (await res.json()) as { ok: boolean; processed: number; durationMs: number };
    expect(body.ok).toBe(true);
    expect(body.processed).toBe(3);
    expect(typeof body.durationMs).toBe("number");
    expect(body.durationMs).toBeGreaterThanOrEqual(0);
  });
});
