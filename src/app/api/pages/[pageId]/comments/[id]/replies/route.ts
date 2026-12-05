import { isUuid } from "@/features/pages/page-validation";
import {
  isCommentIdempotencyKey,
  normalizeCommentContent,
} from "@/features/comments/comment-validation";
import { parseCommentMentions } from "@/features/comments/mention-validation";
import {
  commentFailureResponse,
  commentServiceUnavailableResponse,
  invalidCommentRequestResponse,
  noStore,
} from "@/features/comments/comment-http";
import { createPageCommentReply } from "@/features/comments/page-comment-repository";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type RouteContext = { params: Promise<{ pageId: string; id: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const POST = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  const { pageId, id: threadId } = await context.params;
  if (!isUuid(pageId) || !isUuid(threadId)) return invalidCommentRequestResponse();
  const idempotencyKey = request.headers.get("Idempotency-Key");
  if (!isCommentIdempotencyKey(idempotencyKey)) return invalidCommentRequestResponse();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidCommentRequestResponse();
  }
  if (!isRecord(body) || typeof body.parentCommentId !== "string" || !isUuid(body.parentCommentId)) {
    return invalidCommentRequestResponse();
  }
  const content = normalizeCommentContent(body.content);
  if (!content) return invalidCommentRequestResponse();
  const mentions = parseCommentMentions(body.mentions, content);
  if (!mentions) return invalidCommentRequestResponse();

  try {
    const result = await createPageCommentReply(pageId, threadId, body.parentCommentId, content, idempotencyKey, mentions);
    if (result.kind !== "ok") return commentFailureResponse(result);
    return Response.json(
      { comment: result.comment, idempotent: result.idempotent },
      { status: result.idempotent ? 200 : 201, headers: noStore },
    );
  } catch (error) {
    return commentServiceUnavailableResponse(error);
  }
});
