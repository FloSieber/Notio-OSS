import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/database", () => ({
  prisma: { workspaceMembership: { findMany: vi.fn() } },
}));
vi.mock("@/server/page-access", () => ({ getPagePermission: vi.fn() }));

import { prisma } from "@/server/database";
import { getPagePermission } from "@/server/page-access";
import { getWorkspaceContext, withWorkspaceContext } from "@/server/workspace-context";
import { listCommentMentionCandidates } from "./mention-candidates";

const requester = { workspaceId: "workspace", userId: "requester", role: "EDITOR" as const };

describe("comment mention candidates", () => {
  it("does not list workspace members when the requester cannot read the page", async () => {
    vi.mocked(getPagePermission).mockResolvedValueOnce(null);
    const result = await withWorkspaceContext(requester, () => listCommentMentionCandidates("page", ""));
    expect(result).toEqual({ kind: "not-found" });
    expect(prisma.workspaceMembership.findMany).not.toHaveBeenCalled();
  });

  it("only returns active workspace members with page access", async () => {
    vi.mocked(prisma.workspaceMembership.findMany).mockResolvedValueOnce([
      { userId: "reader", role: "VIEWER", user: { id: "reader", name: "Reader", image: null } },
      { userId: "denied", role: "EDITOR", user: { id: "denied", name: "Denied", image: null } },
    ] as never);
    vi.mocked(getPagePermission).mockImplementation(async () =>
      getWorkspaceContext().userId === "denied" ? null : "READ",
    );

    const result = await withWorkspaceContext(requester, () => listCommentMentionCandidates("page", "rea"));
    expect(result).toEqual({ kind: "ok", candidates: [{ id: "reader", name: "Reader", image: null }] });
    expect(prisma.workspaceMembership.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: "workspace",
        user: { accountStatus: "ACTIVE", name: { contains: "rea", mode: "insensitive" } },
      }),
    }));
  });
});
