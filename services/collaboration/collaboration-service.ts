import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import * as Y from "yjs";
import { collaborationDocumentName, parseCollaborationDocumentName, type CollaborationDocumentId } from "@/features/collaboration/document-name";
import { collectDatabaseReferences, collectMediaReferences } from "@/features/pages/page-editor-references";
import { isValidPageEditorDocument } from "@/features/pages/page-editor-content-validation";
import { writePageSearchIndex } from "@/features/search/search-index";
import { prisma } from "@/server/database";
import { createLegacyYjsSnapshot, readLegacyYjsBlocks } from "./legacy-converter";

export { collaborationDocumentName, parseCollaborationDocumentName };
export type { CollaborationDocumentId };
export type CollaborationIdentity = CollaborationDocumentId & { userId: string; sessionId: string };
export type CollaborationAuthorization = CollaborationIdentity & { canWrite: boolean };

type Transaction = Prisma.TransactionClient;
type PagePermission = "READ" | "EDIT";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxUpdateBytes = 1024 * 1024;
const compactAfterUpdates = 64;

function readHistoryCheckpointInterval(value: string | undefined) {
  const parsed = readPositiveInteger(value, 86_400_000, 604_800_000);
  if (parsed < 60_000) throw new Error("Collaboration history checkpoint interval must be at least one minute.");
  return parsed;
}

const historyCheckpointIntervalMs = readHistoryCheckpointInterval(process.env.COLLABORATION_HISTORY_CHECKPOINT_MS);
const historyRetentionDays = readNonnegativeInteger(process.env.COLLABORATION_HISTORY_RETENTION_DAYS, 0, 3650);

function readPositiveInteger(value: string | undefined, fallback: number, maximum: number) {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(value)) throw new Error("Collaboration history configuration is invalid.");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error("Collaboration history configuration is invalid.");
  }
  return parsed;
}

function readNonnegativeInteger(value: string | undefined, fallback: number, maximum: number) {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(value)) throw new Error("Collaboration history configuration is invalid.");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > maximum) throw new Error("Collaboration history configuration is invalid.");
  return parsed;
}

async function writePageVersion(
  transaction: Transaction,
  identity: CollaborationDocumentId,
  generation: number,
  sequence: bigint,
  kind: "INITIAL" | "AUTOMATIC" | "MANUAL" | "PRE_RESTORE" | "RESTORE",
  blocks: unknown,
  actorUserId: string | null = null,
) {
  if (!isValidPageEditorDocument(blocks)) throw new Error("Page version is invalid for the BlockNote schema.");
  const contentHash = createHash("sha256").update(JSON.stringify(blocks)).digest("hex");
  const unique = {
    workspaceId: identity.workspaceId,
    pageId: identity.pageId,
    documentGeneration: generation,
    sourceSequence: sequence,
    kind,
  };
  const existing = await transaction.pageVersion.findUnique({
    where: { workspaceId_pageId_documentGeneration_sourceSequence_kind: unique },
  });
  if (existing) {
    if (existing.contentHash !== contentHash) throw new Error("Page version sequence is inconsistent.");
    return existing;
  }
  const actor = actorUserId
    ? await transaction.user.findUnique({ where: { id: actorUserId }, select: { name: true } })
    : null;
  if (actorUserId && !actor) throw new Error("Page version actor is unavailable.");
  return transaction.pageVersion.create({
    data: {
      ...unique,
      content: blocks as Prisma.InputJsonValue,
      contentHash,
      actorUserId,
      actorNameSnapshot: actor?.name ?? null,
    },
  });
}

async function reconstructInTransaction(
  transaction: Transaction,
  identity: CollaborationDocumentId,
  state: { snapshotState: Uint8Array | null; snapshotSequence: bigint },
) {
  const document = new Y.Doc();
  if (state.snapshotState) Y.applyUpdate(document, state.snapshotState);
  const updates = await transaction.collaborationUpdate.findMany({
    where: { workspaceId: identity.workspaceId, pageId: identity.pageId, sequence: { gt: state.snapshotSequence } },
    orderBy: { sequence: "asc" },
    select: { updateBytes: true },
  });
  for (const update of updates) Y.applyUpdate(document, update.updateBytes);
  return document;
}

async function ensureInitialVersion(
  transaction: Transaction,
  identity: CollaborationIdentity,
  generation: number,
  sequence: bigint,
  blocks: unknown,
) {
  const existing = await transaction.pageVersion.findFirst({
    where: { workspaceId: identity.workspaceId, pageId: identity.pageId, documentGeneration: generation },
    select: { id: true },
  });
  if (existing) return;
  await writePageVersion(transaction, identity, generation, sequence, "INITIAL", blocks);
}

