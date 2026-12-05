import { getDatabasePageData, renameDatabase } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Context = { params: Promise<{ databaseId: string }> };

export const GET = withWorkspaceAccess(async (request: Request, context: Context) => {
  try {
    const { databaseId } = await context.params;
    const viewId = new URL(request.url).searchParams.get("viewId") ?? undefined;
    if (viewId !== undefined && !isUuid(viewId)) return Response.json({ error: "Ansicht wurde nicht gefunden." }, { status: 404 });
    const database = await getDatabasePageData(databaseId, viewId);
    if (!database) return Response.json({ error: "Datenbank wurde nicht gefunden." }, { status: 404 });
    return Response.json({ database }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Datenbank konnte nicht geladen werden." }, { status: 503 });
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
  if (!isRecord(body) || typeof body.title !== "string" || !Number.isSafeInteger(body.expectedRevision) ||
    (body.expectedRevision as number) < 0) {
    return Response.json({ error: "Titel oder Revision ist ungültig." }, { status: 400 });
  }

  try {
    const { databaseId } = await context.params;
    if (!isUuid(databaseId)) return Response.json({ error: "Datenbank wurde nicht gefunden." }, { status: 404 });
    const result = await renameDatabase(databaseId, body.expectedRevision as number, body.title);
    if (result.kind === "not-found") return Response.json({ error: "Datenbank wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "conflict") return Response.json({ error: "Datenbank wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "invalid") return Response.json({ error: "Datenbanktitel ist ungültig." }, { status: 400 });
    return Response.json({ title: result.title, revision: result.revision });
  } catch {
    return Response.json({ error: "Datenbanktitel konnte nicht gespeichert werden." }, { status: 503 });
  }
});
