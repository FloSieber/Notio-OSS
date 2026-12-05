import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/database";
import { capPagePermissionForRole, type PagePermission } from "@/server/page-permission";
import { getWorkspaceContext } from "@/server/workspace-context";

export type { PagePermission } from "@/server/page-permission";

export async function getPagePermission(pageId: string, options: { includeDeleted?: boolean; database?: Prisma.TransactionClient } = {}): Promise<PagePermission | null> {
  const context = getWorkspaceContext();
  const database = options.database ?? prisma;
  const page = await database.page.findFirst({
    where: { id: pageId, workspaceId: context.workspaceId, ...(options.includeDeleted ? {} : { deletedAt: null }) },
    select: { id: true },
  });
  if (!page) return null;
  if (context.role === "OWNER" || context.role === "ADMIN") return "EDIT";

  const directGrant = await database.pageGrant.findUnique({
    where: {
      workspaceId_pageId_userId: {
        workspaceId: context.workspaceId,
        pageId,
        userId: context.userId,
      },
    },
    select: { permission: true },
  });
  if (directGrant) return capPagePermissionForRole(directGrant.permission, context.role);

  const databaseRecord = await database.databaseRecord.findFirst({
    where: { pageId, workspaceId: context.workspaceId, page: { deletedAt: null }, database: { deletedAt: null, page: { deletedAt: null } } },
    select: { database: { select: { pageId: true } } },
  });
  if (!databaseRecord) return null;

  const databaseGrant = await database.pageGrant.findUnique({
    where: {
      workspaceId_pageId_userId: {
        workspaceId: context.workspaceId,
        pageId: databaseRecord.database.pageId,
        userId: context.userId,
      },
    },
    select: { permission: true },
  });
  return capPagePermissionForRole(databaseGrant?.permission ?? null, context.role);
}

export async function canReadPage(pageId: string) {
  return (await getPagePermission(pageId)) !== null;
}

export async function canEditPage(pageId: string, options: { includeDeleted?: boolean } = {}) {
  return (await getPagePermission(pageId, options)) === "EDIT";
}

export async function canReadDatabase(databaseId: string) {
  const context = getWorkspaceContext();
  const database = await prisma.database.findFirst({
    where: { id: databaseId, workspaceId: context.workspaceId, deletedAt: null, page: { deletedAt: null } },
    select: { pageId: true },
  });
  return database ? canReadPage(database.pageId) : false;
}

export async function canEditDatabase(databaseId: string) {
  const context = getWorkspaceContext();
  const database = await prisma.database.findFirst({
    where: { id: databaseId, workspaceId: context.workspaceId, deletedAt: null, page: { deletedAt: null } },
    select: { pageId: true },
  });
  return database ? canEditPage(database.pageId) : false;
}

export async function canReadMedia(mediaId: string) {
  const context = getWorkspaceContext();
  const asset = await prisma.mediaAsset.findFirst({
    where: { id: mediaId, workspaceId: context.workspaceId, status: { not: "DELETE_PENDING" } },
    select: {
      status: true,
      createdByUserId: true,
      references: { select: { pageId: true } },
      coveredPages: { select: { id: true } },
    },
  });
  if (!asset) return false;
  if (asset.status === "STAGED" && asset.createdByUserId === context.userId) return true;

  const pageIds = new Set([
    ...asset.references.map((reference) => reference.pageId),
    ...asset.coveredPages.map((page) => page.id),
  ]);
  for (const pageId of pageIds) {
    if (await canReadPage(pageId)) return true;
  }
  return false;
}