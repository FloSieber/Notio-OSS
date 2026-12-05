import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/database", () => ({
  prisma: {
    $transaction: vi.fn(),
    commentNotification: {
      deleteMany: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      findFirst: vi.fn(),
    },
  },
}));
vi.mock("@/server/comment-page-access", () => ({ lockCommentPagePermission: vi.fn() }));

import { prisma } from "@/server/database";
import { lockCommentPagePermission } from "@/server/comment-page-access";
import { withWorkspaceContext } from "@/server/workspace-context";
import { listCommentNotifications, markCommentNotificationsRead } from "./comment-notifications";

const context = { workspaceId: "workspace", userId: "recipient", role: "VIEWER" as const };
const timestamp = new Date("2026-12-01T10:00:00Z");

function notification(id: string, pageId: string, deletedAt: Date | null = null) {
  return {
    id, pageId, threadId: "thread", kind: "MENTION", readAt: null, createdAt: timestamp,
    actor: { name: "Sender", image: null },
    comment: { content: "Protected text", deletedAt, page: { title: "Protected title", deletedAt: null } },
  };
}

describe("comment notifications", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => {
      if (typeof callback !== "function") throw new Error("Expected an interactive transaction");
      return callback(prisma);
    });
  });
  afterEach(() => vi.useRealTimers());

  it("only returns notifications for currently readable pages and hides deleted comments", async () => {
    vi.mocked(prisma.commentNotification.findMany).mockResolvedValueOnce([
      { pageId: "allowed-page" }, { pageId: "denied-page" },
    ] as never).mockResolvedValueOnce([
      notification("allowed", "allowed-page"),
      notification("deleted", "allowed-page", timestamp),
    ] as never);
    vi.mocked(lockCommentPagePermission).mockImplementation(async (_transaction, pageId) => pageId === "allowed-page" ? "READ" : null);

    const result = await withWorkspaceContext(context, () => listCommentNotifications());
    expect(result).toMatchObject({
      unreadCount: 1,
      notifications: [{ id: "allowed", pageTitle: "Protected title", preview: "Protected text" }],
    });
    expect(prisma.commentNotification.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: "workspace", recipientUserId: "recipient", pageId: { in: ["allowed-page"] } },
    }));
    expect(prisma.commentNotification.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: "workspace", recipientUserId: "recipient", readAt: { lt: expect.any(Date) } },
    });
  });

  it("cannot mark a different user's notification as read", async () => {
    vi.mocked(prisma.commentNotification.updateMany).mockResolvedValueOnce({ count: 0 });
    vi.mocked(prisma.commentNotification.findFirst).mockResolvedValueOnce(null);
    await expect(withWorkspaceContext(context, () => markCommentNotificationsRead("other"))).resolves.toBe(false);
    expect(prisma.commentNotification.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: "workspace", recipientUserId: "recipient", id: "other", readAt: null },
    }));
    expect(prisma.commentNotification.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "other", workspaceId: "workspace", recipientUserId: "recipient" },
    }));
  });

  it("does not fetch protected content after a membership or page grant is revoked", async () => {
    vi.mocked(prisma.commentNotification.findMany)
      .mockResolvedValueOnce([{ pageId: "revoked-page" }] as never)
      .mockResolvedValueOnce([]);
    vi.mocked(lockCommentPagePermission).mockResolvedValueOnce(null);
    await expect(withWorkspaceContext(context, () => listCommentNotifications()))
      .resolves.toEqual({ notifications: [], unreadCount: 0 });
    expect(prisma.commentNotification.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { workspaceId: "workspace", recipientUserId: "recipient", pageId: { in: [] } },
    }));
  });

  it("prunes only this user's notifications read more than 90 days ago", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
    vi.mocked(prisma.commentNotification.findMany).mockResolvedValue([]);
    await withWorkspaceContext(context, () => listCommentNotifications());
    expect(prisma.commentNotification.deleteMany).toHaveBeenCalledWith({
      where: {
        workspaceId: "workspace",
        recipientUserId: "recipient",
        readAt: { lt: new Date("2026-09-04T10:00:00Z") },
      },
    });
  });
});
