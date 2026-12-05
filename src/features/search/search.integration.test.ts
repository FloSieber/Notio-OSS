import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it as baseIt, vi } from "vitest";
import * as Y from "yjs";
import { withWorkspaceContext, type WorkspaceContext } from "@/server/workspace-context";
import { appendCollaborationUpdate, authorizeCollaboration, listPageVersions, loadCollaborationDocument, restorePageVersion } from "../../../services/collaboration/collaboration-service";
import { createLegacyYjsSnapshot } from "../../../services/collaboration/legacy-converter";

vi.mock("server-only", () => ({}));

const unique = randomUUID();
const ownerId = randomUUID();
const viewerId = randomUUID();
const workspaceId = randomUUID();
const otherWorkspaceId = randomUUID();
const otherOwnerId = randomUUID();
const ownerContext = { workspaceId, userId: ownerId, role: "OWNER" as const };
const viewerContext = { workspaceId, userId: viewerId, role: "VIEWER" as const };
const databaseConfigured = Boolean(process.env.DATABASE_URL) || existsSync(".env");

function it(name: string, callback: () => Promise<void>) {
  return baseIt(name, () => withWorkspaceContext(ownerContext, callback));
}

function findXmlText(node: Y.XmlFragment | Y.XmlElement | Y.XmlText): Y.XmlText | null {
  if (node instanceof Y.XmlText) return node;
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
      const text = findXmlText(child);
      if (text) return text;
    }
  }
  return null;
}

