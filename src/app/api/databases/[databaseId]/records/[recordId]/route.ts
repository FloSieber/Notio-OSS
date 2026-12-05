import { updateDatabaseRecordValue } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Context = { params: Promise<{ databaseId: string; recordId: string }> };

export const PATCH = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.propertyId !== "string" || !Number.isSafeInteger(body.expectedRevision) ||
    (body.expectedRevision as number) < 0 || !("value" in body)) {
    return Response.json({ error: "Property, Wert oder Revision ist ungültig." }, { status: 400 });
  }

  try {
    const { databaseId, recordId } = await context.params;
    if (!isUuid(databaseId) || !isUuid(recordId) || !isUuid(body.propertyId)) {
      return Response.json({ error: "Datenbank, Datensatz oder Property wurde nicht gefunden." }, { status: 404 });
    }
    const result = await updateDatabaseRecordValue(databaseId, recordId, body.expectedRevision as number, body.propertyId, body.value);
    if (result.kind === "not-found") return Response.json({ error: "Datenbank, Datensatz oder Property wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "conflict") return Response.json({ error: "Datensatz wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "invalid-value") return Response.json({ error: result.message }, { status: 400 });
    if (result.kind === "unsupported-property") return Response.json({ error: "Dieser Property-Typ ist noch nicht verfügbar." }, { status: 400 });
    if (result.kind === "invalid") return Response.json({ error: "Datensatzänderung ist ungültig." }, { status: 400 });
    return Response.json({ revision: result.revision, value: result.value });
  } catch {
    return Response.json({ error: "Property-Wert konnte nicht gespeichert werden." }, { status: 503 });
  }
});
