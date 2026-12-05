CREATE TYPE "CommentNotificationKind" AS ENUM ('MENTION', 'REPLY', 'MENTION_AND_REPLY');

CREATE TABLE "comment_mentions" (
    "comment_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "start" INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    CONSTRAINT "comment_mentions_pkey" PRIMARY KEY ("comment_id", "start"),
    CONSTRAINT "comment_mentions_range_check" CHECK ("start" >= 0 AND "end" > "start")
);

CREATE TABLE "comment_notifications" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "comment_revision" INTEGER NOT NULL,
    "kind" "CommentNotificationKind" NOT NULL,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "comment_notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "comment_notifications_revision_check" CHECK ("comment_revision" >= 0)
);

CREATE INDEX "comment_mentions_workspace_id_user_id_idx" ON "comment_mentions"("workspace_id", "user_id");
CREATE INDEX "comment_notifications_workspace_id_recipient_user_id_create_idx" ON "comment_notifications"("workspace_id", "recipient_user_id", "created_at");
CREATE UNIQUE INDEX "comment_notifications_comment_id_recipient_user_id_comment__key" ON "comment_notifications"("comment_id", "recipient_user_id", "comment_revision");

ALTER TABLE "comment_mentions" ADD CONSTRAINT "comment_mentions_comment_id_workspace_id_page_id_thread_id_fkey"
    FOREIGN KEY ("comment_id", "workspace_id", "page_id", "thread_id")
    REFERENCES "page_comments"("id", "workspace_id", "page_id", "thread_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comment_mentions" ADD CONSTRAINT "comment_mentions_workspace_id_user_id_fkey"
    FOREIGN KEY ("workspace_id", "user_id")
    REFERENCES "workspace_memberships"("workspace_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comment_notifications" ADD CONSTRAINT "comment_notifications_comment_id_workspace_id_page_id_thre_fkey"
    FOREIGN KEY ("comment_id", "workspace_id", "page_id", "thread_id")
    REFERENCES "page_comments"("id", "workspace_id", "page_id", "thread_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comment_notifications" ADD CONSTRAINT "comment_notifications_workspace_id_recipient_user_id_fkey"
    FOREIGN KEY ("workspace_id", "recipient_user_id")
    REFERENCES "workspace_memberships"("workspace_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comment_notifications" ADD CONSTRAINT "comment_notifications_actor_user_id_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
