import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { prepareCommentEvents, saveCommentEvents } from "@/features/comments/comment-events";
import type { CommentMention } from "@/features/comments/mention-validation";
import { prisma } from "@/server/database";
import { lockCommentPagePermission } from "@/server/comment-page-access";
import { getPagePermission } from "@/server/page-access";
import { getWorkspaceContext } from "@/server/workspace-context";

const commentInclude = {
  author: { select: { id: true, name: true, image: true } },
  mentions: { select: { userId: true, start: true, end: true }, orderBy: { start: "asc" } },
} satisfies Prisma.PageCommentInclude;

const threadInclude = {
  comments: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: commentInclude,
  },
  resolvedBy: { select: { id: true, name: true, image: true } },
} satisfies Prisma.PageCommentThreadInclude;

export type CommentFailure =
  | { kind: "not-found" }
  | { kind: "forbidden" }
  | { kind: "conflict"; revision: number }
  | { kind: "idempotency-conflict" }
  | { kind: "thread-resolved" }
  | { kind: "invalid-mention" };

type CommentAccess = "allowed" | "not-found" | "forbidden";

async function checkCommentAccess(pageId: string, write = false): Promise<CommentAccess> {
  const permission = await getPagePermission(pageId);
  if (!permission) return "not-found";
  if (write && permission !== "EDIT") return "forbidden";
  return "allowed";
}

async function checkLockedCommentAccess(transaction: Prisma.TransactionClient, pageId: string, write = false): Promise<CommentAccess> {
  const { userId } = getWorkspaceContext();
  const permission = await lockCommentPagePermission(transaction, pageId, userId);
  if (!permission) return "not-found";
  if (write && permission !== "EDIT") return "forbidden";
  return "allowed";
}

function isUniqueConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function findExistingComment(database: Prisma.TransactionClient, workspaceId: string, userId: string, idempotencyKey: string) {
  return database.pageComment.findUnique({
    where: { workspaceId_authorUserId_idempotencyKey: { workspaceId, authorUserId: userId, idempotencyKey } },
    include: { ...commentInclude, thread: { include: threadInclude } },
  });
}

function matchesExistingComment(
  existing: NonNullable<Awaited<ReturnType<typeof findExistingComment>>>,
  expected: { pageId: string; threadId?: string; parentCommentId: string | null; content: string; mentions: CommentMention[] },
) {
  return existing.pageId === expected.pageId &&
    (expected.threadId === undefined || existing.threadId === expected.threadId) &&
    existing.parentCommentId === expected.parentCommentId &&
    existing.content === expected.content &&
    existing.mentions.length === expected.mentions.length &&
    existing.mentions.every((mention, index) =>
      mention.userId === expected.mentions[index].userId &&
      mention.start === expected.mentions[index].start &&
      mention.end === expected.mentions[index].end) &&
    existing.deletedAt === null;
}

export async function listPageCommentThreads(pageId: string, includeResolved: boolean) {
  const { workspaceId } = getWorkspaceContext();
  return prisma.$transaction(async (transaction) => {
    const access = await checkLockedCommentAccess(transaction, pageId);
    if (access !== "allowed") return { kind: access } as const;
    const threads = await transaction.pageCommentThread.findMany({
      where: {
        workspaceId,
        pageId,
        page: { is: { deletedAt: null } },
        ...(includeResolved ? {} : { resolvedAt: null }),
      },
      include: threadInclude,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    });
    return { kind: "ok", threads } as const;
  });
}

export async function createPageCommentThread(pageId: string, content: string, idempotencyKey: string, mentions: CommentMention[] = []) {
  const access = await checkCommentAccess(pageId, true);
  if (access !== "allowed") return { kind: access } as const;

  const { workspaceId, userId } = getWorkspaceContext();
  try {
    const thread = await prisma.$transaction(async (transaction) => {
      const lockedAccess = await checkLockedCommentAccess(transaction, pageId, true);
      if (lockedAccess !== "allowed") return { kind: lockedAccess } as const;
      const existing = await findExistingComment(transaction, workspaceId, userId, idempotencyKey);
      if (existing) {
        if (!matchesExistingComment(existing, { pageId, parentCommentId: null, content, mentions })) {
          return { kind: "idempotency-conflict" } as const;
        }
        return { kind: "ok", thread: existing.thread, idempotent: true } as const;
      }
      const page = await transaction.page.findFirst({
        where: { id: pageId, workspaceId, deletedAt: null },
        select: { id: true },
      });
      if (!page) return { kind: "not-found" } as const;
      const events = await prepareCommentEvents(transaction, pageId, content, mentions, [], null);
      if (events.kind !== "ok") return events;

      const createdThread = await transaction.pageCommentThread.create({
        data: { workspaceId, pageId },
        select: { id: true },
      });
      const comment = await transaction.pageComment.create({
        data: {
          workspaceId,
          pageId,
          threadId: createdThread.id,
          authorUserId: userId,
          idempotencyKey,
          content,
        },
      });
      await saveCommentEvents(transaction, comment, mentions, events.recipients);
      const thread = await transaction.pageCommentThread.findUniqueOrThrow({
        where: { id: createdThread.id },
        include: threadInclude,
      });
      return { kind: "ok", thread, idempotent: false } as const;
    });

    return thread;
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    return prisma.$transaction(async (transaction) => {
      const lockedAccess = await checkLockedCommentAccess(transaction, pageId, true);
      if (lockedAccess !== "allowed") return { kind: lockedAccess } as const;
      const concurrent = await findExistingComment(transaction, workspaceId, userId, idempotencyKey);
      if (!concurrent) throw error;
      if (!matchesExistingComment(concurrent, { pageId, parentCommentId: null, content, mentions })) {
        return { kind: "idempotency-conflict" } as const;
      }
      return { kind: "ok", thread: concurrent.thread, idempotent: true } as const;
    });
  }
}

