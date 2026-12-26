import { describe, expect, it } from "vitest";
import { route } from "@/lib/http";

describe("route() Postgres error hardening", () => {
  it("maps Postgres 22P02 (invalid UUID syntax) to HTTP 404 not_found", async () => {
    const handler = route(async () => {
      const err = Object.assign(new Error('invalid input syntax for type uuid: "not-a-uuid"'), {
        code: "22P02",
      });
      throw err;
    });

    const res = await handler(new Request("http://localhost/api/spaces/not-a-uuid"), {});
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: "Not found.", code: "not_found" });
  });
});
