CREATE TYPE "PageContentMode" AS ENUM ('JSON_CAS', 'YJS');

ALTER TABLE "pages"
ADD COLUMN "content_mode" "PageContentMode" NOT NULL DEFAULT 'JSON_CAS';

CREATE TABLE "collaboration_documents" (
    "page_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "format_version" INTEGER NOT NULL DEFAULT 1,
    "snapshot_state" BYTEA,
    "snapshot_sequence" BIGINT NOT NULL DEFAULT 0,
    "next_sequence" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "collaboration_documents_pkey" PRIMARY KEY ("page_id", "workspace_id"),
    CONSTRAINT "collaboration_documents_page_workspace_fkey"
        FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "collaboration_documents_sequence_check"
        CHECK ("snapshot_sequence" >= 0 AND "next_sequence" >= "snapshot_sequence")
);

CREATE TABLE "collaboration_updates" (
    "page_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "sequence" BIGINT NOT NULL,
    "actor_user_id" UUID,
    "update_hash" VARCHAR(64) NOT NULL,
    "update_bytes" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "collaboration_updates_pkey" PRIMARY KEY ("page_id", "workspace_id", "sequence"),
    CONSTRAINT "collaboration_updates_document_hash_key" UNIQUE ("workspace_id", "page_id", "update_hash"),
    CONSTRAINT "collaboration_updates_sequence_check" CHECK ("sequence" > 0),
    CONSTRAINT "collaboration_updates_document_fkey"
        FOREIGN KEY ("page_id", "workspace_id") REFERENCES "collaboration_documents"("page_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "collaboration_updates_actor_user_id_fkey"
        FOREIGN KEY ("actor_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "collaboration_updates_document_created_at_idx"
ON "collaboration_updates"("workspace_id", "page_id", "created_at");
