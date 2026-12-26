import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export const badRequest = (msg: string) => new HttpError(400, msg, "bad_request");
export const unauthorized = (msg = "Please sign in.") => new HttpError(401, msg, "unauthorized");
export const forbidden = (msg = "You don't have access to this.") => new HttpError(403, msg, "forbidden");
export const notFound = (msg = "Not found.") => new HttpError(404, msg, "not_found");

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/** Wrap a route handler so thrown HttpErrors and validation errors become JSON responses. */
/**
 * Cross-site request check for state-changing calls: a browser always sends Origin on a cross-site POST/PATCH/DELETE,
 * so a request whose Origin is another site is refused. (Session cookies are SameSite=Lax as well; this is the second lock.)
 * Requests without Origin (server-to-server, scripts) pass, since they carry no victim's cookies.
 */
function crossSite(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return false;
  const origin = req.headers.get("origin");
  if (!origin || origin === "null") return origin === "null";
  try {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export function route<C>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    if (crossSite(req)) return Response.json({ error: "Cross-site requests aren't allowed.", code: "cross_site" }, { status: 403 });
    try {
      return await handler(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) {
        return Response.json({ error: err.message, code: err.code }, { status: err.status });
      }
      if (err instanceof ZodError) {
        const first = err.issues[0];
        const where = first?.path?.join(".");
        return Response.json(
          { error: where ? `${where}: ${first.message}` : first?.message || "Invalid input", code: "invalid" },
          { status: 400 },
        );
      }
      const pgCode = (err as { code?: string })?.code;
      if (pgCode === "22P02") return Response.json({ error: "Not found.", code: "not_found" }, { status: 404 });
      if (pgCode === "23505") return Response.json({ error: "That already exists.", code: "conflict" }, { status: 409 });
      if (pgCode === "23514" || pgCode === "23503") {
        return Response.json({ error: "That change isn't allowed.", code: "constraint" }, { status: 400 });
      }
      console.error(err);
      return Response.json({ error: "Something went wrong on our side. Please try again." }, { status: 500 });
    }
  };
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw badRequest("Expected a JSON body.");
  }
}
