import { acceptWorkspaceInvitation } from "@/features/workspaces/workspace-service";
import { getAuthenticatedUser } from "@/server/workspace-access";
import { setActiveWorkspaceCookie } from "@/server/workspace-cookie";
import { isSameOriginRequest } from "@/features/pages/page-validation";

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Ungültige Anfrage." }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const user = await getAuthenticatedUser(new Headers(request.headers));
  const result = await acceptWorkspaceInvitation({
    token: payload.token,
    name: payload.name,
    password: payload.password,
    signedInUserId: user?.id,
  });
  if (result.kind === "invalid") return Response.json({ error: "Einladung ist ungültig, abgelaufen oder wurde bereits verwendet." }, { status: 410 });
  if (result.kind === "sign-in-required") return Response.json({ error: "Melde dich mit der eingeladenen E-Mail-Adresse an, um fortzufahren." }, { status: 401 });
  if (result.kind === "invalid-account-details") return Response.json({ error: "Name und Passwort (10-128 Zeichen) sind erforderlich." }, { status: 400 });
  await setActiveWorkspaceCookie(result.workspaceId);
  return Response.json({ accepted: true, workspaceId: result.workspaceId }, { status: 200, headers: { "Cache-Control": "no-store" } });
}