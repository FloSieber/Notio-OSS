import { listTrashedWorkspacePages } from "@/features/pages/page-repository";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

export const GET = withWorkspaceAccess(async () => {
  try {
    return Response.json({ pages: await listTrashedWorkspacePages() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Papierkorb konnte nicht geladen werden." }, { status: 503 });
  }
}, "manage");