export async function createPageCommentReply(
  pageId: string,
  threadId: string,
  parentCommentId: string,
  content: string,
  idempotencyKey: string,
  mentions: CommentMention[] = [],
) {
  const access = await checkCommentAccess(pageId, true);
  if (access !== "allowed") return { kind: access } as const;

  const { workspaceId, userId } = getWorkspaceContext();
  try {
    const result = await prisma.$transaction(async (transaction) => {
      const lockedAccess = await checkLockedCommentAccess(transaction, pageId, true);
      if (lockedAccess !== "allowed") return { kind: lockedAccess } as const;
      const existing = await findExistingComment(transaction, workspaceId, userId, idempotencyKey);
      if (existing) {
        if (!matchesExistingComment(existing, { pageId, threadId, parentCommentId, content, mentions })) {
          return { kind: "idempotency-conflict" } as const;
        }
        return { kind: "ok", comment: existing, idempotent: true } as const;
      }
      const thread = await transaction.pageCommentThread.findFirst({
        where: { id: threadId, pageId, workspaceId, page: { is: { deletedAt: null } } },
        select: { id: true, resolvedAt: true },
      });
      if (!thread) return { kind: "not-found" } as const;
      if (thread.resolvedAt) return { kind: "thread-resolved" } as const;

      const parent = await transaction.pageComment.findFirst({
        where: { id: parentCommentId, threadId, pageId, workspaceId },
        select: { id: true, authorUserId: true },
      });
      if (!parent) return { kind: "not-found" } as const;
      const events = await prepareCommentEvents(transaction, pageId, content, mentions, [], parent.authorUserId);
      if (events.kind !== "ok") return events;

      const comment = await transaction.pageComment.create({
        data: { workspaceId, pageId, threadId, parentCommentId, authorUserId: userId, idempotencyKey, content },
      });
      await saveCommentEvents(transaction, comment, mentions, events.recipients);
      return { kind: "ok", comment: await transaction.pageComment.findUniqueOrThrow({ where: { id: comment.id }, include: commentInclude }), idempotent: false } as const;
    });
    return result;
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    return prisma.$transaction(async (transaction) => {
      const lockedAccess = await checkLockedCommentAccess(transaction, pageId, true);
      if (lockedAccess !== "allowed") return { kind: lockedAccess } as const;
      const concurrent = await findExistingComment(transaction, workspaceId, userId, idempotencyKey);
      if (!concurrent) throw error;
      if (!matchesExistingComment(concurrent, { pageId, threadId, parentCommentId, content, mentions })) {
        return { kind: "idempotency-conflict" } as const;
      }
      return { kind: "ok", comment: concurrent, idempotent: true } as const;
    });
  }
}

