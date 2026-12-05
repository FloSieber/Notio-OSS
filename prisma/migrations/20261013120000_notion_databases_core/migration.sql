-- CreateEnum
CREATE TYPE "DatabasePropertyType" AS ENUM ('TITLE', 'TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT', 'MULTI_SELECT', 'STATUS', 'URL', 'EMAIL', 'PERSON', 'FILE', 'RELATION', 'ROLLUP', 'FORMULA', 'CREATED_TIME', 'LAST_EDITED_TIME');

-- CreateEnum
CREATE TYPE "DatabaseViewType" AS ENUM ('TABLE', 'BOARD', 'CALENDAR', 'GALLERY', 'LIST');

-- CreateTable
CREATE TABLE "databases" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "databases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_records" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "database_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "database_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_properties" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "database_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "DatabasePropertyType" NOT NULL,
    "config_json" JSONB NOT NULL DEFAULT '{}',
    "position" INTEGER NOT NULL DEFAULT 0,
    "is_title" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "database_properties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_property_values" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "database_id" UUID NOT NULL,
    "record_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "value_json" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "database_property_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_views" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "database_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "DatabaseViewType" NOT NULL DEFAULT 'TABLE',
    "config_json" JSONB NOT NULL DEFAULT '{}',
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "database_views_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_database_references" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "database_id" UUID NOT NULL,
    "block_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_database_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "databases_workspace_id_deleted_at_updated_at_idx" ON "databases"("workspace_id", "deleted_at", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "databases_id_workspace_id_key" ON "databases"("id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "databases_page_id_workspace_id_key" ON "databases"("page_id", "workspace_id");

-- CreateIndex
CREATE INDEX "database_records_workspace_id_database_id_position_created__idx" ON "database_records"("workspace_id", "database_id", "position", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "database_records_id_database_id_workspace_id_key" ON "database_records"("id", "database_id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "database_records_page_id_workspace_id_key" ON "database_records"("page_id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "database_records_database_id_page_id_key" ON "database_records"("database_id", "page_id");

-- CreateIndex
CREATE INDEX "database_properties_workspace_id_database_id_position_idx" ON "database_properties"("workspace_id", "database_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "database_properties_id_database_id_workspace_id_key" ON "database_properties"("id", "database_id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "database_properties_workspace_id_database_id_name_key" ON "database_properties"("workspace_id", "database_id", "name");

-- At most one title property per database. Creation enforces that each database has one.
CREATE UNIQUE INDEX "database_properties_one_title_per_database_key" ON "database_properties"("workspace_id", "database_id") WHERE "is_title" = true;

-- CreateIndex
CREATE INDEX "database_property_values_workspace_id_database_id_property__idx" ON "database_property_values"("workspace_id", "database_id", "property_id");

-- CreateIndex
CREATE UNIQUE INDEX "database_property_values_workspace_id_record_id_property_id_key" ON "database_property_values"("workspace_id", "record_id", "property_id");

-- CreateIndex
CREATE INDEX "database_views_workspace_id_database_id_position_idx" ON "database_views"("workspace_id", "database_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "database_views_workspace_id_database_id_name_key" ON "database_views"("workspace_id", "database_id", "name");

-- CreateIndex
CREATE INDEX "page_database_references_workspace_id_database_id_idx" ON "page_database_references"("workspace_id", "database_id");

-- CreateIndex
CREATE UNIQUE INDEX "page_database_references_workspace_id_page_id_block_id_key" ON "page_database_references"("workspace_id", "page_id", "block_id");

-- AddForeignKey
ALTER TABLE "databases" ADD CONSTRAINT "databases_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "databases" ADD CONSTRAINT "databases_page_id_workspace_id_fkey" FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_records" ADD CONSTRAINT "database_records_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_records" ADD CONSTRAINT "database_records_database_id_workspace_id_fkey" FOREIGN KEY ("database_id", "workspace_id") REFERENCES "databases"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_records" ADD CONSTRAINT "database_records_page_id_workspace_id_fkey" FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_properties" ADD CONSTRAINT "database_properties_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_properties" ADD CONSTRAINT "database_properties_database_id_workspace_id_fkey" FOREIGN KEY ("database_id", "workspace_id") REFERENCES "databases"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_property_values" ADD CONSTRAINT "database_property_values_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_property_values" ADD CONSTRAINT "database_property_values_record_id_database_id_workspace_i_fkey" FOREIGN KEY ("record_id", "database_id", "workspace_id") REFERENCES "database_records"("id", "database_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_property_values" ADD CONSTRAINT "database_property_values_property_id_database_id_workspace_fkey" FOREIGN KEY ("property_id", "database_id", "workspace_id") REFERENCES "database_properties"("id", "database_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_views" ADD CONSTRAINT "database_views_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_views" ADD CONSTRAINT "database_views_database_id_workspace_id_fkey" FOREIGN KEY ("database_id", "workspace_id") REFERENCES "databases"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_database_references" ADD CONSTRAINT "page_database_references_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_database_references" ADD CONSTRAINT "page_database_references_page_id_workspace_id_fkey" FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_database_references" ADD CONSTRAINT "page_database_references_database_id_workspace_id_fkey" FOREIGN KEY ("database_id", "workspace_id") REFERENCES "databases"("id", "workspace_id") ON DELETE RESTRICT ON UPDATE CASCADE;
