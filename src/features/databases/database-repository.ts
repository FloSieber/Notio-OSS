import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma, type DatabaseProperty } from "@/generated/prisma/client";
import { getCurrentWorkspaceId } from "@/server/workspace-context";
import { getWorkspaceContext } from "@/server/workspace-context";
import { canEditDatabase, canEditPage, canReadDatabase, canReadPage } from "@/server/page-access";
import { collectDatabaseReferences, collectMediaReferences } from "@/features/pages/page-repository";
import { normalizePageTitle, isUuid, validateEditorContent } from "@/features/pages/page-validation";
import { prisma } from "@/server/database";
import { queryFromConfig, queryReferencesProperty, validateViewQuery } from "./database-query";
import { buildRecordQuery } from "./database-query-sql";
import {
  convertPropertyValue,
  getPropertyOptions,
  isImplementedPropertyType,
  validatePropertyConfig,
  validatePropertyValue,
  type ImplementedPropertyType,
  type PropertyConfig,
} from "./database-validation";

export type DatabasePropertyData = {
  id: string;
  name: string;
  type: string;
  config: Prisma.JsonValue;
  position: number;
  isTitle: boolean;
  revision: number;
  relation?: DatabaseRelationPropertyData;
};

export type DatabaseRelationPropertyData = {
  targetDatabaseId: string;
  targetDatabaseTitle: string;
  isMultiple: boolean;
  reciprocalMultiple: boolean;
  reciprocalPropertyId: string | null;
  reciprocalPropertyName: string | null;
};

export type DatabaseRelationPageData = { recordId: string; pageId: string; title: string };

export type DatabaseViewData = {
  id: string;
  name: string;
  type: string;
  config: Prisma.JsonValue;
  position: number;
  revision: number;
  updatedAt: Date;
};

export type DatabaseRecordData = {
  id: string;
  pageId: string;
  title: string;
  position: number;
  revision: number;
  updatedAt: Date;
  values: Record<string, Prisma.JsonValue>;
  relations: Record<string, DatabaseRelationPageData[]>;
  coverUrl?: string | null;
  contentImageUrl?: string | null;
  coverPosition?: number;
};

export type DatabasePageData = {
  id: string;
  pageId: string;
  title: string;
  revision: number;
  deletedAt: Date | null;
  properties: DatabasePropertyData[];
  views: DatabaseViewData[];
  records: DatabaseRecordData[];
  queryViewId?: string;
  totalCount?: number;
  filteredCount?: number;
  queryWarning?: string | null;
};

export type DatabaseRecordPageData = {
  databaseId: string;
  databasePageId: string;
  databaseTitle: string;
  recordId: string;
  recordRevision: number;
  properties: DatabasePropertyData[];
  values: Record<string, Prisma.JsonValue>;
  relations: Record<string, DatabaseRelationPageData[]>;
};

export type DatabaseListItem = { id: string; pageId: string; title: string; revision: number };

class DatabaseViewConflict extends Error {}
class DatabaseRelationConflict extends Error {}

function asPropertyData(property: DatabaseProperty): DatabasePropertyData {
  return {
    id: property.id,
    name: property.name,
    type: property.type,
    config: property.config,
    position: property.position,
    isTitle: property.isTitle,
    revision: property.revision,
  };
}

async function findDatabaseRelations(transaction: Prisma.TransactionClient, databaseId: string) {
  const relations = await transaction.databaseRelation.findMany({
    where: {
      workspaceId: getCurrentWorkspaceId(),
      OR: [{ sourceDatabaseId: databaseId }, { targetDatabaseId: databaseId }],
      sourceDatabase: { deletedAt: null, page: { deletedAt: null } },
      targetDatabase: { deletedAt: null, page: { deletedAt: null } },
    },
  });
  if (!relations.length) return [];
  const databaseIds = [...new Set(relations.flatMap((relation) => [relation.sourceDatabaseId, relation.targetDatabaseId]))];
  const propertyIds = [...new Set(relations.flatMap((relation) => [relation.sourcePropertyId, relation.targetPropertyId].filter((id): id is string => id !== null)))];
  const databases = await transaction.database.findMany({ where: { workspaceId: getCurrentWorkspaceId(), id: { in: databaseIds } }, select: { id: true, pageId: true, title: true } });
  const properties = await transaction.databaseProperty.findMany({ where: { workspaceId: getCurrentWorkspaceId(), id: { in: propertyIds } }, select: { id: true, name: true } });
  const visibleRelations = [];
  for (const relation of relations) {
    const targetDatabaseId = relation.sourceDatabaseId === databaseId ? relation.targetDatabaseId : relation.sourceDatabaseId;
    const sourceDatabase = databases.find((item) => item.id === relation.sourceDatabaseId);
    const targetDatabase = databases.find((item) => item.id === relation.targetDatabaseId);
    const sourceProperty = properties.find((item) => item.id === relation.sourcePropertyId);
    const targetProperty = properties.find((item) => item.id === relation.targetPropertyId) ?? null;
    const target = databases.find((item) => item.id === targetDatabaseId);
    if (sourceDatabase && targetDatabase && sourceProperty && target && await canReadPage(target.pageId)) {
      visibleRelations.push({ ...relation, sourceDatabase, targetDatabase, sourceProperty, targetProperty });
    }
  }
  return visibleRelations;
}

type DatabaseRelationDefinitionData = Awaited<ReturnType<typeof findDatabaseRelations>>[number];

function propertiesWithRelations(properties: readonly DatabaseProperty[], relations: readonly DatabaseRelationDefinitionData[], databaseId: string) {
  const byPropertyId = new Map<string, DatabaseRelationPropertyData>();
  for (const relation of relations) {
    if (relation.sourceDatabaseId === databaseId) {
      byPropertyId.set(relation.sourcePropertyId, {
        targetDatabaseId: relation.targetDatabaseId,
        targetDatabaseTitle: relation.targetDatabase.title,
        isMultiple: relation.sourceMultiple,
        reciprocalMultiple: relation.targetMultiple,
        reciprocalPropertyId: relation.targetPropertyId,
        reciprocalPropertyName: relation.targetProperty?.name ?? null,
      });
    }
    if (relation.targetDatabaseId === databaseId && relation.targetPropertyId) {
      byPropertyId.set(relation.targetPropertyId, {
        targetDatabaseId: relation.sourceDatabaseId,
        targetDatabaseTitle: relation.sourceDatabase.title,
        isMultiple: relation.targetMultiple,
        reciprocalMultiple: relation.sourceMultiple,
        reciprocalPropertyId: relation.sourcePropertyId,
        reciprocalPropertyName: relation.sourceProperty.name,
      });
    }
  }
  return properties.map((property) => ({
    ...asPropertyData(property),
    ...(property.type === "RELATION" && byPropertyId.has(property.id) ? { relation: byPropertyId.get(property.id)! } : {}),
  }));
}