export async function editPageComment(pageId: string, commentId: string, content: string, expectedRevision: number, mentions: CommentMention[] = []) {
  const access = await checkCommentAccess(pageId, true);
  if (access !== "allowed") return { kind: access } as const;

  const { workspaceId, userId } = getWorkspaceContext();
  return prisma.$transaction(async (transaction) => {
    const lockedAccess = await checkLockedCommentAccess(transaction, pageId, true);
    if (lockedAccess !== "allowed") return { kind: lockedAccess } as const;
    const existing = await transaction.pageComment.findFirst({
      where: { id: commentId, pageId, workspaceId, deletedAt: null },
      select: { authorUserId: true, content: true, revision: true, mentions: { select: { userId: true, start: true, end: true } } },
    });
    if (!existing) return { kind: "not-found" } as const;
    if (existing.authorUserId !== userId) return { kind: "forbidden" } as const;
    if (existing.revision !== expectedRevision) return { kind: "conflict", revision: existing.revision } as const;
    const events = await prepareCommentEvents(transaction, pageId, content, mentions, existing.mentions.map((mention) => ({
      userId: mention.userId,
      text: existing.content?.slice(mention.start, mention.end) ?? "",
    })), null);
    if (events.kind !== "ok") return events;
    const update = await transaction.pageComment.updateMany({
      where: { id: commentId, pageId, workspaceId, authorUserId: userId, deletedAt: null, revision: expectedRevision },
      data: { content, editedAt: new Date(), revision: { increment: 1 } },
    });
    if (update.count === 0) {
      const current = await transaction.pageComment.findFirst({
        where: { id: commentId, pageId, workspaceId, deletedAt: null },
        select: { revision: true },
      });
      if (!current) return { kind: "not-found" } as const;
      return { kind: "conflict", revision: current.revision } as const;
    }
    const updated = await transaction.pageComment.findUniqueOrThrow({ where: { id: commentId } });
    await saveCommentEvents(transaction, updated, mentions, events.recipients);
    const comment = await transaction.pageComment.findUniqueOrThrow({ where: { id: commentId }, include: commentInclude });
    return { kind: "ok", comment } as const;
  });
}

export async function deletePageComment(pageId: string, commentId: string, expectedRevision: number) {
  const access = await checkCommentAccess(pageId, true);
  if (access !== "allowed") return { kind: access } as const;

  const { workspaceId, userId } = getWorkspaceContext();
  return prisma.$transaction(async (transaction) => {
    const lockedAccess = await checkLockedCommentAccess(transaction, pageId, true);
    if (lockedAccess !== "allowed") return { kind: lockedAccess } as const;
    const existing = await transaction.pageComment.findFirst({
      where: { id: commentId, pageId, workspaceId, deletedAt: null },
      select: { authorUserId: true },
    });
    if (!existing) return { kind: "not-found" } as const;
    if (existing.authorUserId !== userId) return { kind: "forbidden" } as const;
    const update = await transaction.pageComment.updateMany({
      where: { id: commentId, pageId, workspaceId, authorUserId: userId, deletedAt: null, revision: expectedRevision },
      data: { content: null, deletedAt: new Date(), revision: { increment: 1 } },
    });
    if (update.count === 0) {
      const current = await transaction.pageComment.findFirst({
        where: { id: commentId, pageId, workspaceId, deletedAt: null },
        select: { revision: true },
      });
      if (!current) return { kind: "not-found" } as const;
      return { kind: "conflict", revision: current.revision } as const;
    }
    await transaction.commentMention.deleteMany({ where: { commentId } });
    const comment = await transaction.pageComment.findUniqueOrThrow({ where: { id: commentId }, include: commentInclude });
    return { kind: "ok", comment } as const;
  });
}

export async function setPageCommentThreadResolved(
  pageId: string,
  threadId: string,
  resolved: boolean,
  expectedRevision: number,
) {
  const access = await checkCommentAccess(pageId, true);
  if (access !== "allowed") return { kind: access } as const;

  const { workspaceId, userId } = getWorkspaceContext();
  return prisma.$transaction(async (transaction) => {
    const lockedAccess = await checkLockedCommentAccess(transaction, pageId, true);
    if (lockedAccess !== "allowed") return { kind: lockedAccess } as const;
    const where = { id: threadId, pageId, workspaceId, page: { is: { deletedAt: null } } };
    const existing = await transaction.pageCommentThread.findFirst({
      where,
      select: { resolvedAt: true, revision: true },
    });
    if (!existing) return { kind: "not-found" } as const;
    const isResolved = existing.resolvedAt !== null;
    if (existing.revision !== expectedRevision) {
      if (isResolved === resolved) {
        const thread = await transaction.pageCommentThread.findUniqueOrThrow({ where: { id: threadId }, include: threadInclude });
        return { kind: "ok", thread, idempotent: true } as const;
      }
      return { kind: "conflict", revision: existing.revision } as const;
    }
    if (isResolved === resolved) {
      const thread = await transaction.pageCommentThread.findUniqueOrThrow({ where: { id: threadId }, include: threadInclude });
      return { kind: "ok", thread, idempotent: true } as const;
    }

    const updated = await transaction.pageCommentThread.updateMany({
      where: { ...where, revision: expectedRevision },
      data: {
        resolvedAt: resolved ? new Date() : null,
        resolvedByUserId: resolved ? userId : null,
        revision: { increment: 1 },
      },
    });
    if (updated.count === 0) {
      const current = await transaction.pageCommentThread.findFirst({ where, select: { revision: true } });
      if (!current) return { kind: "not-found" } as const;
      return { kind: "conflict", revision: current.revision } as const;
    }

    const thread = await transaction.pageCommentThread.findUniqueOrThrow({ where: { id: threadId }, include: threadInclude });
    return { kind: "ok", thread, idempotent: false } as const;
  });
}
