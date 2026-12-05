import { createDatabaseProperty, reorderDatabaseProperties } from "@/features/databases/database-repository";
import { isImplementedPropertyType } from "@/features/databases/database-validation";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Context = { params: Promise<{ databaseId: string }> };

export const POST = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.name !== "string" || !isImplementedPropertyType(body.type)) {
    return Response.json({ error: "Property-Name oder Typ ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId } = await context.params;
    const result = await createDatabaseProperty(databaseId, body.name, body.type, body.config);
    if (result.kind === "not-found") return Response.json({ error: "Datenbank wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "invalid") return Response.json({ error: "Property ist ungültig oder kann nicht als zweite Titel-Property angelegt werden." }, { status: 400 });
    if (result.kind === "invalid-config") return Response.json({ error: "Property-Konfiguration ist ungültig." }, { status: 400 });
    return Response.json({ property: result.property }, { status: 201 });
  } catch {
    return Response.json({ error: "Property konnte nicht erstellt werden." }, { status: 503 });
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
  if (!isRecord(body) || !Array.isArray(body.propertyIds) || !body.propertyIds.every((id) => typeof id === "string" && isUuid(id))) {
    return Response.json({ error: "Property-Reihenfolge ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId } = await context.params;
    const result = await reorderDatabaseProperties(databaseId, body.propertyIds as string[]);
    if (result.kind === "invalid-properties") return Response.json({ error: "Property-Reihenfolge passt nicht zur Datenbank." }, { status: 400 });
    if (result.kind === "title-property-first") return Response.json({ error: "Die Titel-Property muss an erster Stelle bleiben." }, { status: 400 });
    if (result.kind === "invalid") return Response.json({ error: "Property-Reihenfolge ist ungültig." }, { status: 400 });
    return Response.json({ reordered: true });
  } catch {
    return Response.json({ error: "Property-Reihenfolge konnte nicht gespeichert werden." }, { status: 503 });
  }
});
