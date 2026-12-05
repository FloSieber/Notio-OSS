import { restorePageVersion } from "@/../services/collaboration/collaboration-service";
import { getPageHistoryIdentity } from "@/server/page-history-access";
import { isSameOriginRequest } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type RouteContext = { params: Promise<{ pageId: string; versionId: string }> };
const noStore = { "Cache-Control": "private, no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const POST = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403, headers: noStore });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400, headers: noStore });
  }
  if (!isRecord(body) || !Number.isSafeInteger(body.expectedGeneration) || (body.expectedGeneration as number) < 0 ||
    body.omitUnavailableReferences !== undefined && typeof body.omitUnavailableReferences !== "boolean") {
    return Response.json({ error: "Restore-Revision ist ungültig." }, { status: 400, headers: noStore });
  }
  try {
    const { pageId, versionId } = await context.params;
    const identity = await getPageHistoryIdentity(new Headers(request.headers), pageId);
    if (!identity) return Response.json({ error: "Wiederherstellung ist nicht verfügbar." }, { status: 404, headers: noStore });
    const result = await restorePageVersion(
      identity,
      versionId,
      body.expectedGeneration as number,
      body.omitUnavailableReferences === true,
    );
    if (result.kind === "forbidden") return Response.json({ error: "Zum Wiederherstellen fehlt die Schreibberechtigung." }, { status: 403, headers: noStore });
    if (result.kind === "rate-limited") return Response.json({ error: "Das Tageslimit für Wiederherstellungen ist erreicht." }, { status: 429, headers: noStore });
    if (result.kind === "not-found") return Response.json({ error: "Version ist nicht verfügbar." }, { status: 404, headers: noStore });
    if (result.kind === "conflict") return Response.json({ error: "Die Seite wurde zwischenzeitlich geändert. Lade den Verlauf neu.", generation: result.generation }, { status: 409, headers: noStore });
    if (result.kind === "unavailable-references") return Response.json({ error: "Die Version enthält nicht mehr verfügbare Medien oder Datenbankeinbettungen.", count: result.count }, { status: 409, headers: noStore });
    if (result.kind !== "restored") return Response.json({ error: "Wiederherstellung ist für diesen Dokumentzustand nicht verfügbar." }, { status: 409, headers: noStore });
    return Response.json(result, { headers: noStore });
  } catch {
    return Response.json({ error: "Wiederherstellung ist fehlgeschlagen. Der aktuelle Stand blieb erhalten." }, { status: 503, headers: noStore });
  }
});
