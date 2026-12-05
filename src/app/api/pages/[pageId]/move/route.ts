import { movePage } from "@/features/pages/page-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type Context = { params: Promise<{ pageId: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const PATCH = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || (body.parentId !== null && (typeof body.parentId !== "string" || !isUuid(body.parentId))) ||
    !Number.isSafeInteger(body.targetIndex) || typeof body.targetIndex !== "number" || body.targetIndex < 0) {
    return Response.json({ error: "Zielposition ist ungültig." }, { status: 400 });
  }

  try {
    const { pageId } = await context.params;
    const result = await movePage(pageId, body.parentId, body.targetIndex);
    if (result.kind === "not-found") return Response.json({ error: "Seite nicht gefunden." }, { status: 404 });
    if (result.kind === "invalid-parent") return Response.json({ error: "Zielseite nicht gefunden." }, { status: 404 });
    if (result.kind === "cycle") return Response.json({ error: "Eine Seite kann nicht unter sich selbst oder einem Nachfahren liegen." }, { status: 400 });
    if (result.kind === "invalid") return Response.json({ error: "Zielposition ist ungültig." }, { status: 400 });
    return Response.json({ moved: true });
  } catch {
    return Response.json({ error: "Seite konnte nicht verschoben werden." }, { status: 503 });
  }
});