async function relationValuesForRecords(
  transaction: Prisma.TransactionClient,
  databaseId: string,
  recordIds: readonly string[],
  relations: readonly DatabaseRelationDefinitionData[],
) {
  const values = new Map<string, Record<string, DatabaseRelationPageData[]>>();
  if (!recordIds.length || !relations.length) return values;
  const relationIds = relations.map((relation) => relation.id);
  const currentIds = new Set(recordIds);
  const links = await transaction.databaseRelationLink.findMany({
    where: {
      workspaceId: getCurrentWorkspaceId(),
      relationId: { in: relationIds },
      OR: [
        { sourceDatabaseId: databaseId, sourceRecordId: { in: [...recordIds] } },
        { targetDatabaseId: databaseId, targetRecordId: { in: [...recordIds] } },
      ],
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { relationId: true, sourceRecordId: true, targetRecordId: true },
  });
  if (!links.length) return values;
  const relatedIds = [...new Set(links.flatMap((link) => [link.sourceRecordId, link.targetRecordId]))];
  const relatedRecords = await transaction.databaseRecord.findMany({
    where: {
      id: { in: relatedIds },
      workspaceId: getCurrentWorkspaceId(),
      page: { deletedAt: null },
      database: { deletedAt: null, page: { deletedAt: null } },
    },
    select: { id: true, page: { select: { id: true, title: true } } },
  });
  const visibleRecords = [];
  for (const record of relatedRecords) {
    if (await canReadPage(record.page.id)) visibleRecords.push(record);
  }
  const pagesByRecordId = new Map(visibleRecords.map((record) => [record.id, {
    recordId: record.id,
    pageId: record.page.id,
    title: record.page.title,
  }]));
  const definitions = new Map(relations.map((relation) => [relation.id, relation]));
  const append = (currentRecordId: string, propertyId: string, relatedRecordId: string) => {
    const page = pagesByRecordId.get(relatedRecordId);
    if (!page) return;
    const properties = values.get(currentRecordId) ?? {};
    const items = properties[propertyId] ?? [];
    if (!items.some((item) => item.recordId === page.recordId)) items.push(page);
    properties[propertyId] = items;
    values.set(currentRecordId, properties);
  };
  for (const link of links) {
    const definition = definitions.get(link.relationId);
    if (!definition) continue;
    if (definition.sourceDatabaseId === databaseId && currentIds.has(link.sourceRecordId)) {
      append(link.sourceRecordId, definition.sourcePropertyId, link.targetRecordId);
    }
    if (definition.targetDatabaseId === databaseId && definition.targetPropertyId && currentIds.has(link.targetRecordId)) {
      append(link.targetRecordId, definition.targetPropertyId, link.sourceRecordId);
    }
  }
  return values;
}

function valuesByProperty(values: readonly { propertyId: string; value: Prisma.JsonValue }[]) {
  return Object.fromEntries(values.map(({ propertyId, value }) => [propertyId, value]));
}

function defaultPropertyConfig(type: ImplementedPropertyType): PropertyConfig {
  if (type === "SELECT" || type === "MULTI_SELECT") return { options: [] };
  if (type === "DATE") return { includeTime: false };
  if (type === "NUMBER") return { format: "number" };
  if (type === "STATUS") {
    const group = (name: string, color: string, optionName: string, optionColor: string) => ({
      id: randomUUID(),
      name,
      color,
      options: [{ id: randomUUID(), name: optionName, color: optionColor }],
    });
    return {
      groups: [
        group("Nicht begonnen", "gray", "Nicht begonnen", "gray"),
        group("In Bearbeitung", "blue", "In Bearbeitung", "blue"),
        group("Erledigt", "green", "Erledigt", "green"),
      ],
    };
  }
  return {};
}

function defaultTableConfig(propertyIds: readonly string[]) {
  return {
    version: 1,
    visiblePropertyIds: [...propertyIds],
    columnOrder: [...propertyIds],
    columnWidths: Object.fromEntries(propertyIds.map((id) => [id, id === propertyIds[0] ? 280 : 180])),
    filters: [],
    sorts: [],
    groupBy: null,
  } satisfies Prisma.InputJsonValue;
}

function defaultBoardConfig(properties: readonly { id: string; type: string }[]) {
  return {
    version: 1,
    groupBy: properties.find((property) => property.type === "STATUS" || property.type === "SELECT")?.id ?? null,
    cardPropertyIds: [],
    cardOrder: {},
  } satisfies Prisma.InputJsonValue;
}

async function appendPropertiesToTableViews(transaction: Prisma.TransactionClient, databaseId: string, propertyIds: readonly string[]) {
  if (!propertyIds.length) return;
  const views = await transaction.databaseView.findMany({
    where: { databaseId, workspaceId: getCurrentWorkspaceId(), type: "TABLE" },
    select: { id: true, config: true },
  });
  for (const view of views) {
    const config = isPlainRecord(view.config) ? view.config : {};
    const columnOrder = Array.isArray(config.columnOrder) ? config.columnOrder.filter((id): id is string => typeof id === "string") : [];
    const visiblePropertyIds = Array.isArray(config.visiblePropertyIds) ? config.visiblePropertyIds.filter((id): id is string => typeof id === "string") : [];
    const columnWidths = isPlainRecord(config.columnWidths) ? config.columnWidths : {};
    await transaction.databaseView.update({
      where: { id: view.id },
      data: {
        config: {
          ...config,
          columnOrder: [...columnOrder, ...propertyIds.filter((id) => !columnOrder.includes(id))],
          visiblePropertyIds: [...visiblePropertyIds, ...propertyIds.filter((id) => !visiblePropertyIds.includes(id))],
          columnWidths: { ...columnWidths, ...Object.fromEntries(propertyIds.map((id) => [id, 180])) },
        } as Prisma.InputJsonValue,
        revision: { increment: 1 },
      },
    });
  }
}

export async function listWorkspaceDatabases(): Promise<DatabaseListItem[]> {
  const databases = await prisma.database.findMany({
    where: { workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
    select: { id: true, pageId: true, title: true, revision: true },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
  });
  const visible = [];
  for (const database of databases) {
    if (await canReadPage(database.pageId)) visible.push(database);
  }
  return visible;
}

export async function createDatabase(titleInput: unknown, parentId: string | null) {
  const title = normalizePageTitle(titleInput);
  if (!title || (parentId !== null && !isUuid(parentId))) return { kind: "invalid" as const };
  const context = getWorkspaceContext();
  if (parentId ? !await canEditPage(parentId) : context.role !== "OWNER" && context.role !== "ADMIN") return { kind: "invalid-parent" as const };

  return prisma.$transaction(async (transaction) => {
    if (parentId) {
      const parent = await transaction.page.findFirst({
        where: { id: parentId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
        select: { id: true },
      });
      if (!parent) return { kind: "invalid-parent" as const };
    }

    const sibling = await transaction.page.findFirst({
      where: { workspaceId: getCurrentWorkspaceId(), parentId, deletedAt: null },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const page = await transaction.page.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        parentId,
        title,
        icon: "table",
        sortOrder: (sibling?.sortOrder ?? -1) + 1,
      },
    });
    const database = await transaction.database.create({
      data: { workspaceId: getCurrentWorkspaceId(), pageId: page.id, title },
    });
    if (context.role !== "OWNER" && context.role !== "ADMIN") {
      await transaction.pageGrant.create({
        data: { workspaceId: getCurrentWorkspaceId(), pageId: page.id, userId: context.userId, permission: "EDIT" },
      });
    }
    const titleProperty = await transaction.databaseProperty.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        databaseId: database.id,
        name: "Titel",
        type: "TITLE",
        isTitle: true,
        position: 0,
        config: {},
      },
    });
    const config = defaultTableConfig([titleProperty.id]);
    await transaction.databaseView.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        databaseId: database.id,
        name: "Tabelle",
        type: "TABLE",
        position: 0,
        config,
      },
    });
    return { kind: "created" as const, databaseId: database.id, pageId: page.id, title };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function createInlineDatabaseForYjs(input: {
  databaseId: string;
  pageId: string;
  blockId: string;
  expectedRevision: number;
  title: unknown;
}) {
  if (!await canEditPage(input.pageId)) return { kind: "not-found" as const };
  const title = normalizePageTitle(input.title);
  if (!isUuid(input.databaseId) || !isUuid(input.pageId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    typeof input.blockId !== "string" || !input.blockId.trim() || input.blockId.length > 160 || !title) {
    return { kind: "invalid" as const };
  }

  return prisma.$transaction(async (transaction) => {
    const sourcePage = await transaction.page.findFirst({
      where: { id: input.pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, contentMode: "YJS" },
      select: { revision: true },
    });
    if (!sourcePage) return { kind: "collaboration-enabled" as const };
    if (sourcePage.revision !== input.expectedRevision) return { kind: "conflict" as const, revision: sourcePage.revision };

    const existing = await transaction.database.findFirst({
      where: { id: input.databaseId, workspaceId: getCurrentWorkspaceId() },
      select: { pageId: true, title: true, deletedAt: true, page: { select: { parentId: true, deletedAt: true } } },
    });
    if (existing) {
      if (existing.title !== title || existing.deletedAt || existing.page.deletedAt || existing.page.parentId !== input.pageId) {
        return { kind: "conflict" as const, revision: sourcePage.revision };
      }
      const reference = await transaction.pageDatabaseReference.findFirst({
        where: { workspaceId: getCurrentWorkspaceId(), pageId: input.pageId, databaseId: input.databaseId, blockId: input.blockId },
        select: { id: true },
      });
      if (!reference) return { kind: "conflict" as const, revision: sourcePage.revision };
      return { kind: "created" as const, databaseId: input.databaseId, pageId: existing.pageId, pageRevision: sourcePage.revision };
    }

    const sibling = await transaction.page.findFirst({
      where: { workspaceId: getCurrentWorkspaceId(), parentId: input.pageId, deletedAt: null },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const databasePage = await transaction.page.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        parentId: input.pageId,
        title,
        icon: "table",
        sortOrder: (sibling?.sortOrder ?? -1) + 1,
      },
    });
    const requestContext = getWorkspaceContext();
    if (requestContext.role !== "OWNER" && requestContext.role !== "ADMIN") {
      await transaction.pageGrant.create({
        data: { workspaceId: getCurrentWorkspaceId(), pageId: databasePage.id, userId: requestContext.userId, permission: "EDIT" },
      });
    }
    const database = await transaction.database.create({
      data: { id: input.databaseId, workspaceId: getCurrentWorkspaceId(), pageId: databasePage.id, title },
    });
    const titleProperty = await transaction.databaseProperty.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        databaseId: database.id,
        name: "Titel",
        type: "TITLE",
        isTitle: true,
        position: 0,
        config: {},
      },
    });
    await transaction.databaseView.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        databaseId: database.id,
        name: "Tabelle",
        type: "TABLE",
        position: 0,
        config: defaultTableConfig([titleProperty.id]),
      },
    });
    await transaction.pageDatabaseReference.create({
      data: { workspaceId: getCurrentWorkspaceId(), pageId: input.pageId, databaseId: database.id, blockId: input.blockId },
    });
    return { kind: "created" as const, databaseId: database.id, pageId: databasePage.id, pageRevision: sourcePage.revision };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function createInlineDatabase(input: {
  databaseId: string;
  pageId: string;
  blockId: string;
  expectedRevision: number;
  title: unknown;
  content: unknown;
  contentMode?: "YJS";
}) {
  if (input.contentMode === "YJS") return createInlineDatabaseForYjs(input);
  if (!await canEditPage(input.pageId)) return { kind: "not-found" as const };
  const title = normalizePageTitle(input.title);
  const content = validateEditorContent(input.content);
  if (!isUuid(input.databaseId) || !isUuid(input.pageId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    !title || !content || typeof input.blockId !== "string" || !input.blockId.trim() || input.blockId.length > 160) {
    return { kind: "invalid" as const };
  }
  const databaseReferences = collectDatabaseReferences(content);
  const mediaReferences = collectMediaReferences(content);
  if (!databaseReferences || !mediaReferences) return { kind: "invalid-content" as const };
  const newReferences = databaseReferences.filter((reference) => reference.databaseId === input.databaseId);
  if (newReferences.length !== 1 || newReferences[0].blockId !== input.blockId) return { kind: "invalid-content" as const };

  try {
    return await prisma.$transaction(async (transaction) => {
      const existingDatabase = await transaction.database.findFirst({
        where: { id: input.databaseId, workspaceId: getCurrentWorkspaceId() },
        select: { id: true, pageId: true, title: true, deletedAt: true, page: { select: { parentId: true, deletedAt: true } } },
      });
      if (existingDatabase) {
          if (!await canReadPage(existingDatabase.pageId)) return { kind: "not-found" as const };
        const [page, reference] = await Promise.all([
          transaction.page.findFirst({ where: { id: input.pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null }, select: { revision: true, content: true } }),
          transaction.pageDatabaseReference.findFirst({
            where: { pageId: input.pageId, workspaceId: getCurrentWorkspaceId(), databaseId: input.databaseId, blockId: input.blockId },
            select: { id: true },
          }),
        ]);
        const pageContainsEmbed = page && collectDatabaseReferences(page.content)?.some((item) =>
          item.databaseId === input.databaseId && item.blockId === input.blockId,
        );
        if (page && reference && pageContainsEmbed && existingDatabase.deletedAt === null && existingDatabase.page.deletedAt === null &&
          existingDatabase.page.parentId === input.pageId && existingDatabase.title === title) {
          return { kind: "created" as const, databaseId: input.databaseId, pageId: existingDatabase.pageId, pageRevision: page.revision };
        }
        return { kind: "conflict" as const };
      }

      const page = await transaction.page.findFirst({
        where: { id: input.pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
        select: { revision: true, contentMode: true },
      });
      if (!page) return { kind: "not-found" as const };
      if (page.contentMode !== "JSON_CAS") return { kind: "collaboration-enabled" as const };
      if (page.revision !== input.expectedRevision) return { kind: "conflict" as const, revision: page.revision };

      const [existingDatabaseReferences, existingMediaReferences] = await Promise.all([
        transaction.pageDatabaseReference.findMany({
          where: { pageId: input.pageId, workspaceId: getCurrentWorkspaceId() },
          select: { blockId: true, databaseId: true },
        }),
        transaction.pageMediaReference.findMany({
          where: { pageId: input.pageId, workspaceId: getCurrentWorkspaceId() },
          select: { blockId: true, mediaId: true },
        }),
      ]);
      const sortKeys = (values: readonly { blockId: string; databaseId?: string; mediaId?: string }[]) =>
        values.map((value) => JSON.stringify([value.blockId, value.databaseId ?? value.mediaId])).sort();
      const previousDatabaseReferences = databaseReferences.filter((reference) => reference !== newReferences[0]);
      if (JSON.stringify(sortKeys(previousDatabaseReferences)) !== JSON.stringify(sortKeys(existingDatabaseReferences)) ||
        JSON.stringify(sortKeys(mediaReferences)) !== JSON.stringify(sortKeys(existingMediaReferences))) {
        return { kind: "invalid-content" as const };
      }

      const existingDatabaseIds = [...new Set(existingDatabaseReferences.map((reference) => reference.databaseId))];
      if (existingDatabaseIds.length) {
        const availableDatabases = await transaction.database.findMany({
          where: { id: { in: existingDatabaseIds }, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
          select: { id: true },
        });
        if (availableDatabases.length !== existingDatabaseIds.length) return { kind: "invalid-content" as const };
      }
      const mediaIds = [...new Set(mediaReferences.map((reference) => reference.mediaId))];
      if (mediaIds.length) {
        const availableMedia = await transaction.mediaAsset.findMany({
          where: { id: { in: mediaIds }, workspaceId: getCurrentWorkspaceId(), status: { not: "DELETE_PENDING" } },
          select: { id: true },
        });
        if (availableMedia.length !== mediaIds.length) return { kind: "invalid-content" as const };
      }

      const updatedPage = await transaction.page.updateMany({
        where: { id: input.pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, revision: input.expectedRevision },
        data: { content, revision: { increment: 1 } },
      });
      if (updatedPage.count !== 1) return { kind: "conflict" as const, revision: page.revision };

      const sibling = await transaction.page.findFirst({
        where: { workspaceId: getCurrentWorkspaceId(), parentId: input.pageId, deletedAt: null },
        orderBy: { sortOrder: "desc" },
        select: { sortOrder: true },
      });
      const databasePage = await transaction.page.create({
        data: {
          workspaceId: getCurrentWorkspaceId(),
          parentId: input.pageId,
          title,
          icon: "table",
          sortOrder: (sibling?.sortOrder ?? -1) + 1,
        },
      });
      const requestContext = getWorkspaceContext();
      if (requestContext.role !== "OWNER" && requestContext.role !== "ADMIN") {
        await transaction.pageGrant.create({
          data: { workspaceId: getCurrentWorkspaceId(), pageId: databasePage.id, userId: requestContext.userId, permission: "EDIT" },
        });
      }
      const database = await transaction.database.create({
        data: { id: input.databaseId, workspaceId: getCurrentWorkspaceId(), pageId: databasePage.id, title },
      });
      const titleProperty = await transaction.databaseProperty.create({
        data: {
          workspaceId: getCurrentWorkspaceId(),
          databaseId: database.id,
          name: "Titel",
          type: "TITLE",
          isTitle: true,
          position: 0,
          config: {},
        },
      });
      await transaction.databaseView.create({
        data: {
          workspaceId: getCurrentWorkspaceId(),
          databaseId: database.id,
          name: "Tabelle",
          type: "TABLE",
          position: 0,
          config: defaultTableConfig([titleProperty.id]),
        },
      });
      await transaction.pageDatabaseReference.create({
        data: { workspaceId: getCurrentWorkspaceId(), pageId: input.pageId, databaseId: database.id, blockId: input.blockId },
      });
      return { kind: "created" as const, databaseId: database.id, pageId: databasePage.id, pageRevision: input.expectedRevision + 1 };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isPlainRecord(error) && error.code === "P2034") return { kind: "conflict" as const, revision: input.expectedRevision };
    throw error;
  }
}

export async function getDatabasePageData(databaseId: string, requestedViewId?: string): Promise<DatabasePageData | null> {
  if (!isUuid(databaseId)) return null;
  if (!await canReadDatabase(databaseId)) return null;
  return prisma.$transaction(async (transaction) => {
  await transaction.$executeRaw`SET LOCAL statement_timeout = '5000ms'`;
  const metadata = await transaction.database.findFirst({
    where: { id: databaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
  });
  if (!metadata) return null;
  const properties = await transaction.databaseProperty.findMany({ where: { workspaceId: getCurrentWorkspaceId(), databaseId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  const views = await transaction.databaseView.findMany({ where: { workspaceId: getCurrentWorkspaceId(), databaseId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  const selectedView = requestedViewId ? views.find((view) => view.id === requestedViewId) : views[0];
  if (!selectedView) return null;
  const relationDefinitions = await findDatabaseRelations(transaction, databaseId);
  const query = queryFromConfig(selectedView.config);
  const validQuery = !(isPlainRecord(selectedView.config) && selectedView.config.queryInvalid === true) && validateViewQuery(isPlainRecord(selectedView.config) && "query" in selectedView.config ? selectedView.config.query : query, properties);
  const ids = validQuery ? await transaction.$queryRaw<Array<{ id: string }>>(buildRecordQuery(databaseId, getCurrentWorkspaceId(), query, properties)) : [];
  const positions = new Map(ids.map((record, index) => [record.id, index]));
  const totalCount = await transaction.databaseRecord.count({ where: { databaseId, workspaceId: getCurrentWorkspaceId(), page: { deletedAt: null } } });
  const records = await transaction.databaseRecord.findMany({ where: { workspaceId: getCurrentWorkspaceId(), databaseId, id: { in: ids.map((record) => record.id) } }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  const recordPages = await transaction.page.findMany({
    where: { workspaceId: getCurrentWorkspaceId(), id: { in: records.map((record) => record.pageId) } },
    select: { id: true, title: true, deletedAt: true, updatedAt: true, coverPosition: true, coverMedia: { select: { id: true, mimeType: true, status: true } } },
  });
  const recordValues = await transaction.databasePropertyValue.findMany({ where: { workspaceId: getCurrentWorkspaceId(), recordId: { in: records.map((record) => record.id) } }, select: { recordId: true, propertyId: true, value: true } });
  const pagesById = new Map(recordPages.map((page) => [page.id, page]));
  const valuesByRecord = new Map<string, typeof recordValues>();
  for (const value of recordValues) {
    const values = valuesByRecord.get(value.recordId) ?? [];
    values.push(value);
    valuesByRecord.set(value.recordId, values);
  }
  const database = {
    ...metadata,
    properties,
    views,
    records: records.flatMap((record) => {
      const page = pagesById.get(record.pageId);
      return page ? [{ ...record, page, values: valuesByRecord.get(record.id) ?? [] }] : [];
    }),
  };

  const contentImages = new Map<string, string>();
  if (database.views.some((view) => view.type === "GALLERY" && isPlainRecord(view.config) && view.config.imageSource === "content")) {
    const pages = await transaction.page.findMany({
      where: { workspaceId: getCurrentWorkspaceId(), deletedAt: null, databaseRecord: { databaseId, id: { in: ids.map((record) => record.id) } } },
      select: { id: true, content: true, mediaReferences: { select: { media: { select: { id: true, mimeType: true, status: true } } } } },
    });
    for (const page of pages) {
      const allowed = new Set(page.mediaReferences.filter(({ media }) => media.status === "ACTIVE" && media.mimeType.startsWith("image/")).map(({ media }) => `/api/media/${media.id}`));
      const visit = (blocks: unknown): string | null => {
        if (!Array.isArray(blocks)) return null;
        for (const block of blocks) {
          if (!isPlainRecord(block)) continue;
          const props = isPlainRecord(block.props) ? block.props : {};
          if (block.type === "image" && typeof props.url === "string" && allowed.has(props.url)) return props.url;
          const nested = visit(block.children);
          if (nested) return nested;
        }
        return null;
      };
      const image = visit(page.content);
      if (image) contentImages.set(page.id, image);
    }
  }
  const relationValues = await relationValuesForRecords(transaction, databaseId, ids.map((record) => record.id), relationDefinitions);

  return {
    id: database.id,
    pageId: database.pageId,
    title: database.title,
    revision: database.revision,
    deletedAt: database.deletedAt,
    queryViewId: selectedView.id,
    totalCount,
    filteredCount: ids.length,
    queryWarning: validQuery ? null : "Filter oder Gruppierung verweist auf geänderte Properties. Bitte Regeln prüfen oder zurücksetzen; Datensätze bleiben erhalten.",
    properties: propertiesWithRelations(database.properties, relationDefinitions, databaseId),
    views: database.views.map((view) => ({
      id: view.id,
      name: view.name,
      type: view.type,
      config: view.config,
      position: view.position,
      revision: view.revision,
      updatedAt: view.updatedAt,
    })),
    records: database.records.filter((record) => record.page.deletedAt === null).sort((left, right) => (positions.get(left.id) ?? 0) - (positions.get(right.id) ?? 0)).map((record) => ({
      id: record.id,
      pageId: record.pageId,
      title: record.page.title,
      position: record.position,
      revision: record.revision,
      updatedAt: record.page.updatedAt,
      values: valuesByProperty(record.values),
      relations: relationValues.get(record.id) ?? {},
      coverUrl: record.page.coverMedia?.status === "ACTIVE" && record.page.coverMedia.mimeType.startsWith("image/") ? `/api/media/${record.page.coverMedia.id}` : null,
      coverPosition: record.page.coverPosition,
      contentImageUrl: contentImages.get(record.pageId) ?? null,
    })),
  };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 10000 });
}

export async function getDatabasePageByPageId(pageId: string) {
  if (!isUuid(pageId)) return null;
  if (!await canReadPage(pageId)) return null;
  return prisma.database.findFirst({
    where: { pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
    select: { id: true, pageId: true, title: true, revision: true, deletedAt: true },
  });
}

export async function getDatabaseRecordPageData(pageId: string): Promise<DatabaseRecordPageData | null> {
  if (!isUuid(pageId)) return null;
  if (!await canReadPage(pageId)) return null;
  return prisma.$transaction(async (transaction) => {
    const record = await transaction.databaseRecord.findFirst({
      where: {
        pageId,
        workspaceId: getCurrentWorkspaceId(),
        page: { deletedAt: null },
        database: { deletedAt: null, page: { deletedAt: null } },
      },
      include: {
        database: { select: { id: true, pageId: true, title: true, properties: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] } } },
        values: { select: { propertyId: true, value: true } },
      },
    });
    if (!record) return null;
    const relationDefinitions = await findDatabaseRelations(transaction, record.databaseId);
    const relationValues = await relationValuesForRecords(transaction, record.databaseId, [record.id], relationDefinitions);
    return {
      databaseId: record.databaseId,
      databasePageId: record.database.pageId,
      databaseTitle: record.database.title,
      recordId: record.id,
      recordRevision: record.revision,
      properties: propertiesWithRelations(record.database.properties, relationDefinitions, record.databaseId),
      values: valuesByProperty(record.values),
      relations: relationValues.get(record.id) ?? {},
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 10000 });
}

export async function renameDatabase(databaseId: string, expectedRevision: number, titleInput: unknown) {
  const title = normalizePageTitle(titleInput);
  if (!isUuid(databaseId) || !title || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  return prisma.$transaction(async (transaction) => {
    const current = await transaction.database.findFirst({
      where: { id: databaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
      select: { pageId: true, revision: true },
    });
    if (!current) return { kind: "not-found" as const };
    if (current.revision !== expectedRevision) return { kind: "conflict" as const, revision: current.revision };
    const updated = await transaction.database.updateMany({
      where: { id: databaseId, workspaceId: getCurrentWorkspaceId(), revision: expectedRevision, deletedAt: null },
      data: { title, revision: { increment: 1 } },
    });
    if (updated.count !== 1) return { kind: "conflict" as const, revision: current.revision };
    await transaction.page.updateMany({
      where: { id: current.pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
      data: { title },
    });
    return { kind: "updated" as const, revision: expectedRevision + 1, title };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function createDatabaseRecord(databaseId: string, creation?: { viewId: string; expectedViewRevision: number; date?: string; groupId?: string; title: unknown }) {
  const title = creation ? normalizePageTitle(creation.title) : "Unbenannte Seite";
  if (!isUuid(databaseId) || !title || (creation && (!isUuid(creation.viewId) || !Number.isSafeInteger(creation.expectedViewRevision) || creation.expectedViewRevision < 0))) return { kind: "invalid" as const };
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
    const database = await transaction.database.findFirst({
      where: { id: databaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
      select: { id: true, pageId: true },
    });
    if (!database) return { kind: "not-found" as const };
    let initialPropertyId: string | null = null;
    let initialValue: string | boolean | null = null;
    if (creation) {
      const view = await transaction.databaseView.findFirst({ where: { id: creation.viewId, databaseId, workspaceId: getCurrentWorkspaceId(), type: { in: ["CALENDAR", "TABLE", "GALLERY"] } } });
      if (!view) return { kind: "not-found" as const };
      if (view.revision !== creation.expectedViewRevision) return { kind: "conflict" as const };
      const config = isPlainRecord(view.config) ? view.config : {};
      const currentProperties = await transaction.databaseProperty.findMany({ where: { databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } }, select: { id: true, name: true, type: true, config: true, isTitle: true } });
      if (config.queryInvalid === true || !validateDatabaseViewConfig(view.type, config, currentProperties)) return { kind: "invalid-config" as const };
      const propertyId = view.type === "CALENDAR" ? config.datePropertyId : queryFromConfig(config).groupBy;
      if (typeof propertyId !== "string") return { kind: "invalid-date" as const };
      const property = await transaction.databaseProperty.findFirst({ where: { id: propertyId, databaseId, workspaceId: getCurrentWorkspaceId() } });
      if (!property || !isImplementedPropertyType(property.type)) return { kind: "invalid-date" as const };
      if (view.type === "CALENDAR") {
        if (property.type !== "DATE" || !creation.date || !validatePropertyValue("DATE", property.config, creation.date).ok) return { kind: "invalid-date" as const };
        initialValue = creation.date;
      } else {
        if (!["STATUS", "SELECT", "CHECKBOX"].includes(property.type) || typeof creation.groupId !== "string") return { kind: "invalid-date" as const };
        initialValue = creation.groupId === "unassigned" ? null : property.type === "CHECKBOX" ? creation.groupId === "true" ? true : creation.groupId === "false" ? false : "invalid" : creation.groupId;
        if (!validatePropertyValue(property.type, property.config, initialValue).ok) return { kind: "invalid-date" as const };
      }
      initialPropertyId = property.id;
    }
    const titleProperty = await transaction.databaseProperty.findFirst({
      where: { databaseId, workspaceId: getCurrentWorkspaceId(), isTitle: true },
      select: { id: true },
    });
    if (!titleProperty) return { kind: "title-property-missing" as const };
    if (creation) {
      const updated = await transaction.databaseView.updateMany({ where: { id: creation.viewId, databaseId, workspaceId: getCurrentWorkspaceId(), revision: creation.expectedViewRevision }, data: { revision: { increment: 1 } } });
      if (updated.count !== 1) return { kind: "conflict" as const };
    }
    const lastRecord = await transaction.databaseRecord.findFirst({
      where: { databaseId, workspaceId: getCurrentWorkspaceId() },
      orderBy: [{ position: "desc" }, { createdAt: "desc" }],
      select: { position: true },
    });
    const position = (lastRecord?.position ?? -1) + 1;
    const page = await transaction.page.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        parentId: database.pageId,
        title,
        icon: "file-text",
        sortOrder: position,
        content: [] as Prisma.InputJsonValue,
      },
    });
    const requestContext = getWorkspaceContext();
    if (requestContext.role !== "OWNER" && requestContext.role !== "ADMIN") {
      await transaction.pageGrant.create({
        data: { workspaceId: getCurrentWorkspaceId(), pageId: page.id, userId: requestContext.userId, permission: "EDIT" },
      });
    }
    const record = await transaction.databaseRecord.create({
      data: { workspaceId: getCurrentWorkspaceId(), databaseId, pageId: page.id, position },
    });
    await transaction.databasePropertyValue.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        databaseId,
        recordId: record.id,
        propertyId: titleProperty.id,
        value: page.title,
      },
    });
    if (initialPropertyId && initialValue !== null) {
      await transaction.databasePropertyValue.create({ data: { workspaceId: getCurrentWorkspaceId(), databaseId, recordId: record.id, propertyId: initialPropertyId, value: initialValue } });
    }
    return { kind: "created" as const, recordId: record.id, pageId: page.id, title: page.title, position, revision: record.revision,
      values: { [titleProperty.id]: title, ...(initialPropertyId && initialValue !== null ? { [initialPropertyId]: initialValue } : {}) } };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isPlainRecord(error) && error.code === "P2034") return { kind: "conflict" as const };
    throw error;
  }
}

export async function createDatabaseBoardRecord(
  databaseId: string,
  viewId: string,
  expectedViewRevision: number,
  groupId: string,
  titleInput: unknown,
) {
  const title = normalizePageTitle(titleInput);
  if (!isUuid(databaseId) || !isUuid(viewId) || !Number.isSafeInteger(expectedViewRevision) || expectedViewRevision < 0 ||
    !(groupId === "unassigned" || isUuid(groupId)) || !title) return { kind: "invalid" as const };
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
    const [database, view, properties] = await Promise.all([
      transaction.database.findFirst({
        where: { id: databaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
        select: { id: true, pageId: true },
      }),
      transaction.databaseView.findFirst({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), type: "BOARD", database: { deletedAt: null } },
      }),
      transaction.databaseProperty.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId() },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      }),
    ]);
    if (!database || !view) return { kind: "not-found" as const };
    if (view.revision !== expectedViewRevision) return { kind: "conflict" as const, revision: view.revision };
    const rawConfig = isPlainRecord(view.config) ? view.config : null;
    if (!rawConfig || !validateBoardViewConfig(rawConfig, properties) || rawConfig.queryInvalid === true ||
      !validateViewQuery("query" in rawConfig ? rawConfig.query : queryFromConfig(rawConfig), properties)) return { kind: "invalid-config" as const };
    const config = rawConfig as { groupBy: string | null; cardOrder: Record<string, string[]> };
    const groupingProperty = config.groupBy === null ? null : properties.find((property) => property.id === config.groupBy);
    if (config.groupBy !== null && (!groupingProperty || !isImplementedPropertyType(groupingProperty.type) ||
      (groupingProperty.type !== "STATUS" && groupingProperty.type !== "SELECT"))) return { kind: "invalid-config" as const };
    if (groupingProperty && groupId !== "unassigned" && isImplementedPropertyType(groupingProperty.type) &&
      !getPropertyOptions(groupingProperty.type, groupingProperty.config).some((option) => option.id === groupId)) {
      return { kind: "invalid-group" as const };
    }
    if (!groupingProperty && groupId !== "unassigned") return { kind: "invalid-group" as const };
    const titleProperty = properties.find((property) => property.isTitle);
    if (!titleProperty) return { kind: "title-property-missing" as const };
    const lastRecord = await transaction.databaseRecord.findFirst({
      where: { databaseId, workspaceId: getCurrentWorkspaceId(), page: { deletedAt: null } },
      orderBy: [{ position: "desc" }, { createdAt: "desc" }],
      select: { position: true },
    });
    const existingRecords = await transaction.databaseRecord.findMany({
      where: { databaseId, workspaceId: getCurrentWorkspaceId() },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: { id: true, values: { select: { propertyId: true, value: true } } },
    });
    const position = (lastRecord?.position ?? -1) + 1;
    const recordId = randomUUID();
    const optionIds = groupingProperty
      ? new Set(getPropertyOptions(groupingProperty.type as ImplementedPropertyType, groupingProperty.config).map((option) => option.id))
      : new Set<string>();
    const recordGroups = groupBoardRecords(existingRecords, config.groupBy, optionIds);
    const cardOrder = normalizeBoardCardOrder(config.cardOrder, recordGroups);
    cardOrder[groupId] = [...(cardOrder[groupId] ?? []), recordId];
    const updatedView = await transaction.databaseView.updateMany({
      where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), revision: expectedViewRevision, type: "BOARD" },
      data: {
        config: {
          ...config,
          cardOrder,
        } as Prisma.InputJsonValue,
        revision: { increment: 1 },
      },
    });
    if (updatedView.count !== 1) return { kind: "conflict" as const, revision: view.revision };
    const page = await transaction.page.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        parentId: database.pageId,
        title,
        icon: "file-text",
        sortOrder: position,
        content: [] as Prisma.InputJsonValue,
      },
    });
    await transaction.databaseRecord.create({
      data: { id: recordId, workspaceId: getCurrentWorkspaceId(), databaseId, pageId: page.id, position },
    });
    await transaction.databasePropertyValue.create({
      data: { workspaceId: getCurrentWorkspaceId(), databaseId, recordId, propertyId: titleProperty.id, value: title },
    });
    if (groupingProperty && groupId !== "unassigned") {
      await transaction.databasePropertyValue.create({
        data: { workspaceId: getCurrentWorkspaceId(), databaseId, recordId, propertyId: groupingProperty.id, value: groupId },
      });
    }
    const nextView = await transaction.databaseView.findUniqueOrThrow({ where: { id: viewId } });
    return {
      kind: "created" as const,
      record: { id: recordId, pageId: page.id, title, position, revision: 0, values: {
        [titleProperty.id]: title,
        ...(groupingProperty && groupId !== "unassigned" ? { [groupingProperty.id]: groupId } : {}),
      } },
      view: nextView,
    };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isPlainRecord(error) && error.code === "P2034") {
      const current = await prisma.databaseView.findFirst({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), type: "BOARD", database: { deletedAt: null } },
        select: { revision: true },
      });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "not-found" as const };
    }
    throw error;
  }
}

