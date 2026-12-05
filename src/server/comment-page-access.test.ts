import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/page-access", () => ({ getPagePermission: vi.fn() }));

import { getPagePermission } from "@/server/page-access";
import { withWorkspaceContext } from "@/server/workspace-context";
import { lockCommentPagePermission } from "./comment-page-access";

const query = vi.fn();
const findRecord = vi.fn();
const transaction = { $queryRaw: query, databaseRecord: { findUnique: findRecord } } as never;
const context = { workspaceId: "workspace", userId: "user", role: "ADMIN" as const };

describe("locked comment page permissions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("uses the current locked membership role and locks both inherited and direct grant pages", async () => {
    query.mockResolvedValueOnce([{ role: "VIEWER" }]).mockResolvedValue([]);
    findRecord.mockResolvedValue({ database: { pageId: "container" } });
    vi.mocked(getPagePermission).mockImplementation(async () => {
      const { getWorkspaceContext } = await import("@/server/workspace-context");
      expect(getWorkspaceContext().role).toBe("VIEWER");
      return "READ";
    });
    await expect(withWorkspaceContext(context, () =>
      lockCommentPagePermission(transaction, "record", "user"),
    )).resolves.toBe("READ");
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[1][0].values).toEqual(["notio:page-grants:workspace:container"]);
    expect(query.mock.calls[2][0].values).toEqual(["notio:page-grants:workspace:record"]);
  });

  it("rejects a removed member before checking page permissions", async () => {
    query.mockResolvedValue([]);
    await expect(withWorkspaceContext(context, () =>
      lockCommentPagePermission(transaction, "record", "user"),
    )).resolves.toBeNull();
    expect(findRecord).not.toHaveBeenCalled();
    expect(getPagePermission).not.toHaveBeenCalled();
  });
});
