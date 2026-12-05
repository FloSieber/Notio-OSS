import process from "node:process";
import { existsSync } from "node:fs";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/database";
import { defaultWorkspaceId, examplePages, samplePageIds } from "@/features/pages/page-data";

function toBlockNoteContent(blocks: typeof examplePages[number]["content"]) {
  return blocks.map((block) => {
    switch (block.type) {
      case "paragraph":
        return { type: "paragraph", content: block.text };
      case "heading":
        return { type: "heading", props: { level: block.level }, content: block.text };
      case "checklist":
        return block.items.map((item) => ({
          type: "checkListItem",
          props: { checked: item.checked },
          content: item.text,
        }));
      case "list":
        return block.items.map((text) => ({ type: "bulletListItem", content: text }));
      case "callout":
        return { type: "quote", content: block.text };
    }
  }).flat() as Prisma.InputJsonValue;
}

async function main() {
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = process.env.DATABASE_URL;
  const databaseHost = databaseUrl ? new URL(databaseUrl).hostname.replace(/^\[|\]$/g, "") : "";
  if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1", "::1"].includes(databaseHost)) {
    throw new Error("workspace:init is restricted to an empty local loopback database outside production.");
  }
  await prisma.$transaction(async (transaction) => {
    const [workspaces, pages, databases, media] = await Promise.all([
      transaction.workspace.count(),
      transaction.page.count(),
      transaction.database.count(),
      transaction.mediaAsset.count(),
    ]);
    if (workspaces || pages || databases || media) {
      throw new Error("Workspace initialization requires an empty database. Existing rows were not changed.");
    }

    await transaction.workspace.create({ data: { id: defaultWorkspaceId, name: "My Workspace" } });
    await transaction.page.createMany({
      data: examplePages.map((page, sortOrder) => ({
        id: samplePageIds[page.id],
        workspaceId: defaultWorkspaceId,
        parentId: page.parentId ? samplePageIds[page.parentId] : null,
        title: page.title,
        icon: page.icon,
        description: page.description,
        content: toBlockNoteContent(page.content),
        sortOrder,
      })),
    });
  }, { isolationLevel: "Serializable" });
  console.info(`Initialized an empty local database with workspace ${defaultWorkspaceId}.`);
  console.info("No user, owner, session, or password was created. Run auth:bootstrap with your own approved local identity.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Workspace initialization failed.");
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());