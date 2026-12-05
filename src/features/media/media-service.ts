import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/database";
import { getCurrentWorkspaceId, getWorkspaceContext } from "@/server/workspace-context";
import { canEditPage, canReadMedia } from "@/server/page-access";
import { inspectMediaUpload } from "@/features/media/media-validation";
import { mediaStorage } from "@/server/media-storage";

export async function createPageMedia(pageId: string, filename: string, clientMimeType: string, bytes: Uint8Array) {
  if (!await canEditPage(pageId)) throw new Error("Page edit permission required.");
  const inspected = await inspectMediaUpload(filename, clientMimeType, bytes);
  const id = randomUUID();
  const storageKey = `${id}.${inspected.extension}`;

  await mediaStorage.write(storageKey, bytes);
  try {
    const asset = await prisma.mediaAsset.create({
      data: {
        id,
        workspaceId: getCurrentWorkspaceId(),
        createdByUserId: getWorkspaceContext().userId,
        originalFilename: inspected.originalFilename,
        storageKey,
        mimeType: inspected.mimeType,
        byteSize: bytes.byteLength,
        status: "STAGED",
        stagedAt: new Date(),
      },
      select: { id: true, originalFilename: true, mimeType: true, byteSize: true },
    });
    return { ...asset, category: inspected.category, url: `/api/media/${asset.id}` };
  } catch {
    await mediaStorage.remove(storageKey).catch(() => {});
    throw new Error("Medienmetadaten konnten nicht gespeichert werden.");
  }
}

export async function readPageMedia(mediaId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(mediaId)) return null;
  if (!await canReadMedia(mediaId)) return null;
  const asset = await prisma.mediaAsset.findFirst({
    where: { id: mediaId, workspaceId: getCurrentWorkspaceId(), status: { not: "DELETE_PENDING" } },
    select: { id: true, storageKey: true, mimeType: true, originalFilename: true, status: true },
  });
  if (!asset) return null;

  try {
    const data = await mediaStorage.read(asset.storageKey);
    return { asset, data };
  } catch {
    return null;
  }
}