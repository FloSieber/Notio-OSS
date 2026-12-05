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
import {
  createPageCommentThread,
  listPageCommentThreads,
} from "@/features/comments/page-comment-repository";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type RouteContext = { params: Promise<{ pageId: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const GET = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  const { pageId } = await context.params;
  if (!isUuid(pageId)) return invalidCommentRequestResponse();
  const rawIncludeResolved = new URL(request.url).searchParams.get("includeResolved") ?? "false";
  if (rawIncludeResolved !== "true" && rawIncludeResolved !== "false") return invalidCommentRequestResponse();

  try {
    const result = await listPageCommentThreads(pageId, rawIncludeResolved === "true");
    if (result.kind !== "ok") return commentFailureResponse(result);
    return Response.json({ threads: result.threads }, { headers: noStore });
  } catch (error) {
    return commentServiceUnavailableResponse(error);
  }
});

export const POST = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  const { pageId } = await context.params;
  if (!isUuid(pageId)) return invalidCommentRequestResponse();
  const idempotencyKey = request.headers.get("Idempotency-Key");
  if (!isCommentIdempotencyKey(idempotencyKey)) return invalidCommentRequestResponse();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidCommentRequestResponse();
  }
  if (!isRecord(body)) return invalidCommentRequestResponse();
  const content = normalizeCommentContent(body.content);
  if (!content) return invalidCommentRequestResponse();
  const mentions = parseCommentMentions(body.mentions, content);
  if (!mentions) return invalidCommentRequestResponse();

  try {
    const result = await createPageCommentThread(pageId, content, idempotencyKey, mentions);
    if (result.kind !== "ok") return commentFailureResponse(result);
    return Response.json(
      { thread: result.thread, idempotent: result.idempotent },
      { status: result.idempotent ? 200 : 201, headers: noStore },
    );
  } catch (error) {
    return commentServiceUnavailableResponse(error);
  }
});
