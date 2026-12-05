CREATE TABLE "page_comment_threads" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by_user_id" UUID,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "page_comment_threads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "page_comment_threads_revision_check" CHECK ("revision" >= 0),
    CONSTRAINT "page_comment_threads_id_workspace_id_page_id_key" UNIQUE ("id", "workspace_id", "page_id"),
    CONSTRAINT "page_comment_threads_workspace_id_fkey"
        FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "page_comment_threads_page_id_workspace_id_fkey"
        FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "page_comment_threads_resolved_by_user_id_fkey"
        FOREIGN KEY ("resolved_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "page_comment_threads_workspace_id_page_id_resolved_at_updat_idx"
ON "page_comment_threads"("workspace_id", "page_id", "resolved_at", "updated_at");

CREATE TABLE "page_comments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "parent_comment_id" UUID,
    "author_user_id" UUID,
    "idempotency_key" UUID NOT NULL,
    "content" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "edited_at" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "page_comments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "page_comments_revision_check" CHECK ("revision" >= 0),
    CONSTRAINT "page_comments_content_state_check"
        CHECK (
            ("deleted_at" IS NULL AND "content" IS NOT NULL AND length(btrim("content")) > 0)
            OR ("deleted_at" IS NOT NULL AND "content" IS NULL)
        ),
    CONSTRAINT "page_comments_id_workspace_id_page_id_thread_id_key" UNIQUE ("id", "workspace_id", "page_id", "thread_id"),
    CONSTRAINT "page_comments_workspace_id_author_user_id_idempotency_key_key"
        UNIQUE ("workspace_id", "author_user_id", "idempotency_key"),
    CONSTRAINT "page_comments_workspace_id_fkey"
        FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "page_comments_page_id_workspace_id_fkey"
        FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "page_comments_thread_id_workspace_id_page_id_fkey"
        FOREIGN KEY ("thread_id", "workspace_id", "page_id")
        REFERENCES "page_comment_threads"("id", "workspace_id", "page_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "page_comments_parent_comment_id_workspace_id_page_id_threa_fkey"
        FOREIGN KEY ("parent_comment_id", "workspace_id", "page_id", "thread_id")
        REFERENCES "page_comments"("id", "workspace_id", "page_id", "thread_id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "page_comments_author_user_id_fkey"
        FOREIGN KEY ("author_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "page_comments_workspace_id_page_id_thread_id_created_at_id_idx"
ON "page_comments"("workspace_id", "page_id", "thread_id", "created_at", "id");

CREATE INDEX "page_comments_workspace_id_author_user_id_created_at_idx"
ON "page_comments"("workspace_id", "author_user_id", "created_at");
