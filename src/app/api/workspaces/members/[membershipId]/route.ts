import { removeWorkspaceMember, updateWorkspaceMemberRole } from "@/features/workspaces/workspace-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";
import { isSameOriginRequest } from "@/features/pages/page-validation";

type Context = { params: Promise<{ membershipId: string }> };

export const PATCH = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Ungültige Anfrage." }, { status: 400 }); }
  const role = body && typeof body === "object" && "role" in body ? body.role : null;
  const { membershipId } = await context.params;
  const result = await updateWorkspaceMemberRole(membershipId, role);
  if (result.kind === "invalid") return Response.json({ error: "Ungültige Rolle oder Mitglieds-ID." }, { status: 400 });
  if (result.kind === "not-found") return Response.json({ error: "Mitglied wurde nicht gefunden oder ist Owner." }, { status: 404 });
  if (result.kind === "forbidden") return Response.json({ error: "Admins können keine anderen Admins ändern." }, { status: 403 });
  return Response.json({ ok: true });
}, "manage");

export const DELETE = withWorkspaceAccess(async (_request: Request, context: Context) => {
  if (!isSameOriginRequest(_request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  const { membershipId } = await context.params;
  const result = await removeWorkspaceMember(membershipId);
  if (result.kind === "not-found") return Response.json({ error: "Mitglied wurde nicht gefunden oder ist Owner." }, { status: 404 });
  if (result.kind === "forbidden") return Response.json({ error: "Admins können keine anderen Admins entfernen." }, { status: 403 });
  return Response.json({ ok: true });
}, "manage");