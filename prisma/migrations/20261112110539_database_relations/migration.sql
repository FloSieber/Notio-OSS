-- CreateTable
CREATE TABLE "database_relations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "source_database_id" UUID NOT NULL,
    "source_property_id" UUID NOT NULL,
    "target_database_id" UUID NOT NULL,
    "target_property_id" UUID,
    "source_multiple" BOOLEAN NOT NULL DEFAULT true,
    "target_multiple" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "database_relations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_relation_links" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "relation_id" UUID NOT NULL,
    "source_database_id" UUID NOT NULL,
    "target_database_id" UUID NOT NULL,
    "source_record_id" UUID NOT NULL,
    "target_record_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "database_relation_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "database_relations_source_property_id_key" ON "database_relations"("source_property_id");

-- CreateIndex
CREATE UNIQUE INDEX "database_relations_target_property_id_key" ON "database_relations"("target_property_id");

-- CreateIndex
CREATE INDEX "database_relations_workspace_id_source_database_id_idx" ON "database_relations"("workspace_id", "source_database_id");

-- CreateIndex
CREATE INDEX "database_relations_workspace_id_target_database_id_idx" ON "database_relations"("workspace_id", "target_database_id");

-- CreateIndex
CREATE UNIQUE INDEX "database_relations_id_workspace_id_source_database_id_targe_key" ON "database_relations"("id", "workspace_id", "source_database_id", "target_database_id");

-- CreateIndex
CREATE UNIQUE INDEX "database_relations_source_property_id_source_database_id_wo_key" ON "database_relations"("source_property_id", "source_database_id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "database_relations_target_property_id_target_database_id_wo_key" ON "database_relations"("target_property_id", "target_database_id", "workspace_id");

-- CreateIndex
CREATE INDEX "database_relation_links_workspace_id_relation_id_source_rec_idx" ON "database_relation_links"("workspace_id", "relation_id", "source_record_id", "position");

-- CreateIndex
CREATE INDEX "database_relation_links_workspace_id_relation_id_target_rec_idx" ON "database_relation_links"("workspace_id", "relation_id", "target_record_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "database_relation_links_relation_id_source_record_id_target_key" ON "database_relation_links"("relation_id", "source_record_id", "target_record_id");

-- AddForeignKey
ALTER TABLE "database_relations" ADD CONSTRAINT "database_relations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relations" ADD CONSTRAINT "database_relations_source_database_id_workspace_id_fkey" FOREIGN KEY ("source_database_id", "workspace_id") REFERENCES "databases"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relations" ADD CONSTRAINT "database_relations_target_database_id_workspace_id_fkey" FOREIGN KEY ("target_database_id", "workspace_id") REFERENCES "databases"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relations" ADD CONSTRAINT "database_relations_source_property_id_source_database_id_w_fkey" FOREIGN KEY ("source_property_id", "source_database_id", "workspace_id") REFERENCES "database_properties"("id", "database_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relations" ADD CONSTRAINT "database_relations_target_property_id_target_database_id_w_fkey" FOREIGN KEY ("target_property_id", "target_database_id", "workspace_id") REFERENCES "database_properties"("id", "database_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relation_links" ADD CONSTRAINT "database_relation_links_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relation_links" ADD CONSTRAINT "database_relation_links_relation_id_workspace_id_source_da_fkey" FOREIGN KEY ("relation_id", "workspace_id", "source_database_id", "target_database_id") REFERENCES "database_relations"("id", "workspace_id", "source_database_id", "target_database_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relation_links" ADD CONSTRAINT "database_relation_links_source_record_id_source_database_i_fkey" FOREIGN KEY ("source_record_id", "source_database_id", "workspace_id") REFERENCES "database_records"("id", "database_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relation_links" ADD CONSTRAINT "database_relation_links_target_record_id_target_database_i_fkey" FOREIGN KEY ("target_record_id", "target_database_id", "workspace_id") REFERENCES "database_records"("id", "database_id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;
