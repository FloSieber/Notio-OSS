import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { extractSearchText, insertPageSearchIndexIfMissing, writePageSearchIndex } from "./search-index";

describe("extractSearchText", () => {
  it("collects text from BlockNote paragraphs, nested blocks, and code blocks", () => {
    expect(extractSearchText([
      { type: "heading", content: [{ type: "text", text: "Project" }] },
      {
        type: "bulletListItem",
        content: [{ type: "text", text: "Search" }],
        children: [{ type: "paragraph", content: [{ type: "text", text: "inside page" }] }],
      },
      { type: "codeBlock", content: "const answer = 42;" },
    ])).toBe("Project Search inside page const answer = 42;");
  });

  it("ignores non-text block properties", () => {
    expect(extractSearchText([
      { type: "image", props: { url: "/private/path", name: "Do not index image metadata" } },
      { type: "paragraph", content: [{ type: "text", text: "Visible text" }] },
    ])).toBe("Visible text");
  });
});

describe("search index identity", () => {
  it("passes only index keys when the caller provides a collaboration identity", async () => {
    const upsert = vi.fn().mockResolvedValue({});
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const writer = { pageSearchIndex: { upsert, createMany } } as unknown as Pick<Prisma.TransactionClient, "pageSearchIndex">;
    const identity = { workspaceId: "workspace", pageId: "page", userId: "user", sessionId: "session", generation: 1 };
    const content = [{ type: "paragraph", content: "confirmed content" }];

    await writePageSearchIndex(writer, identity, content);
    expect(upsert).toHaveBeenCalledWith({
      where: { pageId_workspaceId: { pageId: "page", workspaceId: "workspace" } },
      create: { workspaceId: "workspace", pageId: "page", content: "confirmed content" },
      update: { content: "confirmed content" },
    });
    await insertPageSearchIndexIfMissing(writer, identity, content);
    expect(createMany).toHaveBeenCalledWith({
      data: [{ workspaceId: "workspace", pageId: "page", content: "confirmed content", updatedAt: expect.any(Date) }],
      skipDuplicates: true,
    });
  });
});
