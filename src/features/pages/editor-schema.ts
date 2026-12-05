import { BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { databaseEmbedBlock } from "@/features/databases/database-embed-block";
import { isValidPageEditorDocument } from "@/features/pages/page-editor-content-validation";
import { pageHeadingLevels } from "@/features/pages/page-editor-schema-definition";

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

export const pageEditorSchema = BlockNoteSchema.create({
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
    databaseEmbed: databaseEmbedBlock(),
  },
});

export type EditorPartialBlock = import("@blocknote/core").PartialBlock<
  typeof pageEditorSchema.blockSchema
>;

export function isEditorDocument(value: unknown): value is EditorPartialBlock[] {
  return isValidPageEditorDocument(value);
}