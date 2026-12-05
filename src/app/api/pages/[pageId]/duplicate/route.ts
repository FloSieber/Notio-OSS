import { duplicatePage } from "@/features/pages/page-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type Context = { params: Promise<{ pageId: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const POST = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || (body.parentId !== undefined && body.parentId !== null &&
    (typeof body.parentId !== "string" || !isUuid(body.parentId))) ||
    (body.includeChildren !== undefined && typeof body.includeChildren !== "boolean")) {
    return Response.json({ error: "Duplizierungsoptionen sind ungültig." }, { status: 400 });
  }

  try {
    const { pageId } = await context.params;
    const result = await duplicatePage(pageId, body.parentId ?? null, body.includeChildren === true);
    if (result.kind === "not-found") return Response.json({ error: "Seite nicht gefunden." }, { status: 404 });
    if (result.kind === "invalid-parent") return Response.json({ error: "Zielseite nicht gefunden." }, { status: 404 });
    if (result.kind === "invalid-content") return Response.json({ error: "Der Seiteninhalt kann nicht sicher dupliziert werden." }, { status: 400 });
    if (result.kind === "invalid-media") return Response.json({ error: "Eine referenzierte Mediendatei ist nicht verfügbar." }, { status: 400 });
    if (result.kind === "invalid") return Response.json({ error: "Duplizierungsoptionen sind ungültig." }, { status: 400 });
    return Response.json({ page: { id: result.page.id, title: result.page.title, parentId: result.page.parentId } }, { status: 201 });
  } catch {
    return Response.json({ error: "Seite konnte nicht dupliziert werden." }, { status: 503 });
  }
});