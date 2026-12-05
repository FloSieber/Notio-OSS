import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/with-workspace-access", () => ({
  withWorkspaceAccess: (handler: (...arguments_: never[]) => unknown) => handler,
}));
vi.mock("@/features/comments/page-comment-repository", () => ({
  createPageCommentThread: vi.fn(),
  listPageCommentThreads: vi.fn(),
}));

import { GET, POST } from "./route";
import { createPageCommentThread, listPageCommentThreads } from "@/features/comments/page-comment-repository";

const pageId = "00000000-0000-4000-8000-000000000001";

describe("page comments collection route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("only accepts explicit resolved-thread filters", async () => {
    const response = await GET(
      new Request("http://localhost/api/pages/test/comments?includeResolved=yes"),
      { params: Promise.resolve({ pageId }) },
    );

    expect(response.status).toBe(400);
    expect(listPageCommentThreads).not.toHaveBeenCalled();
  });

  it("requires an idempotency key before creating a thread", async () => {
    const response = await POST(
      new Request("http://localhost/api/pages/test/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "Comment" }),
      }),
      { params: Promise.resolve({ pageId }) },
    );

    expect(response.status).toBe(400);
    expect(createPageCommentThread).not.toHaveBeenCalled();
  });

  it("normalizes the submitted text and returns a created thread", async () => {
    vi.mocked(createPageCommentThread).mockResolvedValueOnce({
      kind: "ok",
      thread: { id: "thread-id" },
      idempotent: false,
    } as never);
    const response = await POST(
      new Request("http://localhost/api/pages/test/comments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "00000000-0000-4000-8000-000000000002",
        },
        body: JSON.stringify({ content: "  Ein Kommentar  " }),
      }),
      { params: Promise.resolve({ pageId }) },
    );

    expect(response.status).toBe(201);
    expect(createPageCommentThread).toHaveBeenCalledWith(
      pageId,
      "Ein Kommentar",
      "00000000-0000-4000-8000-000000000002",
      [],
    );
    await expect(response.json()).resolves.toMatchObject({ thread: { id: "thread-id" }, idempotent: false });
  });
});
