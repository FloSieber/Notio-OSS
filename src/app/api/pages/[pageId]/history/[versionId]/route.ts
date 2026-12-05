import { getPageVersion } from "@/../services/collaboration/collaboration-service";
import { getPageHistoryIdentity } from "@/server/page-history-access";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type RouteContext = { params: Promise<{ pageId: string; versionId: string }> };
const noStore = { "Cache-Control": "private, no-store" };

export const GET = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  try {
    const { pageId, versionId } = await context.params;
    const identity = await getPageHistoryIdentity(new Headers(request.headers), pageId);
    if (!identity) return Response.json({ error: "Version ist nicht verfügbar." }, { status: 404, headers: noStore });
    const version = await getPageVersion(identity, versionId);
    if (!version) return Response.json({ error: "Version ist nicht verfügbar." }, { status: 404, headers: noStore });
    return Response.json({ version }, { headers: noStore });
  } catch {
    return Response.json({ error: "Vorschau konnte nicht geladen werden." }, { status: 503, headers: noStore });
  }
});
