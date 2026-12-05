import type { Prisma } from "@/generated/prisma/client";

type SearchIndexWriter = Pick<Prisma.TransactionClient, "pageSearchIndex">;

export function extractSearchText(value: unknown) {
  const segments: string[] = [];

  function visit(node: unknown) {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node !== "object" || node === null) return;

    const block = node as Record<string, unknown>;
    if (block.type === "text" && typeof block.text === "string") {
      segments.push(block.text);
      return;
    }
    if (typeof block.content === "string") segments.push(block.content);
    else if (Array.isArray(block.content)) visit(block.content);
    if (Array.isArray(block.children)) visit(block.children);
  }

  visit(value);
  return segments.join(" ").replace(/\s+/g, " ").trim();
}

export async function writePageSearchIndex(
  writer: SearchIndexWriter,
  identity: { workspaceId: string; pageId: string },
  content: unknown,
) {
  const searchText = extractSearchText(content);
  await writer.pageSearchIndex.upsert({
    where: {
      pageId_workspaceId: {
        pageId: identity.pageId,
        workspaceId: identity.workspaceId,
      },
    },
    create: {
      workspaceId: identity.workspaceId,
      pageId: identity.pageId,
      content: searchText,
    },
    update: {
      content: searchText,
    },
  });
}

export async function insertPageSearchIndexIfMissing(
  writer: SearchIndexWriter,
  identity: { workspaceId: string; pageId: string },
  content: unknown,
) {
  await writer.pageSearchIndex.createMany({
    data: [{
      workspaceId: identity.workspaceId,
      pageId: identity.pageId,
      content: extractSearchText(content),
      updatedAt: new Date(),
    }],
    skipDuplicates: true,
  });
}
