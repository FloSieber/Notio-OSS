import { describe, expect, it, vi } from "vitest";
import { getWorkspaceContext, withWorkspaceContext } from "@/server/workspace-context";

vi.mock("server-only", () => ({}));

describe("workspace request context", () => {
  it("keeps concurrent workspace contexts isolated across async work", async () => {
    const [first, second] = await Promise.all([
      withWorkspaceContext({ workspaceId: "workspace-a", userId: "user-a", role: "EDITOR" }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return getWorkspaceContext();
      }),
      withWorkspaceContext({ workspaceId: "workspace-b", userId: "user-b", role: "VIEWER" }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        return getWorkspaceContext();
      }),
    ]);

    expect(first).toEqual({ workspaceId: "workspace-a", userId: "user-a", role: "EDITOR" });
    expect(second).toEqual({ workspaceId: "workspace-b", userId: "user-b", role: "VIEWER" });
  });

  it("does not leak a nested context into its parent", async () => {
    await withWorkspaceContext({ workspaceId: "workspace-a", userId: "user-a", role: "OWNER" }, async () => {
      await withWorkspaceContext({ workspaceId: "workspace-b", userId: "user-b", role: "ADMIN" }, async () => {
        expect(getWorkspaceContext().workspaceId).toBe("workspace-b");
      });
      expect(getWorkspaceContext().workspaceId).toBe("workspace-a");
    });
  });
});