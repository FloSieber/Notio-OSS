import { searchRelationTargets, updateDatabaseRelationLinks, updateDatabaseRelationReciprocal } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOffset(value: string | null) {
  if (value === null) return 0;
  if (!/^\d+$/.test(value)) return null;
  const offset = Number(value);
  return Number.isSafeInteger(offset) && offset <= 10000 ? offset : null;
}

type Context = { params: Promise<{ databaseId: string; propertyId: string }> };

export const GET = withWorkspaceAccess(async (request: Request, context: Context) => {
  const { databaseId, propertyId } = await context.params;
  const url = new URL(request.url);
  const recordId = url.searchParams.get("recordId");
  const offset = parseOffset(url.searchParams.get("offset"));
  if (!isUuid(databaseId) || !isUuid(propertyId) || !recordId || !isUuid(recordId) || offset === null) {
    return Response.json({ error: "Datenbank, Property, Datensatz oder Suchposition ist ungültig." }, { status: 400 });
  }
  try {
    const result = await searchRelationTargets(databaseId, propertyId, recordId, url.searchParams.get("query") ?? "", offset);
    if (result.kind === "not-found") return Response.json({ error: "Relation oder Datensatz wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "invalid") return Response.json({ error: "Suchanfrage ist ungültig." }, { status: 400 });
    return Response.json({
      targetDatabaseId: result.targetDatabaseId,
      targetDatabaseTitle: result.targetDatabaseTitle,
      multiple: result.multiple,
      records: result.items,
      nextOffset: result.nextOffset,
    });
  } catch {
    return Response.json({ error: "Verknüpfbare Datensätze konnten nicht geladen werden." }, { status: 503 });
  }
});

export const PUT = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.recordId !== "string" || !isUuid(body.recordId) ||
    !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 0 || !Array.isArray(body.targetRecordIds)) {
    return Response.json({ error: "Relationsänderung ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId, propertyId } = await context.params;
    if (!isUuid(databaseId) || !isUuid(propertyId)) return Response.json({ error: "Relation wurde nicht gefunden." }, { status: 404 });
    const result = await updateDatabaseRelationLinks(databaseId, propertyId, body.recordId, body.expectedRevision as number, body.targetRecordIds);
    if (result.kind === "not-found") return Response.json({ error: "Relation oder Datensatz wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "conflict") return Response.json({ error: "Datensatz wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "cardinality-conflict") return Response.json({ error: "Ein Ziel ist bereits mit einem anderen Datensatz verknüpft; die Gegenrelation erlaubt nur eine Verknüpfung." }, { status: 409 });
    if (result.kind === "invalid-targets") return Response.json({ error: "Mindestens ein Ziel ist gelöscht oder gehört nicht zur Zieldatenbank." }, { status: 400 });
    if (result.kind === "invalid-value") return Response.json({ error: "Diese Relation erlaubt nur einen Zieldatensatz." }, { status: 400 });
    if (result.kind === "invalid") return Response.json({ error: "Relationsänderung ist ungültig." }, { status: 400 });
    return Response.json({ revision: result.revision, affectedDatabaseId: result.affectedDatabaseId });
  } catch {
    return Response.json({ error: "Relation konnte nicht gespeichert werden." }, { status: 503 });
  }
});

export const PATCH = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 0 || typeof body.reciprocal !== "boolean" ||
    ("reciprocalName" in body && typeof body.reciprocalName !== "string") || ("reciprocalMultiple" in body && typeof body.reciprocalMultiple !== "boolean")) {
    return Response.json({ error: "Gegenrelation oder Property-Revision ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId, propertyId } = await context.params;
    const result = await updateDatabaseRelationReciprocal({
      sourceDatabaseId: databaseId,
      sourcePropertyId: propertyId,
      expectedRevision: body.expectedRevision as number,
      reciprocal: body.reciprocal,
      reciprocalName: body.reciprocalName,
      reciprocalMultiple: body.reciprocalMultiple as boolean | undefined,
    });
    if (result.kind === "not-found") return Response.json({ error: "Relationsproperty wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "target-database-deleted") return Response.json({ error: "Die Zieldatenbank ist gelöscht und kann nicht bearbeitet werden." }, { status: 409 });
    if (result.kind === "cardinality-conflict") return Response.json({ error: "Die bestehenden Verknüpfungen überschreiten das Einzel-Limit. Entferne zuerst zusätzliche Links." }, { status: 409 });
    if (result.kind === "conflict") return Response.json({ error: "Relationsproperty wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "invalid") return Response.json({ error: "Gegenrelation ist ungültig." }, { status: 400 });
    return Response.json({ sourceProperty: result.sourceProperty, targetProperty: result.targetProperty, affectedDatabaseId: result.affectedDatabaseId });
  } catch {
    return Response.json({ error: "Gegenrelation konnte nicht aktualisiert werden." }, { status: 503 });
  }
});
