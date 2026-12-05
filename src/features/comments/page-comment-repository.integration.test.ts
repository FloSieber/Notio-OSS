import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { lockCommentPagePermission, lockPageGrants } from "@/server/comment-page-access";
import { withWorkspaceContext } from "@/server/workspace-context";

vi.mock("server-only", () => ({}));

const databaseConfigured = Boolean(process.env.DATABASE_URL);
let workspaceId: string;
let ownerId: string;
let editorId: string;
let readerId: string;

describe.skipIf(!databaseConfigured)("PostgreSQL page comments", () => {
  let prisma: typeof import("@/server/database")["prisma"];
  let comments: typeof import("./page-comment-repository");
  let pageId: string;

  function asUser<Result>(userId: string, role: "OWNER" | "EDITOR" | "VIEWER", callback: () => Result) {
    return withWorkspaceContext({ workspaceId, userId, role }, callback);
  }

  async function waitForBlocked(pid: number, query: string, count = 1) {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const rows = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
        SELECT count(*) AS count FROM pg_stat_activity
        WHERE datname = current_database() AND ${pid} = ANY(pg_blocking_pids(pid))
          AND query LIKE ${`%${query}%`}
      `);
      if (Number(rows[0].count) >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out waiting for blocked ${query}`);
  }

  beforeAll(async () => {
    [{ prisma }, comments] = await Promise.all([
      import("@/server/database"),
      import("./page-comment-repository"),
    ]);
  });

  beforeEach(async () => {
    workspaceId = randomUUID();
    ownerId = randomUUID();
    editorId = randomUUID();
    readerId = randomUUID();
    await prisma.user.createMany({
      data: [
        { id: ownerId, name: "Comment owner", email: `${ownerId}@example.invalid` },
        { id: editorId, name: "Comment editor", email: `${editorId}@example.invalid` },
        { id: readerId, name: "Comment reader", email: `${readerId}@example.invalid` },
      ],
    });
    await prisma.workspace.create({ data: { id: workspaceId, name: "Page comment integration" } });
    await prisma.workspaceMembership.createMany({
      data: [
        { workspaceId, userId: ownerId, role: "OWNER" },
        { workspaceId, userId: editorId, role: "EDITOR" },
        { workspaceId, userId: readerId, role: "VIEWER" },
      ],
    });
    await prisma.workspace.update({ where: { id: workspaceId }, data: { ownerUserId: ownerId } });
    pageId = randomUUID();
    await prisma.page.create({ data: { id: pageId, workspaceId, title: "Comment integration page" } });
    await prisma.pageGrant.createMany({
      data: [
        { workspaceId, pageId, userId: editorId, permission: "EDIT" },
        { workspaceId, pageId, userId: readerId, permission: "READ" },
      ],
    });
  });

  afterEach(async () => {
    if (!prisma) return;
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, editorId, readerId] } } });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.$disconnect();
  });

  it("applies direct page sharing, revocation and database record inheritance without sharing child pages", async () => {
    const { replacePageGrants } = await import("@/features/workspaces/page-grants-service");
    const { getWorkspacePage, listWorkspacePages, renamePage } = await import("@/features/pages/page-repository");
    const { searchWorkspace } = await import("@/features/search/search-service");
    const { listCommentMentionCandidates } = await import("./mention-candidates");
    const { listCommentNotifications } = await import("./comment-notifications");
    const { getPagePermission } = await import("@/server/page-access");
    const childId = randomUUID();
    const databasePageId = randomUUID();
    const recordId = randomUUID();
    const databaseId = randomUUID();
    await prisma.page.update({ where: { id: pageId }, data: { title: "Shareprobe normal" } });
    await prisma.page.createMany({ data: [
      { id: childId, workspaceId, parentId: pageId, title: "Shareprobe vertraulich" },
      { id: databasePageId, workspaceId, title: "Shareprobe Datenbank" },
      { id: recordId, workspaceId, title: "Shareprobe Eintrag" },
    ] });
    await prisma.database.create({ data: { id: databaseId, workspaceId, pageId: databasePageId, title: "Shareprobe Datenbank" } });
    await prisma.databaseRecord.create({ data: { workspaceId, databaseId, pageId: recordId, position: 0 } });
    const read = [{ userId: editorId, permission: "READ" }];
    const edit = [{ userId: editorId, permission: "EDIT" }];
    const initial = [{ userId: editorId, permission: "EDIT" }, { userId: readerId, permission: "READ" }];
    await expect(asUser(ownerId, "OWNER", () => replacePageGrants(pageId, read, initial))).resolves.toMatchObject({ kind: "updated" });
    expect(await asUser(editorId, "EDITOR", () => getPagePermission(pageId))).toBe("READ");
    expect(await asUser(editorId, "EDITOR", () => getWorkspacePage(childId))).toBeNull();
    expect(await asUser(editorId, "EDITOR", () => renamePage(pageId, "Änderung"))).toBeNull();
    const visible = await asUser(editorId, "EDITOR", () => listWorkspacePages());
    expect(visible.map((page) => page.id)).toEqual([pageId]);
    const search = await asUser(editorId, "EDITOR", () => searchWorkspace("Shareprobe"));
    expect(search.some((item) => item.id === pageId)).toBe(true);
    expect(search.some((item) => item.id === childId)).toBe(false);
    await expect(asUser(editorId, "EDITOR", () => comments.createPageCommentThread(pageId, "Nicht erlaubt", randomUUID()))).resolves.toEqual({ kind: "forbidden" });
    const mentionText = "@Comment editor";
    await expect(asUser(ownerId, "OWNER", () => comments.createPageCommentThread(
      pageId, mentionText, randomUUID(), [{ userId: editorId, start: 0, end: mentionText.length }],
    ))).resolves.toMatchObject({ kind: "ok" });
    expect((await asUser(editorId, "EDITOR", () => listCommentNotifications())).notifications.some((item) => item.pageId === pageId)).toBe(true);
    await expect(asUser(ownerId, "OWNER", () => replacePageGrants(pageId, edit, read))).resolves.toMatchObject({ kind: "updated" });
    expect(await asUser(editorId, "EDITOR", () => renamePage(pageId, "Shareprobe geändert"))).not.toBeNull();
    await expect(asUser(ownerId, "OWNER", () => replacePageGrants(pageId, [], read))).resolves.toEqual({ kind: "conflict" });
    expect(await asUser(editorId, "EDITOR", () => getPagePermission(pageId))).toBe("EDIT");
    await expect(asUser(ownerId, "OWNER", () => replacePageGrants(pageId, [], edit))).resolves.toMatchObject({ kind: "updated" });
    expect(await asUser(editorId, "EDITOR", () => getWorkspacePage(pageId))).toBeNull();
    expect((await asUser(editorId, "EDITOR", () => listWorkspacePages())).some((page) => page.id === pageId)).toBe(false);
    expect((await asUser(editorId, "EDITOR", () => searchWorkspace("Shareprobe"))).some((item) => item.id === pageId)).toBe(false);
    await expect(asUser(editorId, "EDITOR", () => comments.listPageCommentThreads(pageId, false))).resolves.toEqual({ kind: "not-found" });
    await expect(asUser(editorId, "EDITOR", () => listCommentMentionCandidates(pageId, ""))).resolves.toEqual({ kind: "not-found" });
    expect((await asUser(editorId, "EDITOR", () => listCommentNotifications())).notifications.some((item) => item.pageId === pageId)).toBe(false);
    const candidates = await asUser(ownerId, "OWNER", () => listCommentMentionCandidates(pageId, "Comment editor"));
    expect(candidates.kind === "ok" && candidates.candidates.some((candidate) => candidate.id === editorId)).toBe(false);
    await expect(asUser(ownerId, "OWNER", () => replacePageGrants(databasePageId, read, []))).resolves.toMatchObject({ kind: "updated" });
    expect(await asUser(editorId, "EDITOR", () => getPagePermission(databasePageId))).toBe("READ");
    expect(await asUser(editorId, "EDITOR", () => getPagePermission(recordId))).toBe("READ");
    await expect(asUser(ownerId, "OWNER", () => replacePageGrants(databasePageId, [], read))).resolves.toMatchObject({ kind: "updated" });
    expect(await asUser(editorId, "EDITOR", () => getPagePermission(recordId))).toBeNull();
  });

  it("persists threads and replies, enforces ownership and read-only access, and deduplicates retries", async () => {
    const rootKey = randomUUID();
    const rootResults = await Promise.all([
      asUser(ownerId, "OWNER", () => comments.createPageCommentThread(pageId, "Root comment", rootKey)),
      asUser(ownerId, "OWNER", () => comments.createPageCommentThread(pageId, "Root comment", rootKey)),
    ]);
    const created = rootResults.find((result) => result.kind === "ok" && !result.idempotent);
    const retried = rootResults.find((result) => result.kind === "ok" && result.idempotent);
    expect(created?.kind).toBe("ok");
    expect(retried?.kind).toBe("ok");
    if (created?.kind !== "ok" || retried?.kind !== "ok") throw new Error("Expected one thread creation and one deduplicated retry.");
    const threadId = created.thread.id;
    const rootCommentId = created.thread.comments[0].id;

    expect(retried).toMatchObject({ kind: "ok", idempotent: true, thread: { id: threadId } });
    await expect(prisma.pageCommentThread.count({ where: { pageId } })).resolves.toBe(1);

    await expect(asUser(ownerId, "OWNER", () =>
      comments.createPageCommentThread(pageId, "Different content", rootKey),
    )).resolves.toEqual({ kind: "idempotency-conflict" });

    const readerThreads = await asUser(readerId, "VIEWER", () => comments.listPageCommentThreads(pageId, false));
    expect(readerThreads).toMatchObject({ kind: "ok", threads: [{ id: threadId }] });
    await expect(asUser(readerId, "VIEWER", () =>
      comments.createPageCommentReply(pageId, threadId, rootCommentId, "Read-only", randomUUID()),
    )).resolves.toEqual({ kind: "forbidden" });

    const replyKey = randomUUID();
    const reply = await asUser(editorId, "EDITOR", () =>
      comments.createPageCommentReply(pageId, threadId, rootCommentId, "Editor reply", replyKey),
    );
    expect(reply.kind).toBe("ok");
    if (reply.kind !== "ok") throw new Error("Expected the editor reply to be created.");
    if (reply.kind === "ok") expect(reply.comment.author?.id).toBe(editorId);
    await expect(asUser(editorId, "EDITOR", () =>
      comments.createPageCommentReply(pageId, threadId, rootCommentId, "Editor reply", replyKey),
    )).resolves.toMatchObject({ kind: "ok", idempotent: true, comment: { id: reply.comment.id } });

    await expect(asUser(editorId, "EDITOR", () =>
      comments.editPageComment(pageId, rootCommentId, "Not the author", 0),
    )).resolves.toEqual({ kind: "forbidden" });

    const edited = await asUser(editorId, "EDITOR", () =>
      comments.editPageComment(pageId, reply.comment.id, "Updated reply", 0),
    );
    expect(edited).toMatchObject({ kind: "ok", comment: { content: "Updated reply", revision: 1 } });
    await expect(asUser(editorId, "EDITOR", () =>
      comments.editPageComment(pageId, reply.comment.id, "Stale edit", 0),
    )).resolves.toEqual({ kind: "conflict", revision: 1 });
    const concurrentEdits = await Promise.all([
      asUser(editorId, "EDITOR", () => comments.editPageComment(pageId, reply.comment.id, "Concurrent A", 1)),
      asUser(editorId, "EDITOR", () => comments.editPageComment(pageId, reply.comment.id, "Concurrent B", 1)),
    ]);
    expect(concurrentEdits.filter((result) => result.kind === "ok")).toHaveLength(1);
    expect(concurrentEdits.filter((result) => result.kind === "conflict")).toHaveLength(1);
  });

  it("creates deduplicated mention and reply notifications and hides them after access is revoked", async () => {
    const notifications = await import("./comment-notifications");
    const key = randomUUID();
    const mention = { userId: readerId, start: 0, end: 15 };
    const attempts = await Promise.all([
      asUser(ownerId, "OWNER", () =>
        comments.createPageCommentThread(pageId, "@Comment reader hello", key, [mention])),
      asUser(ownerId, "OWNER", () =>
        comments.createPageCommentThread(pageId, "@Comment reader hello", key, [mention])),
    ]);
    const created = attempts.find((result) => result.kind === "ok" && !result.idempotent);
    expect(attempts.filter((result) => result.kind === "ok" && result.idempotent)).toHaveLength(1);
    if (created?.kind !== "ok") throw new Error("Expected a thread with a mention.");
    const rootId = created.thread.comments[0].id;
    await expect(asUser(ownerId, "OWNER", () =>
      comments.createPageCommentThread(pageId, "@Comment reader hello", key, [mention]),
    )).resolves.toMatchObject({ kind: "ok", idempotent: true });
    expect(await prisma.commentNotification.count({ where: { workspaceId, pageId, recipientUserId: readerId } })).toBe(1);

    const reply = await asUser(editorId, "EDITOR", () =>
      comments.createPageCommentReply(pageId, created.thread.id, rootId, "@Comment owner reply", randomUUID(), [
        { userId: ownerId, start: 0, end: 14 },
      ]),
    );
    if (reply.kind !== "ok") throw new Error("Expected a reply.");
    await expect(prisma.commentNotification.findMany({ where: { workspaceId, pageId, recipientUserId: ownerId } }))
      .resolves.toMatchObject([{ kind: "MENTION_AND_REPLY", commentId: reply.comment.id }]);

    await expect(asUser(ownerId, "OWNER", () =>
      comments.editPageComment(pageId, rootId, "@Comment reader @Comment editor", 0, [
        mention,
        { userId: editorId, start: 16, end: 31 },
      ]),
    )).resolves.toMatchObject({ kind: "ok", comment: { revision: 1 } });
    expect(await prisma.commentNotification.count({ where: { workspaceId, pageId, recipientUserId: readerId } })).toBe(1);
    expect(await prisma.commentNotification.count({ where: { workspaceId, pageId, recipientUserId: editorId } })).toBe(1);
    const readerNotification = await prisma.commentNotification.findFirstOrThrow({
      where: { workspaceId, pageId, recipientUserId: readerId },
    });
    await expect(asUser(editorId, "EDITOR", () => notifications.markCommentNotificationsRead(readerNotification.id)))
      .resolves.toBe(false);
    await expect(asUser(readerId, "VIEWER", () => notifications.markCommentNotificationsRead(readerNotification.id)))
      .resolves.toBe(true);
    const beforeRevoke = await asUser(readerId, "VIEWER", () => notifications.listCommentNotifications());
    expect(beforeRevoke.notifications).toHaveLength(1);
    await prisma.pageGrant.deleteMany({ where: { workspaceId, pageId, userId: readerId } });
    const afterRevoke = await asUser(readerId, "VIEWER", () => notifications.listCommentNotifications());
    expect(afterRevoke.notifications).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: readerNotification.id }),
    ]));
    await expect(asUser(ownerId, "OWNER", () =>
      comments.createPageCommentThread(pageId, "@Comment reader", randomUUID(), [mention]),
    )).resolves.toEqual({ kind: "invalid-mention" });
  });

  it("orders grant revocation before concurrent mentions and notification reads", async () => {
    const notifications = await import("./comment-notifications");
    const mention = { userId: readerId, start: 0, end: 15 };
    const created = await asUser(ownerId, "OWNER", () =>
      comments.createPageCommentThread(pageId, "@Comment reader", randomUUID(), [mention]),
    );
    if (created.kind !== "ok") throw new Error("Expected an initial notification.");
    const editorRoot = await asUser(editorId, "EDITOR", () =>
      comments.createPageCommentThread(pageId, "Editor comment", randomUUID()),
    );
    if (editorRoot.kind !== "ok") throw new Error("Expected an editor comment.");

    const ready = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const revoke = prisma.$transaction(async (transaction) => {
      const [backend] = await transaction.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await lockPageGrants(transaction, workspaceId, [pageId], true);
      await transaction.pageGrant.deleteMany({ where: { workspaceId, pageId, userId: { in: [readerId, editorId] } } });
      ready.resolve(backend.pid);
      await release.promise;
    }, { timeout: 30000 });
    try {
      const pid = await ready.promise;
      const key = randomUUID();
      const create = asUser(ownerId, "OWNER", () =>
        comments.createPageCommentThread(pageId, "@Comment reader", key, [mention]),
      );
      const read = asUser(readerId, "VIEWER", () => notifications.listCommentNotifications());
      const reply = asUser(editorId, "EDITOR", () =>
        comments.createPageCommentReply(pageId, created.thread.id, created.thread.comments[0].id, "Reply", randomUUID()),
      );
      const ownerReply = asUser(ownerId, "OWNER", () =>
        comments.createPageCommentReply(pageId, editorRoot.thread.id, editorRoot.thread.comments[0].id, "Reply", randomUUID()),
      );
      await waitForBlocked(pid, "pg_advisory_xact_lock_shared", 4);
      release.resolve();
      await revoke;
      await expect(create).resolves.toEqual({ kind: "invalid-mention" });
      await expect(read).resolves.toEqual({ notifications: [], unreadCount: 0 });
      await expect(reply).resolves.toEqual({ kind: "not-found" });
      await expect(ownerReply).resolves.toMatchObject({ kind: "ok" });
      await expect(asUser(ownerId, "OWNER", () =>
        comments.createPageCommentThread(pageId, "@Comment reader", key, [mention]),
      )).resolves.toEqual({ kind: "invalid-mention" });
      expect(await prisma.commentNotification.count({ where: { pageId, recipientUserId: readerId } })).toBe(1);
      expect(await prisma.commentNotification.count({ where: { pageId, recipientUserId: editorId } })).toBe(0);
    } finally {
      release.resolve();
      await revoke;
    }
  }, 30000);

  it("makes the actual grant replacement wait for an authorized transaction", async () => {
    const { replacePageGrants } = await import("@/features/workspaces/page-grants-service");
    const ready = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const reader = prisma.$transaction(async (transaction) => {
      const [backend] = await transaction.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      const permission = await asUser(readerId, "VIEWER", () => lockCommentPagePermission(transaction, pageId, readerId));
      expect(permission).toBe("READ");
      ready.resolve(backend.pid);
      await release.promise;
    }, { timeout: 30000 });
    try {
      const pid = await ready.promise;
      const revoke = asUser(ownerId, "OWNER", () =>
        replacePageGrants(pageId, [{ userId: editorId, permission: "EDIT" }]),
      );
      await waitForBlocked(pid, "pg_advisory_xact_lock(");
      release.resolve();
      await reader;
      await expect(revoke).resolves.toEqual({ kind: "updated", count: 1 });
      await expect(asUser(readerId, "VIEWER", () => comments.listPageCommentThreads(pageId, true)))
        .resolves.toEqual({ kind: "not-found" });
    } finally {
      release.resolve();
      await reader;
    }
  }, 30000);

  it("synchronizes inherited database-page grants with their actual revocation", async () => {
    const { replacePageGrants } = await import("@/features/workspaces/page-grants-service");
    const notifications = await import("./comment-notifications");
    const containerId = randomUUID();
    const databaseId = randomUUID();
    const recordPageId = randomUUID();
    await prisma.page.createMany({ data: [
      { id: containerId, workspaceId, title: "Container" },
      { id: recordPageId, workspaceId, title: "Record" },
    ] });
    await prisma.database.create({ data: { id: databaseId, workspaceId, pageId: containerId, title: "Database" } });
    await prisma.databaseRecord.create({ data: { workspaceId, databaseId, pageId: recordPageId } });
    await prisma.pageGrant.create({ data: { workspaceId, pageId: containerId, userId: readerId, permission: "READ" } });
    const mention = { userId: readerId, start: 0, end: 15 };
    const created = await asUser(ownerId, "OWNER", () =>
      comments.createPageCommentThread(recordPageId, "@Comment reader", randomUUID(), [mention]),
    );
    if (created.kind !== "ok") throw new Error("Expected an inherited-page notification.");
    const ready = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const reader = prisma.$transaction(async (transaction) => {
      const [backend] = await transaction.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      expect(await asUser(readerId, "VIEWER", () =>
        lockCommentPagePermission(transaction, recordPageId, readerId),
      )).toBe("READ");
      ready.resolve(backend.pid);
      await release.promise;
    }, { timeout: 30000 });
    try {
      const pid = await ready.promise;
      const revoke = asUser(ownerId, "OWNER", () => replacePageGrants(containerId, []));
      await waitForBlocked(pid, "pg_advisory_xact_lock(");
      release.resolve();
      await reader;
      await expect(revoke).resolves.toEqual({ kind: "updated", count: 0 });
      const result = await asUser(readerId, "VIEWER", () => notifications.listCommentNotifications());
      expect(result.notifications.some((item) => item.pageId === recordPageId)).toBe(false);
      await expect(asUser(ownerId, "OWNER", () =>
        comments.createPageCommentThread(recordPageId, "@Comment reader", randomUUID(), [mention]),
      )).resolves.toEqual({ kind: "invalid-mention" });
    } finally {
      release.resolve();
      await reader;
    }
  }, 30000);

  it("orders membership removal before concurrent notification creation and reads", async () => {
    const notifications = await import("./comment-notifications");
    const mention = { userId: readerId, start: 0, end: 15 };
    const initial = await asUser(ownerId, "OWNER", () =>
      comments.createPageCommentThread(pageId, "@Comment reader", randomUUID(), [mention]),
    );
    if (initial.kind !== "ok") throw new Error("Expected an initial notification.");
    const ready = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const removal = prisma.$transaction(async (transaction) => {
      const [backend] = await transaction.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await transaction.workspaceMembership.deleteMany({ where: { workspaceId, userId: readerId } });
      ready.resolve(backend.pid);
      await release.promise;
    }, { timeout: 30000 });
    try {
      const pid = await ready.promise;
      const create = asUser(ownerId, "OWNER", () =>
        comments.createPageCommentThread(pageId, "@Comment reader", randomUUID(), [mention]),
      );
      const read = asUser(readerId, "VIEWER", () => notifications.listCommentNotifications());
      await waitForBlocked(pid, "FOR SHARE", 2);
      release.resolve();
      await removal;
      await expect(create).resolves.toEqual({ kind: "invalid-mention" });
      await expect(read).resolves.toEqual({ notifications: [], unreadCount: 0 });
      expect(await prisma.commentNotification.count({ where: { pageId, recipientUserId: readerId } })).toBe(0);
    } finally {
      release.resolve();
      await removal;
      await prisma.workspaceMembership.upsert({
        where: { workspaceId_userId: { workspaceId, userId: readerId } },
        create: { workspaceId, userId: readerId, role: "VIEWER" },
        update: {},
      });
    }
  }, 30000);

  it("makes the actual membership removal wait for an authorized transaction", async () => {
    const { removeWorkspaceMember } = await import("@/features/workspaces/workspace-service");
    const membership = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId, userId: readerId } },
      select: { id: true },
    });
    const ready = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const reader = prisma.$transaction(async (transaction) => {
      const [backend] = await transaction.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      expect(await asUser(readerId, "VIEWER", () =>
        lockCommentPagePermission(transaction, pageId, readerId),
      )).toBe("READ");
      ready.resolve(backend.pid);
      await release.promise;
    }, { timeout: 30000 });
    try {
      const pid = await ready.promise;
      const remove = asUser(ownerId, "OWNER", () => removeWorkspaceMember(membership.id));
      await waitForBlocked(pid, "workspace_memberships");
      release.resolve();
      await reader;
      await expect(remove).resolves.toEqual({ kind: "removed" });
      await expect(asUser(readerId, "VIEWER", () => comments.listPageCommentThreads(pageId, true)))
        .resolves.toEqual({ kind: "not-found" });
    } finally {
      release.resolve();
      await reader;
      await prisma.workspaceMembership.upsert({
        where: { workspaceId_userId: { workspaceId, userId: readerId } },
        create: { workspaceId, userId: readerId, role: "VIEWER" },
        update: {},
      });
    }
  }, 30000);

  it("resolves and reopens threads, redacts deleted comments, and denies revoked or deleted pages", async () => {
    const root = await asUser(ownerId, "OWNER", () =>
      comments.createPageCommentThread(pageId, "Resolve me", randomUUID()),
    );
    expect(root.kind).toBe("ok");
    if (root.kind !== "ok") throw new Error("Expected a comment thread.");
    const threadId = root.thread.id;
    const commentId = root.thread.comments[0].id;

    const other = await asUser(ownerId, "OWNER", () =>
      comments.createPageCommentThread(pageId, "Keep open", randomUUID()),
    );
    expect(other.kind).toBe("ok");
    if (other.kind !== "ok") throw new Error("Expected an open comment thread.");

    const resolved = await asUser(editorId, "EDITOR", () =>
      comments.setPageCommentThreadResolved(pageId, threadId, true, 0),
    );
    expect(resolved).toMatchObject({ kind: "ok", thread: { revision: 1 } });
    const openThreads = await asUser(ownerId, "OWNER", () => comments.listPageCommentThreads(pageId, false));
    expect(openThreads.kind).toBe("ok");
    if (openThreads.kind !== "ok") throw new Error("Expected open comment threads.");
    expect(openThreads.threads).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: threadId })]));
    expect(openThreads.threads).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: other.thread.id, resolvedAt: null }),
    ]));
    const allThreads = await asUser(ownerId, "OWNER", () => comments.listPageCommentThreads(pageId, true));
    expect(allThreads.kind).toBe("ok");
    if (allThreads.kind !== "ok") throw new Error("Expected all comment threads.");
    expect(allThreads.threads).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: threadId, resolvedAt: expect.any(Date) }),
      expect.objectContaining({ id: other.thread.id, resolvedAt: null }),
    ]));
    await expect(asUser(ownerId, "OWNER", () =>
      comments.setPageCommentThreadResolved(pageId, threadId, true, 0),
    )).resolves.toMatchObject({ kind: "ok", idempotent: true, thread: { revision: 1 } });

    const reopened = await asUser(ownerId, "OWNER", () =>
      comments.setPageCommentThreadResolved(pageId, threadId, false, 1),
    );
    expect(reopened).toMatchObject({ kind: "ok", idempotent: false, thread: { resolvedAt: null, revision: 2 } });
    const reopenedThreads = await asUser(ownerId, "OWNER", () => comments.listPageCommentThreads(pageId, false));
    expect(reopenedThreads.kind).toBe("ok");
    if (reopenedThreads.kind !== "ok") throw new Error("Expected reopened comment threads.");
    expect(reopenedThreads.threads).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: threadId, resolvedAt: null }),
      expect.objectContaining({ id: other.thread.id, resolvedAt: null }),
    ]));

    const deleted = await asUser(ownerId, "OWNER", () => comments.deletePageComment(pageId, commentId, 0));
    expect(deleted).toMatchObject({ kind: "ok", comment: { content: null, revision: 1, deletedAt: expect.any(Date) } });
    await expect(asUser(ownerId, "OWNER", () => comments.editPageComment(pageId, commentId, "Restore", 1)))
      .resolves.toEqual({ kind: "not-found" });
    await expect(prisma.pageComment.findUnique({ where: { id: commentId } }))
      .resolves.toMatchObject({ content: null, deletedAt: expect.any(Date) });

    await prisma.pageGrant.deleteMany({ where: { workspaceId, pageId, userId: readerId } });
    await expect(asUser(readerId, "VIEWER", () => comments.listPageCommentThreads(pageId, true)))
      .resolves.toEqual({ kind: "not-found" });

    await prisma.page.update({ where: { id: pageId }, data: { deletedAt: new Date() } });
    await expect(asUser(ownerId, "OWNER", () => comments.listPageCommentThreads(pageId, true)))
      .resolves.toEqual({ kind: "not-found" });
    await expect(asUser(ownerId, "OWNER", () =>
      comments.createPageCommentThread(pageId, "No deleted page comments", randomUUID()),
    )).resolves.toEqual({ kind: "not-found" });
  });
});
