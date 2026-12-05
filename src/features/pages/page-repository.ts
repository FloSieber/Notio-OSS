import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma, type Page } from "@/generated/prisma/client";
import { prisma } from "@/server/database";
import { mediaStorage } from "@/server/media-storage";
import { getCurrentWorkspaceId } from "@/server/workspace-context";
import { getWorkspaceContext } from "@/server/workspace-context";
import { canEditPage, canReadDatabase, canReadMedia, canReadPage } from "@/server/page-access";
import { isUuid } from "@/features/pages/page-validation";
import { validateEditorContent } from "@/features/pages/page-validation";
import { collectDatabaseReferences, collectMediaReferences } from "@/features/pages/page-editor-references";
import { writePageSearchIndex } from "@/features/search/search-index";
import {
  defaultWorkspaceId,
  samplePageIds,
  normalizePageIcon,
  type PageSummary,
} from "@/features/pages/page-data";
import { examplePages } from "@/features/pages/page-data";

export { collectDatabaseReferences, collectMediaReferences } from "@/features/pages/page-editor-references";
export type { PendingDatabaseReference, PendingMediaReference } from "@/features/pages/page-editor-references";

function toBlockNoteContent(blocks: typeof examplePages[number]["content"]) {
  return blocks.map((block) => {
    switch (block.type) {
      case "paragraph":
        return { type: "paragraph", content: block.text };
      case "heading":
        return { type: "heading", props: { level: block.level }, content: block.text };
      case "checklist":
        return block.items.map((item) => ({
          type: "checkListItem",
          props: { checked: item.checked },
          content: item.text,
        }));
      case "list":
        return block.items.map((text) => ({ type: "bulletListItem", content: text }));
      case "callout":
        return { type: "quote", content: block.text };
    }
  }).flat() as Prisma.InputJsonValue;
}

export async function ensureSingleUserWorkspace() {
  await prisma.workspace.createMany({
    data: [{ id: defaultWorkspaceId, name: "My Workspace" }],
    skipDuplicates: true,
  });

  await prisma.page.createMany({
    data: examplePages.map((page, sortOrder) => ({
      id: samplePageIds[page.id],
      workspaceId: defaultWorkspaceId,
      parentId: page.parentId ? samplePageIds[page.parentId] : null,
      title: page.title,
      icon: page.icon,
      description: page.description,
      content: toBlockNoteContent(page.content),
      sortOrder,
    })),
    skipDuplicates: true,
  });
}

function toSummary(page: Pick<Page, "id" | "title" | "icon" | "parentId" | "description">): PageSummary {
  return {
    id: page.id,
    title: page.title,
    icon: normalizePageIcon(page.icon) ?? null,
    parentId: page.parentId,
    description: page.description,
    defaultFavorite: page.id === samplePageIds.welcome || page.id === samplePageIds.projects,
  };
}

export async function listWorkspacePages() {
  await cleanupPendingMedia();
  const context = getWorkspaceContext();
  const workspaceId = getCurrentWorkspaceId();
  let visiblePageIds: Set<string> | null = null;
  if (context.role !== "OWNER" && context.role !== "ADMIN") {
    const directGrants = await prisma.pageGrant.findMany({
      where: { workspaceId, userId: context.userId },
      select: { pageId: true },
    });
    const grantedContainerIds = directGrants.map(({ pageId }) => pageId);
    const sharedDatabases = grantedContainerIds.length
      ? await prisma.database.findMany({
        where: { workspaceId, pageId: { in: grantedContainerIds }, deletedAt: null },
        select: { id: true },
      })
      : [];
    const databaseRecords = sharedDatabases.length
      ? await prisma.databaseRecord.findMany({
        where: {
          workspaceId,
          databaseId: { in: sharedDatabases.map(({ id }) => id) },
          page: { deletedAt: null },
          database: { deletedAt: null, page: { deletedAt: null } },
        },
        select: { pageId: true },
      })
      : [];
    visiblePageIds = new Set([...directGrants.map(({ pageId }) => pageId), ...databaseRecords.map(({ pageId }) => pageId)]);
  }

  const pages = await prisma.page.findMany({
    where: {
      workspaceId,
      deletedAt: null,
      ...(visiblePageIds ? { id: { in: [...visiblePageIds] } } : {}),
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, title: true, icon: true, parentId: true, description: true },
  });
  const visibleIds = new Set(pages.map(({ id }) => id));
  return pages.map((page) => toSummary(page.parentId && !visibleIds.has(page.parentId) ? { ...page, parentId: null } : page));
}