async function pruneAutomaticVersions(transaction: Transaction, identity: CollaborationDocumentId, generation: number) {
  if (historyRetentionDays === 0) return;
  const cutoff = new Date(Date.now() - historyRetentionDays * 24 * 60 * 60 * 1000);
  const retainedAnchor = await transaction.pageVersion.findFirst({
    where: { workspaceId: identity.workspaceId, pageId: identity.pageId, documentGeneration: generation, kind: "AUTOMATIC", createdAt: { lt: cutoff } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  await transaction.pageVersion.deleteMany({
    where: {
      workspaceId: identity.workspaceId,
      pageId: identity.pageId,
      documentGeneration: generation,
      kind: "AUTOMATIC",
      createdAt: { lt: cutoff },
      ...(retainedAnchor ? { id: { not: retainedAnchor.id } } : {}),
    },
  });
}

function capPermission(permission: PagePermission, role: string): PagePermission {
  return role === "VIEWER" && permission === "EDIT" ? "READ" : permission;
}

function isSerializationConflict(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === "P2034") return true;
  if (error.code !== "P2010") return false;
  const metadata = JSON.stringify(error.meta ?? {});
  return metadata.includes("40001") || metadata.includes("TransactionWriteConflict");
}

async function getPagePermission(transaction: Transaction, identity: CollaborationIdentity, role: string): Promise<PagePermission | null> {
  const directGrant = await transaction.pageGrant.findUnique({
    where: { workspaceId_pageId_userId: { workspaceId: identity.workspaceId, pageId: identity.pageId, userId: identity.userId } },
    select: { permission: true },
  });
  if (directGrant) return capPermission(directGrant.permission, role);

  const record = await transaction.databaseRecord.findFirst({
    where: {
      pageId: identity.pageId,
      workspaceId: identity.workspaceId,
      page: { deletedAt: null },
      database: { deletedAt: null, page: { deletedAt: null } },
    },
    select: { database: { select: { pageId: true } } },
  });
  if (!record) return null;

  const containerGrant = await transaction.pageGrant.findUnique({
    where: {
      workspaceId_pageId_userId: {
        workspaceId: identity.workspaceId,
        pageId: record.database.pageId,
        userId: identity.userId,
      },
    },
    select: { permission: true },
  });
  return containerGrant ? capPermission(containerGrant.permission, role) : null;
}

async function authorizeInTransaction(
  transaction: Transaction,
  identity: CollaborationIdentity,
): Promise<{ canWrite: boolean; role: string; legacyContent?: Prisma.JsonValue; legacyRevision?: number }> {
  if (!uuidPattern.test(identity.workspaceId) || !uuidPattern.test(identity.pageId) || !uuidPattern.test(identity.userId) || !uuidPattern.test(identity.sessionId)) {
    throw new Error("Collaboration access denied.");
  }

  const session = await transaction.session.findFirst({
    where: { id: identity.sessionId, userId: identity.userId, expiresAt: { gt: new Date() }, user: { accountStatus: "ACTIVE" } },
    select: { id: true },
  });
  if (!session) throw new Error("Collaboration access denied.");

  const workspace = await transaction.workspace.findUnique({ where: { id: identity.workspaceId }, select: { ownerUserId: true } });
  if (!workspace?.ownerUserId) throw new Error("Collaboration access denied.");
  const [membership, ownerMembership, page] = await Promise.all([
    transaction.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId: identity.workspaceId, userId: identity.userId } },
      select: { role: true },
    }),
    transaction.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId: identity.workspaceId, userId: workspace.ownerUserId } },
      select: { role: true },
    }),
    transaction.page.findFirst({
      where: { id: identity.pageId, workspaceId: identity.workspaceId, deletedAt: null },
      select: { contentMode: true, content: true, revision: true },
    }),
  ]);
  if (ownerMembership?.role !== "OWNER" || !membership || !page) throw new Error("Collaboration access denied.");
  if (membership.role === "OWNER" && workspace.ownerUserId !== identity.userId) throw new Error("Collaboration access denied.");

  const workspaceWide = membership.role === "OWNER" || membership.role === "ADMIN";
  const permission = workspaceWide ? "EDIT" : await getPagePermission(transaction, identity, membership.role);
  if (!permission) throw new Error("Collaboration access denied.");
  const canWrite = workspaceWide || permission === "EDIT";

  if (page.contentMode === "YJS") {
    const storedDocument = await transaction.collaborationDocument.findUnique({
      where: { pageId_workspaceId: { pageId: identity.pageId, workspaceId: identity.workspaceId } },
      select: { generation: true },
    });
    if (!storedDocument) throw new Error("Collaboration document is inconsistent.");
    if (storedDocument.generation !== (identity.generation ?? 0)) throw new Error("Collaboration document epoch changed.");
    return { canWrite, role: membership.role };
  }

  if ((identity.generation ?? 0) !== 0) throw new Error("Collaboration document epoch changed.");

  return { canWrite, role: membership.role, legacyContent: page.content, legacyRevision: page.revision };
}