export async function moveDatabaseBoardRecord(input: {
  databaseId: string;
  viewId: string;
  recordId: string;
  expectedViewRevision: number;
  expectedRecordRevision: number;
  targetGroupId: string;
  beforeRecordId?: string | null;
}) {
  const { databaseId, viewId, recordId, expectedViewRevision, expectedRecordRevision, targetGroupId, beforeRecordId = null } = input;
  if (!isUuid(databaseId) || !isUuid(viewId) || !isUuid(recordId) ||
    !Number.isSafeInteger(expectedViewRevision) || expectedViewRevision < 0 ||
    !Number.isSafeInteger(expectedRecordRevision) || expectedRecordRevision < 0 ||
    !(targetGroupId === "unassigned" || isUuid(targetGroupId)) || (beforeRecordId !== null && !isUuid(beforeRecordId))) {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
      const [view, record] = await Promise.all([
        transaction.databaseView.findFirst({
          where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), type: "BOARD", database: { deletedAt: null, page: { deletedAt: null } } },
        }),
        transaction.databaseRecord.findFirst({
          where: { id: recordId, databaseId, workspaceId: getCurrentWorkspaceId(), page: { deletedAt: null }, database: { deletedAt: null, page: { deletedAt: null } } },
          select: { id: true, revision: true },
        }),
      ]);
      if (!view || !record) return { kind: "not-found" as const };
      if (view.revision !== expectedViewRevision || record.revision !== expectedRecordRevision) {
        return { kind: "conflict" as const, viewRevision: view.revision, recordRevision: record.revision };
      }
      const config = isPlainRecord(view.config) ? view.config : null;
      const properties = await transaction.databaseProperty.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId() },
      });
      if (!config || !validateBoardViewConfig(config, properties) || config.queryInvalid === true || !validateViewQuery("query" in config ? config.query : queryFromConfig(config), properties)) return { kind: "invalid-config" as const };
      const groupBy = typeof config.groupBy === "string" ? config.groupBy : null;
      const groupingProperty = groupBy === null ? null : properties.find((property) => property.id === groupBy);
      if (groupBy !== null && (!groupingProperty || !isImplementedPropertyType(groupingProperty.type) ||
        (groupingProperty.type !== "STATUS" && groupingProperty.type !== "SELECT"))) return { kind: "invalid-config" as const };
      if (groupingProperty && targetGroupId !== "unassigned" && isImplementedPropertyType(groupingProperty.type) &&
        !getPropertyOptions(groupingProperty.type, groupingProperty.config).some((option) => option.id === targetGroupId)) {
        return { kind: "invalid-group" as const };
      }
      if (!groupingProperty && targetGroupId !== "unassigned") return { kind: "invalid-group" as const };
      const allBoardRecords = await transaction.databaseRecord.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId() },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        select: { id: true, values: { select: { propertyId: true, value: true } }, page: { select: { deletedAt: true } } },
      });
      const boardRecords = allBoardRecords.filter((item) => item.page.deletedAt === null);
      const optionIds = groupingProperty && isImplementedPropertyType(groupingProperty.type)
        ? new Set(getPropertyOptions(groupingProperty.type, groupingProperty.config).map((option) => option.id))
        : new Set<string>();
      const recordIds = new Set(allBoardRecords.map(({ id }) => id));
      if (!validateBoardViewConfig(config, properties, recordIds)) return { kind: "invalid-config" as const };
      const currentGroups = groupBoardRecords(boardRecords, groupBy, optionIds);
      const allGroups = groupBoardRecords(allBoardRecords, groupBy, optionIds);
      const currentGroupId = Object.keys(currentGroups).find((key) => currentGroups[key].includes(recordId)) ?? "unassigned";
        if (queryFromConfig(config).sorts.length > 0 && (currentGroupId === targetGroupId || beforeRecordId !== null)) return { kind: "sorting-active" as const };
      const nextOrder = normalizeBoardCardOrder(isPlainRecord(config.cardOrder) ? config.cardOrder : {}, allGroups);
      for (const ids of Object.values(nextOrder)) {
        const recordIndex = ids.indexOf(recordId);
        if (recordIndex >= 0) ids.splice(recordIndex, 1);
      }
      const targetOrder = nextOrder[targetGroupId] ?? [];
      let insertAt = targetOrder.length;
      if (beforeRecordId !== null) {
        if (beforeRecordId === recordId) return { kind: "updated" as const, view, recordRevision: record.revision };
        if (!currentGroups[targetGroupId]?.includes(beforeRecordId)) return { kind: "invalid-target" as const };
        insertAt = targetOrder.indexOf(beforeRecordId);
        if (insertAt < 0) return { kind: "invalid-target" as const };
      }
      targetOrder.splice(insertAt, 0, recordId);
      nextOrder[targetGroupId] = targetOrder;

      const updatedView = await transaction.databaseView.updateMany({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), type: "BOARD", revision: expectedViewRevision },
        data: { config: { ...config, cardOrder: nextOrder } as Prisma.InputJsonValue, revision: { increment: 1 } },
      });
      if (updatedView.count !== 1) throw new DatabaseViewConflict();

      let nextRecordRevision = record.revision;
      if (groupingProperty && currentGroupId !== targetGroupId) {
        const updatedRecord = await transaction.databaseRecord.updateMany({
          where: { id: recordId, databaseId, workspaceId: getCurrentWorkspaceId(), revision: expectedRecordRevision, page: { deletedAt: null } },
          data: { revision: { increment: 1 } },
        });
        if (updatedRecord.count !== 1) throw new DatabaseViewConflict();
        nextRecordRevision += 1;
        if (targetGroupId === "unassigned") {
          await transaction.databasePropertyValue.deleteMany({
            where: { workspaceId: getCurrentWorkspaceId(), databaseId, recordId, propertyId: groupingProperty.id },
          });
        } else {
          await transaction.databasePropertyValue.upsert({
            where: { workspaceId_recordId_propertyId: { workspaceId: getCurrentWorkspaceId(), recordId, propertyId: groupingProperty.id } },
            create: { workspaceId: getCurrentWorkspaceId(), databaseId, recordId, propertyId: groupingProperty.id, value: targetGroupId },
            update: { value: targetGroupId },
          });
        }
      }
      const nextView = await transaction.databaseView.findUniqueOrThrow({ where: { id: viewId } });
      return { kind: "updated" as const, view: nextView, recordRevision: nextRecordRevision, groupId: targetGroupId };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof DatabaseViewConflict || (isPlainRecord(error) && error.code === "P2034")) {
      const [view, record] = await Promise.all([
        prisma.databaseView.findFirst({ where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId() }, select: { revision: true } }),
        prisma.databaseRecord.findFirst({ where: { id: recordId, databaseId, workspaceId: getCurrentWorkspaceId() }, select: { revision: true } }),
      ]);
      return view && record
        ? { kind: "conflict" as const, viewRevision: view.revision, recordRevision: record.revision }
        : { kind: "not-found" as const };
    }
    throw error;
  }
}

