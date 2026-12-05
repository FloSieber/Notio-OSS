import { createDatabaseView } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const POST = withWorkspaceAccess(async (request: Request, context: { params: Promise<{ databaseId: string }> }) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.name !== "string" ||
    ("type" in body && body.type !== "TABLE" && body.type !== "BOARD" && body.type !== "CALENDAR" && body.type !== "GALLERY") ||
    ("duplicateViewId" in body && (typeof body.duplicateViewId !== "string" || !isUuid(body.duplicateViewId)))) {
    return Response.json({ error: "Ansichtsname ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId } = await context.params;
    if (!isUuid(databaseId)) return Response.json({ error: "Datenbank wurde nicht gefunden." }, { status: 404 });
    const result = await createDatabaseView(databaseId, body.name, body.type ?? "TABLE", body.duplicateViewId);
    if (result.kind === "not-found") return Response.json({ error: "Datenbank wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "invalid") return Response.json({ error: "Ansichtsname ist ungültig." }, { status: 400 });
    if (result.kind === "duplicate-name") return Response.json({ error: "Eine Ansicht mit diesem Namen existiert bereits." }, { status: 409 });
    if (result.kind === "conflict") return Response.json({ error: "Ansichten wurden zwischenzeitlich geändert. Bitte aktualisieren." }, { status: 409 });
    if (result.kind === "invalid-config") return Response.json({ error: "Ansichtskonfiguration ist ungültig." }, { status: 400 });
    return Response.json({ view: result.view }, { status: 201 });
  } catch {
    return Response.json({ error: "Ansicht konnte nicht erstellt werden." }, { status: 503 });
  }
});
