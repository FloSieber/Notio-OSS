import { isUuid, mediaIdFromUrl } from "./page-validation";

export type PendingMediaReference = { blockId: string; mediaId: string };
export type PendingDatabaseReference = { blockId: string; databaseId: string };

export function collectDatabaseReferences(value: unknown): PendingDatabaseReference[] | null {
  const references: PendingDatabaseReference[] = [];

  function visit(blocks: unknown): boolean {
    if (!Array.isArray(blocks)) return false;
    for (const block of blocks) {
      if (!block || typeof block !== "object" || Array.isArray(block)) return false;
      const record = block as Record<string, unknown>;
      if (record.type === "databaseEmbed") {
        if (typeof record.id !== "string" || record.id.length < 1 || record.id.length > 160 ||
          typeof record.props !== "object" || record.props === null || Array.isArray(record.props)) return false;
        const databaseId = (record.props as Record<string, unknown>).databaseId;
        if (typeof databaseId !== "string" || !isUuid(databaseId)) return false;
        references.push({ blockId: record.id, databaseId });
      }
      if (record.children !== undefined && !visit(record.children)) return false;
    }
    return true;
  }

  return visit(value) ? references : null;
}

export function collectMediaReferences(value: unknown): PendingMediaReference[] | null {
  const references: PendingMediaReference[] = [];

  function visit(blocks: unknown): boolean {
    if (!Array.isArray(blocks)) return false;
    for (const block of blocks) {
      if (!block || typeof block !== "object" || Array.isArray(block)) return false;
      const record = block as Record<string, unknown>;
      if (record.type === "image" || record.type === "file") {
        if (typeof record.id !== "string" || record.id.length < 1 || record.id.length > 160 ||
          typeof record.props !== "object" || record.props === null || Array.isArray(record.props)) return false;
        const mediaUrl = (record.props as Record<string, unknown>).url;
        if (typeof mediaUrl !== "string") return false;
        const mediaId = mediaIdFromUrl(mediaUrl);
        if (!mediaId) return false;
        references.push({ blockId: record.id, mediaId });
      }
      if (record.children !== undefined && !visit(record.children)) return false;
    }
    return true;
  }

  return visit(value) ? references : null;
}