export async function updateDatabaseRecordValue(
  databaseId: string,
  recordId: string,
  expectedRevision: number,
  propertyId: string,
  input: unknown,
) {
  if (!isUuid(databaseId) || !isUuid(recordId) || !isUuid(propertyId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  return prisma.$transaction(async (transaction) => {
    const record = await transaction.databaseRecord.findFirst({
      where: {
        id: recordId,
        databaseId,
        workspaceId: getCurrentWorkspaceId(),
        page: { deletedAt: null },
        database: { deletedAt: null, page: { deletedAt: null } },
      },
      select: { id: true, pageId: true, revision: true },
    });
    if (!record) return { kind: "not-found" as const };
    if (record.revision !== expectedRevision) return { kind: "conflict" as const, revision: record.revision };
    const property = await transaction.databaseProperty.findFirst({
      where: { id: propertyId, databaseId, workspaceId: getCurrentWorkspaceId() },
    });
    if (!property) return { kind: "not-found" as const };
    if (!isImplementedPropertyType(property.type)) return { kind: "unsupported-property" as const };
    const parsed = validatePropertyValue(property.type, property.config as PropertyConfig, input);
    if (!parsed.ok) return { kind: "invalid-value" as const, message: parsed.error };
    const titleValue = property.isTitle && typeof parsed.value === "string" ? parsed.value : undefined;
    if (property.isTitle && titleValue === undefined) {
      return { kind: "invalid-value" as const, message: "Ein Titelwert ist erforderlich." };
    }

    const claimed = await transaction.databaseRecord.updateMany({
      where: { id: recordId, databaseId, workspaceId: getCurrentWorkspaceId(), revision: expectedRevision },
      data: { revision: { increment: 1 } },
    });
    if (claimed.count !== 1) return { kind: "conflict" as const, revision: record.revision };

    if (titleValue !== undefined) {
      await transaction.page.updateMany({
        where: { id: record.pageId, workspaceId: getCurrentWorkspaceId(), deletedAt: null },
        data: { title: titleValue },
      });
      await transaction.databasePropertyValue.upsert({
        where: { workspaceId_recordId_propertyId: {
          workspaceId: getCurrentWorkspaceId(),
          recordId,
          propertyId,
        } },
        create: { workspaceId: getCurrentWorkspaceId(), databaseId, recordId, propertyId, value: titleValue },
        update: { value: titleValue },
      });
    } else if (parsed.value === null) {
      await transaction.databasePropertyValue.deleteMany({
        where: { workspaceId: getCurrentWorkspaceId(), databaseId, recordId, propertyId },
      });
    } else {
      await transaction.databasePropertyValue.upsert({
        where: { workspaceId_recordId_propertyId: { workspaceId: getCurrentWorkspaceId(), recordId, propertyId } },
        create: { workspaceId: getCurrentWorkspaceId(), databaseId, recordId, propertyId, value: parsed.value as Prisma.InputJsonValue },
        update: { value: parsed.value as Prisma.InputJsonValue },
      });
    }
    return { kind: "updated" as const, revision: expectedRevision + 1, value: parsed.value };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function searchRelationDatabases(sourceDatabaseId: string, searchInput: unknown, offsetInput: number) {
  if (!isUuid(sourceDatabaseId) || typeof searchInput !== "string" || searchInput.length > 120 ||
    !Number.isSafeInteger(offsetInput) || offsetInput < 0 || offsetInput > 10000) return { kind: "invalid" as const };
  if (!await canReadDatabase(sourceDatabaseId)) return { kind: "not-found" as const };
  const source = await prisma.database.findFirst({
    where: { id: sourceDatabaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
    select: { id: true },
  });
  if (!source) return { kind: "not-found" as const };
  const context = getWorkspaceContext();
  const accessiblePageIds = context.role === "OWNER" || context.role === "ADMIN"
    ? null
    : (await prisma.pageGrant.findMany({
      where: {
        workspaceId: context.workspaceId,
        userId: context.userId,
        page: { database: { is: { deletedAt: null, page: { deletedAt: null } } }, deletedAt: null },
      },
      select: { pageId: true },
    })).map(({ pageId }) => pageId);
  if (accessiblePageIds && !accessiblePageIds.length) return { kind: "ok" as const, items: [], nextOffset: null };
  const databases = await prisma.database.findMany({
    where: {
      workspaceId: getCurrentWorkspaceId(),
      ...(accessiblePageIds ? { pageId: { in: accessiblePageIds } } : {}),
      deletedAt: null,
      page: { deletedAt: null },
      title: { contains: searchInput.trim(), mode: "insensitive" },
    },
    select: { id: true, title: true },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    skip: offsetInput,
    take: 21,
  });
  return {
    kind: "ok" as const,
    items: databases.slice(0, 20),
    nextOffset: databases.length > 20 ? offsetInput + 20 : null,
  };
}

export async function createDatabaseRelation(input: {
  sourceDatabaseId: string;
  name: unknown;
  targetDatabaseId: string;
  sourceMultiple: boolean;
  reciprocal: boolean;
  reciprocalMultiple?: boolean;
  reciprocalName?: unknown;
}) {
  const name = normalizePageTitle(input.name);
  const reciprocalName = input.reciprocal ? normalizePageTitle(input.reciprocalName) : null;
  if (!isUuid(input.sourceDatabaseId) || !isUuid(input.targetDatabaseId) || !name || typeof input.sourceMultiple !== "boolean" ||
    typeof input.reciprocal !== "boolean" || (input.reciprocalMultiple !== undefined && typeof input.reciprocalMultiple !== "boolean") ||
    (input.reciprocal && (!reciprocalName || reciprocalName === name && input.sourceDatabaseId === input.targetDatabaseId))) {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(input.sourceDatabaseId) || !await canEditDatabase(input.targetDatabaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
      const [sourceDatabase, targetDatabase] = await Promise.all([
        transaction.database.findFirst({ where: { id: input.sourceDatabaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } }, select: { id: true, title: true } }),
        transaction.database.findFirst({ where: { id: input.targetDatabaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } }, select: { id: true, title: true } }),
      ]);
      if (!sourceDatabase || !targetDatabase) return { kind: "not-found" as const };
      const [sourceLast, targetLast] = await Promise.all([
        transaction.databaseProperty.findFirst({ where: { databaseId: sourceDatabase.id, workspaceId: getCurrentWorkspaceId() }, orderBy: { position: "desc" }, select: { position: true } }),
        input.reciprocal ? transaction.databaseProperty.findFirst({ where: { databaseId: targetDatabase.id, workspaceId: getCurrentWorkspaceId() }, orderBy: { position: "desc" }, select: { position: true } }) : Promise.resolve(null),
      ]);
      const sourceProperty = await transaction.databaseProperty.create({
        data: {
          workspaceId: getCurrentWorkspaceId(),
          databaseId: sourceDatabase.id,
          name,
          type: "RELATION",
          config: {},
          position: (sourceLast?.position ?? -1) + 1,
        },
      });
      const targetProperty = input.reciprocal && reciprocalName
        ? await transaction.databaseProperty.create({
            data: {
              workspaceId: getCurrentWorkspaceId(),
              databaseId: targetDatabase.id,
              name: reciprocalName,
              type: "RELATION",
              config: {},
              position: sourceDatabase.id === targetDatabase.id ? sourceProperty.position + 1 : (targetLast?.position ?? -1) + 1,
            },
          })
        : null;
      const relation = await transaction.databaseRelation.create({
        data: {
          workspaceId: getCurrentWorkspaceId(),
          sourceDatabaseId: sourceDatabase.id,
          sourcePropertyId: sourceProperty.id,
          targetDatabaseId: targetDatabase.id,
          targetPropertyId: targetProperty?.id ?? null,
          sourceMultiple: input.sourceMultiple,
          targetMultiple: input.reciprocal ? input.reciprocalMultiple ?? true : true,
        },
      });
      await appendPropertiesToTableViews(transaction, sourceDatabase.id, [sourceProperty.id]);
      if (targetProperty) await appendPropertiesToTableViews(transaction, targetDatabase.id, [targetProperty.id]);
      return {
        kind: "created" as const,
        relationId: relation.id,
        targetDatabaseId: targetDatabase.id,
        sourceProperty: {
          ...asPropertyData(sourceProperty),
          relation: {
            targetDatabaseId: targetDatabase.id,
            targetDatabaseTitle: targetDatabase.title,
            isMultiple: input.sourceMultiple,
            reciprocalMultiple: input.reciprocal ? input.reciprocalMultiple ?? true : true,
            reciprocalPropertyId: targetProperty?.id ?? null,
            reciprocalPropertyName: targetProperty?.name ?? null,
          },
        },
        targetProperty: targetProperty ? {
          ...asPropertyData(targetProperty),
          relation: {
            targetDatabaseId: sourceDatabase.id,
            targetDatabaseTitle: sourceDatabase.title,
            isMultiple: relation.targetMultiple,
            reciprocalMultiple: relation.sourceMultiple,
            reciprocalPropertyId: sourceProperty.id,
            reciprocalPropertyName: sourceProperty.name,
          },
        } : null,
        sourceDatabaseTitle: sourceDatabase.title,
        targetDatabaseTitle: targetDatabase.title,
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isPlainRecord(error) && error.code === "P2002") return { kind: "duplicate-name" as const };
    if (isPlainRecord(error) && error.code === "P2034") return { kind: "conflict" as const };
    throw error;
  }
}

export async function updateDatabaseRelationReciprocal(input: {
  sourceDatabaseId: string;
  sourcePropertyId: string;
  expectedRevision: number;
  reciprocal: boolean;
  reciprocalName?: unknown;
  reciprocalMultiple?: boolean;
}) {
  const reciprocalName = input.reciprocal ? normalizePageTitle(input.reciprocalName) : null;
  if (!isUuid(input.sourceDatabaseId) || !isUuid(input.sourcePropertyId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    typeof input.reciprocal !== "boolean" || (input.reciprocal && !reciprocalName) ||
    (input.reciprocalMultiple !== undefined && typeof input.reciprocalMultiple !== "boolean")) return { kind: "invalid" as const };
  if (!await canEditDatabase(input.sourceDatabaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
      const property = await transaction.databaseProperty.findFirst({
        where: { id: input.sourcePropertyId, databaseId: input.sourceDatabaseId, workspaceId: getCurrentWorkspaceId(), type: "RELATION", database: { deletedAt: null, page: { deletedAt: null } } },
        select: { id: true, name: true, revision: true },
      });
      if (!property) return { kind: "not-found" as const };
      if (property.revision !== input.expectedRevision) return { kind: "conflict" as const, revision: property.revision };
      const relation = await transaction.databaseRelation.findFirst({
        where: { sourceDatabaseId: input.sourceDatabaseId, sourcePropertyId: input.sourcePropertyId, workspaceId: getCurrentWorkspaceId() },
      });
      if (!relation) return { kind: "not-found" as const };
      if (!await canEditDatabase(relation.targetDatabaseId)) return { kind: "not-found" as const };
      let targetMultiple = relation.targetMultiple;
      const targetDatabase = await transaction.database.findFirst({
        where: { id: relation.targetDatabaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
        select: { id: true, title: true },
      });
      if (!targetDatabase) return { kind: "target-database-deleted" as const };

      let targetProperty: DatabaseProperty | null = null;
      if (input.reciprocal && relation.targetPropertyId) {
        const existing = await transaction.databaseProperty.findFirst({
          where: { id: relation.targetPropertyId, databaseId: relation.targetDatabaseId, workspaceId: getCurrentWorkspaceId(), type: "RELATION" },
        });
        if (!existing) throw new DatabaseRelationConflict("Reciprocal relation property no longer exists.");
        const nextTargetMultiple = input.reciprocalMultiple ?? relation.targetMultiple;
        if (!nextTargetMultiple) {
          const conflicts = await transaction.$queryRaw<Array<{ conflict: boolean }>>`
            SELECT EXISTS (
              SELECT 1
              FROM database_relation_links
              WHERE workspace_id = ${getCurrentWorkspaceId()}::uuid AND relation_id = ${relation.id}::uuid
              GROUP BY target_record_id
              HAVING COUNT(*) > 1
            ) AS conflict
          `;
          if (conflicts[0]?.conflict) return { kind: "cardinality-conflict" as const };
        }
        if (existing.name !== reciprocalName) {
          const renamed = await transaction.databaseProperty.updateMany({
            where: { id: existing.id, databaseId: relation.targetDatabaseId, workspaceId: getCurrentWorkspaceId(), revision: existing.revision },
            data: { name: reciprocalName!, revision: { increment: 1 } },
          });
          if (renamed.count !== 1) throw new DatabaseRelationConflict("Reciprocal property changed during update.");
          targetProperty = await transaction.databaseProperty.findUniqueOrThrow({ where: { id: existing.id } });
        } else targetProperty = existing;
        await transaction.databaseRelation.update({
          where: { id: relation.id },
          data: { targetMultiple: nextTargetMultiple },
        });
        targetMultiple = nextTargetMultiple;
      } else if (input.reciprocal) {
        const last = await transaction.databaseProperty.findFirst({
          where: { databaseId: relation.targetDatabaseId, workspaceId: getCurrentWorkspaceId() },
          orderBy: { position: "desc" },
          select: { position: true },
        });
        targetProperty = await transaction.databaseProperty.create({
          data: {
            workspaceId: getCurrentWorkspaceId(),
            databaseId: relation.targetDatabaseId,
            name: reciprocalName!,
            type: "RELATION",
            config: {},
            position: (last?.position ?? -1) + 1,
          },
        });
        await transaction.databaseRelation.update({
          where: { id: relation.id },
          data: { targetPropertyId: targetProperty.id, targetMultiple: input.reciprocalMultiple ?? true },
        });
        targetMultiple = input.reciprocalMultiple ?? true;
        await appendPropertiesToTableViews(transaction, relation.targetDatabaseId, [targetProperty.id]);
      } else if (relation.targetPropertyId) {
        const affected = await transaction.databaseRelationLink.findMany({
          where: { relationId: relation.id, workspaceId: getCurrentWorkspaceId() },
          select: { targetRecordId: true },
        });
        const affectedIds = [...new Set(affected.map((link) => link.targetRecordId))];
        await transaction.databaseRelation.update({ where: { id: relation.id }, data: { targetPropertyId: null, targetMultiple: true } });
        targetMultiple = true;
        const targetDeleted = await transaction.databaseProperty.deleteMany({
          where: { id: relation.targetPropertyId, databaseId: relation.targetDatabaseId, workspaceId: getCurrentWorkspaceId() },
        });
        if (targetDeleted.count !== 1) throw new DatabaseRelationConflict("Reciprocal property changed during detach.");
        if (affectedIds.length) {
          const bumped = await transaction.databaseRecord.updateMany({
            where: { id: { in: affectedIds }, databaseId: relation.targetDatabaseId, workspaceId: getCurrentWorkspaceId() },
            data: { revision: { increment: 1 } },
          });
          if (bumped.count !== affectedIds.length) throw new DatabaseRelationConflict("Reciprocal relation records changed during detach.");
        }
        await removePropertyFromViews(transaction, relation.targetDatabaseId, relation.targetPropertyId);
      }

      const sourceUpdated = await transaction.databaseProperty.updateMany({
        where: { id: property.id, databaseId: input.sourceDatabaseId, workspaceId: getCurrentWorkspaceId(), revision: input.expectedRevision },
        data: { revision: { increment: 1 } },
      });
      if (sourceUpdated.count !== 1) throw new DatabaseRelationConflict("Source relation property changed during update.");
      const sourceProperty = await transaction.databaseProperty.findUniqueOrThrow({ where: { id: property.id } });
      return {
        kind: "updated" as const,
        sourceProperty: {
          ...asPropertyData(sourceProperty),
          relation: {
            targetDatabaseId: targetDatabase.id,
            targetDatabaseTitle: targetDatabase.title,
            isMultiple: relation.sourceMultiple,
            reciprocalMultiple: targetMultiple,
            reciprocalPropertyId: input.reciprocal ? targetProperty?.id ?? null : null,
            reciprocalPropertyName: input.reciprocal ? targetProperty?.name ?? null : null,
          },
        },
        targetProperty: input.reciprocal && targetProperty ? asPropertyData(targetProperty) : null,
        affectedDatabaseId: relation.targetDatabaseId,
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof DatabaseRelationConflict || isPlainRecord(error) && (error.code === "P2034" || error.code === "P2002")) {
      const current = await prisma.databaseProperty.findFirst({
        where: { id: input.sourcePropertyId, databaseId: input.sourceDatabaseId, workspaceId: getCurrentWorkspaceId() },
        select: { revision: true },
      });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "not-found" as const };
    }
    throw error;
  }
}

export async function searchRelationTargets(
  databaseId: string,
  propertyId: string,
  recordId: string,
  searchInput: unknown,
  offsetInput: number,
) {
  if (!isUuid(databaseId) || !isUuid(propertyId) || !isUuid(recordId) || typeof searchInput !== "string" || searchInput.length > 120 ||
    !Number.isSafeInteger(offsetInput) || offsetInput < 0 || offsetInput > 10000) return { kind: "invalid" as const };
  const relation = await prisma.databaseRelation.findFirst({
    where: {
      workspaceId: getCurrentWorkspaceId(),
      OR: [
        { sourceDatabaseId: databaseId, sourcePropertyId: propertyId },
        { targetDatabaseId: databaseId, targetPropertyId: propertyId },
      ],
      sourceDatabase: { deletedAt: null, page: { deletedAt: null } },
      targetDatabase: { deletedAt: null, page: { deletedAt: null } },
    },
  });
  if (!relation) return { kind: "not-found" as const };
  const isSourceSide = relation.sourceDatabaseId === databaseId && relation.sourcePropertyId === propertyId;
  const currentRecord = await prisma.databaseRecord.findFirst({
    where: {
      id: recordId,
      databaseId,
      workspaceId: getCurrentWorkspaceId(),
      page: { deletedAt: null },
      database: { deletedAt: null, page: { deletedAt: null } },
    },
    select: { id: true },
  });
  if (!currentRecord) return { kind: "not-found" as const };
  const targetDatabaseId = isSourceSide ? relation.targetDatabaseId : relation.sourceDatabaseId;
  if (!await canReadDatabase(targetDatabaseId)) return { kind: "not-found" as const };
  const currentPage = await prisma.databaseRecord.findFirst({
    where: { id: recordId, databaseId, workspaceId: getCurrentWorkspaceId() },
    select: { pageId: true },
  });
  if (!currentPage || !await canReadPage(currentPage.pageId)) return { kind: "not-found" as const };
  const currentLinks = await prisma.databaseRelationLink.findMany({
    where: { workspaceId: getCurrentWorkspaceId(), relationId: relation.id, ...(isSourceSide ? { sourceRecordId: recordId } : { targetRecordId: recordId }) },
    select: { sourceRecordId: true, targetRecordId: true },
  });
  const linkedIds = new Set(currentLinks.map((link) => isSourceSide ? link.targetRecordId : link.sourceRecordId));
  const records = await prisma.databaseRecord.findMany({
    where: {
      databaseId: targetDatabaseId,
      workspaceId: getCurrentWorkspaceId(),
      page: { deletedAt: null, title: { contains: searchInput.trim(), mode: "insensitive" } },
      database: { deletedAt: null, page: { deletedAt: null } },
    },
    select: { id: true, page: { select: { id: true, title: true } } },
    orderBy: [{ page: { title: "asc" } }, { id: "asc" }],
    skip: offsetInput,
    take: 21,
  });
  const visibleRecords = [];
  for (const record of records) {
    if (await canReadPage(record.page.id)) visibleRecords.push(record);
  }
  return {
    kind: "ok" as const,
    targetDatabaseId,
    targetDatabaseTitle: (await prisma.database.findFirstOrThrow({ where: { id: targetDatabaseId, workspaceId: getCurrentWorkspaceId() }, select: { title: true } })).title,
    multiple: isSourceSide ? relation.sourceMultiple : relation.targetMultiple,
    items: visibleRecords.slice(0, 20).map((record) => ({ recordId: record.id, pageId: record.page.id, title: record.page.title, linked: linkedIds.has(record.id) })),
    nextOffset: visibleRecords.length > 20 ? offsetInput + 20 : null,
  };
}

export async function updateDatabaseRelationLinks(
  databaseId: string,
  propertyId: string,
  recordId: string,
  expectedRevision: number,
  targetRecordIdsInput: unknown,
) {
  if (!isUuid(databaseId) || !isUuid(propertyId) || !isUuid(recordId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
    !Array.isArray(targetRecordIdsInput) || targetRecordIdsInput.length > 100 || !targetRecordIdsInput.every(isUuid) ||
    new Set(targetRecordIdsInput).size !== targetRecordIdsInput.length) return { kind: "invalid" as const };
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  const targetRecordIds = targetRecordIdsInput as string[];
  try {
    return await prisma.$transaction(async (transaction) => {
      const relation = await transaction.databaseRelation.findFirst({
        where: {
          workspaceId: getCurrentWorkspaceId(),
          OR: [
            { sourceDatabaseId: databaseId, sourcePropertyId: propertyId },
            { targetDatabaseId: databaseId, targetPropertyId: propertyId },
          ],
          sourceDatabase: { deletedAt: null, page: { deletedAt: null } },
          targetDatabase: { deletedAt: null, page: { deletedAt: null } },
        },
      });
      if (!relation) return { kind: "not-found" as const };
      const isSourceSide = relation.sourceDatabaseId === databaseId && relation.sourcePropertyId === propertyId;
      const current = await transaction.databaseRecord.findFirst({
        where: {
          id: recordId,
          databaseId,
          workspaceId: getCurrentWorkspaceId(),
          page: { deletedAt: null },
          database: { deletedAt: null, page: { deletedAt: null } },
        },
        select: { id: true, revision: true },
      });
      if (!current) return { kind: "not-found" as const };
      if (current.revision !== expectedRevision) return { kind: "conflict" as const, revision: current.revision };
      const multiple = isSourceSide ? relation.sourceMultiple : relation.targetMultiple;
      const oppositeDatabaseId = isSourceSide ? relation.targetDatabaseId : relation.sourceDatabaseId;
      if (!await canEditDatabase(oppositeDatabaseId)) return { kind: "invalid-targets" as const };
      const oldLinks = await transaction.databaseRelationLink.findMany({
        where: { workspaceId: getCurrentWorkspaceId(), relationId: relation.id, ...(isSourceSide ? { sourceRecordId: recordId } : { targetRecordId: recordId }) },
        select: { sourceRecordId: true, targetRecordId: true },
      });
      const oldIds = oldLinks.map((link) => isSourceSide ? link.targetRecordId : link.sourceRecordId);
      const targetRecords = targetRecordIds.length ? await transaction.databaseRecord.findMany({
        where: {
          id: { in: targetRecordIds },
          databaseId: oppositeDatabaseId,
          workspaceId: getCurrentWorkspaceId(),
          page: { deletedAt: null },
          database: { deletedAt: null, page: { deletedAt: null } },
        },
        select: { id: true },
      }) : [];
      if (targetRecords.length !== targetRecordIds.length) return { kind: "invalid-targets" as const };
      if (!multiple && targetRecordIds.length > 1) return { kind: "invalid-value" as const };

      const oppositeMultiple = isSourceSide ? relation.targetMultiple : relation.sourceMultiple;
      if (!oppositeMultiple && targetRecordIds.length) {
        const conflictingLinks = await transaction.databaseRelationLink.findMany({
          where: {
            workspaceId: getCurrentWorkspaceId(),
            relationId: relation.id,
            ...(isSourceSide
              ? { targetRecordId: { in: targetRecordIds }, sourceRecordId: { not: recordId } }
              : { sourceRecordId: { in: targetRecordIds }, targetRecordId: { not: recordId } }),
          },
          select: { id: true },
          take: 1,
        });
        if (conflictingLinks.length) return { kind: "cardinality-conflict" as const };
      }

      const currentUpdate = await transaction.databaseRecord.updateMany({
        where: { id: recordId, databaseId, workspaceId: getCurrentWorkspaceId(), revision: expectedRevision, page: { deletedAt: null } },
        data: { revision: { increment: 1 } },
      });
      if (currentUpdate.count !== 1) return { kind: "conflict" as const, revision: current.revision };

      const affectedOppositeIds = relation.targetPropertyId ? [...new Set([...oldIds, ...targetRecordIds])].filter((id) => id !== recordId).sort() : [];
      if (affectedOppositeIds.length) {
        const updatedOpposite = await transaction.databaseRecord.updateMany({
          where: {
            id: { in: affectedOppositeIds },
            databaseId: oppositeDatabaseId,
            workspaceId: getCurrentWorkspaceId(),
          },
          data: { revision: { increment: 1 } },
        });
        if (updatedOpposite.count !== affectedOppositeIds.length) throw new DatabaseRelationConflict("Related record changed during relation update.");
      }

      await transaction.databaseRelationLink.deleteMany({
        where: { workspaceId: getCurrentWorkspaceId(), relationId: relation.id, ...(isSourceSide ? { sourceRecordId: recordId } : { targetRecordId: recordId }) },
      });
      if (targetRecordIds.length) {
        await transaction.databaseRelationLink.createMany({
          data: targetRecordIds.map((targetId, position) => ({
            workspaceId: getCurrentWorkspaceId(),
            relationId: relation.id,
            sourceDatabaseId: relation.sourceDatabaseId,
            targetDatabaseId: relation.targetDatabaseId,
            sourceRecordId: isSourceSide ? recordId : targetId,
            targetRecordId: isSourceSide ? targetId : recordId,
            position,
          })),
        });
      }
      return {
        kind: "updated" as const,
        revision: expectedRevision + 1,
        affectedDatabaseId: relation.targetPropertyId && oppositeDatabaseId !== databaseId ? oppositeDatabaseId : null,
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof DatabaseRelationConflict || isPlainRecord(error) && error.code === "P2034") {
      const current = await prisma.databaseRecord.findFirst({ where: { id: recordId, databaseId, workspaceId: getCurrentWorkspaceId() }, select: { revision: true } });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "not-found" as const };
    }
    throw error;
  }
}

export async function createDatabaseProperty(databaseId: string, nameInput: unknown, typeInput: unknown, configInput?: unknown) {
  const name = normalizePageTitle(nameInput);
  if (!isUuid(databaseId) || !name || !isImplementedPropertyType(typeInput) || typeInput === "TITLE" || typeInput === "RELATION") {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  const config: PropertyConfig = configInput === undefined ? defaultPropertyConfig(typeInput) : configInput as PropertyConfig;
  if (!validatePropertyConfig(typeInput, config)) return { kind: "invalid-config" as const };
  return prisma.$transaction(async (transaction) => {
    const database = await transaction.database.findFirst({
      where: { id: databaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
      select: { id: true },
    });
    if (!database) return { kind: "not-found" as const };
    const last = await transaction.databaseProperty.findFirst({
      where: { databaseId, workspaceId: getCurrentWorkspaceId() },
      orderBy: { position: "desc" },
      select: { position: true },
    });
    const property = await transaction.databaseProperty.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        databaseId,
        name,
        type: typeInput,
        config: config as Prisma.InputJsonValue,
        position: (last?.position ?? -1) + 1,
      },
    });
    const views = await transaction.databaseView.findMany({
      where: { databaseId, workspaceId: getCurrentWorkspaceId() },
      select: { id: true, type: true, config: true },
    });
    for (const view of views) {
      if (view.type !== "TABLE") continue;
      const viewConfig = isPlainRecord(view.config) ? view.config : {};
      const columnOrder = Array.isArray(viewConfig.columnOrder) ? viewConfig.columnOrder.filter((id): id is string => typeof id === "string") : [];
      const visiblePropertyIds = Array.isArray(viewConfig.visiblePropertyIds)
        ? viewConfig.visiblePropertyIds.filter((id): id is string => typeof id === "string")
        : [];
      const columnWidths = isPlainRecord(viewConfig.columnWidths) ? viewConfig.columnWidths : {};
      await transaction.databaseView.update({
        where: { id: view.id },
        data: {
          config: {
            ...viewConfig,
            columnOrder: [...columnOrder, property.id],
            visiblePropertyIds: [...visiblePropertyIds, property.id],
            columnWidths: { ...columnWidths, [property.id]: 180 },
          } as Prisma.InputJsonValue,
          revision: { increment: 1 },
        },
      });
    }
    return { kind: "created" as const, property: asPropertyData(property) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function reorderDatabaseProperties(databaseId: string, propertyIds: readonly string[]) {
  if (!isUuid(databaseId) || propertyIds.length === 0 || propertyIds.some((id) => !isUuid(id)) || new Set(propertyIds).size !== propertyIds.length) {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  return prisma.$transaction(async (transaction) => {
    const properties = await transaction.databaseProperty.findMany({
      where: { databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
      select: { id: true, isTitle: true },
    });
    if (properties.length !== propertyIds.length || propertyIds.some((id) => !properties.some((property) => property.id === id))) {
      return { kind: "invalid-properties" as const };
    }
    const titleProperty = properties.find((property) => property.isTitle);
    if (!titleProperty || propertyIds[0] !== titleProperty.id) return { kind: "title-property-first" as const };
    for (const [position, id] of propertyIds.entries()) {
      await transaction.databaseProperty.updateMany({
        where: { id, databaseId, workspaceId: getCurrentWorkspaceId() },
        data: { position },
      });
    }
    const views = await transaction.databaseView.findMany({
      where: { databaseId, workspaceId: getCurrentWorkspaceId() },
      select: { id: true, type: true, config: true },
    });
    for (const view of views.filter((item) => item.type === "TABLE")) {
      const config = isPlainRecord(view.config) ? view.config : {};
      await transaction.databaseView.update({
        where: { id: view.id },
        data: {
          config: { ...config, columnOrder: [...propertyIds] } as Prisma.InputJsonValue,
          revision: { increment: 1 },
        },
      });
    }
    return { kind: "updated" as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function createDatabaseView(
  databaseId: string,
  nameInput: unknown,
  typeInput: unknown = "TABLE",
  duplicateViewIdInput?: unknown,
) {
  const name = normalizePageTitle(nameInput);
  if (!isUuid(databaseId) || !name || (typeInput !== "TABLE" && typeInput !== "BOARD" && typeInput !== "CALENDAR" && typeInput !== "GALLERY") ||
    (duplicateViewIdInput !== undefined && (typeof duplicateViewIdInput !== "string" || !isUuid(duplicateViewIdInput)))) {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
    const database = await transaction.database.findFirst({
      where: { id: databaseId, workspaceId: getCurrentWorkspaceId(), deletedAt: null, page: { deletedAt: null } },
      select: { id: true },
    });
    if (!database) return { kind: "not-found" as const };
    const [views, properties, duplicateName, sourceView] = await Promise.all([
      transaction.databaseView.findFirst({
        where: { databaseId, workspaceId: getCurrentWorkspaceId() },
        orderBy: { position: "desc" },
        select: { id: true, position: true },
      }),
      transaction.databaseProperty.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId() },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: { id: true, type: true, isTitle: true, config: true },
      }),
      transaction.databaseView.findFirst({
        where: { databaseId, workspaceId: getCurrentWorkspaceId(), name },
        select: { id: true },
      }),
      typeof duplicateViewIdInput === "string"
        ? transaction.databaseView.findFirst({
          where: { id: duplicateViewIdInput, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        })
        : Promise.resolve(null),
    ]);
    if (duplicateName) return { kind: "duplicate-name" as const };
    if (typeof duplicateViewIdInput === "string" && !sourceView) return { kind: "not-found" as const };
    const type = sourceView?.type ?? typeInput;
    const config = sourceView?.config ?? (type === "TABLE"
      ? defaultTableConfig(properties.map(({ id }) => id))
      : type === "CALENDAR"
        ? { version: 1, datePropertyId: properties.find((property) => property.type === "DATE")?.id ?? null }
        : type === "GALLERY"
          ? { version: 1, cardPropertyIds: [], imageSource: "cover", cardSize: "medium" }
          : defaultBoardConfig(properties));
    const recordIds = type === "BOARD"
      ? new Set((await transaction.databaseRecord.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId() },
        select: { id: true },
      })).map(({ id }) => id))
      : undefined;
    if (!validateDatabaseViewConfig(type, config, properties, recordIds)) return { kind: "invalid-config" as const };
    const view = await transaction.databaseView.create({
      data: {
        workspaceId: getCurrentWorkspaceId(),
        databaseId,
        name,
        type,
        position: (views?.position ?? -1) + 1,
        config,
      },
    });
      return { kind: "created" as const, view };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isPlainRecord(error) && error.code === "P2002") return { kind: "duplicate-name" as const };
    if (isPlainRecord(error) && error.code === "P2034") return { kind: "conflict" as const };
    throw error;
  }
}

function validateTableViewConfig(config: unknown, propertyIds: ReadonlySet<string>) {
  if (!isPlainRecord(config) || config.version !== 1 || !Array.isArray(config.columnOrder) || !Array.isArray(config.visiblePropertyIds) ||
    !isPlainRecord(config.columnWidths)) return false;
  const columnOrder = config.columnOrder;
  const visible = config.visiblePropertyIds;
  if (!columnOrder.every((id) => typeof id === "string" && propertyIds.has(id)) || new Set(columnOrder).size !== columnOrder.length) return false;
  if (!visible.every((id) => typeof id === "string" && propertyIds.has(id)) || new Set(visible).size !== visible.length) return false;
  if (columnOrder.length !== propertyIds.size) return false;
  return Object.entries(config.columnWidths).every(([id, width]) => propertyIds.has(id) && typeof width === "number" && Number.isFinite(width) && width >= 100 && width <= 800);
}

function validateBoardViewConfig(
  config: unknown,
  properties: readonly { id: string; type: string; isTitle: boolean; config: unknown }[],
  recordIds?: ReadonlySet<string>,
) {
  if (!isPlainRecord(config) || config.version !== 1 ||
    !(config.groupBy === null || typeof config.groupBy === "string") ||
    !Array.isArray(config.cardPropertyIds) || !isPlainRecord(config.cardOrder)) return false;
  const groupProperty = config.groupBy === null ? null : properties.find((property) => property.id === config.groupBy);
  if (config.groupBy !== null && (!groupProperty || (groupProperty.type !== "STATUS" && groupProperty.type !== "SELECT"))) return false;
  const validGroupIds = new Set(groupProperty && isImplementedPropertyType(groupProperty.type)
    ? getPropertyOptions(groupProperty.type, groupProperty.config).map((option) => option.id)
    : []);
  const cardPropertyIds = config.cardPropertyIds;
  if (!cardPropertyIds.every((id) => typeof id === "string" && properties.some((property) => property.id === id && !property.isTitle)) ||
    new Set(cardPropertyIds).size !== cardPropertyIds.length) return false;
  const orderedRecordIds = Object.values(config.cardOrder);
  if (!Object.keys(config.cardOrder).every((groupId) => groupId === "unassigned" || validGroupIds.has(groupId)) ||
    !orderedRecordIds.every((groupRecords) => Array.isArray(groupRecords) && groupRecords.every((id) =>
      typeof id === "string" && isUuid(id) && (recordIds === undefined || recordIds.has(id))))) return false;
  const allRecordIds = orderedRecordIds.flatMap((recordIds) => recordIds as string[]);
  return new Set(allRecordIds).size === allRecordIds.length;
}

function validateDatabaseViewConfig(
  type: string,
  config: unknown,
  properties: readonly { id: string; type: string; isTitle: boolean; config: unknown }[],
  recordIds?: ReadonlySet<string>,
) {
  if (!(isPlainRecord(config) && config.queryInvalid === true) &&
    !validateViewQuery(isPlainRecord(config) && "query" in config ? config.query : queryFromConfig(config), properties)) return false;
  if (type === "TABLE") return validateTableViewConfig(config, new Set(properties.map(({ id }) => id)));
  if (type === "BOARD") return validateBoardViewConfig(config, properties, recordIds);
  if (!isPlainRecord(config) || config.version !== 1) return false;
  if (type === "CALENDAR") return config.datePropertyId === null || properties.some((property) => property.id === config.datePropertyId && property.type === "DATE");
  if (type === "GALLERY") return typeof config.imageSource === "string" && ["cover", "content", "none"].includes(config.imageSource) &&
    typeof config.cardSize === "string" && ["small", "medium", "large"].includes(config.cardSize) && Array.isArray(config.cardPropertyIds) &&
    config.cardPropertyIds.every((id) => typeof id === "string" && properties.some((property) => property.id === id && !property.isTitle)) &&
    new Set(config.cardPropertyIds).size === config.cardPropertyIds.length;
  return false;
}

function groupBoardRecords(
  records: readonly { id: string; values: readonly { propertyId: string; value: Prisma.JsonValue }[] }[],
  groupBy: string | null,
  optionIds: ReadonlySet<string>,
) {
  const groups: Record<string, string[]> = { unassigned: [] };
  for (const record of records) {
    const value = groupBy === null ? null : record.values.find((item) => item.propertyId === groupBy)?.value;
    const groupId = typeof value === "string" && optionIds.has(value) ? value : "unassigned";
    (groups[groupId] ??= []).push(record.id);
  }
  return groups;
}

function normalizeBoardCardOrder(
  storedOrder: Record<string, unknown>,
  groupRecords: Record<string, string[]>,
) {
  return Object.fromEntries(Object.entries(groupRecords).map(([groupId, recordIds]) => {
    const availableIds = new Set(recordIds);
    const orderedIds = Array.isArray(storedOrder[groupId])
      ? (storedOrder[groupId] as unknown[]).filter((id): id is string => typeof id === "string" && availableIds.has(id))
      : [];
    const uniqueIds = [...new Set(orderedIds)];
    const seenIds = new Set(uniqueIds);
    return [groupId, [...uniqueIds, ...recordIds.filter((id) => !seenIds.has(id))]];
  }));
}

export async function updateDatabaseView(
  databaseId: string,
  viewId: string,
  expectedRevision: number,
  changes: { name?: unknown; config?: unknown; position?: unknown },
) {
  if (!isUuid(databaseId) || !isUuid(viewId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    return { kind: "invalid" as const };
  }
  const name = changes.name === undefined ? undefined : normalizePageTitle(changes.name);
  if (changes.name !== undefined && !name) return { kind: "invalid" as const };
  if (changes.position !== undefined && !Number.isSafeInteger(changes.position)) return { kind: "invalid" as const };
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
    const [view, properties] = await Promise.all([
      transaction.databaseView.findFirst({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
      }),
      transaction.databaseProperty.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId() },
        select: { id: true, type: true, isTitle: true, config: true },
      }),
    ]);
    if (!view) return { kind: "not-found" as const };
    if (view.revision !== expectedRevision) return { kind: "conflict" as const, revision: view.revision };
    const config = changes.config === undefined ? view.config : changes.config;
    const recordIds = view.type === "BOARD"
      ? new Set((await transaction.databaseRecord.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId() },
        select: { id: true },
      })).map(({ id }) => id))
      : undefined;
    if (!validateDatabaseViewConfig(view.type, config, properties, recordIds)) return { kind: "invalid-config" as const };
    if (name) {
      const duplicateName = await transaction.databaseView.findFirst({
        where: { databaseId, workspaceId: getCurrentWorkspaceId(), name, id: { not: viewId } },
        select: { id: true },
      });
      if (duplicateName) return { kind: "duplicate-name" as const };
    }
    if (changes.position !== undefined) {
      const views = await transaction.databaseView.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      });
      const requestedPosition = changes.position as number;
      if (requestedPosition < 0 || requestedPosition >= views.length) return { kind: "invalid-position" as const };
      const ordered = views.filter((item) => item.id !== viewId);
      ordered.splice(requestedPosition, 0, view);
      const writes = ordered.flatMap((item, position) => {
        const isTarget = item.id === viewId;
        const changesPosition = item.position !== position;
        const changesTarget = isTarget && (name !== undefined || changes.config !== undefined);
        if (!changesPosition && !changesTarget) return [];
        return [transaction.databaseView.updateMany({
          where: { id: item.id, databaseId, workspaceId: getCurrentWorkspaceId(), revision: item.revision },
          data: {
            ...(changesPosition ? { position } : {}),
            ...(isTarget && name ? { name } : {}),
            ...(isTarget && changes.config !== undefined ? { config: config as Prisma.InputJsonValue } : {}),
            revision: { increment: 1 },
          },
        })];
      });
      const results = await Promise.all(writes);
      if (results.some((result) => result.count !== 1)) throw new DatabaseViewConflict();
    } else {
      const updated = await transaction.databaseView.updateMany({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), revision: expectedRevision },
        data: {
          ...(name ? { name } : {}),
          ...(changes.config !== undefined ? { config: config as Prisma.InputJsonValue } : {}),
          revision: { increment: 1 },
        },
      });
      if (updated.count !== 1) return { kind: "conflict" as const, revision: view.revision };
    }
    return {
      kind: "updated" as const,
      view: await transaction.databaseView.findUniqueOrThrow({ where: { id: viewId } }),
      views: await transaction.databaseView.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      }),
    };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof DatabaseViewConflict) {
      const current = await prisma.databaseView.findFirst({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        select: { revision: true },
      });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "not-found" as const };
    }
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2034") {
      const current = await prisma.databaseView.findFirst({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        select: { revision: true },
      });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "not-found" as const };
    }
    throw error;
  }
}

