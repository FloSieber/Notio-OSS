import { createDatabase, listWorkspaceDatabases } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const GET = withWorkspaceAccess(async () => {
  try {
    return Response.json({ databases: await listWorkspaceDatabases() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Datenbanken konnten nicht geladen werden." }, { status: 503 });
  }
});

export const POST = withWorkspaceAccess(async (request: Request) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || (body.parentId !== undefined && body.parentId !== null &&
    (typeof body.parentId !== "string" || !isUuid(body.parentId)))) {
    return Response.json({ error: "Datenbanktitel oder übergeordnete Seite ist ungültig." }, { status: 400 });
  }

  try {
    const result = await createDatabase(body.title, body.parentId === undefined ? null : body.parentId as string | null);
    if (result.kind === "invalid") return Response.json({ error: "Datenbanktitel ist ungültig." }, { status: 400 });
    if (result.kind === "invalid-parent") return Response.json({ error: "Übergeordnete Seite wurde nicht gefunden." }, { status: 404 });
    return Response.json({ databaseId: result.databaseId, pageId: result.pageId, title: result.title }, { status: 201 });
  } catch {
    return Response.json({ error: "Datenbank konnte nicht erstellt werden." }, { status: 503 });
  }
});
