import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it as baseIt, vi } from "vitest";
import { defaultWorkspaceId } from "@/features/pages/page-data";
import { withWorkspaceContext } from "@/server/workspace-context";

vi.mock("server-only", () => ({}));
vi.mock("@/server/with-workspace-access", () => ({
  withWorkspaceAccess: (handler: (...arguments_: unknown[]) => unknown) => handler,
}));

const legacyContext = { workspaceId: defaultWorkspaceId, userId: randomUUID(), role: "OWNER" as const };
function it(name: string, callback: () => unknown) {
  return baseIt(name, () => withWorkspaceContext(legacyContext, callback));
}

const databaseConfigured = Boolean(process.env.DATABASE_URL) || existsSync(".env");

describe.skipIf(!databaseConfigured)("PostgreSQL page repository", () => {
  let repository: typeof import("./page-repository");
  let database: typeof import("@/server/database");
  let mediaService: typeof import("@/features/media/media-service");
  let mediaStorageModule: typeof import("@/server/media-storage");
  let uploadRoute: typeof import("@/app/api/pages/[pageId]/media/route");
  let downloadRoute: typeof import("@/app/api/media/[mediaId]/route");
  let parentId: string | null = null;
  let childId: string | null = null;
  let mediaId: string | null = null;
  let mediaStorageDirectory: string;
  let previousMediaStoragePath: string | undefined;
  const hierarchyTestIds: string[] = [];
  const hierarchyMediaIds: string[] = [];
  const originalRootSortOrders: Array<{ id: string; sortOrder: number }> = [];

  beforeAll(async () => {
    previousMediaStoragePath = process.env.MEDIA_STORAGE_PATH;
    mediaStorageDirectory = await mkdtemp(path.join(tmpdir(), "notion-media-integration-"));
    process.env.MEDIA_STORAGE_PATH = mediaStorageDirectory;
    [repository, database, mediaService, uploadRoute, downloadRoute, mediaStorageModule] = await Promise.all([
      import("./page-repository"),
      import("@/server/database"),
      import("@/features/media/media-service"),
      import("@/app/api/pages/[pageId]/media/route"),
      import("@/app/api/media/[mediaId]/route"),
      import("@/server/media-storage"),
    ]);
    await database.prisma.user.create({
      data: { id: legacyContext.userId, name: "Page repository fixture", email: `${legacyContext.userId}@example.invalid` },
    });
    await repository.ensureSingleUserWorkspace();
    originalRootSortOrders.push(...await database.prisma.page.findMany({
      where: { workspaceId: "00000000-0000-4000-8000-000000000001", parentId: null, deletedAt: null },
      select: { id: true, sortOrder: true },
    }));
  });

  afterAll(() => withWorkspaceContext(legacyContext, async () => {
    if (database) {
      if (childId) await database.prisma.page.deleteMany({ where: { id: childId } });
      if (parentId) await database.prisma.page.deleteMany({ where: { id: parentId } });
      for (const id of [...hierarchyTestIds].reverse()) {
        await database.prisma.page.deleteMany({ where: { id } });
      }
      if (hierarchyMediaIds.length) await database.prisma.mediaAsset.deleteMany({ where: { id: { in: hierarchyMediaIds } } });
      if (mediaId) await database.prisma.mediaAsset.deleteMany({ where: { id: mediaId } });
      await Promise.all(originalRootSortOrders.map(({ id, sortOrder }) => database.prisma.page.updateMany({
        where: { id, workspaceId: "00000000-0000-4000-8000-000000000001" },
        data: { sortOrder },
      })));
      await database.prisma.user.deleteMany({ where: { id: legacyContext.userId } });
      await database.prisma.$disconnect();
    }
    if (mediaStorageDirectory) await rm(mediaStorageDirectory, { recursive: true, force: true });
    if (previousMediaStoragePath === undefined) delete process.env.MEDIA_STORAGE_PATH;
    else process.env.MEDIA_STORAGE_PATH = previousMediaStoragePath;
  }));

  it("persists titles and revisions and rejects stale writes before deleting a subtree", async () => {
    const parent = await repository.createPage("Integration parent", null);
    if (!parent) throw new Error("Expected the root integration page to be created.");
    parentId = parent.id;
    const startingRevision = parent.revision;

    const renamed = await repository.renamePage(parent.id, "Renamed integration parent");
    expect(renamed?.title).toBe("Renamed integration parent");

    const saved = await repository.savePageContent(parent.id, startingRevision, [
      { type: "paragraph", content: "current revision" },
    ]);
    expect(saved.kind).toBe("saved");
    if (saved.kind !== "saved") throw new Error("Expected the first revision to save.");
    expect(saved.page.revision).toBe(startingRevision + 1);

    const media = await database.prisma.mediaAsset.create({
      data: {
        workspaceId: "00000000-0000-4000-8000-000000000001",
        createdByUserId: legacyContext.userId,
        originalFilename: "integration.png",
        storageKey: `${crypto.randomUUID()}.png`,
        mimeType: "image/png",
        byteSize: 8,
        status: "STAGED",
      },
    });
    mediaId = media.id;
    const mediaSaved = await repository.savePageContent(parent.id, saved.page.revision, [
      {
        id: "test-image-block",
        type: "image",
        props: { url: `/api/media/${media.id}`, name: "Testbild" },
      },
    ]);
    expect(mediaSaved.kind).toBe("saved");
    expect(await database.prisma.pageMediaReference.count({ where: { pageId: parent.id, mediaId: media.id } })).toBe(1);
    expect((await database.prisma.mediaAsset.findUniqueOrThrow({ where: { id: media.id } })).status).toBe("ACTIVE");

    const invalidMedia = await repository.savePageContent(parent.id, saved.page.revision + 1, [
      {
        id: "missing-image-block",
        type: "image",
        props: { url: "/api/media/10000000-0000-4000-8000-000000000099", name: "Missing" },
      },
    ]);
    expect(invalidMedia.kind).toBe("invalid-media");
    expect((await database.prisma.page.findUniqueOrThrow({ where: { id: parent.id } })).revision)
      .toBe(saved.page.revision + 1);

    const stale = await repository.savePageContent(parent.id, startingRevision, [
      { type: "paragraph", content: "stale overwrite" },
    ]);
    expect(stale).toEqual({ kind: "conflict", revision: startingRevision + 2 });

    const removedMedia = await repository.savePageContent(parent.id, startingRevision + 2, [
      { type: "paragraph", content: "Image removed but file is not deleted until references are checked." },
    ]);
    expect(removedMedia.kind).toBe("saved");
    expect(await database.prisma.pageMediaReference.count({ where: { pageId: parent.id, mediaId: media.id } })).toBe(0);

    const child = await repository.createPage("Integration child", parent.id);
    if (!child) throw new Error("Expected the child integration page to be created.");
    childId = child.id;
    expect(child.parentId).toBe(parent.id);

    await expect(repository.softDeletePage(parent.id)).resolves.toBe(2);
    await expect(repository.getWorkspacePage(parent.id)).resolves.toBeNull();
    await expect(repository.getWorkspacePage(child.id)).resolves.toBeNull();

    await expect(repository.restorePage(parent.id)).resolves.toEqual({ kind: "restored", restoredCount: 2 });
    await expect(repository.getWorkspacePage(parent.id)).resolves.not.toBeNull();
    await expect(repository.getWorkspacePage(child.id)).resolves.not.toBeNull();
    await expect(repository.softDeletePage(parent.id)).resolves.toBe(2);
    await expect(repository.permanentlyDeletePage(parent.id)).resolves.toMatchObject({ kind: "deleted", deletedCount: 2 });
    await expect(repository.getWorkspacePage(parent.id)).resolves.toBeNull();
    await expect(repository.getWorkspacePage(child.id)).resolves.toBeNull();
  });

  it("orders deleted roots by their stored deletion time and retains descendant counts", async () => {
    const older = await repository.createPage("Older trash root", null);
    const newer = await repository.createPage("Newer trash root", null);
    if (!older || !newer) throw new Error("Expected trash roots.");
    const child = await repository.createPage("Trash child", newer.id);
    if (!child) throw new Error("Expected trash child.");
    hierarchyTestIds.push(older.id, newer.id, child.id);
    expect(await repository.softDeletePage(older.id)).toBe(1);
    expect(await repository.softDeletePage(newer.id)).toBe(2);
    const olderDate = new Date("2026-01-01T10:00:00.000Z");
    const newerDate = new Date("2026-02-01T12:34:00.000Z");
    await database.prisma.page.update({ where: { id: older.id }, data: { deletedAt: olderDate } });
    await database.prisma.page.updateMany({ where: { id: { in: [newer.id, child.id] } }, data: { deletedAt: newerDate } });
    const roots = (await repository.listTrashedWorkspacePages()).filter((page) => page.id === older.id || page.id === newer.id);
    expect(roots.map((page) => page.id)).toEqual([newer.id, older.id]);
    expect(roots[0]).toMatchObject({ deletedAt: newerDate, descendantCount: 1 });
    expect(roots[1]).toMatchObject({ deletedAt: olderDate, descendantCount: 0 });
    await expect(repository.restorePage(newer.id)).resolves.toMatchObject({ kind: "restored", restoredCount: 2 });
    await expect(repository.restorePage(older.id)).resolves.toMatchObject({ kind: "restored", restoredCount: 1 });
  });

  it("rejects hierarchy cycles, persists moves and duplicates nested pages", async () => {
    const source = await repository.createPage("Move source", null);
    if (!source) throw new Error("Expected source page.");
    hierarchyTestIds.push(source.id);
    const destination = await repository.createPage("Move destination", null);
    if (!destination) throw new Error("Expected destination page.");
    hierarchyTestIds.push(destination.id);
    const destinationChildA = await repository.createPage("Destination child A", destination.id);
    const destinationChildB = await repository.createPage("Destination child B", destination.id);
    if (!destinationChildA || !destinationChildB) throw new Error("Expected destination child pages.");
    hierarchyTestIds.push(destinationChildA.id, destinationChildB.id);
    const child = await repository.createPage("Move child", source.id);
    if (!child) throw new Error("Expected child page.");
    hierarchyTestIds.push(child.id);
    const grandchild = await repository.createPage("Move grandchild", child.id);
    if (!grandchild) throw new Error("Expected grandchild page.");
    hierarchyTestIds.push(grandchild.id);

    const originalRootOrder = await database.prisma.page.findMany({
      where: { workspaceId: "00000000-0000-4000-8000-000000000001", parentId: null, deletedAt: null },
      select: { id: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    const sourceOriginalIndex = originalRootOrder.findIndex(({ id }) => id === source.id);
    expect(sourceOriginalIndex).toBeGreaterThanOrEqual(0);

    await expect(repository.movePage(source.id, crypto.randomUUID(), 0)).resolves.toEqual({ kind: "invalid-parent" });
    await expect(repository.movePage(source.id, null, -1)).resolves.toEqual({ kind: "invalid" });
    await expect(repository.movePage(source.id, grandchild.id, 0)).resolves.toEqual({ kind: "cycle" });
    await expect(repository.movePage(source.id, null, 0)).resolves.toEqual({ kind: "moved" });
    const rootOrderAfterMove = await database.prisma.page.findMany({
      where: { workspaceId: "00000000-0000-4000-8000-000000000001", parentId: null, deletedAt: null },
      select: { id: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    expect(rootOrderAfterMove[0]?.id).toBe(source.id);
    await expect(repository.movePage(source.id, null, sourceOriginalIndex)).resolves.toEqual({ kind: "moved" });
    const persistedRootOrder = await database.prisma.page.findMany({
      where: { workspaceId: "00000000-0000-4000-8000-000000000001", parentId: null, deletedAt: null },
      select: { id: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    expect(persistedRootOrder.map(({ id }) => id)).toEqual(originalRootOrder.map(({ id }) => id));

    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/VuoAAAAASUVORK5CYII=", "base64");
    const sharedMedia = await mediaService.createPageMedia(source.id, "duplicate-image.png", "image/png", png);
    hierarchyMediaIds.push(sharedMedia.id);
    const metadata = await repository.updatePageMetadata(source.id, { coverMediaId: sharedMedia.id });
    expect(metadata.kind).toBe("updated");
    const contentSave = await repository.savePageContent(source.id, source.revision, [{
      id: "duplicate-source-image",
      type: "image",
      props: { url: sharedMedia.url, name: "Shared test image" },
    }]);
    expect(contentSave.kind).toBe("saved");

    await expect(repository.movePage(source.id, grandchild.id, 0)).resolves.toEqual({ kind: "cycle" });

    const duplicate = await repository.duplicatePage(source.id, null, true);
    expect(duplicate.kind).toBe("duplicated");
    if (duplicate.kind !== "duplicated") throw new Error("Expected a recursive duplicate.");
    hierarchyTestIds.push(duplicate.page.id);
    expect(duplicate.page.coverMediaId).toBe(sharedMedia.id);
    expect(await database.prisma.pageMediaReference.count({ where: { pageId: duplicate.page.id, mediaId: sharedMedia.id } })).toBe(1);
    const duplicateChildren = await database.prisma.page.findMany({ where: { parentId: duplicate.page.id } });
    expect(duplicateChildren).toHaveLength(1);
    hierarchyTestIds.push(duplicateChildren[0].id);
    const duplicateGrandchildren = await database.prisma.page.findMany({ where: { parentId: duplicateChildren[0].id } });
    expect(duplicateGrandchildren).toHaveLength(1);
    hierarchyTestIds.push(duplicateGrandchildren[0].id);

    await expect(repository.movePage(destinationChildB.id, destination.id, 0)).resolves.toEqual({ kind: "moved" });
    await expect(repository.movePage(child.id, destination.id, 1)).resolves.toEqual({ kind: "moved" });
    const reloadedChild = await database.prisma.page.findUniqueOrThrow({ where: { id: child.id } });
    const reloadedDestinationChildren = await database.prisma.page.findMany({
      where: { parentId: destination.id },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    expect(reloadedChild.parentId).toBe(destination.id);
    expect(reloadedDestinationChildren.map(({ id }) => id)).toEqual([destinationChildB.id, child.id, destinationChildA.id]);

    await expect(repository.movePage(child.id, null, 0)).resolves.toEqual({ kind: "moved" });
    const movedChild = await database.prisma.page.findUniqueOrThrow({ where: { id: child.id } });
    expect(movedChild.parentId).toBeNull();
    expect(movedChild.sortOrder).toBe(0);

    await repository.softDeletePage(source.id);
    await repository.permanentlyDeletePage(source.id);
    expect(await database.prisma.mediaAsset.findUnique({ where: { id: sharedMedia.id } })).not.toBeNull();
    expect(await database.prisma.pageMediaReference.count({ where: { pageId: duplicate.page.id, mediaId: sharedMedia.id } })).toBe(1);
    await expect(mediaService.readPageMedia(sharedMedia.id)).resolves.not.toBeNull();

    await repository.softDeletePage(duplicate.page.id);
    const duplicatePurge = await repository.permanentlyDeletePage(duplicate.page.id);
    expect(duplicatePurge.kind).toBe("deleted");
    await expect(database.prisma.mediaAsset.findUnique({ where: { id: sharedMedia.id } })).resolves.toBeNull();
  });

  it("stores an uploaded image locally and retains it through a referenced page reload", async () => {
    const page = await repository.createPage("Media integration page", null);
    if (!page) throw new Error("Expected media test page.");
    parentId = page.id;
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/VuoAAAAASUVORK5CYII=", "base64");
    const uploaded = await mediaService.createPageMedia(page.id, "pixel.png", "image/png", png);
    mediaId = uploaded.id;

    const firstSave = await repository.savePageContent(page.id, page.revision, [{
      id: "media-integration-image",
      type: "image",
      props: { url: uploaded.url, name: "Pixel" },
    }]);
    expect(firstSave.kind).toBe("saved");
    const reloaded = await repository.getWorkspacePage(page.id);
    expect(reloaded?.content).toMatchObject([{ type: "image", props: { url: `/api/media/${uploaded.id}` } }]);
    await expect(mediaService.readPageMedia(uploaded.id)).resolves.toMatchObject({
      asset: { status: "ACTIVE", mimeType: "image/png" },
      data: expect.any(Uint8Array),
    });

    await expect(repository.softDeletePage(page.id)).resolves.toBe(1);
    const purged = await repository.permanentlyDeletePage(page.id);
    expect(purged).toMatchObject({ kind: "deleted", deletedCount: 1, storageCleanupFailures: 0 });
    await expect(mediaService.readPageMedia(uploaded.id)).resolves.toBeNull();
  });

  it("does not purge a shared file until its final page reference is removed", async () => {
    const firstPage = await repository.createPage("Shared media first consumer", null);
    const secondPage = await repository.createPage("Shared media second consumer", null);
    if (!firstPage || !secondPage) throw new Error("Expected media consumer pages.");
    hierarchyTestIds.push(firstPage.id, secondPage.id);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/VuoAAAAASUVORK5CYII=", "base64");
    const uploaded = await mediaService.createPageMedia(firstPage.id, "shared.png", "image/png", png);

    const firstSave = await repository.savePageContent(firstPage.id, firstPage.revision, [{
      id: "first-shared-image",
      type: "image",
      props: { url: uploaded.url, name: "Shared" },
    }]);
    expect(firstSave.kind).toBe("saved");
    const secondSave = await repository.savePageContent(secondPage.id, secondPage.revision, [{
      id: "second-shared-image",
      type: "image",
      props: { url: uploaded.url, name: "Shared" },
    }]);
    expect(secondSave.kind).toBe("saved");

    await repository.softDeletePage(firstPage.id);
    const firstPurge = await repository.permanentlyDeletePage(firstPage.id);
    expect(firstPurge).toMatchObject({ kind: "deleted", storageCleanupFailures: 0 });
    expect(await database.prisma.mediaAsset.findUnique({ where: { id: uploaded.id } })).not.toBeNull();
    await expect(mediaService.readPageMedia(uploaded.id)).resolves.not.toBeNull();

    await repository.softDeletePage(secondPage.id);
    const finalPurge = await repository.permanentlyDeletePage(secondPage.id);
    expect(finalPurge).toMatchObject({ kind: "deleted", storageCleanupFailures: 0 });
    await expect(database.prisma.mediaAsset.findUnique({ where: { id: uploaded.id } })).resolves.toBeNull();
    await expect(mediaService.readPageMedia(uploaded.id)).resolves.toBeNull();
  });

  it("handles multipart image/text uploads, rejects invalid/oversized/aborted bodies and serves safe downloads", async () => {
    const page = await repository.createPage("Upload route integration", null);
    if (!page) throw new Error("Expected upload test page.");
    const testPageId = page.id;
    hierarchyTestIds.push(testPageId);

    async function upload(file: File, requestOverrides: RequestInit = {}) {
      const form = new FormData();
      form.append("file", file, file.name);
      return uploadRoute.POST(new Request(`http://127.0.0.1/api/pages/${testPageId}/media`, {
        method: "POST",
        ...requestOverrides,
        body: requestOverrides.body ?? form,
      }), { params: Promise.resolve({ pageId: testPageId }) });
    }

    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/VuoAAAAASUVORK5CYII=", "base64");
    const imageResponse = await upload(new File([png], "pixel.png", { type: "image/png" }));
    expect(imageResponse.status).toBe(201);
    const imageBody = await imageResponse.json();
    const imageId = imageBody.media.id as string;
    hierarchyTestIds.push(imageId);

    const imageDownload = await downloadRoute.GET(new Request(`http://127.0.0.1/api/media/${imageId}`), {
      params: Promise.resolve({ mediaId: imageId }),
    });
    expect(imageDownload.status).toBe(200);
    expect(imageDownload.headers.get("content-type")).toBe("image/png");
    expect(imageDownload.headers.get("x-content-type-options")).toBe("nosniff");
    expect(imageDownload.headers.get("content-disposition")).toContain("inline");
    expect(new Uint8Array(await imageDownload.arrayBuffer())).toEqual(new Uint8Array(png));

    const textResponse = await upload(new File(["Text attachment"], "notes.txt", { type: "text/plain" }));
    expect(textResponse.status).toBe(201);
    const textBody = await textResponse.json();
    const textId = textBody.media.id as string;
    hierarchyTestIds.push(textId);
    const textDownload = await downloadRoute.GET(new Request(`http://127.0.0.1/api/media/${textId}`), {
      params: Promise.resolve({ mediaId: textId }),
    });
    expect(textDownload.headers.get("content-type")).toBe("application/octet-stream");
    expect(textDownload.headers.get("content-disposition")).toContain("attachment");
    expect(await textDownload.text()).toBe("Text attachment");

    const svgResponse = await upload(new File(["<svg/>"] , "active.svg", { type: "image/svg+xml" }));
    expect(svgResponse.status).toBe(415);
    const tooLargeRequest = new Request(`http://127.0.0.1/api/pages/${testPageId}/media`, {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=unused",
        "content-length": String(27 * 1024 * 1024),
      },
      body: "small",
    });
    const tooLargeResponse = await uploadRoute.POST(tooLargeRequest, { params: Promise.resolve({ pageId: testPageId }) });
    expect(tooLargeResponse.status).toBe(413);

    const abortedBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("partial multipart body"));
        controller.error(new Error("synthetic network abort"));
      },
    });
    const abortedRequest = new Request(`http://127.0.0.1/api/pages/${testPageId}/media`, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=aborted" },
      body: abortedBody,
      duplex: "half",
    } as RequestInit);
    const abortedResponse = await uploadRoute.POST(abortedRequest, { params: Promise.resolve({ pageId: testPageId }) });
    expect(abortedResponse.status).toBe(503);
    expect(await database.prisma.mediaAsset.count({ where: { workspaceId: "00000000-0000-4000-8000-000000000001" } }))
      .toBeGreaterThanOrEqual(2);
  });

  it("retains DELETE_PENDING metadata after unlink failure and retries cleanup", async () => {
    const page = await repository.createPage("Cleanup retry page", null);
    if (!page) throw new Error("Expected cleanup test page.");
    parentId = page.id;
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/VuoAAAAASUVORK5CYII=", "base64");
    const media = await mediaService.createPageMedia(page.id, "retry.png", "image/png", png);
    mediaId = media.id;
    const saved = await repository.savePageContent(page.id, page.revision, [{
      id: "cleanup-retry-image",
      type: "image",
      props: { url: media.url, name: "Retry" },
    }]);
    expect(saved.kind).toBe("saved");
    await repository.softDeletePage(page.id);

    const originalRemove = mediaStorageModule.mediaStorage.remove;
    mediaStorageModule.mediaStorage.remove = async () => { throw new Error("synthetic unlink failure"); };
    try {
      const result = await repository.permanentlyDeletePage(page.id);
      expect(result).toMatchObject({ kind: "deleted", storageCleanupFailures: 1 });
      expect((await database.prisma.mediaAsset.findUniqueOrThrow({ where: { id: media.id } })).status).toBe("DELETE_PENDING");
      await expect(mediaService.readPageMedia(media.id)).resolves.toBeNull();
    } finally {
      mediaStorageModule.mediaStorage.remove = originalRemove;
    }

    await expect(repository.cleanupPendingMedia()).resolves.toBe(0);
    await expect(database.prisma.mediaAsset.findUnique({ where: { id: media.id } })).resolves.toBeNull();
  });
});