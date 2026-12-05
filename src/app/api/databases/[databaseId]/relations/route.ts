import { createDatabaseRelation, searchRelationDatabases } from "@/features/databases/database-repository";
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

type Context = { params: Promise<{ databaseId: string }> };

export const GET = withWorkspaceAccess(async (request: Request, context: Context) => {
  const { databaseId } = await context.params;
  const url = new URL(request.url);
  const offset = parseOffset(url.searchParams.get("offset"));
  if (!isUuid(databaseId) || offset === null) return Response.json({ error: "Datenbank oder Suchposition ist ungültig." }, { status: 400 });
  try {
    const result = await searchRelationDatabases(databaseId, url.searchParams.get("query") ?? "", offset);
    if (result.kind === "not-found") return Response.json({ error: "Datenbank wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "invalid") return Response.json({ error: "Suchanfrage ist ungültig." }, { status: 400 });
    return Response.json({ databases: result.items, nextOffset: result.nextOffset });
  } catch {
    return Response.json({ error: "Zieldatenbanken konnten nicht geladen werden." }, { status: 503 });
  }
});

export const POST = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.name !== "string" || typeof body.targetDatabaseId !== "string" || !isUuid(body.targetDatabaseId) ||
    typeof body.sourceMultiple !== "boolean" || typeof body.reciprocal !== "boolean" ||
    ("reciprocalMultiple" in body && typeof body.reciprocalMultiple !== "boolean") ||
    (body.reciprocal && typeof body.reciprocalName !== "string")) {
    return Response.json({ error: "Relationskonfiguration ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId } = await context.params;
    const result = await createDatabaseRelation({
      sourceDatabaseId: databaseId,
      name: body.name,
      targetDatabaseId: body.targetDatabaseId,
      sourceMultiple: body.sourceMultiple,
      reciprocal: body.reciprocal,
      ...(typeof body.reciprocalMultiple === "boolean" ? { reciprocalMultiple: body.reciprocalMultiple } : {}),
      reciprocalName: body.reciprocalName,
    });
    if (result.kind === "not-found") return Response.json({ error: "Ausgangs- oder Zieldatenbank wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "duplicate-name") return Response.json({ error: "Der Relationsname ist in einer der Datenbanken bereits vergeben." }, { status: 409 });
    if (result.kind === "conflict") return Response.json({ error: "Datenbankstruktur wurde zwischenzeitlich geändert. Bitte erneut versuchen." }, { status: 409 });
    if (result.kind === "invalid") return Response.json({ error: "Relationskonfiguration ist ungültig." }, { status: 400 });
    return Response.json({ relation: result }, { status: 201 });
  } catch {
    return Response.json({ error: "Relation konnte nicht erstellt werden." }, { status: 503 });
  }
});
