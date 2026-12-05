// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { createYDocFromLegacyContent, readYDocAsBlocks } from "@/features/collaboration/blocknote-yjs";
import { createLegacyYjsSnapshot } from "../../../services/collaboration/legacy-converter";
import { pageEditorSchema } from "@/features/pages/editor-schema";
import * as Y from "yjs";

const legacyContent = [
  { id: "paragraph-1", type: "paragraph", content: [{ type: "text", text: "Legacy text", styles: { bold: true } }] },
  { id: "heading-1", type: "heading", props: { level: 2 }, content: "Still the same" },
  { id: "embed-1", type: "databaseEmbed", props: { databaseId: "00000000-0000-4000-8000-000000000001", viewId: "" } },
];

describe("legacy BlockNote to Yjs transition", () => {
  it("round-trips the existing page blocks without mutating the source JSON", () => {
    const source = structuredClone(legacyContent);
    const document = createYDocFromLegacyContent(source);
    try {
      expect(readYDocAsBlocks(document)).toMatchObject([
        { id: "paragraph-1", type: "paragraph", content: [{ type: "text", text: "Legacy text", styles: { bold: true } }] },
        { id: "heading-1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Still the same" }] },
        { id: "embed-1", type: "databaseEmbed", props: { databaseId: "00000000-0000-4000-8000-000000000001", viewId: "" } },
      ]);
      expect(source).toEqual(legacyContent);
    } finally {
      document.destroy();
    }
  });

  it("maps an empty legacy page to the existing editor's paragraph fallback", () => {
    const document = createYDocFromLegacyContent([]);
    try {
      expect(readYDocAsBlocks(document)).toMatchObject([{ type: "paragraph", content: [] }]);
    } finally {
      document.destroy();
    }
  });

  it("fails closed for content outside the existing editor schema", () => {
    expect(() => createYDocFromLegacyContent([{ type: "unsupportedBlock" }])).toThrow("not valid for the BlockNote schema");
  });

  it("creates a standalone ESM seed readable by the existing app editor schema", () => {
    const snapshot = createLegacyYjsSnapshot(legacyContent);
    const document = new Y.Doc();
    try {
      Y.applyUpdate(document, snapshot);
      expect(readYDocAsBlocks(document)).toMatchObject([
        { id: "paragraph-1", content: [{ type: "text", text: "Legacy text", styles: { bold: true } }] },
        { id: "heading-1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Still the same" }] },
        { id: "embed-1", type: "databaseEmbed", props: { databaseId: "00000000-0000-4000-8000-000000000001", viewId: "" } },
      ]);
    } finally {
      document.destroy();
    }
  });

  it("replaces content in the existing Yjs identity and syncs one atomic update to a peer", () => {
    const original = createYDocFromLegacyContent([
      { id: "old-paragraph", type: "paragraph", content: "Current confirmed text" },
      { id: "old-heading", type: "heading", props: { level: 2 }, content: "Current heading" },
    ]);
    const client = new Y.Doc();
    const peer = new Y.Doc();
    Y.applyUpdate(client, Y.encodeStateAsUpdate(original));
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(original));
    const updates: Uint8Array[] = [];
    client.on("update", (update) => updates.push(update));
    const editor = BlockNoteEditor.create({
      schema: pageEditorSchema,
      collaboration: {
        fragment: client.getXmlFragment("prosemirror"),
        user: { name: "Editor", color: "#246FA5" },
      },
    });
    const mount = document.createElement("div");
    document.body.append(mount);
    editor._tiptapEditor.mount(mount);

    try {
      const currentBlockIds = editor.document.map(({ id }) => id);
      client.transact(() => {
        editor.replaceBlocks(currentBlockIds, [
          { id: "restored-heading", type: "heading", props: { level: 1 }, content: "Earlier confirmed text" },
        ]);
      }, "history-restore");

      expect(updates).toHaveLength(1);
      Y.applyUpdate(peer, updates[0]);
      expect(readYDocAsBlocks(client)).toMatchObject([
        { id: "restored-heading", type: "heading", props: { level: 1 }, content: [{ type: "text", text: "Earlier confirmed text" }] },
      ]);
      expect(readYDocAsBlocks(peer)).toEqual(readYDocAsBlocks(client));
      expect(readYDocAsBlocks(peer).some(({ id }) => id === "old-paragraph" || id === "old-heading")).toBe(false);
    } finally {
      editor._tiptapEditor.destroy();
      mount.remove();
      client.destroy();
      peer.destroy();
      original.destroy();
    }
  });
});
