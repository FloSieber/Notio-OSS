import { noStore } from "@/features/comments/comment-http";
import { listCommentNotifications, markCommentNotificationsRead } from "@/features/comments/comment-notifications";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

export const GET = withWorkspaceAccess(async () => {
  try {
    return Response.json(await listCommentNotifications(), { headers: noStore });
  } catch (error) {
    console.error("Notification list failed.", error instanceof Error ? error.name : "UnknownError");
    return Response.json({ error: "Benachrichtigungen konnten nicht geladen werden." }, { status: 503, headers: noStore });
  }
});

export const PATCH = withWorkspaceAccess(async () => {
  try {
    await markCommentNotificationsRead();
    return Response.json({ ok: true }, { headers: noStore });
  } catch (error) {
    console.error("Marking notifications read failed.", error instanceof Error ? error.name : "UnknownError");
    return Response.json({ error: "Benachrichtigungen konnten nicht aktualisiert werden." }, { status: 503, headers: noStore });
  }
}, "read");
