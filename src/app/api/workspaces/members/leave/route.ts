import { leaveWorkspace } from "@/features/workspaces/workspace-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";
import { isSameOriginRequest } from "@/features/pages/page-validation";

export const POST = withWorkspaceAccess(async (request: Request) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  const result = await leaveWorkspace();
  if (result.kind === "transfer-required") return Response.json({ error: "Übertrage zuerst die Eigentümerschaft." }, { status: 409 });
  return result.kind === "left" ? Response.json({ ok: true }) : Response.json({ error: "Mitgliedschaft nicht gefunden." }, { status: 404 });
}, "write");