export async function authorizeCollaboration(
  identity: CollaborationIdentity,
  initializeLegacyContent = false,
  snapshotLegacyContent?: (content: Prisma.JsonValue) => Uint8Array,
): Promise<CollaborationAuthorization> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async (transaction) => {
        const authorization = await authorizeInTransaction(transaction, identity);
        if (authorization.legacyContent !== undefined) {
          if (!initializeLegacyContent) return { ...identity, canWrite: authorization.canWrite };
          if (!snapshotLegacyContent) throw new Error("Legacy collaboration snapshot converter is required.");
          const snapshot = Uint8Array.from(snapshotLegacyContent(authorization.legacyContent));
          await transaction.collaborationDocument.create({
            data: {
              workspaceId: identity.workspaceId,
              pageId: identity.pageId,
              formatVersion: 1,
              generation: 0,
              snapshotState: Uint8Array.from(snapshot),
              snapshotSequence: BigInt(0),
              nextSequence: BigInt(0),
            },
          });
          await writePageVersion(
            transaction,
            identity,
            0,
            BigInt(0),
            "INITIAL",
            Array.isArray(authorization.legacyContent) && authorization.legacyContent.length > 0
              ? authorization.legacyContent
              : [{ type: "paragraph" }],
          );
          const transitioned = await transaction.page.updateMany({
            where: { id: identity.pageId, workspaceId: identity.workspaceId, deletedAt: null, contentMode: "JSON_CAS" },
            data: { contentMode: "YJS" },
          });
          if (transitioned.count !== 1) throw new Error("Collaboration mode transition conflicted.");
        }
        return { ...identity, canWrite: authorization.canWrite };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (attempt < 2 && (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" || isSerializationConflict(error))) continue;
      throw error;
    }
  }
  throw new Error("Collaboration mode transition conflicted.");
}

export async function loadCollaborationDocument({ workspaceId, pageId, generation = 0 }: CollaborationDocumentId) {
  const stored = await prisma.collaborationDocument.findUnique({
    where: { pageId_workspaceId: { pageId, workspaceId } },
    select: {
      snapshotState: true,
      generation: true,
      updates: { where: { sequence: { gt: BigInt(0) } }, orderBy: { sequence: "asc" }, select: { sequence: true, updateBytes: true } },
    },
  });
  if (!stored?.snapshotState) throw new Error("Collaboration document is not initialized.");
  if (stored.generation !== generation) throw new Error("Collaboration document epoch changed.");
  const document = new Y.Doc();
  Y.applyUpdate(document, stored.snapshotState);
  for (const update of stored.updates) Y.applyUpdate(document, update.updateBytes);
  return document;
}

export async function getCollaborationGeneration({ workspaceId, pageId }: CollaborationDocumentId) {
  const document = await prisma.collaborationDocument.findUnique({
    where: { pageId_workspaceId: { pageId, workspaceId } },
    select: { generation: true },
  });
  return document?.generation ?? 0;
}

function normalizedLegacyBlocks(content: Prisma.JsonValue) {
  if (!isValidPageEditorDocument(content)) throw new Error("Legacy page content is invalid for history.");
  return content.length ? content : [{ type: "paragraph" }];
}

