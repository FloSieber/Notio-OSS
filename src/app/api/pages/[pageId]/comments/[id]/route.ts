import { isUuid } from "@/features/pages/page-validation";
import { isCommentRevision, normalizeCommentContent } from "@/features/comments/comment-validation";
import { parseCommentMentions } from "@/features/comments/mention-validation";
import {
  commentFailureResponse,
  commentServiceUnavailableResponse,
  invalidCommentRequestResponse,
  noStore,
} from "@/features/comments/comment-http";
import { deletePageComment, editPageComment } from "@/features/comments/page-comment-repository";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type RouteContext = { params: Promise<{ pageId: string; id: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readBody(request: Request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export const PATCH = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  const { pageId, id: commentId } = await context.params;
  if (!isUuid(pageId) || !isUuid(commentId)) return invalidCommentRequestResponse();
  const body: unknown = await readBody(request);
  if (!isRecord(body) || !isCommentRevision(body.expectedRevision)) return invalidCommentRequestResponse();
  const content = normalizeCommentContent(body.content);
  if (!content) return invalidCommentRequestResponse();
  const mentions = parseCommentMentions(body.mentions, content);
  if (!mentions) return invalidCommentRequestResponse();

  try {
    const result = await editPageComment(pageId, commentId, content, body.expectedRevision, mentions);
    if (result.kind !== "ok") return commentFailureResponse(result);
    return Response.json({ comment: result.comment }, { headers: noStore });
  } catch (error) {
    return commentServiceUnavailableResponse(error);
  }
});

export const DELETE = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  const { pageId, id: commentId } = await context.params;
  if (!isUuid(pageId) || !isUuid(commentId)) return invalidCommentRequestResponse();
  const body: unknown = await readBody(request);
  if (!isRecord(body) || !isCommentRevision(body.expectedRevision)) return invalidCommentRequestResponse();

  try {
    const result = await deletePageComment(pageId, commentId, body.expectedRevision);
    if (result.kind !== "ok") return commentFailureResponse(result);
    return Response.json({ comment: result.comment }, { headers: noStore });
  } catch (error) {
    return commentServiceUnavailableResponse(error);
  }
});
