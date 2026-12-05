import { createDatabaseBoardRecord, createDatabaseRecord } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Context = { params: Promise<{ databaseId: string; viewId: string }> };

export const POST = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.title !== "string" || (typeof body.groupId !== "string" && typeof body.date !== "string") ||
    !Number.isSafeInteger(body.expectedViewRevision) || (body.expectedViewRevision as number) < 0) {
    return Response.json({ error: "Kartentitel, Gruppe oder View-Revision ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId, viewId } = await context.params;
    if (!isUuid(databaseId) || !isUuid(viewId)) return Response.json({ error: "Datenbank oder Ansicht wurde nicht gefunden." }, { status: 404 });
    if (typeof body.date === "string" || body.grouped === true) {
      const result = await createDatabaseRecord(databaseId, { viewId, expectedViewRevision: body.expectedViewRevision as number, date: typeof body.date === "string" ? body.date : undefined, groupId: typeof body.groupId === "string" ? body.groupId : undefined, title: body.title });
      if (result.kind === "not-found") return Response.json({ error: "Datenbank oder Ansicht wurde nicht gefunden." }, { status: 404 });
      if (result.kind === "conflict") return Response.json({ error: "Ansicht wurde zwischenzeitlich geändert. Bitte aktualisieren." }, { status: 409 });
      if (result.kind !== "created") return Response.json({ error: "Datum oder Gruppierungskonfiguration ist ungültig." }, { status: 400 });
      return Response.json({ record: result }, { status: 201 });
    }
    const result = await createDatabaseBoardRecord(databaseId, viewId, body.expectedViewRevision as number, body.groupId as string, body.title);
    if (result.kind === "not-found") return Response.json({ error: "Datenbank oder Ansicht wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "conflict") return Response.json({ error: "Ansicht wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "invalid-group") return Response.json({ error: "Die Zielgruppe existiert nicht mehr." }, { status: 400 });
    if (result.kind === "invalid-config") return Response.json({ error: "Board-Konfiguration ist ungültig." }, { status: 400 });
    if (result.kind === "title-property-missing") return Response.json({ error: "Titel-Property fehlt." }, { status: 409 });
    if (result.kind === "invalid") return Response.json({ error: "Kartenerstellung ist ungültig." }, { status: 400 });
    return Response.json({ record: result.record, view: result.view }, { status: 201 });
  } catch {
    return Response.json({ error: "Karte konnte nicht erstellt werden." }, { status: 503 });
  }
});