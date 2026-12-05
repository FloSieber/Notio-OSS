import { commentFailureResponse, commentServiceUnavailableResponse, invalidCommentRequestResponse, noStore } from "@/features/comments/comment-http";
import { listCommentMentionCandidates } from "@/features/comments/mention-candidates";
import { isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type RouteContext = { params: Promise<{ pageId: string }> };

export const GET = withWorkspaceAccess(async (request: Request, context: RouteContext) => {
  const { pageId } = await context.params;
  const search = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (!isUuid(pageId) || search.length > 100) return invalidCommentRequestResponse();

  try {
    const result = await listCommentMentionCandidates(pageId, search);
    if (result.kind !== "ok") return commentFailureResponse(result);
    return Response.json({ candidates: result.candidates }, { headers: noStore });
  } catch (error) {
    return commentServiceUnavailableResponse(error);
  }
});
