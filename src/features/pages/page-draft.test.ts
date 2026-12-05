import { beforeEach, describe, expect, it } from "vitest";
import {
  assignUnassignedPageDraft,
  hasUnassignedPageDraft,
  pageDraftMatchesServer,
  readPageDraft,
  removePageDraft,
  writePageDraft,
} from "./page-draft";

const pageId = "10000000-0000-4000-8000-000000000001";
const userId = "20000000-0000-4000-8000-000000000001";
const otherUserId = "20000000-0000-4000-8000-000000000002";
const legacyPageId = "10000000-0000-4000-8000-000000000002";
const content = [{ type: "paragraph", content: "Recovery draft" }] as const;

describe("page recovery drafts", () => {
  beforeEach(() => window.localStorage.clear());

  it("does not import or remove another installation's local drafts", () => {
    const key = `other-installation:page-draft:${pageId}`;
    const value = JSON.stringify({ schemaVersion: 1, baseRevision: 4, content });
    window.localStorage.setItem(key, value);
    expect(readPageDraft(window.localStorage, userId, pageId)).toBeNull();
    expect(hasUnassignedPageDraft(window.localStorage, pageId)).toBe(false);
    expect(assignUnassignedPageDraft(window.localStorage, userId, pageId)).toBe(false);
    expect(window.localStorage.getItem(key)).toBe(value);
  });

  it("restores a validated draft against the same server revision", () => {
    expect(writePageDraft(window.localStorage, userId, pageId, 4, [...content])).toBe(true);
    const draft = readPageDraft(window.localStorage, userId, pageId);

    expect(draft).toEqual({ schemaVersion: 1, baseRevision: 4, content: [...content] });
    expect(draft && pageDraftMatchesServer(draft, [...content])).toBe(true);
  });

  it("keeps a stale revision marked as a conflict instead of discarding it", () => {
    writePageDraft(window.localStorage, userId, pageId, 4, [...content]);
    const draft = readPageDraft(window.localStorage, userId, pageId);

    expect(draft).not.toBeNull();
    expect(draft && pageDraftMatchesServer(draft, [{ type: "paragraph", content: "server changed" }])).toBe(false);

    expect(draft && pageDraftMatchesServer(draft, [...content])).toBe(true);
  });

  it("removes a draft only when asked and rejects unsupported blocks", () => {
    window.localStorage.setItem("notio-oss:page-draft:invalid", JSON.stringify({
      schemaVersion: 1,
      baseRevision: 0,
      content: [{ type: "image", props: { url: "https://example.test/file.png" } }],
    }));

    expect(readPageDraft(window.localStorage, userId, "invalid")).toBeNull();
    writePageDraft(window.localStorage, userId, pageId, 4, [...content]);
    expect(removePageDraft(window.localStorage, userId, pageId)).toBe(true);
    expect(readPageDraft(window.localStorage, userId, pageId)).toBeNull();
  });

  it("keeps drafts private and requires explicit adoption of an unassigned legacy draft", () => {
    writePageDraft(window.localStorage, userId, pageId, 4, [...content]);
    expect(readPageDraft(window.localStorage, otherUserId, pageId)).toBeNull();

    window.localStorage.setItem(`notio-oss:page-draft:${legacyPageId}`, JSON.stringify({
      schemaVersion: 1,
      baseRevision: 4,
      content: [...content],
    }));
    expect(hasUnassignedPageDraft(window.localStorage, legacyPageId)).toBe(true);
    expect(readPageDraft(window.localStorage, userId, legacyPageId)).toBeNull();
    expect(assignUnassignedPageDraft(window.localStorage, userId, legacyPageId)).toBe(true);
    expect(readPageDraft(window.localStorage, userId, legacyPageId)).toEqual({
      schemaVersion: 1,
      baseRevision: 4,
      content: [...content],
    });
    expect(window.localStorage.getItem(`notio-oss:page-draft:${userId}:${legacyPageId}`)).not.toBeNull();
    expect(window.localStorage.getItem(`notio-oss:page-draft:${legacyPageId}`)).toBeNull();
    expect(readPageDraft(window.localStorage, otherUserId, legacyPageId)).toBeNull();

    window.localStorage.setItem(`notio-oss:page-draft:${pageId}`, JSON.stringify({
      schemaVersion: 1,
      baseRevision: 7,
      content: [{ type: "paragraph", content: "unassigned stays" }],
    }));
    expect(readPageDraft(window.localStorage, userId, pageId)?.baseRevision).toBe(4);
    expect(hasUnassignedPageDraft(window.localStorage, pageId)).toBe(true);
    expect(assignUnassignedPageDraft(window.localStorage, userId, pageId)).toBe(false);
    expect(window.localStorage.getItem(`notio-oss:page-draft:${pageId}`)).not.toBeNull();
  });
});
