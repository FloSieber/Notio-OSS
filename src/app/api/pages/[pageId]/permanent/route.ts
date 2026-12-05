import { permanentlyDeletePage } from "@/features/pages/page-repository";
import { isSameOriginRequest } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

export const DELETE = withWorkspaceAccess(async (request: Request, context: { params: Promise<{ pageId: string }> }) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  try {
    const { pageId } = await context.params;
    const result = await permanentlyDeletePage(pageId);
    if (result.kind === "not-found") return Response.json({ error: "Gelöschte Seite nicht gefunden." }, { status: 404 });
    if (result.kind === "database-in-use") {
      return Response.json({ error: "Datenbank wird noch in einer anderen Seite eingebettet und kann nicht endgültig gelöscht werden." }, { status: 409 });
    }
    if (result.kind === "relation-in-use") {
      return Response.json({ error: "Datenbank besitzt noch Relations zu anderen Datenbanken. Entferne zuerst die Relations-Properties der betroffenen Datenbanken." }, { status: 409 });
    }
    return Response.json({
      deletedCount: result.deletedCount,
      storageCleanupFailures: result.storageCleanupFailures,
    });
  } catch {
    return Response.json({ error: "Seite konnte nicht endgültig gelöscht werden." }, { status: 503 });
  }
});