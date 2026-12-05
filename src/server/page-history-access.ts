import "server-only";
import { auth } from "@/server/auth";
import { getWorkspaceAccess } from "@/server/workspace-access";
import { getCollaborationGeneration, type CollaborationIdentity } from "../../services/collaboration/collaboration-service";

export async function getPageHistoryIdentity(headers: Headers, pageId: string): Promise<CollaborationIdentity | null> {
  const access = await getWorkspaceAccess(headers);
  if (!access) return null;
  const session = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
  if (!session || session.user.id !== access.user.id) return null;
  const document = { workspaceId: access.workspaceId, pageId };
  return {
    ...document,
    generation: await getCollaborationGeneration(document),
    userId: access.user.id,
    sessionId: session.session.id,
  };
}
