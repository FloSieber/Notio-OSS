CREATE TYPE "PageVersionKind" AS ENUM ('INITIAL', 'AUTOMATIC', 'MANUAL', 'PRE_RESTORE', 'RESTORE');

ALTER TABLE "collaboration_documents"
ADD COLUMN "generation" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "page_versions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "document_generation" INTEGER NOT NULL DEFAULT 0,
    "source_sequence" BIGINT NOT NULL,
    "kind" "PageVersionKind" NOT NULL,
    "content_json" JSONB NOT NULL,
    "content_hash" VARCHAR(64) NOT NULL,
    "actor_user_id" UUID,
    "actor_name_snapshot" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "page_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "page_versions_sequence_check" CHECK ("source_sequence" >= 0),
    CONSTRAINT "page_versions_page_generation_sequence_kind_key" UNIQUE ("workspace_id", "page_id", "document_generation", "source_sequence", "kind"),
    CONSTRAINT "page_versions_workspace_fkey"
        FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "page_versions_page_workspace_fkey"
        FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "page_versions_actor_user_id_fkey"
        FOREIGN KEY ("actor_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "page_versions_workspace_page_created_at_idx"
ON "page_versions"("workspace_id", "page_id", "created_at" DESC);

CREATE INDEX "page_versions_workspace_page_content_hash_idx"
ON "page_versions"("workspace_id", "page_id", "content_hash");
