import { isUuid } from "@/features/pages/page-validation";
import { isCommentRevision } from "@/features/comments/comment-validation";
import {
  commentFailureResponse,
  commentServiceUnavailableResponse,
  invalidCommentRequestResponse,
  noStore,
} from "@/features/comments/comment-http";
import { setPageCommentThreadResolved } from "@/features/comments/page-comment-repository";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type RouteContext = { params: Promise<{ pageId: string; id: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const PATCH = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  const { pageId, id: threadId } = await context.params;
  if (!isUuid(pageId) || !isUuid(threadId)) return invalidCommentRequestResponse();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidCommentRequestResponse();
  }
  if (!isRecord(body) || typeof body.resolved !== "boolean" || !isCommentRevision(body.expectedRevision)) {
    return invalidCommentRequestResponse();
  }

  try {
    const result = await setPageCommentThreadResolved(pageId, threadId, body.resolved, body.expectedRevision);
    if (result.kind !== "ok") return commentFailureResponse(result);
    return Response.json(
      { thread: result.thread, idempotent: result.idempotent },
      { headers: noStore },
    );
  } catch (error) {
    return commentServiceUnavailableResponse(error);
  }
});
