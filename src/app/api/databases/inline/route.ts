import { createInlineDatabase } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid, validateEditorContent } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const POST = withWorkspaceAccess(async (request: Request) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.pageId !== "string" || !isUuid(body.pageId) ||
    typeof body.databaseId !== "string" || !isUuid(body.databaseId) || typeof body.blockId !== "string" ||
    !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 0 ||
    body.contentMode !== undefined && body.contentMode !== "YJS") {
    return Response.json({ error: "Page, Database, Block-ID oder Revision ist ungültig." }, { status: 400 });
  }
  const contentMode = body.contentMode === "YJS" ? "YJS" : undefined;
  const content = contentMode ? null : validateEditorContent(body.content);
  if (!contentMode && !content) return Response.json({ error: "Der Seiteninhalt ist ungültig oder zu groß." }, { status: 400 });

  try {
    const result = await createInlineDatabase({
      pageId: body.pageId,
      databaseId: body.databaseId,
      blockId: body.blockId,
      expectedRevision: body.expectedRevision as number,
      title: body.title,
      content: content ?? [],
      ...(contentMode ? { contentMode } : {}),
    });
    if (result.kind === "not-found") return Response.json({ error: "Seite wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "conflict") return Response.json({ error: "Die Seite wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "collaboration-enabled") return Response.json({ error: "Die Seite nutzt Kollaboration. Bitte den Yjs-Editor neu verbinden." }, { status: 409 });
    if (result.kind === "invalid-content") return Response.json({ error: "Datenbank-Embed oder bestehende Referenzen sind ungültig." }, { status: 400 });
    if (result.kind === "invalid") return Response.json({ error: "Datenbanktitel oder Inline-Anfrage ist ungültig." }, { status: 400 });
    return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Inline-Datenbank konnte nicht atomar erstellt werden." }, { status: 503 });
  }
});
