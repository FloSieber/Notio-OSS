import { prisma } from "../src/server/database";
import { insertPageSearchIndexIfMissing } from "../src/features/search/search-index";
import { readLegacyYjsBlocks } from "../services/collaboration/legacy-converter";
import { loadCollaborationDocument } from "../services/collaboration/collaboration-service";

async function main() {
  const pages = await prisma.page.findMany({
    select: {
      id: true,
      workspaceId: true,
      contentMode: true,
      collaborationDocument: { select: { generation: true } },
    },
    orderBy: [{ workspaceId: "asc" }, { id: "asc" }],
  });

  let indexed = 0;
  for (const page of pages) {
    let content: unknown;
    if (page.contentMode === "YJS") {
      const document = await loadCollaborationDocument({
        workspaceId: page.workspaceId,
        pageId: page.id,
        generation: page.collaborationDocument?.generation ?? 0,
      });
      try {
        content = readLegacyYjsBlocks(document);
      } finally {
        document.destroy();
      }
    } else {
      const currentPage = await prisma.page.findUnique({
        where: { id: page.id },
        select: { content: true },
      });
      if (!currentPage) continue;
      content = currentPage.content;
    }

    await insertPageSearchIndexIfMissing(prisma, { workspaceId: page.workspaceId, pageId: page.id }, content);
    indexed += 1;
  }

  process.stdout.write(`Indexed ${indexed} pages, including trashed pages for restoration.\n`);
}

void main()
  .catch((error: unknown) => {
    console.error("Search index backfill failed.", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });