import { getAuthenticatedUser } from "@/server/workspace-access";
import { createWorkspaceForUser, listUserWorkspaces } from "@/features/workspaces/workspace-service";
import { setActiveWorkspaceCookie } from "@/server/workspace-cookie";
import { isSameOriginRequest } from "@/features/pages/page-validation";

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(new Headers(request.headers));
  if (!user) return Response.json({ error: "Anmeldung erforderlich." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  return Response.json({ workspaces: await listUserWorkspaces(user.id) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  const user = await getAuthenticatedUser(new Headers(request.headers));
  if (!user) return Response.json({ error: "Anmeldung erforderlich." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Ungültige Anfrage." }, { status: 400 }); }
  const name = body && typeof body === "object" && "name" in body ? body.name : null;
  const result = await createWorkspaceForUser(user.id, name);
  if (result.kind === "invalid") return Response.json({ error: "Der Workspace-Name muss 1 bis 80 Zeichen enthalten." }, { status: 400 });
  await setActiveWorkspaceCookie(result.id);
  return Response.json({ workspace: result }, { status: 201, headers: { "Cache-Control": "no-store" } });
}