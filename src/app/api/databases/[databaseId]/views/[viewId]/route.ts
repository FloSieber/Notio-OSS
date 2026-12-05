import { deleteDatabaseView, updateDatabaseView } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Context = { params: Promise<{ databaseId: string; viewId: string }> };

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
    ("position" in body && !Number.isSafeInteger(body.position))) {
    return Response.json({ error: "Ansichtsänderung ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId, viewId } = await context.params;
    if (!isUuid(databaseId) || !isUuid(viewId)) return Response.json({ error: "Ansicht wurde nicht gefunden." }, { status: 404 });
    const result = await updateDatabaseView(databaseId, viewId, body.expectedRevision as number, {
      ...( "name" in body ? { name: body.name } : {}),
      ...( "config" in body ? { config: body.config } : {}),
      ...( "position" in body ? { position: body.position } : {}),
    });
    if (result.kind === "not-found") return Response.json({ error: "Ansicht wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "conflict") return Response.json({ error: "Ansichtskonfiguration wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "invalid-config") return Response.json({ error: "Ansichtskonfiguration ist ungültig." }, { status: 400 });
    if (result.kind === "invalid") return Response.json({ error: "Ansichtsänderung ist ungültig." }, { status: 400 });
    if (result.kind === "invalid-position") return Response.json({ error: "Ansichtsposition ist ungültig." }, { status: 400 });
    if (result.kind === "duplicate-name") return Response.json({ error: "Eine Ansicht mit diesem Namen existiert bereits." }, { status: 409 });
    return Response.json({ view: result.view, ...( "views" in result ? { views: result.views } : {}) });
  } catch {
    return Response.json({ error: "Ansicht konnte nicht aktualisiert werden." }, { status: 503 });
  }
});

export const DELETE = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "View-Revision ist ungültig." }, { status: 400 });
  }
  if (!isRecord(body) || !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 0) {
    return Response.json({ error: "View-Revision ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId, viewId } = await context.params;
    if (!isUuid(databaseId) || !isUuid(viewId)) return Response.json({ error: "Ansicht wurde nicht gefunden." }, { status: 404 });
    const result = await deleteDatabaseView(databaseId, viewId, body.expectedRevision as number);
    if (result.kind === "not-found") return Response.json({ error: "Ansicht wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "conflict") return Response.json({ error: "Ansicht wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "last-view") return Response.json({ error: "Die letzte Ansicht kann nicht gelöscht werden." }, { status: 409 });
    if (result.kind === "invalid") return Response.json({ error: "Ansicht ist ungültig." }, { status: 400 });
    return Response.json({ deleted: true, views: result.views });
  } catch {
    return Response.json({ error: "Ansicht konnte nicht gelöscht werden." }, { status: 503 });
  }
});
