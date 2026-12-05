import { noStore } from "@/features/comments/comment-http";
import { markCommentNotificationsRead } from "@/features/comments/comment-notifications";
import { isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type RouteContext = { params: Promise<{ id: string }> };

export const PATCH = withWorkspaceAccess(async (_request: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!isUuid(id)) return Response.json({ error: "Ungültige Benachrichtigung." }, { status: 400, headers: noStore });
  try {
    if (!await markCommentNotificationsRead(id)) {
      return Response.json({ error: "Benachrichtigung nicht gefunden." }, { status: 404, headers: noStore });
    }
    return Response.json({ ok: true }, { headers: noStore });
  } catch (error) {
    console.error("Marking notification read failed.", error instanceof Error ? error.name : "UnknownError");
    return Response.json({ error: "Benachrichtigung konnte nicht aktualisiert werden." }, { status: 503, headers: noStore });
  }
}, "read");
