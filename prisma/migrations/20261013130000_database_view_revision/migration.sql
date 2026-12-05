-- Add a monotonic CAS token for concurrent per-view configuration writes.
ALTER TABLE "database_views"
ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
