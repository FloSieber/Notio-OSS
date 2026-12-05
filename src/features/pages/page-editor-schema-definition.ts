export const pageHeadingLevels = [1, 2, 3] as const;

export const pageEditorBlockTypes = [
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "quote",
  "codeBlock",
  "divider",
  "image",
  "file",
  "databaseEmbed",
] as const;

export const databaseEmbedBlockConfig = {
  type: "databaseEmbed",
  propSchema: {
    databaseId: { default: "" },
    viewId: { default: "" },
  },
  content: "none",
} as const;
