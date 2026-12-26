import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

/** Optimistic check only (is there a session cookie?): real authorisation happens in every API route. */
export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const login = path.startsWith("/institution") ? "/institution/login" : path.startsWith("/platform") ? "/platform/login" : "/login";
  if (path === login || path === "/institution/signup") return NextResponse.next();
  if (!getSessionCookie(req, { cookiePrefix: "elimora" })) {
    const url = new URL(login, req.url);
    url.searchParams.set("next", `${path}${req.nextUrl.search}`);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/app/:path*", "/institution/:path*", "/platform/:path*"] };