export async function getWorkspacePage(pageId: string) {
  if (!isUuid(pageId)) return null;
  if (!await canReadPage(pageId)) return null;
  return prisma.page.findFirst({
    where: { id: pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
  });
}

export async function createPage(title: string, parentId: string | null) {
  const context = getWorkspaceContext();
  if (parentId && (!isUuid(parentId) || !(await getActivePage(parentId)) || !await canEditPage(parentId))) return null;
  if (!parentId && context.role !== "OWNER" && context.role !== "ADMIN") return null;

  const lastSibling = await prisma.page.findFirst({
    where: { workspaceId: getCurrentWorkspaceId(), parentId, deletedAt: null },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });

  const page = await prisma.$transaction(async (transaction) => {
    const created = await transaction.page.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        parentId,
        title,
        icon: "file-text",
        sortOrder: (lastSibling?.sortOrder ?? -1) + 1,
      },
    });
    if (context.role !== "OWNER" && context.role !== "ADMIN") {
      await transaction.pageGrant.create({
        data: { workspaceId: getCurrentWorkspaceId(), pageId: created.id, userId: context.userId, permission: "EDIT" },
      });
    }
    return created;
  });
  return page;
}

async function getActivePage(pageId: string) {
  return prisma.page.findFirst({
    where: { id: pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
    select: { id: true },
  });
}

export async function renamePage(pageId: string, title: string) {
  if (!isUuid(pageId)) return null;
  if (!await canEditPage(pageId)) return null;
  const updated = await prisma.page.updateMany({
    where: { id: pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
    data: { title },
  });
  if (updated.count === 0) return null;
  return getWorkspacePage(pageId);
}

export type PageMetadataUpdate = {
  title?: string;
  icon?: string | null;
  coverMediaId?: string | null;
  coverPosition?: number;
  expectedRecordRevision?: number;
};

export async function updatePageMetadata(pageId: string, changes: PageMetadataUpdate) {
  if (!isUuid(pageId)) return { kind: "not-found" as const };
  if (!await canEditPage(pageId)) return { kind: "not-found" as const };
  const invalidMediaActivation = new Error("invalid-media-activation");
  try {
    const result = await prisma.$transaction(async (transaction) => {
    const current = await transaction.page.findFirst({
      where: { id: pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
      select: { id: true, coverMediaId: true },
    });
    if (!current) return { kind: "not-found" as const };

    const record = changes.title === undefined ? null : await transaction.databaseRecord.findFirst({
      where: { pageId, workspaceId: getCurrentWorkspaceId(), page: { deletedAt: null }, database: { deletedAt: null } },
      select: { id: true, databaseId: true, revision: true },
    });
    if (record && changes.expectedRecordRevision === undefined) {
      return { kind: "record-revision-required" as const, revision: record.revision };
    }
    if (record && record.revision !== changes.expectedRecordRevision) {
      return { kind: "conflict" as const, revision: record.revision };
    }

    const pageChanges = {
      ...(changes.title === undefined ? {} : { title: changes.title }),
      ...(changes.icon === undefined ? {} : { icon: changes.icon }),
      ...(changes.coverMediaId === undefined ? {} : { coverMediaId: changes.coverMediaId }),
      ...(changes.coverPosition === undefined ? {} : { coverPosition: changes.coverPosition }),
    };

    if (changes.coverMediaId) {
      const media = await transaction.mediaAsset.findFirst({
        where: { id: changes.coverMediaId, workspaceId: getCurrentWorkspaceId(), status: { not: "DELETE_PENDING" } },
        select: { id: true, createdByUserId: true, status: true },
      });
      const currentUserId = getWorkspaceContext().userId;
      if (!media || !(await canReadMedia(media.id) || media.status === "STAGED" && media.createdByUserId === currentUserId)) {
        return { kind: "invalid-media" as const };
      }
    }

    let recordRevision: number | undefined;
    let titlePropertyId: string | undefined;
    if (record && changes.title !== undefined) {
      const titleProperty = await transaction.databaseProperty.findFirst({
        where: { databaseId: record.databaseId, workspaceId: getCurrentWorkspaceId(), isTitle: true },
        select: { id: true },
      });
      if (!titleProperty) return { kind: "title-property-missing" as const };
      titlePropertyId = titleProperty.id;
      const updatedRecord = await transaction.databaseRecord.updateMany({
        where: { id: record.id, workspaceId: getCurrentWorkspaceId(), revision: changes.expectedRecordRevision },
        data: { revision: { increment: 1 } },
      });
      if (updatedRecord.count !== 1) return { kind: "conflict" as const, revision: record.revision };
      recordRevision = record.revision + 1;
    }

    if (changes.coverMediaId) {
      const activated = await transaction.mediaAsset.updateMany({
        where: { id: changes.coverMediaId, workspaceId: getCurrentWorkspaceId(), status: { in: ["STAGED", "ACTIVE"] } },
        data: { status: "ACTIVE", stagedAt: null },
      });
      if (activated.count !== 1) throw invalidMediaActivation;
    }

    await transaction.page.update({
      where: { id: pageId },
      data: pageChanges,
    });
    if (record && titlePropertyId && changes.title !== undefined) {
      await transaction.databasePropertyValue.upsert({
        where: { workspaceId_recordId_propertyId: {
          workspaceId: getCurrentWorkspaceId(),
          recordId: record.id,
          propertyId: titlePropertyId,
        } },
        create: {
          workspaceId: getCurrentWorkspaceId(),
          databaseId: record.databaseId,
          recordId: record.id,
          propertyId: titlePropertyId,
          value: changes.title,
        },
        update: { value: changes.title },
      });
    }
    if (current.coverMediaId && current.coverMediaId !== changes.coverMediaId) {
      await markMediaUnreferenced(transaction, [current.coverMediaId]);
    }
    return {
      kind: "updated" as const,
      page: await transaction.page.findUniqueOrThrow({ where: { id: pageId } }),
      ...(recordRevision === undefined ? {} : { recordRevision }),
    };
    });
    if (result.kind === "updated" && changes.coverMediaId !== undefined) {
      await cleanupPendingMedia().catch(() => 0);
    }
    return result;
  } catch (error) {
    if (error === invalidMediaActivation) return { kind: "invalid-media" as const };
    throw error;
  }
}

export async function movePage(pageId: string, parentId: string | null, targetIndex: number) {
  if (!isUuid(pageId) || (parentId !== null && !isUuid(parentId)) || !Number.isSafeInteger(targetIndex) || targetIndex < 0) {
    return { kind: "invalid" as const };
  }
  const context = getWorkspaceContext();
  if (!await canEditPage(pageId)) return { kind: "not-found" as const };
  if (parentId ? !await canEditPage(parentId) : context.role !== "OWNER" && context.role !== "ADMIN") return { kind: "invalid-parent" as const };

  return prisma.$transaction(async (transaction) => {
    const pages = await transaction.page.findMany({
      where: { workspaceId: getCurrentWorkspaceId(), deletedAt: null },
      select: { id: true, parentId: true, sortOrder: true, createdAt: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    const pageById = new Map(pages.map((page) => [page.id, page]));
    const movingPage = pageById.get(pageId);
    if (!movingPage) return { kind: "not-found" as const };
    if (parentId && !pageById.has(parentId)) return { kind: "invalid-parent" as const };

    const visited = new Set<string>();
    let ancestorId = parentId;
    while (ancestorId) {
      if (ancestorId === pageId || visited.has(ancestorId)) return { kind: "cycle" as const };
      visited.add(ancestorId);
      ancestorId = pageById.get(ancestorId)?.parentId ?? null;
    }

    const siblings = pages.filter((page) => page.parentId === parentId && page.id !== pageId);
    const context = getWorkspaceContext();
    if (context.role !== "OWNER" && context.role !== "ADMIN") {
      for (const sibling of siblings) {
        if (!await canEditPage(sibling.id)) return { kind: "invalid-parent" as const };
      }
    }
    const insertionIndex = Math.min(targetIndex, siblings.length);
    siblings.splice(insertionIndex, 0, movingPage);
    await Promise.all(siblings.map((page, sortOrder) => transaction.page.updateMany({
      where: { id: page.id, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
      data: { parentId, sortOrder },
    })));
    return { kind: "moved" as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function duplicatePage(pageId: string, parentId: string | null, includeChildren: boolean) {
  if (!isUuid(pageId) || (parentId !== null && !isUuid(parentId))) return { kind: "invalid" as const };
  const context = getWorkspaceContext();
  if (!await canEditPage(pageId)) return { kind: "not-found" as const };
  if (parentId ? !await canEditPage(parentId) : context.role !== "OWNER" && context.role !== "ADMIN") return { kind: "invalid-parent" as const };

  return prisma.$transaction(async (transaction) => {
    const pages = await transaction.page.findMany({
      where: { workspaceId: getCurrentWorkspaceId(), deletedAt: null },
      include: { mediaReferences: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    const pageById = new Map(pages.map((page) => [page.id, page]));
    const source = pageById.get(pageId);
    if (!source) return { kind: "not-found" as const };
    if (parentId && !pageById.has(parentId)) return { kind: "invalid-parent" as const };

    const orderedSourcePages = [source];
    if (includeChildren) {
      for (let index = 0; index < orderedSourcePages.length; index += 1) {
        const current = orderedSourcePages[index];
        for (const page of pages) {
          if (page.parentId === current.id) orderedSourcePages.push(page);
        }
      }
    }
    const context = getWorkspaceContext();
    if (context.role !== "OWNER" && context.role !== "ADMIN") {
      for (const sourcePage of orderedSourcePages) {
        if (!await canEditPage(sourcePage.id)) return { kind: "not-found" as const };
      }
    }

    const sourceMediaIds = [...new Set(orderedSourcePages.flatMap((page) => [
      ...(page.coverMediaId ? [page.coverMediaId] : []),
      ...page.mediaReferences.map(({ mediaId }) => mediaId),
    ]))];
    if (sourceMediaIds.length) {
      const availableMedia = await transaction.mediaAsset.updateMany({
        where: { id: { in: sourceMediaIds }, workspaceId: getCurrentWorkspaceId(), status: { in: ["STAGED", "ACTIVE"] } },
        data: { status: "ACTIVE", stagedAt: null },
      });
      if (availableMedia.count !== sourceMediaIds.length) return { kind: "invalid-media" as const };
    }

    const lastSibling = await transaction.page.findFirst({
      where: { workspaceId: getCurrentWorkspaceId(), parentId, deletedAt: null },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const clonedIds = new Map<string, string>();
    let duplicatedRoot: Page | null = null;

    for (const sourcePage of orderedSourcePages) {
      const content = validateEditorContent(sourcePage.content);
      if (!content) return { kind: "invalid-content" as const };
      const cloneId = randomUUID();
      clonedIds.set(sourcePage.id, cloneId);
      const cloneParentId = sourcePage.id === source.id
        ? parentId
        : (sourcePage.parentId ? clonedIds.get(sourcePage.parentId) ?? null : null);
      const clone = await transaction.page.create({
        data: {
          id: cloneId,
          workspaceId: getCurrentWorkspaceId(),
          parentId: cloneParentId,
          title: sourcePage.id === source.id ? `${sourcePage.title.slice(0, 153)} (Kopie)` : sourcePage.title,
          icon: sourcePage.icon,
          description: sourcePage.description,
          coverMediaId: sourcePage.coverMediaId,
          coverPosition: sourcePage.coverPosition,
          content,
          sortOrder: sourcePage.id === source.id ? (lastSibling?.sortOrder ?? -1) + 1 : sourcePage.sortOrder,
        },
      });
      await writePageSearchIndex(transaction, { workspaceId: getCurrentWorkspaceId(), pageId: clone.id }, content);
      if (sourcePage.id === source.id) duplicatedRoot = clone;
      if (sourcePage.mediaReferences.length) {
        await transaction.pageMediaReference.createMany({
          data: sourcePage.mediaReferences.map((reference) => ({
            workspaceId: getCurrentWorkspaceId(),
            pageId: cloneId,
            mediaId: reference.mediaId,
            blockId: reference.blockId,
          })),
        });
      }
      if (context.role !== "OWNER" && context.role !== "ADMIN") {
        await transaction.pageGrant.create({
          data: { workspaceId: getCurrentWorkspaceId(), pageId: clone.id, userId: context.userId, permission: "EDIT" },
        });
      }
    }

    return duplicatedRoot ? { kind: "duplicated" as const, page: duplicatedRoot } : { kind: "not-found" as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function markMediaUnreferenced(transaction: Prisma.TransactionClient, mediaIds: readonly string[]) {
  if (mediaIds.length === 0) return;
  await transaction.mediaAsset.updateMany({
    where: {
      id: { in: [...new Set(mediaIds)] },
      workspaceId: getCurrentWorkspaceId(),
      status: { in: ["STAGED", "ACTIVE"] },
      references: { none: {} },
      coveredPages: { none: {} },
    },
    data: { status: "DELETE_PENDING" },
  });
}

class InvalidMediaReferenceError extends Error {}

export async function savePageContent(pageId: string, expectedRevision: number, content: Prisma.InputJsonValue) {
  if (!isUuid(pageId)) return { kind: "not-found" as const };
  if (!await canEditPage(pageId)) return { kind: "not-found" as const };
  const mediaReferences = collectMediaReferences(content);
  if (!mediaReferences) return { kind: "invalid-media" as const };
  const databaseReferences = collectDatabaseReferences(content);
  if (!databaseReferences) return { kind: "invalid-database" as const };

  const result = await prisma.$transaction(async (transaction) => {
    const currentPage = await transaction.page.findFirst({
      where: { id: pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
      select: { revision: true, contentMode: true },
    });
    if (!currentPage) return { kind: "not-found" as const };
    if (currentPage.contentMode !== "JSON_CAS") return { kind: "collaboration-enabled" as const };
    if (currentPage.revision !== expectedRevision) {
      return { kind: "conflict" as const, revision: currentPage.revision };
    }

    const databaseIds = [...new Set(databaseReferences.map(({ databaseId }) => databaseId))];
    if (databaseIds.length) {
      const availableDatabases = await transaction.database.findMany({
        where: {
          id: { in: databaseIds },
          workspaceId: getCurrentWorkspaceId(),
          deletedAt: null,
          page: { deletedAt: null },
        },
        select: { id: true },
      });
      if (availableDatabases.length !== databaseIds.length) return { kind: "invalid-database" as const };
      for (const databaseId of databaseIds) {
        if (!await canReadDatabase(databaseId)) return { kind: "invalid-database" as const };
      }
    }

    const mediaIds = [...new Set(mediaReferences.map(({ mediaId }) => mediaId))];
    if (mediaIds.length) {
      const availableAssets = await transaction.mediaAsset.findMany({
        where: { id: { in: mediaIds }, workspaceId: getCurrentWorkspaceId(), status: { not: "DELETE_PENDING" } },
        select: { id: true, status: true, createdByUserId: true },
      });
      if (availableAssets.length !== mediaIds.length) return { kind: "invalid-media" as const };
      const currentUserId = getWorkspaceContext().userId;
      for (const asset of availableAssets) {
        if (!(await canReadMedia(asset.id) || asset.status === "STAGED" && asset.createdByUserId === currentUserId)) return { kind: "invalid-media" as const };
      }
    }

    const updated = await transaction.page.updateMany({
      where: {
        id: pageId,
        workspaceId: getCurrentWorkspaceId(),
        deletedAt: null,
        contentMode: "JSON_CAS",
        revision: expectedRevision,
      },
      data: { content, revision: { increment: 1 } },
    });
    if (updated.count === 1) {
      await writePageSearchIndex(transaction, { workspaceId: getCurrentWorkspaceId(), pageId }, content);
    }

    const page = await transaction.page.findFirst({
      where: { id: pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
    });

    if (!page) return { kind: "not-found" as const };
    if (updated.count === 0) {
      if (page.contentMode !== "JSON_CAS") return { kind: "collaboration-enabled" as const };
      return { kind: "conflict" as const, revision: page.revision };
    }

    const previousReferences = await transaction.pageMediaReference.findMany({
      where: { workspaceId: getCurrentWorkspaceId(), pageId },
      select: { mediaId: true },
    });
    await transaction.pageMediaReference.deleteMany({
      where: { workspaceId: getCurrentWorkspaceId(), pageId },
    });
    await transaction.pageDatabaseReference.deleteMany({
      where: { workspaceId: getCurrentWorkspaceId(), pageId },
    });
    if (mediaReferences.length) {
      const activatedAssets = await transaction.mediaAsset.updateMany({
        where: { id: { in: mediaIds }, workspaceId: getCurrentWorkspaceId(), status: { in: ["STAGED", "ACTIVE"] } },
        data: { status: "ACTIVE", stagedAt: null },
      });
      if (activatedAssets.count !== mediaIds.length) throw new InvalidMediaReferenceError();
      await transaction.pageMediaReference.createMany({
        data: mediaReferences.map(({ blockId, mediaId }) => ({
          workspaceId: getCurrentWorkspaceId(),
          pageId,
          blockId,
          mediaId,
        })),
      });
    }
    if (databaseReferences.length) {
      await transaction.pageDatabaseReference.createMany({
        data: databaseReferences.map(({ blockId, databaseId }) => ({
          workspaceId: getCurrentWorkspaceId(),
          pageId,
          databaseId,
          blockId,
        })),
      });
    }
    const activeMediaIds = new Set(mediaIds);
    await markMediaUnreferenced(
      transaction,
      previousReferences.map(({ mediaId }) => mediaId).filter((mediaId) => !activeMediaIds.has(mediaId)),
    );
    return { kind: "saved" as const, page };
  }).catch((error: unknown) => {
    if (error instanceof InvalidMediaReferenceError) return { kind: "invalid-media" as const };
    throw error;
  });
  if (result.kind === "saved") await cleanupPendingMedia().catch(() => 0);
  return result;
}

export async function softDeletePage(pageId: string) {
  if (!isUuid(pageId)) return null;
  const context = getWorkspaceContext();
  if (!await canEditPage(pageId)) return null;

  return prisma.$transaction(async (transaction) => {
    const pages = await transaction.page.findMany({
      where: { workspaceId: getCurrentWorkspaceId(), deletedAt: null },
      select: { id: true, parentId: true },
    });
    const pageIds = new Set<string>([pageId]);
    let found = false;

    for (const page of pages) {
      if (page.id === pageId) found = true;
    }
    if (!found) return null;

    let changed = true;
    while (changed) {
      changed = false;
      for (const page of pages) {
        if (page.parentId && pageIds.has(page.parentId) && !pageIds.has(page.id)) {
          pageIds.add(page.id);
          changed = true;
        }
      }
    }

    if (context.role !== "OWNER" && context.role !== "ADMIN") {
      for (const id of pageIds) {
        if (!await canEditPage(id)) return null;
      }
    }

    const result = await transaction.page.updateMany({
      where: { id: { in: [...pageIds] }, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
      data: { deletedAt: new Date(), revision: { increment: 1 } },
    });
    await transaction.database.updateMany({
      where: { workspaceId: getCurrentWorkspaceId(), pageId: { in: [...pageIds] }, deletedAt: null },
      data: { deletedAt: new Date(), revision: { increment: 1 } },
    });
    const records = await transaction.databaseRecord.findMany({ where: { workspaceId: getCurrentWorkspaceId(), pageId: { in: [...pageIds] } }, select: { id: true } });
    await bumpExternalRelationRecordRevisions(transaction, records.map((record) => record.id));
    return result.count;
  });
}

export async function listTrashedWorkspacePages() {
  const context = getWorkspaceContext();
  if (context.role !== "OWNER" && context.role !== "ADMIN") return [];
  await cleanupPendingMedia();
  const pages = await prisma.page.findMany({
    where: { workspaceId: getCurrentWorkspaceId(), deletedAt: { not: null } },
    select: { id: true, title: true, icon: true, parentId: true, description: true, deletedAt: true },
    orderBy: [{ deletedAt: "desc" }, { sortOrder: "asc" }],
  });
  const deletedIds = new Set(pages.map((page) => page.id));
  const roots = pages.filter((page): page is typeof page & { deletedAt: Date } =>
    page.deletedAt !== null && (!page.parentId || !deletedIds.has(page.parentId)),
  );

  return roots.map((page) => {
    const descendants = new Set<string>([page.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of pages) {
        if (candidate.parentId && descendants.has(candidate.parentId) && !descendants.has(candidate.id)) {
          descendants.add(candidate.id);
          changed = true;
        }
      }
    }
    return { ...toSummary(page), deletedAt: page.deletedAt, descendantCount: descendants.size - 1 };
  });
}

function collectSubtreeIds(rootId: string, pages: readonly { id: string; parentId: string | null }[]) {
  const ids = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const page of pages) {
      if (page.parentId && ids.has(page.parentId) && !ids.has(page.id)) {
        ids.add(page.id);
        changed = true;
      }
    }
  }
  return ids;
}

async function bumpExternalRelationRecordRevisions(transaction: Prisma.TransactionClient, changedRecordIds: readonly string[]) {
  if (!changedRecordIds.length) return;
  const links = await transaction.databaseRelationLink.findMany({
    where: {
      workspaceId: getCurrentWorkspaceId(),
      OR: [
        { sourceRecordId: { in: [...changedRecordIds] } },
        { targetRecordId: { in: [...changedRecordIds] } },
      ],
    },
    select: { sourceRecordId: true, targetRecordId: true },
  });
  const changedIds = new Set(changedRecordIds);
  const peers = [...new Set(links.flatMap((link) => [link.sourceRecordId, link.targetRecordId]).filter((id) => !changedIds.has(id)))];
  if (!peers.length) return;
  const updated = await transaction.databaseRecord.updateMany({
    where: { id: { in: peers }, workspaceId: getCurrentWorkspaceId() },
    data: { revision: { increment: 1 } },
  });
  if (updated.count !== peers.length) throw new Error("Related record disappeared during page lifecycle update.");
}

export async function restorePage(pageId: string) {
  if (!isUuid(pageId)) return { kind: "not-found" as const };
  if (!await canEditPage(pageId, { includeDeleted: true })) return { kind: "not-found" as const };

  return prisma.$transaction(async (transaction) => {
    const pages = await transaction.page.findMany({
      where: { workspaceId: getCurrentWorkspaceId() },
      select: { id: true, parentId: true, deletedAt: true },
    });
    const root = pages.find((page) => page.id === pageId);
    if (!root || !root.deletedAt) return { kind: "not-found" as const };
    const parent = root.parentId ? pages.find((page) => page.id === root.parentId) : null;
    if (parent?.deletedAt) return { kind: "parent-deleted" as const };

    const subtreeIds = collectSubtreeIds(pageId, pages);
    const idsToRestore = pages.filter((page) => subtreeIds.has(page.id) && page.deletedAt).map((page) => page.id);
    const context = getWorkspaceContext();
    if (context.role !== "OWNER" && context.role !== "ADMIN") {
      for (const id of idsToRestore) {
        if (!await canEditPage(id, { includeDeleted: true })) return { kind: "not-found" as const };
      }
    }
    if (idsToRestore.length) {
      await transaction.page.updateMany({
        where: { id: { in: idsToRestore }, workspaceId: getCurrentWorkspaceId(), deletedAt: { not: null } },
        data: { deletedAt: null, revision: { increment: 1 } },
      });
      await transaction.database.updateMany({
        where: { workspaceId: getCurrentWorkspaceId(), pageId: { in: idsToRestore }, deletedAt: { not: null } },
        data: { deletedAt: null, revision: { increment: 1 } },
      });
      const restoredRecords = await transaction.databaseRecord.findMany({ where: { workspaceId: getCurrentWorkspaceId(), pageId: { in: idsToRestore } }, select: { id: true } });
      await bumpExternalRelationRecordRevisions(transaction, restoredRecords.map((record) => record.id));
    }

    if (root.parentId && !parent) {
      await transaction.page.update({ where: { id: pageId }, data: { parentId: null } });
    }
    return { kind: "restored" as const, restoredCount: idsToRestore.length };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function permanentlyDeletePage(pageId: string) {
  if (!isUuid(pageId)) return { kind: "not-found" as const, deletedCount: 0 };
  const context = getWorkspaceContext();
  if (context.role !== "OWNER" && context.role !== "ADMIN") return { kind: "not-found" as const, deletedCount: 0 };

  const result = await prisma.$transaction(async (transaction) => {
    const pages = await transaction.page.findMany({
      where: { workspaceId: getCurrentWorkspaceId() },
      select: { id: true, parentId: true, deletedAt: true, coverMediaId: true },
    });
    const root = pages.find((page) => page.id === pageId);
    if (!root || !root.deletedAt) return { kind: "not-found" as const, deletedCount: 0, storageKeys: [] as string[] };
    const subtreeIds = collectSubtreeIds(pageId, pages);
    const pageIds = [...subtreeIds];
    const ownedDatabases = await transaction.database.findMany({
      where: { workspaceId: getCurrentWorkspaceId(), pageId: { in: pageIds } },
      select: { id: true },
    });
    if (ownedDatabases.length) {
      const ownedDatabaseIds = ownedDatabases.map(({ id }) => id);
      const externalReferences = await transaction.pageDatabaseReference.count({
        where: {
          workspaceId: getCurrentWorkspaceId(),
          databaseId: { in: ownedDatabaseIds },
          pageId: { notIn: pageIds },
        },
      });
      if (externalReferences > 0) {
        return { kind: "database-in-use" as const, deletedCount: 0, storageKeys: [] as string[] };
      }
      const externalRelations = await transaction.databaseRelation.count({
        where: {
          workspaceId: getCurrentWorkspaceId(),
          OR: [
            { targetDatabaseId: { in: ownedDatabaseIds }, sourceDatabaseId: { notIn: ownedDatabaseIds } },
            { sourceDatabaseId: { in: ownedDatabaseIds }, targetDatabaseId: { notIn: ownedDatabaseIds }, targetPropertyId: { not: null } },
          ],
        },
      });
      if (externalRelations > 0) {
        return { kind: "relation-in-use" as const, deletedCount: 0, storageKeys: [] as string[] };
      }
    }
    const purgedRecords = await transaction.databaseRecord.findMany({
      where: { workspaceId: getCurrentWorkspaceId(), pageId: { in: pageIds } },
      select: { id: true, databaseId: true },
    });
    await bumpExternalRelationRecordRevisions(transaction, purgedRecords.map((record) => record.id));
    if (purgedRecords.length) {
      const purgedIdsByDatabase = new Map<string, Set<string>>();
      for (const record of purgedRecords) {
        const ids = purgedIdsByDatabase.get(record.databaseId) ?? new Set<string>();
        ids.add(record.id);
        purgedIdsByDatabase.set(record.databaseId, ids);
      }
      const removableDatabaseIds = [...purgedIdsByDatabase.keys()].filter((id) => !ownedDatabases.some((database) => database.id === id));
      const boardViews = removableDatabaseIds.length
        ? await transaction.databaseView.findMany({
          where: { workspaceId: getCurrentWorkspaceId(), databaseId: { in: removableDatabaseIds }, type: "BOARD" },
          select: { id: true, databaseId: true, config: true, revision: true },
        })
        : [];
      for (const view of boardViews) {
        const config = typeof view.config === "object" && view.config !== null && !Array.isArray(view.config)
          ? view.config as Record<string, unknown>
          : {};
        const cardOrder = typeof config.cardOrder === "object" && config.cardOrder !== null && !Array.isArray(config.cardOrder)
          ? config.cardOrder as Record<string, unknown>
          : {};
        const purgedIds = purgedIdsByDatabase.get(view.databaseId);
        if (!purgedIds) continue;
        const nextCardOrder = Object.fromEntries(Object.entries(cardOrder).map(([groupId, recordIds]) => [
          groupId,
          Array.isArray(recordIds) ? recordIds.filter((id) => typeof id !== "string" || !purgedIds.has(id)) : recordIds,
        ]));
        if (JSON.stringify(nextCardOrder) === JSON.stringify(cardOrder)) continue;
        await transaction.databaseView.updateMany({
          where: { id: view.id, databaseId: view.databaseId, workspaceId: getCurrentWorkspaceId(), revision: view.revision },
          data: { config: { ...config, cardOrder: nextCardOrder } as Prisma.InputJsonValue, revision: { increment: 1 } },
        });
      }
    }
    const references = await transaction.pageMediaReference.findMany({
      where: { workspaceId: getCurrentWorkspaceId(), pageId: { in: pageIds } },
      select: { mediaId: true },
    });
    const mediaIds = new Set(references.map(({ mediaId }) => mediaId));
    for (const page of pages) {
      if (subtreeIds.has(page.id) && page.coverMediaId) mediaIds.add(page.coverMediaId);
    }

    await transaction.pageDatabaseReference.deleteMany({
      where: { workspaceId: getCurrentWorkspaceId(), pageId: { in: pageIds } },
    });
    for (const id of [...pageIds].reverse()) {
      await transaction.page.deleteMany({ where: { id, workspaceId: getCurrentWorkspaceId() } });
    }

    const unusedAssets = mediaIds.size
      ? await transaction.mediaAsset.findMany({
          where: {
            id: { in: [...mediaIds] },
            workspaceId: getCurrentWorkspaceId(),
            references: { none: {} },
            coveredPages: { none: {} },
          },
          select: { id: true, storageKey: true },
        })
      : [];
    if (unusedAssets.length) {
      await transaction.mediaAsset.updateMany({
        where: { id: { in: unusedAssets.map(({ id }) => id) }, workspaceId: getCurrentWorkspaceId() },
        data: { status: "DELETE_PENDING" },
      });
    }

    return { kind: "deleted" as const, deletedCount: pageIds.length, storageKeys: unusedAssets.map(({ storageKey }) => storageKey) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  if (result.kind === "deleted") return { ...result, storageCleanupFailures: await cleanupPendingMedia() };
  return result;
}

export async function cleanupPendingMedia() {
  const stagedCutoff = new Date(Date.now() - 60 * 60 * 1000);
  await prisma.mediaAsset.updateMany({
    where: {
      workspaceId: getCurrentWorkspaceId(),
      status: "STAGED",
      stagedAt: { lt: stagedCutoff },
      references: { none: {} },
      coveredPages: { none: {} },
    },
    data: { status: "DELETE_PENDING" },
  });

  const assets = await prisma.mediaAsset.findMany({
    where: {
      workspaceId: getCurrentWorkspaceId(),
      status: "DELETE_PENDING",
      references: { none: {} },
      coveredPages: { none: {} },
    },
    select: { id: true, storageKey: true },
  });
  let cleanupFailures = 0;
  for (const asset of assets) {
    try {
      await mediaStorage.remove(asset.storageKey);
      await prisma.mediaAsset.deleteMany({
        where: {
          id: asset.id,
          workspaceId: getCurrentWorkspaceId(),
          status: "DELETE_PENDING",
          references: { none: {} },
          coveredPages: { none: {} },
        },
      });
    } catch {
      cleanupFailures += 1;
    }
  }
  return cleanupFailures;
}