async function loadCurrentBlocksInTransaction(
  transaction: Transaction,
  identity: CollaborationIdentity,
) {
  const pages = await transaction.$queryRaw<Array<{ content_mode: string; content: Prisma.JsonValue; revision: number }>>(Prisma.sql`
    SELECT content_mode, content, revision FROM pages
    WHERE id = ${identity.pageId}::uuid AND workspace_id = ${identity.workspaceId}::uuid AND deleted_at IS NULL
    FOR UPDATE
  `);
  const page = pages[0];
  if (!page) throw new Error("Collaboration access denied.");

  if (page.content_mode === "JSON_CAS") {
    const blocks = normalizedLegacyBlocks(page.content);
    const sequence = BigInt(page.revision);
    const initialVersion = await transaction.pageVersion.findFirst({
      where: { workspaceId: identity.workspaceId, pageId: identity.pageId, documentGeneration: 0, kind: "INITIAL" },
      select: { id: true },
    });
    if (!initialVersion) await writePageVersion(transaction, identity, 0, sequence, "INITIAL", blocks);
    return { blocks, generation: 0, sequence };
  }

  const documents = await transaction.$queryRaw<Array<{ generation: number; snapshot_state: Uint8Array | null; snapshot_sequence: bigint; next_sequence: bigint }>>(Prisma.sql`
    SELECT generation, snapshot_state, snapshot_sequence, next_sequence FROM collaboration_documents
    WHERE workspace_id = ${identity.workspaceId}::uuid AND page_id = ${identity.pageId}::uuid
    FOR UPDATE
  `);
  const stored = documents[0];
  if (!stored) throw new Error("Collaboration document is not initialized.");
  if (stored.generation !== (identity.generation ?? 0)) throw new Error("Collaboration document epoch changed.");
  const document = await reconstructInTransaction(transaction, identity, {
    snapshotState: stored.snapshot_state,
    snapshotSequence: stored.snapshot_sequence,
  });
  try {
    const blocks = readLegacyYjsBlocks(document);
    await ensureInitialVersion(transaction, identity, stored.generation, stored.next_sequence, blocks);
    return { blocks, generation: stored.generation, sequence: stored.next_sequence };
  } finally {
    document.destroy();
  }
}

export async function listPageVersions(identity: CollaborationIdentity, offset = 0) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) throw new Error("Invalid page version offset.");
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await prisma.$transaction(async (transaction) => {
        await authorizeInTransaction(transaction, identity);
        const current = await loadCurrentBlocksInTransaction(transaction, identity);
        const versions = await transaction.pageVersion.findMany({
          where: { workspaceId: identity.workspaceId, pageId: identity.pageId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: offset,
          take: 501,
          include: { actor: { select: { name: true } } },
        });
        return {
          generation: current.generation,
          versions: versions.slice(0, 500).map(({ id, createdAt, kind, documentGeneration, sourceSequence, actorNameSnapshot, actor }) => ({
            id,
            createdAt,
            kind,
            documentGeneration,
            sourceSequence: sourceSequence.toString(),
            authorName: actorNameSnapshot ?? actor?.name ?? null,
          })),
          hasMore: versions.length > 500,
        };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (attempt < 3 && isSerializationConflict(error)) continue;
      throw error;
    }
  }
  throw new Error("Page history could not be loaded due to concurrent changes.");
}

async function canReadHistoricalMedia(
  transaction: Transaction,
  identity: CollaborationIdentity,
  role: string,
  mediaId: string,
) {
  const asset = await transaction.mediaAsset.findFirst({
    where: { id: mediaId, workspaceId: identity.workspaceId, status: { not: "DELETE_PENDING" } },
    select: {
      status: true,
      createdByUserId: true,
      references: { where: { page: { deletedAt: null } }, select: { pageId: true } },
      coveredPages: { where: { deletedAt: null }, select: { id: true } },
    },
  });
  if (!asset) return false;
  if (asset.status === "STAGED" && asset.createdByUserId === identity.userId) return true;
  const pageIds = [...new Set([...asset.references.map(({ pageId }) => pageId), ...asset.coveredPages.map(({ id }) => id)])];
  if (role === "OWNER" || role === "ADMIN") return pageIds.length > 0;
  for (const pageId of pageIds) {
    if (await getPagePermission(transaction, { ...identity, pageId }, role)) return true;
  }
  return false;
}

async function sanitizeHistoricalBlocks(
  transaction: Transaction,
  identity: CollaborationIdentity,
  role: string,
  value: unknown,
) {
  if (!isValidPageEditorDocument(value)) throw new Error("Page version is invalid for the BlockNote schema.");
  let unavailableReferences = 0;
  const workspaceWide = role === "OWNER" || role === "ADMIN";
  const source = structuredClone(value);

  async function visit(blocks: Record<string, unknown>[]): Promise<Record<string, unknown>[]> {
    const safe: Record<string, unknown>[] = [];
    for (const block of blocks) {
      let available = true;
      if ((block.type === "image" || block.type === "file") && typeof block.props === "object" && block.props !== null) {
        const url = (block.props as Record<string, unknown>).url;
        const mediaId = typeof url === "string" ? /^\/api\/media\/([0-9a-f-]{36})$/i.exec(url)?.[1] : undefined;
        available = Boolean(mediaId && await canReadHistoricalMedia(transaction, identity, role, mediaId));
      } else if (block.type === "databaseEmbed" && typeof block.props === "object" && block.props !== null) {
        const databaseId = (block.props as Record<string, unknown>).databaseId;
        const database = typeof databaseId === "string" ? await transaction.database.findFirst({
          where: { id: databaseId, workspaceId: identity.workspaceId, deletedAt: null, page: { deletedAt: null } },
          select: { pageId: true },
        }) : null;
        available = Boolean(database && (workspaceWide || await getPagePermission(transaction, { ...identity, pageId: database.pageId }, role)));
      }

      if (!available) {
        unavailableReferences += 1;
        safe.push({ id: block.id, type: "paragraph", content: block.type === "databaseEmbed" ? "Eingebettete Datenbank nicht mehr verfügbar." : "Mediendatei nicht mehr verfügbar." });
        continue;
      }
      if (Array.isArray(block.children)) block.children = await visit(block.children as Record<string, unknown>[]);
      safe.push(block);
    }
    return safe;
  }

  return { blocks: await visit(source), unavailableReferences };
}

