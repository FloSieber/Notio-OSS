import "server-only";
import { notificationRetentionCutoff } from "@/features/comments/notification-retention";
import { prisma } from "@/server/database";
import { lockCommentPagePermission } from "@/server/comment-page-access";
import { getWorkspaceContext } from "@/server/workspace-context";

export async function listCommentNotifications() {
  const { workspaceId, userId } = getWorkspaceContext();
  await prisma.commentNotification.deleteMany({
    where: { workspaceId, recipientUserId: userId, readAt: { lt: notificationRetentionCutoff(new Date()) } },
  });
  return prisma.$transaction(async (transaction) => {
    const pages = await transaction.commentNotification.findMany({
      where: { workspaceId, recipientUserId: userId },
      select: { pageId: true },
      distinct: ["pageId"],
      orderBy: { pageId: "asc" },
    });
    const allowedPages: string[] = [];
    for (const { pageId } of pages) {
      if (await lockCommentPagePermission(transaction, pageId, userId)) allowedPages.push(pageId);
    }
    const notifications = await transaction.commentNotification.findMany({
      where: { workspaceId, recipientUserId: userId, pageId: { in: allowedPages } },
      select: {
        id: true,
        pageId: true,
        threadId: true,
        kind: true,
        readAt: true,
        createdAt: true,
        actor: { select: { name: true, image: true } },
        comment: {
          select: {
            content: true,
            deletedAt: true,
            page: { select: { title: true, deletedAt: true } },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });

    const visible = [];
    for (const notification of notifications) {
      if (notification.comment.page.deletedAt || notification.comment.deletedAt) continue;
      visible.push({
        id: notification.id,
        pageId: notification.pageId,
        threadId: notification.threadId,
        kind: notification.kind,
        readAt: notification.readAt,
        createdAt: notification.createdAt,
        actor: notification.actor,
        pageTitle: notification.comment.page.title,
        preview: notification.comment.content,
      });
    }
    return { notifications: visible, unreadCount: visible.filter((item) => item.readAt === null).length };
  });
}

export async function markCommentNotificationsRead(id?: string) {
  const { workspaceId, userId } = getWorkspaceContext();
  const result = await prisma.commentNotification.updateMany({
    where: { workspaceId, recipientUserId: userId, ...(id ? { id } : {}), readAt: null },
    data: { readAt: new Date() },
  });
  if (!id || result.count) return true;
  return Boolean(await prisma.commentNotification.findFirst({
    where: { id, workspaceId, recipientUserId: userId },
    select: { id: true },
  }));
}
