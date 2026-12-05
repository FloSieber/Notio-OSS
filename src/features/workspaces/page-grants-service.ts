import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/database";
import { lockPageGrants } from "@/server/comment-page-access";
import { getWorkspaceContext } from "@/server/workspace-context";

type GrantInput = { userId: string; permission: "READ" | "EDIT" };

function requireManager() {
  const context = getWorkspaceContext();
  if (context.role !== "OWNER" && context.role !== "ADMIN") throw new Error("Workspace administrator role required.");
  return context;
}

export async function listPageGrants(pageId: string) {
  const context = requireManager();
  const page = await prisma.page.findFirst({
    where: { id: pageId, workspaceId: context.workspaceId, deletedAt: null },
    select: { id: true, title: true, database: { select: { id: true } } },
  });
  if (!page) return null;
  const [members, grants, record] = await Promise.all([
    prisma.workspaceMembership.findMany({
      where: { workspaceId: context.workspaceId, userId: { not: context.userId } },
      select: { userId: true, role: true, user: { select: { name: true, email: true } } },
      orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
    }),
    prisma.pageGrant.findMany({
      where: { workspaceId: context.workspaceId, pageId, userId: { not: context.userId } },
      select: { userId: true, permission: true },
    }),
    prisma.databaseRecord.findFirst({
      where: { workspaceId: context.workspaceId, pageId, database: { deletedAt: null, page: { deletedAt: null } } },
      select: { database: { select: { pageId: true, title: true } } },
    }),
  ]);
  const inheritedGrants = record ? await prisma.pageGrant.findMany({
    where: { workspaceId: context.workspaceId, pageId: record.database.pageId, userId: { not: context.userId } },
    select: { userId: true, permission: true },
  }) : [];
  return { page, members, grants, inheritedGrants, inheritedFrom: record?.database ?? null };
}

function parseGrants(input: unknown, currentUserId: string): GrantInput[] | null {
  if (!Array.isArray(input) || input.length > 500) return null;
  const grants: GrantInput[] = [];
  const seen = new Set<string>();
  for (const value of input) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const grant = value as Record<string, unknown>;
    if (typeof grant.userId !== "string" || !/^[0-9a-f-]{36}$/i.test(grant.userId) ||
      (grant.permission !== "READ" && grant.permission !== "EDIT") || grant.userId === currentUserId || seen.has(grant.userId)) {
      return null;
    }
    seen.add(grant.userId);
    grants.push({ userId: grant.userId, permission: grant.permission });
  }
  return grants;
}

export async function replacePageGrants(pageId: string, input: unknown, expectedInput?: unknown) {
  const context = requireManager();
  const grants = parseGrants(input, context.userId);
  const expected = expectedInput === undefined ? undefined : parseGrants(expectedInput, context.userId);
  if (!grants || expected === null) return { kind: "invalid" as const };

  return prisma.$transaction(async (transaction) => {
    const managers = await transaction.$queryRaw<Array<{ role: string }>>(Prisma.sql`
      SELECT m.role FROM workspace_memberships m
      JOIN auth_users u ON u.id = m.user_id
      WHERE m.workspace_id = ${context.workspaceId}::uuid AND m.user_id = ${context.userId}::uuid
        AND u.account_status = 'ACTIVE'
      FOR SHARE OF m, u
    `);
    if (managers[0]?.role !== "OWNER" && managers[0]?.role !== "ADMIN") return { kind: "forbidden" as const };
    await lockPageGrants(transaction, context.workspaceId, [pageId], true);
    const page = await transaction.page.findFirst({
      where: { id: pageId, workspaceId: context.workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!page) return { kind: "not-found" as const };
    if (expected) {
      const current = await transaction.pageGrant.findMany({
        where: { workspaceId: context.workspaceId, pageId, userId: { not: context.userId } },
        select: { userId: true, permission: true },
      });
      const snapshot = new Map(expected.map(({ userId, permission }) => [userId, permission]));
      if (current.length !== snapshot.size || current.some(({ userId, permission }) => snapshot.get(userId) !== permission)) {
        return { kind: "conflict" as const };
      }
    }
    const memberIds = grants.length
      ? await transaction.workspaceMembership.findMany({
        where: { workspaceId: context.workspaceId, userId: { in: grants.map(({ userId }) => userId) } },
        select: { userId: true },
      })
      : [];
    if (memberIds.length !== grants.length) return { kind: "invalid-members" as const };
    await transaction.pageGrant.deleteMany({ where: { workspaceId: context.workspaceId, pageId, userId: { not: context.userId } } });
    if (grants.length) {
      await transaction.pageGrant.createMany({
        data: grants.map((grant) => ({
          workspaceId: context.workspaceId,
          pageId,
          userId: grant.userId,
          permission: grant.permission,
        })),
      });
    }
    return { kind: "updated" as const, count: grants.length };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}