describe.skipIf(!databaseConfigured)("PostgreSQL global search", () => {
  let prisma: typeof import("@/server/database")["prisma"];
  let searchWorkspace: typeof import("./search-service")["searchWorkspace"];
  let pages: typeof import("@/features/pages/page-repository");

  beforeAll(async () => {
    [{ prisma }, { searchWorkspace }, pages] = await Promise.all([
      import("@/server/database"),
      import("./search-service"),
      import("@/features/pages/page-repository"),
    ]);

    await prisma.user.createMany({
      data: [
        { id: ownerId, name: "Search fixture owner", email: `search-owner-${unique}@example.invalid` },
        { id: viewerId, name: "Search fixture viewer", email: `search-viewer-${unique}@example.invalid` },
        { id: otherOwnerId, name: "Search fixture other owner", email: `search-other-owner-${unique}@example.invalid` },
      ],
    });
    await prisma.workspace.createMany({
      data: [
        { id: workspaceId, name: `Search fixture ${unique}` },
        { id: otherWorkspaceId, name: `Other search fixture ${unique}` },
      ],
    });
    await prisma.workspaceMembership.createMany({
      data: [
        { workspaceId, userId: ownerId, role: "OWNER" },
        { workspaceId, userId: viewerId, role: "VIEWER" },
        { workspaceId: otherWorkspaceId, userId: otherOwnerId, role: "OWNER" },
      ],
    });
    await prisma.workspace.update({ where: { id: workspaceId }, data: { ownerUserId: ownerId } });
    await prisma.workspace.update({ where: { id: otherWorkspaceId }, data: { ownerUserId: otherOwnerId } });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.page.updateMany({
      where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
      data: { parentId: null },
    });
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceId, otherWorkspaceId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, viewerId, otherOwnerId] } } });
    await prisma.$disconnect();
  });

  async function createPage(title: string, targetWorkspaceId = workspaceId) {
    return prisma.page.create({
      data: { workspaceId: targetWorkspaceId, title, content: [] },
    });
  }

  it("executes the ESM reindex CLI for JSON and Yjs pages idempotently", async () => {
    const jsonContent = [{ id: randomUUID(), type: "paragraph", content: "json first-index marker", children: [] }];
    const yjsContent = [{ id: randomUUID(), type: "paragraph", content: "yjs first-index marker", children: [] }];
    const jsonPage = await createPage("JSON reindex fixture");
    const yjsPage = await createPage("Yjs reindex fixture");
    await prisma.page.update({ where: { id: jsonPage.id }, data: { content: jsonContent } });
    await prisma.page.update({ where: { id: yjsPage.id }, data: { content: yjsContent, contentMode: "YJS" } });
    await prisma.collaborationDocument.create({
      data: {
        workspaceId,
        pageId: yjsPage.id,
        snapshotState: Buffer.from(createLegacyYjsSnapshot(yjsContent)),
      },
    });

    const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));
    const tsxCli = fileURLToPath(new URL("../../../node_modules/tsx/dist/cli.mjs", import.meta.url));
    const reindexScript = fileURLToPath(new URL("../../../scripts/reindex-search.mts", import.meta.url));
    const runReindex = () => spawnSync(process.execPath, [
      tsxCli,
      "--tsconfig",
      "services/collaboration/tsconfig.json",
      reindexScript,
    ], { cwd: projectRoot, env: process.env, encoding: "utf8", timeout: 120_000 });

    const firstRun = runReindex();
    expect(firstRun.status, firstRun.stderr || firstRun.error?.message).toBe(0);
    expect(firstRun.stdout).toMatch(/Indexed \d+ pages/);

    const jsonIndex = await prisma.pageSearchIndex.findUnique({ where: { pageId_workspaceId: { pageId: jsonPage.id, workspaceId } } });
    const yjsIndex = await prisma.pageSearchIndex.findUnique({ where: { pageId_workspaceId: { pageId: yjsPage.id, workspaceId } } });
    expect(jsonIndex?.content).toBe("json first-index marker");
    expect(yjsIndex?.content).toBe("yjs first-index marker");
    await expect(search("json first-index marker")).resolves.toEqual([expect.objectContaining({ id: jsonPage.id })]);
    await expect(search("yjs first-index marker")).resolves.toEqual([expect.objectContaining({ id: yjsPage.id })]);

    const secondRun = runReindex();
    expect(secondRun.status, secondRun.stderr || secondRun.error?.message).toBe(0);
    expect(await prisma.pageSearchIndex.count({ where: { workspaceId, pageId: { in: [jsonPage.id, yjsPage.id] } } })).toBe(2);
    await expect(prisma.pageSearchIndex.findUnique({ where: { pageId_workspaceId: { pageId: jsonPage.id, workspaceId } } })).resolves.toMatchObject({ content: "json first-index marker" });
    await expect(prisma.pageSearchIndex.findUnique({ where: { pageId_workspaceId: { pageId: yjsPage.id, workspaceId } } })).resolves.toMatchObject({ content: "yjs first-index marker" });
  });

  async function search(query: string, context: WorkspaceContext = ownerContext) {
    return withWorkspaceContext(context, () => searchWorkspace(query));
  }

  it("uses the mapped JSONB column and a usable trigram index", async () => {
    const columns = await prisma.$queryRaw<Array<{ column_name: string; data_type: string }>>`
      SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'database_property_values'
        AND column_name IN ('value', 'value_json')
    `;
    expect(columns).toEqual([{ column_name: "value_json", data_type: "jsonb" }]);
    const indexes = await prisma.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef FROM pg_indexes
      WHERE schemaname = current_schema() AND indexname = 'database_property_values_text_trgm_idx'
    `;
    expect(indexes).toHaveLength(1);
    expect(indexes[0].indexdef).toMatch(/USING gin.*lower.*value_json.*gin_trgm_ops/i);
    const plan = await prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`SET LOCAL enable_seqscan = off`;
      return transaction.$queryRaw<Array<{ "QUERY PLAN": string }>>`
        EXPLAIN SELECT id FROM database_property_values
        WHERE lower(value_json::text) LIKE '%searchable%'
      `;
    });
    expect(plan.map((row) => row["QUERY PLAN"]).join("\n")).toContain("database_property_values_text_trgm_idx");
  });

  it("finds titles and stored body text case-insensitively with exact titles ranked first", async () => {
    const exact = await createPage("Cobalt Atlas");
    const partial = await createPage("Cobalt Atlas Notes");
    const body = await createPage("Research log");
    await prisma.pageSearchIndex.createMany({
      data: [
        { pageId: exact.id, workspaceId, content: "general notes", updatedAt: new Date() },
        { pageId: partial.id, workspaceId, content: "general notes", updatedAt: new Date() },
        { pageId: body.id, workspaceId, content: "cobalt atlas appears in the stored text", updatedAt: new Date() },
      ],
    });

    const exactResults = await search("Cobalt Atlas");
    expect(exactResults[0]).toMatchObject({ id: exact.id, title: "Cobalt Atlas" });
    expect(exactResults.map(({ id }) => id)).toContain(partial.id);
    expect(exactResults.map(({ id }) => id)).toContain(body.id);
    await expect(search("cObAlT at")).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: exact.id }),
      expect.objectContaining({ id: partial.id }),
    ]));
  });

  it("refreshes the index on edits and follows title, move, deletion, and restore changes", async () => {
    const parent = await createPage("Search parent");
    const page = await createPage("Old searchable title");
    const initial = await pages.savePageContent(page.id, 0, [{ type: "paragraph", content: "previous cobalt phrase" }]);
    expect(initial.kind).toBe("saved");
    const saved = await pages.savePageContent(page.id, 1, [{ type: "paragraph", content: "current amber phrase" }]);
    expect(saved.kind).toBe("saved");
    const stale = await pages.savePageContent(page.id, 0, [{ type: "paragraph", content: "unconfirmed stale phrase" }]);
    expect(stale.kind).toBe("conflict");
    await expect(search("unconfirmed stale phrase")).resolves.toEqual([]);
    await expect(search("previous cobalt")).resolves.toEqual([]);
    await expect(search("current amber")).resolves.toEqual([
      expect.objectContaining({ id: page.id, snippet: expect.stringContaining("current amber") }),
    ]);

    await expect(pages.updatePageMetadata(page.id, { title: "Renamed amber entry" })).resolves.toMatchObject({ kind: "updated" });
    await expect(pages.movePage(page.id, parent.id, 0)).resolves.toEqual({ kind: "moved" });
    await expect(search("Renamed amber")).resolves.toEqual([
      expect.objectContaining({ id: page.id, title: "Renamed amber entry" }),
    ]);

    await withWorkspaceContext(ownerContext, () => pages.softDeletePage(page.id));
    await expect(search("current amber")).resolves.toEqual([]);
    await withWorkspaceContext(ownerContext, () => pages.restorePage(page.id));
    await expect(search("current amber")).resolves.toEqual([
      expect.objectContaining({ id: page.id }),
    ]);
  });

  it("indexes only confirmed Yjs updates and exposes their committed content", async () => {
    const page = await createPage("Collaborative page");
    await prisma.page.update({ where: { id: page.id }, data: { content: [{ id: "search-collab", type: "paragraph", content: "original searchable state" }] } });
    const sessionId = randomUUID();
    const identity = { workspaceId, pageId: page.id, userId: ownerId, sessionId };
    await prisma.session.create({
      data: {
        id: sessionId,
        userId: ownerId,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await authorizeCollaboration(identity, true, createLegacyYjsSnapshot);
    const initialVersion = (await listPageVersions(identity)).versions.find(({ kind }) => kind === "INITIAL");
    expect(initialVersion).toBeDefined();
    const document = await loadCollaborationDocument(identity);
    const stateVector = Y.encodeStateVector(document);
    const text = findXmlText(document.getXmlFragment("prosemirror"));
    expect(text).not.toBeNull();
    text!.insert(text!.length, " persisted yjs marker");
    const update = Y.encodeStateAsUpdate(document, stateVector);
    document.destroy();
    const viewerSessionId = randomUUID();
    await prisma.session.create({ data: { id: viewerSessionId, userId: viewerId, token: randomUUID(), expiresAt: new Date(Date.now() + 60_000) } });
    await prisma.pageGrant.create({ data: { workspaceId, pageId: page.id, userId: viewerId, permission: "READ" } });
    await expect(search("persisted yjs marker")).resolves.toEqual([]);
    await expect(appendCollaborationUpdate({ ...identity, userId: viewerId, sessionId: viewerSessionId }, update)).resolves.toMatchObject({ kind: "read-only" });
    await expect(search("persisted yjs marker")).resolves.toEqual([]);
    await expect(appendCollaborationUpdate(identity, update)).resolves.toMatchObject({ kind: "stored" });
    await expect(search("persisted yjs marker")).resolves.toEqual([
      expect.objectContaining({ id: page.id, snippet: expect.stringContaining("persisted yjs marker") }),
    ]);
    await expect(appendCollaborationUpdate(identity, update)).resolves.toMatchObject({ kind: "duplicate" });
    await expect(restorePageVersion(identity, initialVersion!.id, 0)).resolves.toMatchObject({ kind: "restored", generation: 1 });
    await expect(search("persisted yjs marker")).resolves.toEqual([]);
    await expect(search("original searchable state")).resolves.toEqual([expect.objectContaining({ id: page.id })]);
  });

  it("finds database titles and text properties at the matching record page", async () => {
    const containerPage = await createPage("Asset directory");
    const database = await prisma.database.create({
      data: { workspaceId, pageId: containerPage.id, title: "Assets Catalog" },
    });
    const titleProperty = await prisma.databaseProperty.create({
      data: { workspaceId, databaseId: database.id, name: "Name", type: "TITLE", isTitle: true, position: 0 },
    });
    const notesProperty = await prisma.databaseProperty.create({
      data: { workspaceId, databaseId: database.id, name: "Notes", type: "TEXT", position: 1 },
    });
    const recordPage = await createPage("Silver Archive");
    const record = await prisma.databaseRecord.create({
      data: { workspaceId, databaseId: database.id, pageId: recordPage.id },
    });
    await prisma.databasePropertyValue.createMany({
      data: [
        { workspaceId, databaseId: database.id, recordId: record.id, propertyId: titleProperty.id, value: "Silver Archive" },
        { workspaceId, databaseId: database.id, recordId: record.id, propertyId: notesProperty.id, value: "nickel searchable material" },
      ],
    });

    await expect(search("assets cat")).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: containerPage.id, kind: "database", href: `/${containerPage.id}` }),
    ]));
    await expect(search("Silver Archive")).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: recordPage.id, kind: "record", href: `/${recordPage.id}` }),
    ]));
    await expect(search("nickel search")).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: recordPage.id, kind: "record", href: `/${recordPage.id}`, context: "Assets Catalog · Notes" }),
    ]));
    await expect(search("nickel search", viewerContext)).resolves.toEqual([]);
    await prisma.pageGrant.create({
      data: { workspaceId, pageId: recordPage.id, userId: viewerId, permission: "READ" },
    });
    await expect(search("nickel search", viewerContext)).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: recordPage.id, kind: "record" }),
    ]));
    await prisma.pageGrant.deleteMany({ where: { workspaceId, pageId: recordPage.id, userId: viewerId } });
    await prisma.pageGrant.create({
      data: { workspaceId, pageId: containerPage.id, userId: viewerId, permission: "READ" },
    });
    await expect(search("NiCkEl sea", viewerContext)).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: recordPage.id, kind: "record", snippet: expect.stringContaining("nickel searchable material") }),
    ]));
    await prisma.databasePropertyValue.updateMany({
      where: { workspaceId, recordId: record.id, propertyId: notesProperty.id },
      data: { value: "titanium revised material" },
    });
    await expect(search("nickel search")).resolves.toEqual([]);
    await expect(search("titanium revised")).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: recordPage.id, kind: "record" }),
    ]));
    await prisma.database.update({ where: { id: database.id }, data: { deletedAt: new Date() } });
    await expect(search("Assets Catalog", ownerContext)).resolves.toEqual([]);
    await expect(search("Silver Archive", ownerContext)).resolves.toEqual([]);
    await prisma.database.update({ where: { id: database.id }, data: { deletedAt: null } });
    await prisma.page.update({ where: { id: containerPage.id }, data: { deletedAt: new Date() } });
    await expect(search("titanium revised", viewerContext)).resolves.toEqual([]);
    await prisma.pageGrant.create({ data: { workspaceId, pageId: recordPage.id, userId: viewerId, permission: "READ" } });
    await expect(search("Silver Archive", viewerContext)).resolves.toEqual([]);
    await expect(search("Silver Archive", ownerContext)).resolves.toEqual([]);
  });

  it("does not return unshared pages or results from another workspace", async () => {
    const privatePage = await createPage("Boundary private");
    const sharedPage = await createPage("Boundary shared");
    await createPage("Boundary foreign", otherWorkspaceId);
    await prisma.pageGrant.create({
      data: { workspaceId, pageId: sharedPage.id, userId: viewerId, permission: "READ" },
    });

    const viewerResults = await search("Boundary", viewerContext);
    expect(viewerResults.map(({ id }) => id)).toContain(sharedPage.id);
    expect(viewerResults.map(({ id }) => id)).not.toContain(privatePage.id);
    expect(viewerResults.map(({ title }) => title)).not.toContain("Boundary foreign");
  });
});
