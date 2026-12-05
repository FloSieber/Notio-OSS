import { createReactBlockSpec } from "@blocknote/react";
import { databaseEmbedBlockConfig } from "@/features/pages/page-editor-schema-definition";
import { DatabaseEmbedPreview } from "./database-embed-preview";

export const databaseEmbedBlock = createReactBlockSpec(
  databaseEmbedBlockConfig,
  {
    render: ({ block, editor }) => (
      <DatabaseEmbedPreview
        databaseId={block.props.databaseId}
        onViewChange={(viewId) => {
          if (block.props.viewId !== viewId) editor.updateBlock(block, { props: { viewId } });
        }}
        viewId={block.props.viewId}
      />
    ),
  },
);
