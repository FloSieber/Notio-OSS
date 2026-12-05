import "server-only";
import { prisma } from "@/server/database";
import { getPagePermission } from "@/server/page-access";
import { getWorkspaceContext, withWorkspaceContext } from "@/server/workspace-context";

export async function listCommentMentionCandidates(pageId: string, search: string) {
  if (!await getPagePermission(pageId)) return { kind: "not-found" } as const;

  const { workspaceId } = getWorkspaceContext();
  const memberships = await prisma.workspaceMembership.findMany({
    where: {
      workspaceId,
      user: {
        accountStatus: "ACTIVE",
        ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
      },
    },
    select: { userId: true, role: true, user: { select: { id: true, name: true, image: true } } },
    orderBy: [{ user: { name: "asc" } }, { userId: "asc" }],
  });

  const candidates: { id: string; name: string; image: string | null }[] = [];
  for (const membership of memberships) {
    const permission = await withWorkspaceContext(
      { workspaceId, userId: membership.userId, role: membership.role },
      () => getPagePermission(pageId),
    );
    if (permission) candidates.push(membership.user);
    if (candidates.length === 20) break;
  }
  return { kind: "ok", candidates } as const;
}
