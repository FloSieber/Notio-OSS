import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { getPagePermission } from "@/server/page-access";
import { getWorkspaceContext, withWorkspaceContext, type WorkspaceRole } from "@/server/workspace-context";

export async function lockPageGrants(
  transaction: Prisma.TransactionClient,
  workspaceId: string,
  pageIds: string[],
  exclusive = false,
) {
  // Grant replacement takes the exclusive form; comment operations retain shared locks until commit.
  for (const pageId of [...new Set(pageIds)].sort()) {
    const key = `notio:page-grants:${workspaceId}:${pageId}`;
    if (exclusive) {
      await transaction.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`);
    } else {
      await transaction.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))::text`);
    }
  }
}

export async function lockCommentPagePermission(
  transaction: Prisma.TransactionClient,
  pageId: string,
  userId: string,
) {
  const { workspaceId } = getWorkspaceContext();
  const memberships = await transaction.$queryRaw<Array<{ role: WorkspaceRole }>>(Prisma.sql`
    SELECT m.role FROM workspace_memberships m
    JOIN auth_users u ON u.id = m.user_id
    WHERE m.workspace_id = ${workspaceId}::uuid AND m.user_id = ${userId}::uuid
      AND u.account_status = 'ACTIVE'
    FOR SHARE OF m, u
  `);
  const membership = memberships[0];
  if (!membership) return null;
  const record = await transaction.databaseRecord.findUnique({
    where: { pageId_workspaceId: { pageId, workspaceId } },
    select: { database: { select: { pageId: true } } },
  });
  await lockPageGrants(transaction, workspaceId, [pageId, ...(record ? [record.database.pageId] : [])]);
  return withWorkspaceContext(
    { workspaceId, userId, role: membership.role },
    () => getPagePermission(pageId, { database: transaction }),
  );
}
