import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/comment-page-access", () => ({ lockCommentPagePermission: vi.fn() }));

import { lockCommentPagePermission } from "@/server/comment-page-access";
import { withWorkspaceContext } from "@/server/workspace-context";
import { prepareCommentEvents } from "./comment-events";

const actor = { workspaceId: "workspace", userId: "actor", role: "EDITOR" as const };
const findMany = vi.fn();
const transaction = { workspaceMembership: { findMany } } as never;

describe("comment notification recipients", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("combines a reply and mention, excludes self, and skips unchanged mentions", async () => {
    findMany.mockResolvedValue([
      { userId: "recipient", role: "VIEWER", user: { name: "Recipient" } },
      { userId: "actor", role: "EDITOR", user: { name: "Actor" } },
    ]);
    vi.mocked(lockCommentPagePermission).mockResolvedValue("READ");
    const result = await withWorkspaceContext(actor, () => prepareCommentEvents(
      transaction, "page", "@Recipient @Actor @Old",
      [
        { userId: "recipient", start: 0, end: 10 },
        { userId: "actor", start: 11, end: 17 },
        { userId: "previous", start: 18, end: 22 },
      ],
      [{ userId: "previous", text: "@Old" }], "recipient",
    ));
    expect(result).toEqual({ kind: "ok", recipients: [{ recipientUserId: "recipient", kind: "MENTION_AND_REPLY" }] });
  });

  it("rejects newly mentioned users without page access but skips an inaccessible reply recipient", async () => {
    findMany.mockResolvedValue([{ userId: "denied", role: "VIEWER", user: { name: "Denied" } }]);
    vi.mocked(lockCommentPagePermission).mockImplementation(async (_transaction, _pageId, userId) =>
      userId === "denied" ? null : "READ",
    );
    const deniedMention = await withWorkspaceContext(actor, () => prepareCommentEvents(
      transaction, "page", "@Denied", [{ userId: "denied", start: 0, end: 7 }], [], null,
    ));
    expect(deniedMention).toEqual({ kind: "invalid-mention" });
    const deniedReply = await withWorkspaceContext(actor, () => prepareCommentEvents(
      transaction, "page", "Reply", [], [], "denied",
    ));
    expect(deniedReply).toEqual({ kind: "ok", recipients: [] });
  });

  it("rejects a forged label for a new mention while preserving unchanged historical labels", async () => {
    findMany.mockResolvedValue([{ userId: "recipient", role: "VIEWER", user: { name: "Recipient" } }]);
    vi.mocked(lockCommentPagePermission).mockResolvedValue("READ");
    const forged = await withWorkspaceContext(actor, () => prepareCommentEvents(
      transaction, "page", "@Someone", [{ userId: "recipient", start: 0, end: 8 }], [], null,
    ));
    expect(forged).toEqual({ kind: "invalid-mention" });
    const preserved = await withWorkspaceContext(actor, () => prepareCommentEvents(
      transaction, "page", "@Former Name", [{ userId: "recipient", start: 0, end: 12 }],
      [{ userId: "recipient", text: "@Former Name" }], null,
    ));
    expect(preserved).toEqual({ kind: "ok", recipients: [] });
  });

  it("does not notify anyone when an existing mention is removed", async () => {
    findMany.mockResolvedValue([]);
    const result = await withWorkspaceContext(actor, () => prepareCommentEvents(
      transaction, "page", "No mention", [], [{ userId: "recipient", text: "@Recipient" }], null,
    ));
    expect(result).toEqual({ kind: "ok", recipients: [] });
  });

  it("does not notify an existing mention when its label is updated", async () => {
    findMany.mockResolvedValue([{ userId: "recipient", role: "VIEWER", user: { name: "New Name" } }]);
    vi.mocked(lockCommentPagePermission).mockResolvedValue("READ");
    const result = await withWorkspaceContext(actor, () => prepareCommentEvents(
      transaction, "page", "@New Name", [{ userId: "recipient", start: 0, end: 9 }],
      [{ userId: "recipient", text: "@Old Name" }], null,
    ));
    expect(result).toEqual({ kind: "ok", recipients: [] });
  });
});
