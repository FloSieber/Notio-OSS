import { isEditorDocument, type EditorPartialBlock } from "@/features/pages/editor-schema";

export type StoredPageDraft = {
  schemaVersion: 1;
  baseRevision: number;
  content: EditorPartialBlock[];
};

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function draftKey(userId: string, pageId: string) {
  return `notio-oss:page-draft:${userId}:${pageId}`;
}

function legacyDraftKey(pageId: string) {
  return `notio-oss:page-draft:${pageId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePageDraft(serialized: string | null): StoredPageDraft | null {
  if (!serialized) return null;
  try {
    const value: unknown = JSON.parse(serialized);
    if (!isRecord(value) || value.schemaVersion !== 1 || typeof value.baseRevision !== "number" ||
      !Number.isSafeInteger(value.baseRevision) || !isEditorDocument(value.content)) return null;
    return { schemaVersion: 1, baseRevision: value.baseRevision, content: value.content };
  } catch {
    return null;
  }
}

export function readPageDraft(storage: DraftStorage, userId: string, pageId: string): StoredPageDraft | null {
  try {
    return parsePageDraft(storage.getItem(draftKey(userId, pageId)));
  } catch {
    return null;
  }
}

export function hasUnassignedPageDraft(storage: DraftStorage, pageId: string) {
  try {
    return parsePageDraft(storage.getItem(legacyDraftKey(pageId))) !== null;
  } catch {
    return false;
  }
}

export function assignUnassignedPageDraft(storage: DraftStorage, userId: string, pageId: string) {
  try {
    if (storage.getItem(draftKey(userId, pageId))) return false;
    const serialized = storage.getItem(legacyDraftKey(pageId));
    if (!parsePageDraft(serialized) || !serialized) return false;
    storage.setItem(draftKey(userId, pageId), serialized);
    storage.removeItem(legacyDraftKey(pageId));
    return true;
  } catch {
    return false;
  }
}

export function writePageDraft(
  storage: DraftStorage,
  userId: string,
  pageId: string,
  baseRevision: number,
  content: EditorPartialBlock[],
) {
  if (!Number.isSafeInteger(baseRevision) || !isEditorDocument(content)) return false;
  try {
    storage.setItem(draftKey(userId, pageId), JSON.stringify({ schemaVersion: 1, baseRevision, content }));
    return true;
  } catch {
    return false;
  }
}

export function removePageDraft(storage: DraftStorage, userId: string, pageId: string) {
  try {
    storage.removeItem(draftKey(userId, pageId));
  } catch {
    return false;
  }
  return true;
}

export function pageDraftMatchesServer(
  draft: StoredPageDraft,
  content: EditorPartialBlock[],
) {
  return JSON.stringify(draft.content) === JSON.stringify(content);
}