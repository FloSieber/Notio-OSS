CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE "page_search_indexes" (
    "page_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "page_search_indexes_pkey" PRIMARY KEY ("page_id", "workspace_id"),
    CONSTRAINT "page_search_indexes_page_workspace_fkey"
        FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "page_search_indexes_content_trgm_idx"
ON "page_search_indexes" USING GIN ("content" gin_trgm_ops);

CREATE INDEX "page_search_indexes_workspace_id_idx"
ON "page_search_indexes"("workspace_id");

CREATE INDEX "pages_title_trgm_idx"
ON "pages" USING GIN ("title" gin_trgm_ops);

CREATE INDEX "pages_description_trgm_idx"
ON "pages" USING GIN ("description" gin_trgm_ops);

CREATE INDEX "databases_title_trgm_idx"
ON "databases" USING GIN ("title" gin_trgm_ops);

CREATE INDEX "database_property_values_text_trgm_idx"
ON "database_property_values" USING GIN (lower("value_json"::text) gin_trgm_ops);
