export type CollaborationDraft = {
  schemaVersion: 1 | 2;
  generation: number;
  update: Uint8Array;
};

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem"> & Partial<Pick<Storage, "length" | "key">>;

function legacyDraftKey(userId: string, pageId: string) {
  return `notio-oss:collaboration-draft:${userId}:${pageId}`;
}

function draftPrefix(userId: string, pageId: string) {
  return `notio-oss:collaboration-draft:v2:${userId}:${pageId}:`;
}

function draftKey(userId: string, pageId: string, generation: number) {
  return `${draftPrefix(userId, pageId)}${generation}`;
}

function encodeBase64(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function decodeBase64(value: string) {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function parseDraft(serialized: string | null, expectedSchema: 1 | 2, generation: number): CollaborationDraft | null {
  try {
    if (!serialized || serialized.length > 24 * 1024 * 1024) return null;
    const value: unknown = JSON.parse(serialized);
    if (typeof value !== "object" || value === null || Array.isArray(value) ||
      !("schemaVersion" in value) || value.schemaVersion !== expectedSchema || !("generation" in value) || value.generation !== generation ||
      !("update" in value) || typeof value.update !== "string") return null;
    const update = decodeBase64(value.update);
    return update?.byteLength ? { schemaVersion: expectedSchema, generation, update } : null;
  } catch {
    return null;
  }
}

export function readCollaborationDraft(storage: DraftStorage, userId: string, pageId: string, generation = 0): CollaborationDraft | null {
  if (!Number.isSafeInteger(generation) || generation < 0) return null;
  try {
    const current = parseDraft(storage.getItem(draftKey(userId, pageId, generation)), 2, generation);
    if (current) return current;
    if (generation === 0) {
      const legacy = storage.getItem(legacyDraftKey(userId, pageId));
      if (!legacy || legacy.length > 24 * 1024 * 1024) return null;
      const value: unknown = JSON.parse(legacy);
      if (typeof value !== "object" || value === null || Array.isArray(value) ||
        !("schemaVersion" in value) || value.schemaVersion !== 1 || !("update" in value) || typeof value.update !== "string") return null;
      const update = decodeBase64(value.update);
      return update?.byteLength ? { schemaVersion: 1, generation: 0, update } : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function listCollaborationDrafts(storage: DraftStorage, userId: string, pageId: string): CollaborationDraft[] {
  const drafts: CollaborationDraft[] = [];
  const legacy = readCollaborationDraft(storage, userId, pageId, 0);
  if (legacy) drafts.push(legacy);
  if (!storage.key || !Number.isSafeInteger(storage.length)) return drafts;
  const prefix = draftPrefix(userId, pageId);
  for (let index = 0; index < (storage.length ?? 0); index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const generation = Number(key.slice(prefix.length));
    if (!Number.isSafeInteger(generation) || generation < 0 || generation === 0 && legacy) continue;
    const draft = parseDraft(storage.getItem(key), 2, generation);
    if (draft) drafts.push(draft);
  }
  return drafts.sort((left, right) => right.generation - left.generation);
}

export function serializeCollaborationDrafts(drafts: CollaborationDraft[], pageId: string, exportedAt = new Date().toISOString()) {
  return JSON.stringify({
    format: "notio-local-recovery-v1",
    pageId,
    exportedAt,
    drafts: drafts.map(({ schemaVersion, generation, update }) => ({ schemaVersion, generation, update: encodeBase64(update) })),
  }, null, 2);
}

export function writeCollaborationDraft(storage: DraftStorage, userId: string, pageId: string, update: Uint8Array, generation = 0) {
  if (!Number.isSafeInteger(generation) || generation < 0 || update.byteLength === 0 || update.byteLength > 16 * 1024 * 1024) return false;
  try {
    storage.setItem(draftKey(userId, pageId, generation), JSON.stringify({ schemaVersion: 2, generation, update: encodeBase64(update) }));
    return true;
  } catch {
    return false;
  }
}

export function removeCollaborationDraft(storage: DraftStorage, userId: string, pageId: string, generation = 0) {
  try {
    storage.removeItem(draftKey(userId, pageId, generation));
    if (generation === 0) storage.removeItem(legacyDraftKey(userId, pageId));
    return true;
  } catch {
    return false;
  }
}