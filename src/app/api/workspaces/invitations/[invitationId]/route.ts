import { revokeWorkspaceInvitation, resendWorkspaceInvitation } from "@/features/workspaces/workspace-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";
import { isSameOriginRequest } from "@/features/pages/page-validation";

type Context = { params: Promise<{ invitationId: string }> };

export const DELETE = withWorkspaceAccess(async (_request: Request, context: Context) => {
  if (!isSameOriginRequest(_request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  const { invitationId } = await context.params;
  const result = await revokeWorkspaceInvitation(invitationId);
  return result.kind === "revoked" ? Response.json({ ok: true }) : Response.json({ error: "Einladung nicht gefunden." }, { status: 404 });
}, "manage");

export const POST = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  const { invitationId } = await context.params;
  const origin = process.env.BETTER_AUTH_URL;
  if (!origin) return Response.json({ error: "App-Origin ist nicht konfiguriert." }, { status: 503 });
  const result = await resendWorkspaceInvitation(invitationId, origin);
  return result.kind === "resent"
    ? Response.json({ invitation: result.invitation, inviteUrl: result.inviteUrl }, { headers: { "Cache-Control": "no-store" } })
    : Response.json({ error: "Einladung nicht gefunden." }, { status: 404 });
}, "manage");