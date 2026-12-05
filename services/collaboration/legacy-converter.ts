import { BlockNoteEditor, BlockNoteSchema, createBlockSpec, defaultBlockSpecs } from "@blocknote/core";
import { blocksToYDoc, yDocToBlocks } from "@blocknote/core/yjs";
import * as Y from "yjs";
import { isValidPageEditorDocument } from "@/features/pages/page-editor-content-validation";
import { databaseEmbedBlockConfig, pageHeadingLevels } from "@/features/pages/page-editor-schema-definition";

const databaseEmbedSpec = createBlockSpec(databaseEmbedBlockConfig, {
  render: () => ({ dom: { nodeType: 1 } as unknown as HTMLElement }),
})();
const headingSpec = defaultBlockSpecs.heading;
const headingWithThreeLevels = {
  ...headingSpec,
  config: {
    ...headingSpec.config,
    propSchema: {
      ...headingSpec.config.propSchema,
      level: {
        ...headingSpec.config.propSchema.level,
        default: 1,
        values: pageHeadingLevels,
      },
    },
  },
};
const legacySchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: headingWithThreeLevels,
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: defaultBlockSpecs.checkListItem,
    toggleListItem: defaultBlockSpecs.toggleListItem,
    quote: defaultBlockSpecs.quote,
    codeBlock: defaultBlockSpecs.codeBlock,
    divider: defaultBlockSpecs.divider,
    image: defaultBlockSpecs.image,
    file: defaultBlockSpecs.file,
    databaseEmbed: databaseEmbedSpec,
  },
});

export function createLegacyYjsSnapshot(content: unknown): Uint8Array {
  if (!isValidPageEditorDocument(content)) throw new Error("Legacy page content is not valid for the BlockNote schema.");
  const blocks = content.length > 0 ? content : [{ type: "paragraph" }];
  const editor = BlockNoteEditor.create({ schema: legacySchema });
  try {
    const document = blocksToYDoc(editor, blocks as never);
    try {
      return Uint8Array.from(Y.encodeStateAsUpdate(document));
    } finally {
      document.destroy();
    }
  } finally {
    editor._tiptapEditor.destroy();
  }
}

export function readLegacyYjsBlocks(document: Y.Doc) {
  const editor = BlockNoteEditor.create({ schema: legacySchema });
  try {
    return yDocToBlocks(editor, document, "prosemirror");
  } finally {
    editor._tiptapEditor.destroy();
  }
}
