import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const transaction = {
    $queryRaw: vi.fn(),
    page: { findFirst: vi.fn() },
    pageGrant: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    workspaceMembership: { findMany: vi.fn() },
  };
  return {
    transaction,
    prisma: { $transaction: vi.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)) },
    lockPageGrants: vi.fn(),
    getWorkspaceContext: vi.fn(() => ({ workspaceId: "workspace", userId: "00000000-0000-4000-8000-000000000001", role: "OWNER" })),
  };
});

vi.mock("@/server/database", () => ({ prisma: mocks.prisma }));
vi.mock("@/server/comment-page-access", () => ({ lockPageGrants: mocks.lockPageGrants }));
vi.mock("@/server/workspace-context", () => ({ getWorkspaceContext: mocks.getWorkspaceContext }));

import { replacePageGrants } from "./page-grants-service";

const editorId = "00000000-0000-4000-8000-000000000002";
const read = [{ userId: editorId, permission: "READ" }];
const edit = [{ userId: editorId, permission: "EDIT" }];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.transaction.$queryRaw.mockResolvedValue([{ role: "OWNER" }]);
  mocks.transaction.page.findFirst.mockResolvedValue({ id: "page" });
  mocks.transaction.pageGrant.findMany.mockResolvedValue(edit);
  mocks.transaction.workspaceMembership.findMany.mockResolvedValue([{ userId: editorId }]);
});

describe("page grant replacement", () => {
  it("does not overwrite a newer grant when the submitted snapshot is stale", async () => {
    await expect(replacePageGrants("page", [], read)).resolves.toEqual({ kind: "conflict" });
    expect(mocks.lockPageGrants).toHaveBeenCalledWith(mocks.transaction, "workspace", ["page"], true);
    expect(mocks.transaction.pageGrant.deleteMany).not.toHaveBeenCalled();
  });

  it("rechecks the manager membership before modifying grants", async () => {
    mocks.transaction.$queryRaw.mockResolvedValue([{ role: "EDITOR" }]);
    await expect(replacePageGrants("page", read, edit)).resolves.toEqual({ kind: "forbidden" });
    expect(mocks.lockPageGrants).not.toHaveBeenCalled();
    expect(mocks.transaction.pageGrant.deleteMany).not.toHaveBeenCalled();
  });

  it("preserves the current administrator's own grant while replacing other grants", async () => {
    await expect(replacePageGrants("page", read, edit)).resolves.toEqual({ kind: "updated", count: 1 });
    expect(mocks.transaction.pageGrant.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: "workspace", pageId: "page", userId: { not: "00000000-0000-4000-8000-000000000001" } },
    });
    expect(mocks.transaction.pageGrant.createMany).toHaveBeenCalledWith({
      data: [{ workspaceId: "workspace", pageId: "page", ...read[0] }],
    });
  });
});