export async function deleteDatabaseView(databaseId: string, viewId: string, expectedRevision: number) {
  if (!isUuid(databaseId) || !isUuid(viewId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
      const views = await transaction.databaseView.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null, page: { deletedAt: null } } },
        select: { id: true, revision: true, position: true, createdAt: true },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      });
      const view = views.find(({ id }) => id === viewId);
      if (!view) return { kind: "not-found" as const };
      if (views.length <= 1) return { kind: "last-view" as const };
      if (view.revision !== expectedRevision) return { kind: "conflict" as const, revision: view.revision };
      const deleted = await transaction.databaseView.deleteMany({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), revision: expectedRevision },
      });
      if (deleted.count !== 1) return { kind: "conflict" as const, revision: view.revision };
      const remainingViews = views.filter((item) => item.id !== viewId);
      const writes = remainingViews.flatMap((item, position) => item.position === position ? [] : [
        transaction.databaseView.updateMany({
          where: { id: item.id, databaseId, workspaceId: getCurrentWorkspaceId(), revision: item.revision },
          data: { position, revision: { increment: 1 } },
        }),
      ]);
      const results = await Promise.all(writes);
      if (results.some((result) => result.count !== 1)) throw new DatabaseViewConflict();
      return {
        kind: "deleted" as const,
        views: await transaction.databaseView.findMany({
          where: { databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        }),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof DatabaseViewConflict) {
      const current = await prisma.databaseView.findFirst({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        select: { revision: true },
      });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "conflict" as const, revision: expectedRevision };
    }
    if (isPlainRecord(error) && error.code === "P2034") {
      const current = await prisma.databaseView.findFirst({
        where: { id: viewId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        select: { revision: true },
      });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "not-found" as const };
    }
    throw error;
  }
}

