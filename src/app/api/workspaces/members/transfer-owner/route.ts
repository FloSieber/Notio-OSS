import { transferWorkspaceOwnership } from "@/features/workspaces/workspace-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";
import { isSameOriginRequest } from "@/features/pages/page-validation";

export const POST = withWorkspaceAccess(async (request: Request) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Ungültige Anfrage." }, { status: 400 }); }
  const targetMembershipId = body && typeof body === "object" && "membershipId" in body ? body.membershipId : null;
  if (typeof targetMembershipId !== "string") return Response.json({ error: "Mitglieds-ID fehlt." }, { status: 400 });
  const result = await transferWorkspaceOwnership(targetMembershipId);
  if (result.kind === "conflict") return Response.json({ error: "Eigentümerschaft wurde parallel geändert." }, { status: 409 });
  if (result.kind === "not-found") return Response.json({ error: "Zielmitglied nicht gefunden." }, { status: 404 });
  return Response.json({ ok: true });
}, "owner");