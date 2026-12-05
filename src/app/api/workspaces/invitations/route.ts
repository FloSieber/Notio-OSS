import { createWorkspaceInvitation } from "@/features/workspaces/workspace-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";
import { isSameOriginRequest } from "@/features/pages/page-validation";

export const POST = withWorkspaceAccess(async (request: Request) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Ungültige Anfrage." }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const origin = process.env.BETTER_AUTH_URL;
  if (!origin) return Response.json({ error: "App-Origin ist nicht konfiguriert." }, { status: 503 });
  const result = await createWorkspaceInvitation(payload.email, payload.role, origin);
  if (result.kind === "invalid") return Response.json({ error: "E-Mail oder Rolle ist ungültig." }, { status: 400 });
  if (result.kind === "already-member") return Response.json({ error: "Diese Person ist bereits Mitglied." }, { status: 409 });
  if (result.kind === "conflict") return Response.json({ error: "Einladung wurde parallel geändert. Bitte erneut versuchen." }, { status: 409 });
  return Response.json({ invitation: result.invitation, inviteUrl: result.inviteUrl }, { status: 201, headers: { "Cache-Control": "no-store" } });
}, "manage");