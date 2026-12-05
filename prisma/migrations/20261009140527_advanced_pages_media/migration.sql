-- CreateEnum
CREATE TYPE "MediaAssetStatus" AS ENUM ('STAGED', 'ACTIVE');

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "cover_media_id" UUID,
ADD COLUMN     "cover_position" DOUBLE PRECISION NOT NULL DEFAULT 0.5;

-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "original_filename" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "status" "MediaAssetStatus" NOT NULL DEFAULT 'STAGED',
    "staged_at" TIMESTAMPTZ(3) DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_media_references" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "block_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_media_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_storage_key_key" ON "media_assets"("storage_key");

-- CreateIndex
CREATE INDEX "media_assets_workspace_id_status_created_at_idx" ON "media_assets"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_id_workspace_id_key" ON "media_assets"("id", "workspace_id");

-- CreateIndex
CREATE INDEX "page_media_references_workspace_id_media_id_idx" ON "page_media_references"("workspace_id", "media_id");

-- CreateIndex
CREATE UNIQUE INDEX "page_media_references_workspace_id_page_id_block_id_key" ON "page_media_references"("workspace_id", "page_id", "block_id");

-- AddForeignKey
ALTER TABLE "pages" ADD CONSTRAINT "pages_cover_media_id_workspace_id_fkey" FOREIGN KEY ("cover_media_id", "workspace_id") REFERENCES "media_assets"("id", "workspace_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_media_references" ADD CONSTRAINT "page_media_references_page_id_workspace_id_fkey" FOREIGN KEY ("page_id", "workspace_id") REFERENCES "pages"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_media_references" ADD CONSTRAINT "page_media_references_media_id_workspace_id_fkey" FOREIGN KEY ("media_id", "workspace_id") REFERENCES "media_assets"("id", "workspace_id") ON DELETE RESTRICT ON UPDATE CASCADE;
