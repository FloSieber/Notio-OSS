import { BlockNoteEditor } from "@blocknote/core";
import { blocksToYDoc, yDocToBlocks } from "@blocknote/core/yjs";
import * as Y from "yjs";
import { isEditorDocument, pageEditorSchema, type EditorPartialBlock } from "@/features/pages/editor-schema";

export function createYDocFromLegacyContent(content: unknown) {
  if (!isEditorDocument(content)) throw new Error("Legacy page content is not valid for the BlockNote schema.");
  const blocks: EditorPartialBlock[] = content.length > 0 ? content : [{ type: "paragraph" }];
  const editor = BlockNoteEditor.create({ schema: pageEditorSchema });
  try {
    return blocksToYDoc(editor, blocks);
  } finally {
    editor._tiptapEditor.destroy();
  }
}

export function readYDocAsBlocks(document: Y.Doc) {
  const editor = BlockNoteEditor.create({ schema: pageEditorSchema });
  try {
    return yDocToBlocks(editor, document);
  } finally {
    editor._tiptapEditor.destroy();
  }
}
