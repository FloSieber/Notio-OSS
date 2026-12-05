import { deleteDatabaseProperty, updateDatabaseProperty } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Context = { params: Promise<{ databaseId: string; propertyId: string }> };

export const PATCH = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || Object.keys(body).length === 0 ||
    !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 0 ||
    ("name" in body && typeof body.name !== "string") ||
    ("type" in body && typeof body.type !== "string")) {
    return Response.json({ error: "Property-Änderung ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId, propertyId } = await context.params;
    const result = await updateDatabaseProperty(databaseId, propertyId, body.expectedRevision as number, {
      ...( "name" in body ? { name: body.name } : {}),
      ...( "type" in body ? { type: body.type } : {}),
      ...( "config" in body ? { config: body.config } : {}),
    });
    if (result.kind === "not-found") return Response.json({ error: "Database-Property wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "conflict") return Response.json({ error: "Property wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "title-property-protected") return Response.json({ error: "Die Titel-Property kann nicht in einen anderen Typ geändert werden." }, { status: 409 });
    if (result.kind === "title-property-exists") return Response.json({ error: "Eine Datenbank hat genau eine Titel-Property." }, { status: 409 });
    if (result.kind === "relation-type-protected") return Response.json({ error: "Relationen können nur über die Relationskonfiguration erstellt werden und nicht in skalare Properties umgewandelt werden." }, { status: 409 });
    if (result.kind === "conversion-failed") return Response.json({ error: "Vorhandene Werte lassen sich nicht verlustfrei in den neuen Property-Typ umwandeln." }, { status: 409 });
    if (result.kind === "invalid-config") return Response.json({ error: "Property-Konfiguration ist ungültig." }, { status: 400 });
    if (result.kind === "unsupported-property") return Response.json({ error: "Dieser Property-Typ ist noch nicht verfügbar." }, { status: 400 });
    if (result.kind === "invalid") return Response.json({ error: "Property-Änderung ist ungültig." }, { status: 400 });
    return Response.json({ property: result.property });
  } catch {
    return Response.json({ error: "Property konnte nicht aktualisiert werden." }, { status: 503 });
  }
});

export const DELETE = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Property-Revision ist ungültig." }, { status: 400 });
  }
  if (!isRecord(body) || !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 0) {
    return Response.json({ error: "Property-Revision ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId, propertyId } = await context.params;
    if (!isUuid(databaseId) || !isUuid(propertyId)) return Response.json({ error: "Property wurde nicht gefunden." }, { status: 404 });
    const result = await deleteDatabaseProperty(databaseId, propertyId, body.expectedRevision as number);
    if (result.kind === "not-found") return Response.json({ error: "Property wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "conflict") return Response.json({ error: "Property wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "title-property-protected") return Response.json({ error: "Die Titel-Property kann nicht gelöscht werden." }, { status: 409 });
    if (result.kind === "invalid") return Response.json({ error: "Property ist ungültig." }, { status: 400 });
    return Response.json({ deleted: true, ...(result.affectedDatabaseId ? { affectedDatabaseId: result.affectedDatabaseId } : {}) });
  } catch {
    return Response.json({ error: "Property konnte nicht gelöscht werden." }, { status: 503 });
  }
});