export async function getPageVersion(identity: CollaborationIdentity, versionId: string) {
  if (!uuidPattern.test(versionId)) return null;
  return prisma.$transaction(async (transaction) => {
    const authorization = await authorizeInTransaction(transaction, identity);
    const version = await transaction.pageVersion.findFirst({
      where: { id: versionId, workspaceId: identity.workspaceId, pageId: identity.pageId },
      include: { actor: { select: { name: true } } },
    });
    if (!version) return null;
    const safe = await sanitizeHistoricalBlocks(transaction, identity, authorization.role, version.content);
    return {
      id: version.id,
      createdAt: version.createdAt,
      kind: version.kind,
      documentGeneration: version.documentGeneration,
      sourceSequence: version.sourceSequence.toString(),
      authorName: version.actorNameSnapshot ?? version.actor?.name ?? null,
      blocks: safe.blocks,
      unavailableReferences: safe.unavailableReferences,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function createManualPageVersion(identity: CollaborationIdentity) {
  return prisma.$transaction(async (transaction) => {
    const authorization = await authorizeInTransaction(transaction, identity);
    if (!authorization.canWrite || authorization.role === "VIEWER") return { kind: "forbidden" as const };
    const current = await loadCurrentBlocksInTransaction(transaction, identity);
    const currentHash = createHash("sha256").update(JSON.stringify(current.blocks)).digest("hex");
    const latestVersion = await transaction.pageVersion.findFirst({
      where: {
        workspaceId: identity.workspaceId,
        pageId: identity.pageId,
        documentGeneration: current.generation,
      },
      orderBy: [{ sourceSequence: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    });
    if (latestVersion?.contentHash === currentHash) return { kind: "unchanged" as const, version: latestVersion };
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const manualCount = await transaction.pageVersion.count({
      where: { workspaceId: identity.workspaceId, pageId: identity.pageId, kind: "MANUAL", createdAt: { gte: since } },
    });
    if (manualCount >= 20) return { kind: "rate-limited" as const };
    const version = await writePageVersion(transaction, identity, current.generation, current.sequence, "MANUAL", current.blocks, identity.userId);
    return { kind: "created" as const, version };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function restorePageVersion(
  identity: CollaborationIdentity,
  versionId: string,
  expectedGeneration: number,
  omitUnavailableReferences = false,
) {
  if (!uuidPattern.test(versionId) || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0) return { kind: "invalid" as const };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async (transaction) => {
        const authorization = await authorizeInTransaction(transaction, identity);
        if (!authorization.canWrite || authorization.role === "VIEWER") return { kind: "forbidden" as const };
        if (authorization.legacyContent !== undefined) return { kind: "not-initialized" as const };

        const rows = await transaction.$queryRaw<Array<{ generation: number; snapshot_state: Uint8Array | null; snapshot_sequence: bigint; next_sequence: bigint }>>(Prisma.sql`
          SELECT generation, snapshot_state, snapshot_sequence, next_sequence
          FROM collaboration_documents
          WHERE workspace_id = ${identity.workspaceId}::uuid AND page_id = ${identity.pageId}::uuid
          FOR UPDATE
        `);
        const state = rows[0];
        if (!state) return { kind: "not-initialized" as const };
        if (state.generation !== expectedGeneration || state.generation !== (identity.generation ?? 0)) {
          return { kind: "conflict" as const, generation: state.generation };
        }
        if (state.generation >= 2_147_483_647) throw new Error("Collaboration document generation limit reached.");
        const restoresToday = await transaction.pageVersion.count({
          where: {
            workspaceId: identity.workspaceId,
            pageId: identity.pageId,
            kind: { in: ["PRE_RESTORE", "RESTORE"] },
            createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
          },
        });
        if (restoresToday >= 20) return { kind: "rate-limited" as const };

        const version = await transaction.pageVersion.findFirst({
          where: { id: versionId, workspaceId: identity.workspaceId, pageId: identity.pageId },
        });
        if (!version) return { kind: "not-found" as const };
        const currentDocument = await reconstructInTransaction(transaction, identity, {
          snapshotState: state.snapshot_state,
          snapshotSequence: state.snapshot_sequence,
        });
        try {
          const currentBlocks = readLegacyYjsBlocks(currentDocument);
          const safeTarget = await sanitizeHistoricalBlocks(transaction, identity, authorization.role, version.content);
          if (safeTarget.unavailableReferences > 0 && !omitUnavailableReferences) {
            return { kind: "unavailable-references" as const, count: safeTarget.unavailableReferences };
          }
          if (!isValidPageEditorDocument(safeTarget.blocks)) return { kind: "invalid-version" as const };

          const targetDocument = new Y.Doc();
          try {
            Y.applyUpdate(targetDocument, createLegacyYjsSnapshot(safeTarget.blocks));
            const fragment = currentDocument.getXmlFragment("prosemirror");
            const replacement = targetDocument.getXmlFragment("prosemirror").toArray().map((node) => {
              if (!(node instanceof Y.XmlElement) && !(node instanceof Y.XmlText)) throw new Error("Unsupported BlockNote XML node.");
              return node.clone();
            });
            currentDocument.transact(() => {
              fragment.delete(0, fragment.length);
              fragment.insert(0, replacement);
            });
          } finally {
            targetDocument.destroy();
          }

          const restoredBlocks = readLegacyYjsBlocks(currentDocument);
          await syncDocumentReferences(transaction, identity, authorization.role, restoredBlocks);
          await writePageSearchIndex(transaction, identity, restoredBlocks);
          await writePageVersion(transaction, identity, state.generation, state.next_sequence, "PRE_RESTORE", currentBlocks, identity.userId);
          const nextGeneration = state.generation + 1;
          const restoreSequence = state.next_sequence + BigInt(1);
          await transaction.collaborationDocument.update({
            where: { pageId_workspaceId: { pageId: identity.pageId, workspaceId: identity.workspaceId } },
            data: { generation: nextGeneration, snapshotState: Uint8Array.from(Y.encodeStateAsUpdate(currentDocument)), snapshotSequence: restoreSequence, nextSequence: restoreSequence },
          });
          await transaction.collaborationUpdate.deleteMany({ where: { pageId: identity.pageId, workspaceId: identity.workspaceId, sequence: { lte: state.next_sequence } } });
          const restoredVersion = await writePageVersion(
            transaction,
            identity,
            nextGeneration,
            restoreSequence,
            "RESTORE",
            restoredBlocks,
            identity.userId,
          );
          return { kind: "restored" as const, generation: nextGeneration, versionId: restoredVersion.id, omittedReferences: safeTarget.unavailableReferences };
        } finally {
          currentDocument.destroy();
        }
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (attempt < 2 && isSerializationConflict(error)) continue;
      throw error;
    }
  }
  return { kind: "conflict" as const, generation: expectedGeneration };
}

export async function syncDocumentReferences(transaction: Transaction, identity: CollaborationIdentity, role: string, blocks: unknown) {
  if (!isValidPageEditorDocument(blocks)) throw new Error("Collaborative content is invalid for the BlockNote schema.");
  const mediaReferences = collectMediaReferences(blocks);
  const databaseReferences = collectDatabaseReferences(blocks);
  if (!mediaReferences || !databaseReferences) throw new Error("Collaborative content references are invalid.");

  const workspaceWide = role === "OWNER" || role === "ADMIN";
  const databaseIds = [...new Set(databaseReferences.map(({ databaseId }) => databaseId))];
  const databases = databaseIds.length ? await transaction.database.findMany({
    where: { id: { in: databaseIds }, workspaceId: identity.workspaceId, deletedAt: null, page: { deletedAt: null } },
    select: { id: true, pageId: true },
  }) : [];
  if (databases.length !== databaseIds.length) throw new Error("A database embed is unavailable.");
  for (const database of databases) {
    if (!workspaceWide && !await getPagePermission(transaction, { ...identity, pageId: database.pageId }, role)) {
      throw new Error("A database embed is not readable by this member.");
    }
  }

  const mediaIds = [...new Set(mediaReferences.map(({ mediaId }) => mediaId))];
  const mediaAssets = mediaIds.length ? await transaction.mediaAsset.findMany({
    where: { id: { in: mediaIds }, workspaceId: identity.workspaceId, status: { not: "DELETE_PENDING" } },
    select: {
      id: true,
      status: true,
      createdByUserId: true,
      references: { select: { pageId: true } },
      coveredPages: { select: { id: true } },
    },
  }) : [];
  if (mediaAssets.length !== mediaIds.length) throw new Error("A media block is unavailable.");
  for (const asset of mediaAssets) {
    if (asset.status === "STAGED" && asset.createdByUserId === identity.userId) continue;
    if (workspaceWide) continue;
    const readablePageIds = [...new Set([...asset.references.map(({ pageId }) => pageId), ...asset.coveredPages.map(({ id }) => id)])];
    let canReadAsset = false;
    for (const pageId of readablePageIds) {
      if (await getPagePermission(transaction, { ...identity, pageId }, role)) {
        canReadAsset = true;
        break;
      }
    }
    if (!canReadAsset) throw new Error("A media block is not readable by this member.");
  }

  const previousMediaReferences = await transaction.pageMediaReference.findMany({
    where: { workspaceId: identity.workspaceId, pageId: identity.pageId },
    select: { mediaId: true },
  });
  await transaction.pageMediaReference.deleteMany({ where: { workspaceId: identity.workspaceId, pageId: identity.pageId } });
  if (mediaReferences.length) {
    await transaction.pageMediaReference.createMany({
      data: mediaReferences.map(({ blockId, mediaId }) => ({ workspaceId: identity.workspaceId, pageId: identity.pageId, blockId, mediaId })),
    });
    const activated = await transaction.mediaAsset.updateMany({
      where: { id: { in: mediaIds }, workspaceId: identity.workspaceId, status: { in: ["STAGED", "ACTIVE"] } },
      data: { status: "ACTIVE", stagedAt: null },
    });
    if (activated.count !== mediaIds.length) throw new Error("A media asset changed while applying the document update.");
  }

  await transaction.pageDatabaseReference.deleteMany({ where: { workspaceId: identity.workspaceId, pageId: identity.pageId } });
  if (databaseReferences.length) {
    await transaction.pageDatabaseReference.createMany({
      data: databaseReferences.map(({ blockId, databaseId }) => ({ workspaceId: identity.workspaceId, pageId: identity.pageId, blockId, databaseId })),
    });
  }

  const currentMediaIds = new Set(mediaIds);
  const unreferencedMediaIds = [...new Set(previousMediaReferences.map(({ mediaId }) => mediaId))].filter((mediaId) => !currentMediaIds.has(mediaId));
  if (unreferencedMediaIds.length) {
    await transaction.mediaAsset.updateMany({
      where: {
        id: { in: unreferencedMediaIds },
        workspaceId: identity.workspaceId,
        status: { in: ["STAGED", "ACTIVE"] },
        references: { none: {} },
        coveredPages: { none: {} },
      },
      data: { status: "DELETE_PENDING" },
    });
  }
}

export async function appendCollaborationUpdate(identity: CollaborationIdentity, updateBytes: Uint8Array) {
  if (updateBytes.byteLength === 0 || updateBytes.byteLength > maxUpdateBytes) throw new Error("Invalid collaboration update.");
  const updateDocument = new Y.Doc();
  try {
    Y.applyUpdate(updateDocument, updateBytes);
  } finally {
    updateDocument.destroy();
  }
  const persistedUpdate = Uint8Array.from(updateBytes);
  const updateHash = createHash("sha256").update(persistedUpdate).digest("hex");

  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await prisma.$transaction(async (transaction) => {
        const authorization = await authorizeInTransaction(transaction, identity);
        if (authorization.legacyContent !== undefined) throw new Error("Collaboration document is not initialized.");
        if (!authorization.canWrite) return { kind: "read-only" as const };

        const documents = await transaction.$queryRaw<Array<{ generation: number; next_sequence: bigint; snapshot_state: Uint8Array | null; snapshot_sequence: bigint }>>(Prisma.sql`
          SELECT generation, next_sequence, snapshot_state, snapshot_sequence FROM collaboration_documents
          WHERE workspace_id = ${identity.workspaceId}::uuid AND page_id = ${identity.pageId}::uuid
          FOR UPDATE
        `);
        const sequenceState = documents[0];
        if (!sequenceState) throw new Error("Collaboration document is not initialized.");
        if (sequenceState.generation !== (identity.generation ?? 0)) throw new Error("Collaboration document epoch changed.");

        const duplicate = await transaction.collaborationUpdate.findUnique({
          where: { workspaceId_pageId_updateHash: { workspaceId: identity.workspaceId, pageId: identity.pageId, updateHash } },
          select: { sequence: true },
        });
        if (duplicate) return { kind: "duplicate" as const, sequence: duplicate.sequence };

        const document = new Y.Doc();
        try {
          if (sequenceState.snapshot_state) Y.applyUpdate(document, sequenceState.snapshot_state);
          const previousUpdates = await transaction.collaborationUpdate.findMany({
            where: { workspaceId: identity.workspaceId, pageId: identity.pageId, sequence: { gt: sequenceState.snapshot_sequence } },
            orderBy: { sequence: "asc" },
            select: { updateBytes: true },
          });
          for (const previousUpdate of previousUpdates) Y.applyUpdate(document, previousUpdate.updateBytes);
          const currentBlocks = readLegacyYjsBlocks(document);
          await ensureInitialVersion(
            transaction,
            identity,
            sequenceState.generation,
            sequenceState.next_sequence,
            currentBlocks,
          );
          Y.applyUpdate(document, persistedUpdate);
          const updatedBlocks = readLegacyYjsBlocks(document);
          await syncDocumentReferences(transaction, identity, authorization.role, updatedBlocks);
          await writePageSearchIndex(transaction, identity, updatedBlocks);
        } finally {
          document.destroy();
        }

        const sequence = sequenceState.next_sequence + BigInt(1);
        await transaction.collaborationUpdate.create({
          data: { workspaceId: identity.workspaceId, pageId: identity.pageId, sequence, actorUserId: identity.userId, updateHash, updateBytes: persistedUpdate },
        });
        await transaction.collaborationDocument.update({
          where: { pageId_workspaceId: { pageId: identity.pageId, workspaceId: identity.workspaceId } },
          data: { nextSequence: sequence },
        });
        return { kind: "stored" as const, sequence };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (attempt < 3 && isSerializationConflict(error)) continue;
      throw error;
    }
  }
  throw new Error("Collaboration update could not be committed.");
}

export async function compactCollaborationDocument({ workspaceId, pageId, generation = 0 }: CollaborationDocumentId) {
  return prisma.$transaction(async (transaction) => {
    const rows = await transaction.$queryRaw<Array<{ generation: number; snapshot_state: Uint8Array | null; snapshot_sequence: bigint; next_sequence: bigint }>>(Prisma.sql`
      SELECT generation, snapshot_state, snapshot_sequence, next_sequence
      FROM collaboration_documents
      WHERE workspace_id = ${workspaceId}::uuid AND page_id = ${pageId}::uuid
      FOR UPDATE
    `);
    const state = rows[0];
    if (!state || state.generation !== generation) return false;

    const updates = await transaction.collaborationUpdate.findMany({
      where: { workspaceId, pageId, sequence: { gt: state.snapshot_sequence } },
      orderBy: { sequence: "asc" },
      select: { sequence: true, updateBytes: true },
    });
    if (updates.length === 0) return false;

    const merged = Y.mergeUpdates([...(state.snapshot_state ? [state.snapshot_state] : []), ...updates.map(({ updateBytes }) => updateBytes)]);
    const shouldCompact = updates.length >= compactAfterUpdates;
    const compactedDocument = new Y.Doc();
    let checkpointCreated = false;
    try {
      Y.applyUpdate(compactedDocument, merged);
      const blocks = readLegacyYjsBlocks(compactedDocument);
      const latestCheckpoint = await transaction.pageVersion.findFirst({
        where: {
          workspaceId,
          pageId,
          documentGeneration: state.generation,
        },
        orderBy: [{ sourceSequence: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        select: { createdAt: true, contentHash: true },
      });
      const contentHash = createHash("sha256").update(JSON.stringify(blocks)).digest("hex");
      if (!latestCheckpoint) {
        await writePageVersion(transaction, { workspaceId, pageId }, state.generation, state.next_sequence, "INITIAL", blocks);
        checkpointCreated = true;
      } else if (Date.now() - latestCheckpoint.createdAt.getTime() >= historyCheckpointIntervalMs && latestCheckpoint.contentHash !== contentHash) {
        await writePageVersion(transaction, { workspaceId, pageId }, state.generation, state.next_sequence, "AUTOMATIC", blocks);
        checkpointCreated = true;
      }
    } finally {
      compactedDocument.destroy();
    }
    await pruneAutomaticVersions(transaction, { workspaceId, pageId }, state.generation);
    if (shouldCompact) {
      await transaction.collaborationDocument.update({
        where: { pageId_workspaceId: { pageId, workspaceId } },
        data: { snapshotState: Uint8Array.from(merged), snapshotSequence: state.next_sequence },
      });
      await transaction.collaborationUpdate.deleteMany({ where: { workspaceId, pageId, sequence: { lte: state.next_sequence } } });
    }
    return shouldCompact || checkpointCreated;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function countCollaborationUpdates({ workspaceId, pageId }: CollaborationDocumentId) {
  return prisma.collaborationUpdate.count({ where: { workspaceId, pageId } });
}
