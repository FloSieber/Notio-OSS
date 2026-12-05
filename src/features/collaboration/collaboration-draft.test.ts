import { describe, expect, it } from "vitest";
import { listCollaborationDrafts, readCollaborationDraft, removeCollaborationDraft, serializeCollaborationDrafts, writeCollaborationDraft } from "./collaboration-draft";
import { getCollaborationSaveState, type CollaborationStatusInput } from "./collaboration-state";

describe("collaboration recovery drafts", () => {
  it("does not load or remove another installation's collaboration draft", () => {
    const key = "other-installation:collaboration-draft:v2:user-1:page-1:0";
    const value = JSON.stringify({ schemaVersion: 2, generation: 0, update: "AQID" });
    const storage = new Map([[key, value]]);
    const adapter = {
      getItem: (name: string) => storage.get(name) ?? null,
      setItem: (name: string, text: string) => { storage.set(name, text); },
      removeItem: (name: string) => { storage.delete(name); },
      get length() { return storage.size; },
      key: (index: number) => [...storage.keys()][index] ?? null,
    };
    expect(readCollaborationDraft(adapter, "user-1", "page-1")).toBeNull();
    expect(listCollaborationDrafts(adapter, "user-1", "page-1")).toEqual([]);
    removeCollaborationDraft(adapter, "user-1", "page-1");
    expect(storage.get(key)).toBe(value);
  });

  it("round-trips an opaque Yjs update without interpreting or applying it", () => {
    const storage = new Map<string, string>();
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    };
    const update = Uint8Array.from([0, 1, 2, 127, 128, 255]);

    expect(writeCollaborationDraft(adapter, "user-1", "page-1", update, 0)).toBe(true);
    expect(readCollaborationDraft(adapter, "user-1", "page-1", 0)?.update).toEqual(update);
    expect(readCollaborationDraft(adapter, "user-2", "page-1")).toBeNull();
    expect(removeCollaborationDraft(adapter, "user-1", "page-1", 0)).toBe(true);
    expect(readCollaborationDraft(adapter, "user-1", "page-1", 0)).toBeNull();
  });

  it("keeps drafts fenced to their document generation and exports old generations without applying them", () => {
    const storage = new Map<string, string>();
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
      get length() { return storage.size; },
      key: (index: number) => [...storage.keys()][index] ?? null,
    };
    const oldUpdate = Uint8Array.from([1, 2, 3]);
    const newUpdate = Uint8Array.from([4, 5, 6]);
    expect(writeCollaborationDraft(adapter, "user-1", "page-1", oldUpdate, 0)).toBe(true);
    expect(writeCollaborationDraft(adapter, "user-1", "page-1", newUpdate, 1)).toBe(true);

    expect(readCollaborationDraft(adapter, "user-1", "page-1", 1)?.update).toEqual(newUpdate);
    expect(readCollaborationDraft(adapter, "user-1", "page-1", 1)?.generation).toBe(1);
    expect(listCollaborationDrafts(adapter, "user-1", "page-1").map(({ generation }) => generation)).toEqual([1, 0]);
    expect(serializeCollaborationDrafts(listCollaborationDrafts(adapter, "user-1", "page-1"), "page-1", "2026-11-20T00:00:00.000Z"))
      .toContain("notio-local-recovery-v1");
  });

  it("fails closed for malformed or unsupported draft records", () => {
    const storage = new Map<string, string>([
      ["notio-oss:collaboration-draft:user-1:page-1", JSON.stringify({ schemaVersion: 2, update: "AA==" })],
    ]);
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    };

    expect(readCollaborationDraft(adapter, "user-1", "page-1")).toBeNull();
  });

  it("reports unavailable local storage instead of silently claiming a recovery copy", () => {
    const adapter = {
      getItem: () => { throw new Error("storage disabled"); },
      setItem: () => { throw new Error("quota exceeded"); },
      removeItem: () => { throw new Error("storage disabled"); },
    };
    expect(writeCollaborationDraft(adapter, "user-1", "page-1", Uint8Array.from([1]), 0)).toBe(false);
    expect(readCollaborationDraft(adapter, "user-1", "page-1", 0)).toBeNull();
    expect(removeCollaborationDraft(adapter, "user-1", "page-1", 0)).toBe(false);
  });

  it("exports an in-memory unsynced generation when storage is unavailable", () => {
    const unsynced = { schemaVersion: 2 as const, generation: 3, update: Uint8Array.from([9, 8, 7]) };
    const exported = JSON.parse(serializeCollaborationDrafts([unsynced], "page-1", "2026-11-20T00:00:00.000Z")) as {
      format: string;
      pageId: string;
      drafts: Array<{ generation: number; update: string }>;
    };

    expect(exported).toMatchObject({ format: "notio-local-recovery-v1", pageId: "page-1" });
    expect(exported.drafts).toEqual([{ schemaVersion: 2, generation: 3, update: "CQgH" }]);
  });

  it("reports Saved only for an authenticated, synced, connected provider with no unacknowledged updates", () => {
    const connected: CollaborationStatusInput = {
      authenticated: true,
      synced: true,
      connected: true,
      connecting: false,
      everConnected: true,
      hasUnsyncedChanges: false,
      readOnly: false,
      accessDenied: false,
      persistenceFailed: false,
    };

    expect(getCollaborationSaveState(connected)).toBe("saved");
    expect(getCollaborationSaveState({ ...connected, hasUnsyncedChanges: true })).toBe("saving");
    expect(getCollaborationSaveState({ ...connected, connected: false, hasUnsyncedChanges: true })).toBe("unsaved");
    expect(getCollaborationSaveState({ ...connected, connected: false })).toBe("disconnected");
    expect(getCollaborationSaveState({ ...connected, persistenceFailed: true })).toBe("error");
    expect(getCollaborationSaveState({ ...connected, readOnly: true })).toBe("readonly");
  });
});
