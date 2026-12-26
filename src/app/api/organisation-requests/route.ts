import { z } from "zod";
import { readJson, route } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { nameProblem } from "@/lib/names";
import { mailboxKey, submitRequest } from "@/lib/onboarding/organisations";

const clean = (min: number, max: number) =>
  z.string().trim().min(min).max(max).refine((n) => !nameProblem(n, min, max), "Names can't contain web addresses or special characters.");

const body = z.object({
  organisationName: clean(2, 120),
  kind: z.enum(["university", "school", "organisation", "programme"]),
  contactName: clean(2, 80),
  email: z.string().trim().toLowerCase().email().max(160),
  phone: z.string().trim().max(40).regex(/^[+\d\s()-]*$/, "Use only digits, spaces and + ( ) -.").optional(),
  students: z.number().int().min(1).max(100000).optional(),
  message: z.string().trim().max(1000).refine((m) => !/https?:\/\/|www\./i.test(m), "Leave out web addresses.").optional(),
});

/** A school, university or programme asks for Algojua. Public, so it is rate-limited by address and by email. */
export const POST = route(async (req) => {
  await rateLimit(`org-request:${clientIp(req)}`, 5, 60 * 60_000);
  const input = body.parse(await readJson(req));
  // victim+1@… and v.i.c.t.i.m@gmail.com reach the same inbox, so they count as one address.
  await rateLimit(`org-request-email:${mailboxKey(input.email)}`, 2, 24 * 60 * 60_000);
  // And a cap for everyone together, so the form can't be used to send mail at volume.
  await rateLimit("org-request-all", 60, 60 * 60_000);
  await submitRequest(input);
  return Response.json({ ok: true });
});
