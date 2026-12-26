import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";

export default async function middleware(req: NextRequest) {
  if (await getToken({ req })) return NextResponse.next();
  const { pathname } = req.nextUrl;
  // Signed out, "/" is the landing page (app/(landing)/welcome). Tables still require signing in.
  if (pathname === "/") return NextResponse.rewrite(new URL("/welcome", req.url));
  const login = new URL("/login", req.url);
  login.searchParams.set("callbackUrl", pathname);
  return NextResponse.redirect(login);
}

// /local (the browser-only table) and /login stay public.
export const config = { matcher: ["/", "/doc/:path*", "/invitations"] };