export async function updateDatabaseProperty(
  databaseId: string,
  propertyId: string,
  expectedRevision: number,
  changes: { name?: unknown; type?: unknown; config?: unknown },
) {
  if (!isUuid(databaseId) || !isUuid(propertyId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
    const property = await transaction.databaseProperty.findFirst({
      where: { id: propertyId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
      include: { values: true },
    });
    if (!property) return { kind: "not-found" as const };
    if (property.revision !== expectedRevision) return { kind: "conflict" as const, revision: property.revision };
    const name = changes.name === undefined ? property.name : normalizePageTitle(changes.name);
    if (!name) return { kind: "invalid" as const };
    const type = changes.type === undefined ? property.type : changes.type;
    if (!isImplementedPropertyType(type)) return { kind: "unsupported-property" as const };
    if ((type === "RELATION") !== (property.type === "RELATION")) return { kind: "relation-type-protected" as const };
    if (property.isTitle && type !== "TITLE") return { kind: "title-property-protected" as const };
    if (!property.isTitle && type === "TITLE") return { kind: "title-property-exists" as const };
    const config = changes.config === undefined ? property.config as PropertyConfig : changes.config as PropertyConfig;
    if (!validatePropertyConfig(type, config)) return { kind: "invalid-config" as const };
    if (!isImplementedPropertyType(property.type)) return { kind: "unsupported-property" as const };
    const oldType = property.type;

    const converted = property.values.map((value) => ({
      id: value.id,
      value: convertPropertyValue(oldType, property.config as PropertyConfig, type, config, value.value),
    }));
    const failed = converted.find((value) => !value.value.ok);
    if (failed) return { kind: "conversion-failed" as const };

    const updated = await transaction.databaseProperty.updateMany({
      where: { id: propertyId, databaseId, workspaceId: getCurrentWorkspaceId(), revision: expectedRevision },
      data: { name, type, config: config as Prisma.InputJsonValue, revision: { increment: 1 } },
    });
    if (updated.count !== 1) return { kind: "conflict" as const, revision: property.revision };
    for (const value of converted) {
      if (value.value.ok) await transaction.databasePropertyValue.update({
        where: { id: value.id },
        data: { value: value.value.value as Prisma.InputJsonValue },
      });
    }
    const updatedProperty = await transaction.databaseProperty.findUniqueOrThrow({ where: { id: propertyId } });
    if (type !== oldType || JSON.stringify(config) !== JSON.stringify(property.config)) await invalidateQueriesForProperty(transaction, databaseId, propertyId);
    if (type !== property.type || JSON.stringify(config) !== JSON.stringify(property.config)) {
      const boardViews = await transaction.databaseView.findMany({
        where: { databaseId, workspaceId: getCurrentWorkspaceId(), type: { in: ["BOARD", "CALENDAR"] } },
        select: { id: true, type: true, config: true },
      });
      for (const view of boardViews) {
        const viewConfig = isPlainRecord(view.config) ? view.config : {};
        if (view.type === "CALENDAR") {
          if (viewConfig.datePropertyId === propertyId && type !== "DATE") {
            await transaction.databaseView.update({ where: { id: view.id }, data: { config: { ...viewConfig, datePropertyId: null } as Prisma.InputJsonValue, revision: { increment: 1 } } });
          }
          continue;
        }
        if (viewConfig.groupBy !== propertyId) continue;
        const supportedGrouping = isImplementedPropertyType(type) && (type === "STATUS" || type === "SELECT");
        const optionIds = supportedGrouping
          ? new Set(getPropertyOptions(type, config).map((option) => option.id))
          : new Set<string>();
        const cardOrder = isPlainRecord(viewConfig.cardOrder) ? viewConfig.cardOrder : {};
        const nextCardOrder = supportedGrouping
          ? Object.fromEntries(Object.entries(cardOrder).filter(([groupId]) => groupId === "unassigned" || optionIds.has(groupId)))
          : {};
        const nextGroupBy = supportedGrouping ? propertyId : null;
        if (nextGroupBy === viewConfig.groupBy && JSON.stringify(nextCardOrder) === JSON.stringify(cardOrder)) continue;
        await transaction.databaseView.update({
          where: { id: view.id },
          data: {
            config: { ...viewConfig, groupBy: nextGroupBy, cardOrder: nextCardOrder } as Prisma.InputJsonValue,
            revision: { increment: 1 },
          },
        });
      }
    }
    const updatedRelations = updatedProperty.type === "RELATION" ? await findDatabaseRelations(transaction, databaseId) : [];
    const responseProperty = updatedProperty.type === "RELATION"
      ? propertiesWithRelations([updatedProperty], updatedRelations, databaseId)[0]
      : asPropertyData(updatedProperty);
    return { kind: "updated" as const, property: responseProperty };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isPlainRecord(error) && error.code === "P2034") {
      const current = await prisma.databaseProperty.findFirst({
        where: { id: propertyId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        select: { revision: true },
      });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "not-found" as const };
    }
    throw error;
  }
}

async function invalidateQueriesForProperty(transaction: Prisma.TransactionClient, databaseId: string, propertyId: string) {
  const views = await transaction.databaseView.findMany({ where: { databaseId, workspaceId: getCurrentWorkspaceId() } });
  for (const view of views) {
    if (isPlainRecord(view.config) && view.config.query && queryReferencesProperty(queryFromConfig(view.config), propertyId)) {
      await transaction.databaseView.update({ where: { id: view.id }, data: { config: { ...view.config, queryInvalid: true } as Prisma.InputJsonValue, revision: { increment: 1 } } });
    }
  }
}

async function removePropertyFromViews(transaction: Prisma.TransactionClient, databaseId: string, propertyId: string) {
  const views = await transaction.databaseView.findMany({
    where: { databaseId, workspaceId: getCurrentWorkspaceId() },
    select: { id: true, type: true, config: true },
  });
  for (const view of views) {
    const config = isPlainRecord(view.config) ? view.config : {};
    const next = { ...config };
    if (config.query && queryReferencesProperty(queryFromConfig(config), propertyId)) next.queryInvalid = true;
    if (view.type === "CALENDAR" && next.datePropertyId === propertyId) next.datePropertyId = null;
    if (view.type === "GALLERY" || view.type === "BOARD") {
      if (Array.isArray(next.cardPropertyIds)) next.cardPropertyIds = next.cardPropertyIds.filter((id) => id !== propertyId);
    }
    if (view.type === "BOARD" && next.groupBy === propertyId) {
      next.groupBy = null;
      next.cardOrder = {};
    }
    if (view.type === "TABLE") {
      if (Array.isArray(next.columnOrder)) next.columnOrder = next.columnOrder.filter((id) => id !== propertyId);
      if (Array.isArray(next.visiblePropertyIds)) next.visiblePropertyIds = next.visiblePropertyIds.filter((id) => id !== propertyId);
      if (isPlainRecord(next.columnWidths)) {
        const widths = { ...next.columnWidths };
        delete widths[propertyId];
        next.columnWidths = widths;
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(config)) {
      await transaction.databaseView.update({
        where: { id: view.id },
        data: { config: next as Prisma.InputJsonValue, revision: { increment: 1 } },
      });
    }
  }
}

export async function deleteDatabaseProperty(databaseId: string, propertyId: string, expectedRevision: number) {
  if (!isUuid(databaseId) || !isUuid(propertyId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    return { kind: "invalid" as const };
  }
  if (!await canEditDatabase(databaseId)) return { kind: "not-found" as const };
  try {
    return await prisma.$transaction(async (transaction) => {
      const property = await transaction.databaseProperty.findFirst({
        where: { id: propertyId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        select: { id: true, isTitle: true, revision: true },
      });
      if (!property) return { kind: "not-found" as const };
      if (property.isTitle) return { kind: "title-property-protected" as const };
      if (property.revision !== expectedRevision) return { kind: "conflict" as const, revision: property.revision };
      const relation = await transaction.databaseRelation.findFirst({
        where: { workspaceId: getCurrentWorkspaceId(), OR: [{ sourcePropertyId: propertyId }, { targetPropertyId: propertyId }] },
        select: { id: true, sourceDatabaseId: true, sourcePropertyId: true, targetDatabaseId: true, targetPropertyId: true },
      });
      const counterpart = relation?.targetPropertyId
        ? relation.sourcePropertyId === propertyId
          ? { databaseId: relation.targetDatabaseId, propertyId: relation.targetPropertyId }
          : { databaseId: relation.sourceDatabaseId, propertyId: relation.sourcePropertyId }
        : null;
      if (relation) {
        const links = await transaction.databaseRelationLink.findMany({
          where: { workspaceId: getCurrentWorkspaceId(), relationId: relation.id },
          select: { sourceRecordId: true, targetRecordId: true },
        });
        const affectedRecordIds = [...new Set(links.flatMap((link) => [link.sourceRecordId, link.targetRecordId]))];
        if (affectedRecordIds.length) {
          const updated = await transaction.databaseRecord.updateMany({
            where: { id: { in: affectedRecordIds }, workspaceId: getCurrentWorkspaceId() },
            data: { revision: { increment: 1 } },
          });
          if (updated.count !== affectedRecordIds.length) throw new DatabaseRelationConflict("Relation endpoint changed during property deletion.");
        }
      }
      if (counterpart) {
        const counterpartProperty = await transaction.databaseProperty.findFirst({
          where: { id: counterpart.propertyId, databaseId: counterpart.databaseId, workspaceId: getCurrentWorkspaceId() },
          select: { revision: true, isTitle: true },
        });
        if (!counterpartProperty || counterpartProperty.isTitle) throw new DatabaseRelationConflict("Reciprocal relation property changed during deletion.");
        const removedCounterpart = await transaction.databaseProperty.deleteMany({
          where: { id: counterpart.propertyId, databaseId: counterpart.databaseId, workspaceId: getCurrentWorkspaceId(), revision: counterpartProperty.revision },
        });
        if (removedCounterpart.count !== 1) throw new DatabaseRelationConflict("Reciprocal relation property changed during deletion.");
      }
      const deleted = await transaction.databaseProperty.deleteMany({
        where: { id: propertyId, databaseId, workspaceId: getCurrentWorkspaceId(), revision: expectedRevision },
      });
      if (deleted.count !== 1) throw new DatabaseRelationConflict("Relation property changed during deletion.");
      await removePropertyFromViews(transaction, databaseId, propertyId);
      if (counterpart) await removePropertyFromViews(transaction, counterpart.databaseId, counterpart.propertyId);
      return counterpart
        ? { kind: "deleted" as const, affectedDatabaseId: counterpart.databaseId }
        : { kind: "deleted" as const };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof DatabaseRelationConflict) {
      const current = await prisma.databaseProperty.findFirst({
        where: { id: propertyId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        select: { revision: true },
      });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "not-found" as const };
    }
    if (isPlainRecord(error) && error.code === "P2034") {
      const current = await prisma.databaseProperty.findFirst({
        where: { id: propertyId, databaseId, workspaceId: getCurrentWorkspaceId(), database: { deletedAt: null } },
        select: { revision: true },
      });
      return current ? { kind: "conflict" as const, revision: current.revision } : { kind: "not-found" as const };
    }
    throw error;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
