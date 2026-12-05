import { getAuthenticatedUser, checkWorkspaceAccess } from "@/server/workspace-access";
import { setActiveWorkspaceCookie } from "@/server/workspace-cookie";
import { isSameOriginRequest } from "@/features/pages/page-validation";

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  const headers = new Headers(request.headers);
  if (!await getAuthenticatedUser(headers)) {
    return Response.json({ error: "Anmeldung erforderlich." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Ungültige Anfrage." }, { status: 400 }); }
  const workspaceId = body && typeof body === "object" && "workspaceId" in body ? body.workspaceId : null;
  if (typeof workspaceId !== "string") return Response.json({ error: "Workspace-ID fehlt." }, { status: 400 });
  const access = await checkWorkspaceAccess(headers, workspaceId);
  if (access.kind !== "authorized") {
    return Response.json({ error: "Für diesen Workspace besteht keine Mitgliedschaft." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  await setActiveWorkspaceCookie(workspaceId);
  return Response.json({ workspaceId }, { headers: { "Cache-Control": "no-store" } });
}