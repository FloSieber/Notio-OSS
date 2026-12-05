import { restorePage } from "@/features/pages/page-repository";
import { isSameOriginRequest } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

export const PATCH = withWorkspaceAccess(async (request: Request, context: { params: Promise<{ pageId: string }> }) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  try {
    const { pageId } = await context.params;
    const result = await restorePage(pageId);
    if (result.kind === "not-found") return Response.json({ error: "Gelöschte Seite nicht gefunden." }, { status: 404 });
    if (result.kind === "parent-deleted") {
      return Response.json({ error: "Stelle zuerst die übergeordnete Seite wieder her." }, { status: 409 });
    }
    return Response.json({ restoredCount: result.restoredCount });
  } catch {
    return Response.json({ error: "Seite konnte nicht wiederhergestellt werden." }, { status: 503 });
  }
});