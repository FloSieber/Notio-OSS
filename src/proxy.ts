import { NextResponse, type NextRequest } from "next/server";
import { checkWorkspaceAccess } from "@/server/workspace-access";

function isPublicPath(pathname: string) {
  return pathname === "/login" || pathname.startsWith("/api/auth/") ||
    pathname === "/api/auth" || pathname === "/api/health" || pathname === "/select-workspace" ||
    pathname === "/invite" || pathname.startsWith("/invite/") || pathname === "/api/invitations/accept";
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  try {
    const result = await checkWorkspaceAccess(request.headers);
    if (result.kind === "authorized") return NextResponse.next();
    if (result.kind === "workspace-required" && !pathname.startsWith("/api/")) {
      return NextResponse.redirect(new URL("/select-workspace", request.url));
    }

    if (pathname.startsWith("/api/")) {
      return Response.json(
        { error: result.kind === "unauthenticated" ? "Für diesen Workspace ist eine gültige Sitzung erforderlich." : "Für diesen Workspace ist keine Berechtigung erteilt." },
        { status: result.kind === "unauthenticated" ? 401 : 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const loginURL = new URL("/login", request.url);
    loginURL.searchParams.set("returnTo", `${pathname}${search}`);
    return NextResponse.redirect(loginURL);
  } catch {
    return Response.json(
      { error: "Authentifizierung ist vorübergehend nicht verfügbar." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)", "/api/:path*"],
};