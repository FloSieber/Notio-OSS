import { createManualPageVersion, listPageVersions } from "@/../services/collaboration/collaboration-service";
import { getPageHistoryIdentity } from "@/server/page-history-access";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type RouteContext = { params: Promise<{ pageId: string }> };
const noStore = { "Cache-Control": "private, no-store" };

export const GET = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  try {
    const { pageId } = await context.params;
    const identity = await getPageHistoryIdentity(new Headers(request.headers), pageId);
    if (!identity) return Response.json({ error: "Seitenverlauf ist nicht verfügbar." }, { status: 404, headers: noStore });
    const rawOffset = new URL(request.url).searchParams.get("offset") ?? "0";
    if (!/^\d{1,6}$/.test(rawOffset)) return Response.json({ error: "Versionsbereich ist ungültig." }, { status: 400, headers: noStore });
    const history = await listPageVersions(identity, Number(rawOffset));
    return Response.json(history, { headers: noStore });
  } catch {
    return Response.json({ error: "Versionsverlauf konnte nicht geladen werden." }, { status: 503, headers: noStore });
  }
});

export const POST = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  try {
    const { pageId } = await context.params;
    const identity = await getPageHistoryIdentity(new Headers(request.headers), pageId);
    if (!identity) return Response.json({ error: "Seitenverlauf ist nicht verfügbar." }, { status: 404, headers: noStore });
    const result = await createManualPageVersion(identity);
    if (result.kind === "forbidden") return Response.json({ error: "Zum Erstellen einer Version fehlt die Schreibberechtigung." }, { status: 403, headers: noStore });
    if (result.kind === "rate-limited") return Response.json({ error: "Das Tageslimit manueller Versionen ist erreicht." }, { status: 429, headers: noStore });
    const status = result.kind === "created" ? 201 : 200;
    return Response.json({ id: result.version.id, createdAt: result.version.createdAt, kind: result.kind }, { status, headers: noStore });
  } catch {
    return Response.json({ error: "Version konnte nicht erstellt werden." }, { status: 503, headers: noStore });
  }
});
