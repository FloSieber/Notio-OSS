import { createDatabaseRecord } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type Context = { params: Promise<{ databaseId: string }> };

export const POST = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  try {
    const { databaseId } = await context.params;
    if (!isUuid(databaseId)) return Response.json({ error: "Datenbank wurde nicht gefunden." }, { status: 404 });
    const result = await createDatabaseRecord(databaseId);
    if (result.kind === "not-found") return Response.json({ error: "Datenbank wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "invalid") return Response.json({ error: "Datenbank-ID ist ungültig." }, { status: 400 });
    if (result.kind === "conflict") return Response.json({ error: "Datenbank wurde zwischenzeitlich geändert. Bitte erneut versuchen." }, { status: 409 });
    if (result.kind !== "created") return Response.json({ error: "Datensatz konnte nicht erstellt werden." }, { status: 400 });
    return Response.json({ record: result }, { status: 201 });
  } catch {
    return Response.json({ error: "Datensatz konnte nicht erstellt werden." }, { status: 503 });
  }
});
